const { RoomServiceClient, TrackSource, ParticipantInfo_State } = require('livekit-server-sdk');

const roomPattern = /^seller-[a-zA-Z0-9-]{1,80}$/;
const viewerPattern = /^viewer-[a-f0-9-]{36}$/;
const memberPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requestLifetime = 60_000;

function createGuestHandler({ account, body, service, moderation, onAccountBanned, now = Date.now }) {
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

  function connected(participant) {
    return typeof participant?.identity==='string' && participant.state!==ParticipantInfo_State.DISCONNECTED &&
      (participant.kind==null || participant.kind===0);
  }

  function visible(participant) {
    return connected(participant) && !participant.permission?.hidden && !participant.identity.startsWith('monitor-');
  }

  function memberId(participant, hostId) {
    if (participant.identity==='host-'+hostId && memberPattern.test(hostId)) return hostId;
    if (!viewerPattern.test(participant.identity)) return null;
    try{
      const member=JSON.parse(participant.metadata||'{}').member;
      return typeof member==='string'&&memberPattern.test(member)?member:null;
    }catch{return null;}
  }

  async function temporaryBan(reqData,user,room) {
    if (!moderation || !await moderation.getRole(user.id))
      return {status:403,error:'Bu işlem yalnızca Yönetim ve ADMİN hesaplarına açık.'};
    const { identity, hours }=reqData;
    const hostId=room.slice(7);
    if(![2,24].includes(hours))return {status:400,error:'Süre 2 veya 24 saat olmalı.'};
    if(typeof identity!=='string'||(identity!=='host-'+hostId&&!viewerPattern.test(identity)))
      return {status:400,error:'Geçersiz yayın üyesi.'};
    const client=service();
    if(!client)return {status:503,error:'Yayın altyapısı hazır değil'};
    const participants=await client.listParticipants(room).catch(error=>{
      if(error.status===404||error.code==='not_found')return [];
      throw error;
    });
    const actorId=String(user.id);
    const actor=participants.find(p=>connected(p)&&(p.identity==='monitor-'+actorId||
      p.identity==='host-'+actorId||matchesMember(p,user)));
    if(!actor)return {status:409,error:'Önce yayına bağlan.'};
    const target=participants.find(p=>visible(p)&&p.identity===identity);
    const targetId=target&&memberId(target,hostId);
    if(!targetId||targetId===actorId)return {status:404,error:'Üye artık yayında değil.'};
    try {
      const {expiresAt}=await moderation.banAccountById(actorId,targetId,hours);
      const state=rooms.get(room);
      const allConnections=participants.filter(p=>connected(p)&&
        (p.identity==='monitor-'+targetId||memberId(p,hostId)===targetId));
      for(const p of allConnections){
        state?.requests.delete(p.identity);
        if(state?.guest?.sid===p.sid)state.guest=null;
      }
      const removed=await Promise.allSettled(allConnections.map(async p=>client.removeParticipant(room,p.identity)));
      if(onAccountBanned)void Promise.resolve().then(()=>onAccountBanned(targetId)).catch(()=>{});
      return {status:200,ok:true,expiresAt,disconnected:removed.every(r=>r.status==='fulfilled')};
    }catch(error){
      if([400,403,404,409].includes(error.status))return {status:error.status,error:error.message};
      throw error;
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
    const data = (await body(req)) || {};
    const { room, identity, action, mode } = data;
    if (typeof room !== 'string' || !roomPattern.test(room))
      return reply(400, { error: 'Geçersiz yayın' });
    const isHost = room === 'seller-' + user.id;
    if (action==='temporary-ban') {
      const {status,...result}=await temporaryBan(data,user,room);
      return reply(status,result);
    }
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
      if (action==='remove'&&moderation) {
        const targetId=memberId(participant,room.slice(7));
        const role=targetId&&await moderation.getRole(targetId);
        if(role==='management'||role==='moderator')
          return reply(403,{error:'Bu yetkili yayından çıkarılamaz.'});
      }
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
