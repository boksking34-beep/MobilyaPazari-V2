const { RoomServiceClient, TrackSource } = require('livekit-server-sdk');

const roomPattern = /^seller-[a-zA-Z0-9-]{1,80}$/;
const viewerPattern = /^viewer-[a-f0-9-]{36}$/;
const requestLifetime = 60_000;

function createGuestHandler({ account, body, service, now = Date.now }) {
  const rooms = new Map();
  const changing = new Set();
  let discoverRooms = true;

  function matchesMember(participant, user) {
    try {
      return JSON.parse(participant?.metadata || '{}').member === String(user.id);
    } catch {
      return false;
    }
  }

  async function setPublishing(client, room, participant, mode) {
    await client.updateParticipant(room, participant.identity, {
      permission: {
        ...participant.permission,
        canPublish: Boolean(mode),
        canPublishSources: mode === 'video'
          ? [TrackSource.CAMERA, TrackSource.MICROPHONE]
          : mode === 'audio' ? [TrackSource.MICROPHONE] : [],
        canSubscribe: true,
        canPublishData: true,
        canUpdateMetadata: false,
      },
    });
  }

  function expireRequests(state) {
    for (const [identity, request] of state.requests) {
      if (request.expires <= now()) state.requests.delete(identity);
    }
  }

  async function reconcile(client, room, participants, host, state) {
    const publishers = participants.filter(p => viewerPattern.test(p.identity) && p.permission?.canPublish);
    for (const participant of publishers) {
      if (host && state?.hostSid === host.sid && state.guest?.sid === participant.sid) continue;
      await setPublishing(client, room, participant, null);
    }
    if (!state) return;
    if (state.hostSid !== host?.sid) {
      rooms.delete(room);
      return;
    }
    if (state.guest && !publishers.some(p => p.sid === state.guest.sid)) state.guest = null;
    expireRequests(state);
    if (!state.guest && !state.requests.size) rooms.delete(room);
  }

  async function handle(req, reply) {
    if (req.method !== 'POST') return reply(405, { error: 'Geçersiz işlem' });
    if (req.headers.origin !== 'https://mobilya-pazari-v2.onrender.com')
      return reply(403, { error: 'Geçersiz kaynak' });
    const user = await account(req);
    if (!user) return reply(401, { error: 'Konuk işlemleri için üye girişi gerekli' });
    const { room, identity, action, mode } = (await body(req)) || {};
    if (typeof room !== 'string' || !roomPattern.test(room))
      return reply(400, { error: 'Geçersiz yayın' });
    const isHost = room === 'seller-' + user.id;
    if (['list', 'approve', 'remove'].includes(action) && !isHost)
      return reply(403, { error: 'Bu işlemi yayıncı yapabilir' });

    if (action === 'list') {
      const state = rooms.get(room);
      if (state) expireRequests(state);
      return reply(200, {
        requests: [...(state?.requests.values() || [])].map(({ identity, name, mode }) => ({ identity, name, mode })),
        guest: state?.guest ? { identity: state.guest.identity, name: state.guest.name } : null,
      });
    }
    if (!['request', 'approve', 'remove', 'leave'].includes(action) ||
        typeof identity !== 'string' || !viewerPattern.test(identity) ||
        (action === 'request' && !['audio', 'video'].includes(mode)))
      return reply(400, { error: 'Geçersiz konuk işlemi' });
    if (changing.has(room)) return reply(409, { error: 'Bir konuk işlemi sürüyor. Tekrar deneyin.' });

    changing.add(room);
    try {
      const client = service();
      if (!client) return reply(503, { error: 'Yayın altyapısı hazır değil' });
      const participants = await client.listParticipants(room);
      const host = participants.find(p => p.identity === 'host-' + room.slice(7));
      await reconcile(client, room, participants, host, rooms.get(room));
      if (!host) return reply(409, { error: 'Yayıncı bağlantısı kapalı' });
      const participant = participants.find(p => p.identity === identity);
      if (!participant) return reply(404, { error: 'İzleyici artık yayında değil' });
      const state = rooms.get(room) || { hostSid: host.sid, requests: new Map(), guest: null };

      if (action === 'request') {
        if (isHost || !matchesMember(participant, user)) return reply(403, { error: 'İzleyici hesabı eşleşmedi' });
        if (state.guest?.sid === participant.sid) return reply(409, { error: 'Zaten konuksunuz' });
        const existing = state.requests.get(identity);
        if (existing?.sid === participant.sid) return reply(200, { expires: existing.expires - now() });
        if (state.requests.size >= 20) return reply(429, { error: 'İstek listesi dolu. Biraz sonra tekrar deneyin.' });
        state.requests.set(identity, {
          identity, sid: participant.sid, name: participant.name || 'Üye', mode, expires: now() + requestLifetime,
        });
        rooms.set(room, state);
        return reply(200, { expires: requestLifetime });
      }

      if (action === 'approve') {
        const request = state.requests.get(identity);
        if (state.guest) return reply(409, { error: 'Yayında zaten bir konuk var' });
        if (!request || request.sid !== participant.sid || request.expires <= now())
          return reply(409, { error: 'Konuk isteği artık etkin değil' });
        await setPublishing(client, room, participant, request.mode);
        state.guest = request;
        state.requests.delete(identity);
        return reply(200, {});
      }

      if (action === 'leave' && !matchesMember(participant, user))
        return reply(403, { error: 'İzleyici hesabı eşleşmedi' });
      if (state.guest?.sid === participant.sid) {
        await setPublishing(client, room, participant, null);
        state.guest = null;
      }
      state.requests.delete(identity);
      return reply(200, {});
    } finally {
      changing.delete(room);
    }
  }

  async function sweep() {
    const client = service();
    if (!client) return;
    const activeRooms = new Set();
    if (discoverRooms) {
      for (const { name } of await client.listRooms()) {
        if (roomPattern.test(name)) activeRooms.add(name);
      }
    }
    for (const [room, state] of rooms) {
      expireRequests(state);
      if (state.guest) activeRooms.add(room);
      else if (!state.requests.size && !changing.has(room)) rooms.delete(room);
    }
    const results = await Promise.allSettled([...activeRooms].map(async room => {
      if (changing.has(room)) return;
      changing.add(room);
      try {
        const participants = await client.listParticipants(room).catch(error => {
          if (error.status === 404 || error.code === 'not_found') return [];
          throw error;
        });
        const host = participants.find(p => p.identity === 'host-' + room.slice(7));
        await reconcile(client, room, participants, host, rooms.get(room));
      } finally {
        changing.delete(room);
      }
    }));
    if (results.every(result => result.status === 'fulfilled')) discoverRooms = false;
  }

  return { handle, sweep };
}

function liveKitRoomService() {
  const [url, key, secret] = ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']
    .map(name => (process.env[name] || '').trim());
  if (url && key && secret) return new RoomServiceClient(url.replace(/^wss:/, 'https:'), key, secret);
}

module.exports = { createGuestHandler, liveKitRoomService };
