const { randomUUID } = require('node:crypto');
const { AccessToken, TrackSource } = require('livekit-server-sdk');

const roomPattern = /^voice-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const seatLimit = 20;
const siteOrigin = 'https://mobilya-pazari-v2.onrender.com';

function createVoiceRooms({ account, body, db, service }) {
  const rooms = new Map();

  function owner(room, participants) {
    return participants.find(participant => participant.identity === room.slice(6));
  }

  function roomState(room, host) {
    const now = Date.now();
    for (const [key, state] of rooms) {
      if (state.lastSeen < now - 3_600_000) rooms.delete(key);
    }
    if (rooms.get(room)?.hostSid !== host.sid) {
      rooms.set(room, { hostSid: host.sid, requests: new Map(), removed: new Set(), chat: [], chatTimes: new Map() });
    }
    const state = rooms.get(room);
    state.lastSeen = now;
    for (const [id, request] of state.requests) {
      if (request.until <= now) state.requests.delete(id);
    }
    return state;
  }

  async function eligible(id, executor = db) {
    return (await executor.query(
      "SELECT COALESCE(username,'uye'||public_id::text) AS name FROM users WHERE id=$1 AND NOT blocked",
      [id]
    )).rows[0];
  }

  async function setSeat(client, room, identity, enabled) {
    await client.updateParticipant(room, identity, {
      permission: {
        canSubscribe: true,
        canPublish: enabled,
        canPublishSources: enabled ? [TrackSource.MICROPHONE] : [],
        canPublishData: false,
        canUpdateMetadata: false,
      },
    });
  }

  async function list(client) {
    const live = (await client.listRooms()).filter(room => roomPattern.test(room.name));
    const results = await Promise.allSettled(live.map(async ({ name }) => {
      const participants = await client.listParticipants(name);
      const host = owner(name, participants);
      if (!host || !await eligible(host.identity)) return null;
      return { room: name, name: host.name, listeners: participants.length };
    }));
    return results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
  }

  async function handle(req, url, reply) {
    const user = await account(req);
    if (!user) return reply(401, { error: 'Sesli odalar için giriş yapın.' });
    const client = service();
    if (!client) return reply(503, { error: 'Sesli oda altyapısı hazır değil.' });
    if (req.method === 'GET' && url === '/voice/rooms') return reply(200, await list(client));
    if (req.method !== 'POST' || req.headers.origin !== siteOrigin) {
      return reply(403, { error: 'Bu işleme izin verilmiyor.' });
    }
    const { action, room, target, message } = await body(req) || {};
    if (typeof room !== 'string' || !roomPattern.test(room)) {
      return reply(400, { error: 'Geçersiz oda.' });
    }
    const isOwner = room === 'voice-' + user.id;
    if (['approve', 'deny', 'mute', 'revoke', 'remove', 'close'].includes(action) && !isOwner) {
      return reply(403, { error: 'Bu işlemi oda sahibi yapabilir.' });
    }
    const participants = action === 'join' && isOwner ? [] : await client.listParticipants(room).catch(error => {
      if (error.status === 404 || error.code === 'not_found') return [];
      throw error;
    });
    const host = owner(room, participants);
    if (!host && !(isOwner && action === 'join')) return reply(404, { error: 'Oda şu anda kapalı.' });
    const state = host ? roomState(room, host) : null;
    if (state?.removed.has(String(user.id))) return reply(403, { error: 'Oda sahibi seni bu oturumdan çıkardı.' });

    if (action === 'join') {
      if (!isOwner && !await eligible(host.identity)) return reply(404, { error: 'Oda şu anda kapalı.' });
      const profile = await eligible(user.id);
      if (!profile) return reply(403, { error: 'Üye girişi gerekli.' });
      const token = new AccessToken(process.env.LIVEKIT_API_KEY.trim(), process.env.LIVEKIT_API_SECRET.trim(), {
        identity: String(user.id), name: profile.name, ttl: '45s',
      });
      token.addGrant({
        room, roomJoin: true, canSubscribe: true, canPublish: isOwner,
        canPublishSources: isOwner ? [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE_AUDIO] : [],
        canPublishData: false, canUpdateOwnMetadata: false,
      });
      return reply(200, { room, url: process.env.LIVEKIT_URL.trim(), token: await token.toJwt() });
    }

    const self = participants.find(participant => participant.identity === String(user.id));
    if (!self) return reply(409, { error: 'Önce odaya bağlan.' });
    if (action === 'state') {
      const requests = isOwner ? [...state.requests].flatMap(([id, request]) => {
        const participant = participants.find(item => item.identity === id && item.sid === request.sid);
        return participant ? [{ id, name: participant.name }] : [];
      }) : [];
      return reply(200, {
        requested: state.requests.get(String(user.id))?.sid === self.sid,
        requests,
        chat: state.chat,
      });
    }
    if (action === 'chat') {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text || text.length > 300) return reply(400, { error: 'Mesaj 1–300 karakter olmalı.' });
      const now = Date.now();
      const last = state.chatTimes.get(self.identity) || 0;
      if (now - last < 1200) return reply(429, { error: 'Tekrar yazmadan önce biraz bekle.' });
      state.chatTimes.set(self.identity, now);
      if (state.chatTimes.size > 250) {
        for (const [id, at] of state.chatTimes) if (now - at > 1200) state.chatTimes.delete(id);
      }
      const event = { id: randomUUID(), member: self.identity, name: self.name || 'Üye', text };
      state.chat.push(event);
      if (state.chat.length > 50) state.chat.shift();
      return reply(201, event);
    }
    if (action === 'request') {
      if (self.permission?.canPublish) return reply(409, { error: 'Zaten mikrofon koltuğundasın.' });
      if (state.requests.size >= 100 && !state.requests.has(self.identity)) {
        return reply(429, { error: 'İstek listesi dolu.' });
      }
      state.requests.set(self.identity, { sid: self.sid, until: Date.now() + 120_000 });
      return reply(200, { ok: true });
    }
    if (action === 'release' && !isOwner) {
      await setSeat(client, room, self.identity, false);
      state.requests.delete(self.identity);
      return reply(200, { ok: true });
    }
    if (action === 'close') {
      await client.deleteRoom(room);
      rooms.delete(room);
      return reply(200, { ok: true });
    }

    if (!['approve', 'deny', 'mute', 'revoke', 'remove'].includes(action)) {
      return reply(400, { error: 'Geçersiz işlem.' });
    }
    const participant = participants.find(item => item.identity === target && item.identity !== host.identity);
    if (!participant) return reply(404, { error: 'Üye artık odada değil.' });
    if (action === 'approve') {
      const connection = await db.connect();
      try {
        await connection.query('BEGIN');
        const lock = await connection.query('SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired', [room]);
        if (!lock.rows[0].acquired) return reply(409, { error: 'Başka bir koltuk işlemi sürüyor. Tekrar dene.' });
        const current = await client.listParticipants(room);
        const request = state.requests.get(target);
        if (owner(room, current)?.sid !== host.sid || !request || request.until <= Date.now() ||
            !current.some(item => item.identity === target && item.sid === request.sid) ||
            !await eligible(target, connection)) {
          return reply(409, { error: 'Mikrofon isteği artık geçerli değil.' });
        }
        if (current.filter(item => item.identity === host.identity || item.permission?.canPublish).length >= seatLimit) {
          return reply(409, { error: '20 mikrofon koltuğu dolu.' });
        }
        await setSeat(client, room, target, true);
        state.requests.delete(target);
      } finally {
        try { await connection.query('ROLLBACK'); } finally { connection.release(); }
      }
    }
    if (action === 'deny') state.requests.delete(target);
    if (action === 'mute') {
      for (const track of participant.tracks || []) {
        if (track.source === TrackSource.MICROPHONE) await client.mutePublishedTrack(room, target, track.sid, true);
      }
    }
    if (action === 'revoke' || action === 'remove') {
      state.requests.delete(target);
      if (action === 'revoke') await setSeat(client, room, target, false);
      else {
        state.removed.add(target);
        try {
          await client.removeParticipant(room, target);
        } catch (error) {
          state.removed.delete(target);
          throw error;
        }
      }
    }
    return reply(200, { ok: true });
  }

  return { handle };
}

module.exports = { createVoiceRooms };
