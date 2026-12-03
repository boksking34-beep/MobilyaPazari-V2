const {entryAccessMetadata}=require('./room-entry-access');
const { roomPublicId, feedbackRoomId } = require('./room-presence');
const { supportAnswer, welcomeMember } = require('./feedback-support');
const { playRoomGame } = require('./room-games');
const { randomUUID, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);
const backgrounds = new Set(['lounge','ocean','forest','ember']);
const { AccessToken, TrackSource, RoomConfiguration, ParticipantInfo_State, DataPacket_Kind } = require('livekit-server-sdk');

const memberPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomPattern = /^voice-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const feedbackRoom = 'voice-feedback';
const feedbackTitle = 'Yönetim Feedback';
const feedbackAppearance = {title:feedbackTitle,hasAvatar:true,hasCover:true,artVersion:'1'};
const defaultSeatLimit = 20;
const resumeWindow = 30 * 60_000;
const voiceChatWindow=300_000;
function rotateVoiceChat(state,now=Date.now()){
  const start=Math.floor(now/voiceChatWindow)*voiceChatWindow;
  if(!Number.isFinite(state.chatStart)||start>state.chatStart){
    state.chatStart=start;
    state.chat.length=0;
  }
  return state.chatStart;
}
function addVoiceChat(state,event,now=Date.now()){
  rotateVoiceChat(state,now);
  const row={...event,at:now,chatOrder:++state.chatSerial};
  if(now>=state.chatStart){
    state.chat.push(row);
    if(state.chat.length>50)state.chat.shift();
  }
  const {chatOrder,...publicRow}=row;
  return publicRow;
}
function voiceChatView(state,participant,hidden,now=Date.now()){
  let join;
  try{join=JSON.parse(participant.metadata||'{}').chatJoin;}catch{}
  const lease=state.resumes.get(participant.identity);
  const saved=join&&join===lease?.chatJoin;
  let view=saved?lease.chatView:state.chatPeers.get(participant.identity);
  if(view&&!saved&&view.sid!==participant.sid)view=null;
  if(!view){
    const at=Number(participant.joinedAtMs||0);
    const known=Number.isSafeInteger(at)&&at>0&&at<=now;
    view={key:randomUUID(),sid:participant.sid,floor:known?at+1:now,after:known?0:state.chatSerial};
    if(saved)lease.chatView=view;
    else {
      state.chatPeers.delete(participant.identity);
      state.chatPeers.set(participant.identity,view);
      if(state.chatPeers.size>256)state.chatPeers.delete(state.chatPeers.keys().next().value);
    }
  }
  const start=rotateVoiceChat(state,now);
  return {key:view.key,start,endsAt:start+voiceChatWindow,floor:Math.max(start,view.floor),after:view.after,hidden};
}
function publicVoiceChat(state,view){
  return state.chat.filter(row=>row.at>=view.floor&&row.chatOrder>view.after)
    .map(({chatOrder,...row})=>row);
}

const seatLimits = new Set([4, 8, 12, 20, 30, 50]);
const monitorPrefix='voice-monitor-';
const isMonitor=participant=>participant.identity.startsWith(monitorPrefix);
const isConnectedPerson=participant=>typeof participant?.identity==='string' &&
  participant.state!==ParticipantInfo_State.DISCONNECTED &&
  (participant.kind==null || participant.kind===0 /* LiveKit STANDARD */) &&
  memberPattern.test(isMonitor(participant)?participant.identity.slice(monitorPrefix.length):participant.identity);
const isVisiblePerson=participant=>isConnectedPerson(participant) && !isMonitor(participant) && !participant.permission?.hidden;
const emptyVoiceGrace = 60_000;
const roomTokenSeconds = 45;
const explicitLeaveGrace = 4_000;
const explicitLeaveWindow = 20_000;
const { voicePerks } = require('./gift-levels');
const videoReactions = require('./voice-reaction-catalog');
const videoReactionWindow = 4800;
const videoReactionDelay = 2400;
const videoReactionTopic = 'partygo.voice-video-reaction';
const hasMic = participant => {
  const permission = participant.permission;
  return Boolean(permission?.canPublish && (!permission.canPublishSources?.length ||
    permission.canPublishSources.includes(TrackSource.MICROPHONE)));
};
const mediaSources = (mic,music) => [
  ...(mic ? [TrackSource.MICROPHONE] : []),
  ...(music ? [TrackSource.SCREEN_SHARE_AUDIO] : []),
];
const siteOrigin = 'https://mobilya-pazari-v2.onrender.com';

function createVoiceRooms({ account, body, db, service, level, voiceSessionScores=async()=>({}), customBackgroundVersion=async()=>null, entryAccess = async()=>null, vipFor, displayName, rolesFor, roomEvents, sessionHash, moderation, onAccountBanned, lifecycleClock = Date.now, lifecycleEnabled = true }) {
  const rooms = new Map();
  const attempts = new Map();
  let settingsReady;
  let pendingReconcile;
  const emptySince = new Map();
  const lastLeave = new Map();

  async function ensureSettings() {
    await (settingsReady ||= db.query(`CREATE TABLE IF NOT EXISTS voice_room_settings (
      owner_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      background text NOT NULL DEFAULT 'lounge',
      password_hash text
    );
    ALTER TABLE voice_room_settings
      ADD COLUMN IF NOT EXISTS title text, ADD COLUMN IF NOT EXISTS avatar text,
      ADD COLUMN IF NOT EXISTS cover text, ADD COLUMN IF NOT EXISTS art_version uuid,
      ADD COLUMN IF NOT EXISTS is_open boolean,
      ADD COLUMN IF NOT EXISTS join_lease_until timestamptz,
      ADD COLUMN IF NOT EXISTS moderators uuid[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS seat_limit integer NOT NULL DEFAULT 20;
    DO $migration$
    BEGIN
      IF NOT EXISTS (
        SELECT FROM pg_constraint WHERE conrelid='voice_room_settings'::regclass
        AND conname='voice_room_settings_seat_limit_v2_check'
      ) THEN
        ALTER TABLE voice_room_settings
          DROP CONSTRAINT IF EXISTS voice_room_settings_seat_limit_check,
          ADD CONSTRAINT voice_room_settings_seat_limit_v2_check
          CHECK (seat_limit IN (4,8,12,20,30,50));
      END IF;
    END
    $migration$;
    `).catch(error => { settingsReady = null; throw error; }));
  }

  async function settings(id) {
    await ensureSettings();
    return (await db.query('SELECT u.public_id,COALESCE(s.background,\'lounge\') AS background,s.password_hash,s.title,s.art_version,s.seat_limit,s.is_open,s.moderators,s.avatar IS NOT NULL AS has_avatar,s.cover IS NOT NULL AS has_cover FROM users u LEFT JOIN voice_room_settings s ON s.owner_id=u.id WHERE u.id=$1', [id])).rows[0]
      || { background:'lounge', password_hash:null };
  }

  async function setRoomOpen(id, open, onlyIfUnset = false) {
    await db.query(`INSERT INTO voice_room_settings(owner_id,is_open) VALUES($1,$2)
      ON CONFLICT(owner_id) DO UPDATE SET is_open=EXCLUDED.is_open
      WHERE NOT $3::boolean OR voice_room_settings.is_open IS NULL`, [id,open,onlyIfUnset]);
  }

  // Reserve the lifetime of a minted join token before returning it. An expiry sweep must
  // never close a room while a just-issued token can still join (even on another instance).
  async function reserveRoomJoin(id, allowOpening) {
    const extend = `GREATEST(voice_room_settings.join_lease_until,
      CURRENT_TIMESTAMP + INTERVAL '45 seconds')`;
    const result = allowOpening
      ? await db.query(`INSERT INTO voice_room_settings(owner_id,is_open,join_lease_until)
        VALUES($1,true,CURRENT_TIMESTAMP + INTERVAL '45 seconds')
        ON CONFLICT(owner_id) DO UPDATE SET is_open=true,join_lease_until=${extend}
        RETURNING owner_id`, [id])
      : await db.query(`UPDATE voice_room_settings SET join_lease_until=${extend}
        WHERE owner_id=$1 AND is_open IS TRUE RETURNING owner_id`, [id]);
    return Boolean(result.rowCount);
  }

  async function readParticipants(client, room) {
    return client.listParticipants(room).catch(error => {
      if (error.status === 404 || error.code === 'not_found') return [];
      throw error;
    });
  }

  async function scanEmptyRooms() {
    const client=service();
    if (!client) return;
    await ensureSettings();
    const {rows}=await db.query('SELECT owner_id FROM voice_room_settings WHERE is_open IS TRUE');
    const names=new Set(rows.map(({owner_id})=>'voice-'+owner_id));
    for (const room of emptySince.keys()) if (!names.has(room)) emptySince.delete(room);
    for (const room of lastLeave.keys()) if (!names.has(room)) lastLeave.delete(room);
    if(!rows.length)return;
    let liveNames;
    try {liveNames=new Set((await client.listRooms()).map(room=>room.name));}
    catch(error) {emptySince.clear();lastLeave.clear();throw error;}
    for(let i=0;i<rows.length;i+=12) {
      await Promise.allSettled(rows.slice(i,i+12).map(async ({owner_id})=>{
        const room='voice-'+owner_id;
        if (!roomPattern.test(room)) return;
        try {
          const active=liveNames.has(room)?(await readParticipants(client,room)).filter(isConnectedPerson):[];
          const at=lifecycleClock();
          const leave=lastLeave.get(room);
          if (leave && (leave.until<=at || active.some(participant=>participant.sid!==leave.sid))) {
            lastLeave.delete(room);
          }
          if (active.length) {emptySince.delete(room); return;}
          const first=emptySince.get(room)??at;
          emptySince.set(room,first);
          const explicit=lastLeave.get(room);
          if (at-first<emptyVoiceGrace && !(explicit && at-explicit.at>=explicitLeaveGrace)) return;

          // Recheck the actual roster instead of assuming that a directory snapshot is still
          // current. LiveKit expires the media room itself; we never hard-delete it here.
          if ((await readParticipants(client,room)).some(isConnectedPerson)) {
            emptySince.delete(room);
            lastLeave.delete(room);
            return;
          }
          const oldState=rooms.get(room);
          const oldGeneration=oldState?.joinGeneration;
          const updated=await db.query(`UPDATE voice_room_settings
            SET is_open=false,join_lease_until=NULL WHERE owner_id=$1 AND is_open IS TRUE
            AND (join_lease_until IS NULL OR join_lease_until<=CURRENT_TIMESTAMP)
            RETURNING CURRENT_TIMESTAMP::text AS closed_at`, [owner_id]);
          if (updated.rowCount) {
            if(rooms.get(room)===oldState && oldState?.joinGeneration===oldGeneration)rooms.delete(room);
            emptySince.delete(room);
            lastLeave.delete(room);
            // Keep preferences/history; close only an active event from the old session.
            await db.query(`UPDATE voice_room_events SET active=false
              WHERE room=$1 AND active AND started_at<=$2::timestamptz`,[room,updated.rows[0].closed_at])
              .catch(error=>{if(error.code!=='42P01')throw error;});
          }
        } catch {
          // An API error is not evidence that the room is empty.
          emptySince.delete(room);
        }
      }));
    }
  }

  function reconcileEmptyRooms(){
    return pendingReconcile ||= scanEmptyRooms().finally(()=>{pendingReconcile=null;});
  }
  if (lifecycleEnabled) {
    const cleanup=setInterval(()=>{
      const now=Date.now();
      for(const state of rooms.values())rotateVoiceChat(state,now);
      reconcileEmptyRooms().catch(()=>{});
    },15_000);
    cleanup.unref();
  }

  async function checkPassword(hash, password, key) {
    const now = Date.now();
    for (const [id, attempt] of attempts) if (attempt.until <= now) attempts.delete(id);
    const attempt = attempts.get(key) || { count:0, until:now+60_000 };
    if (attempt.count >= 6) return 429;
    attempt.count++;
    attempts.set(key, attempt);
    if (typeof password !== 'string' || password.length < 4 || password.length > 64) return 403;
    const [salt, digest] = hash.split(':');
    const actual = await derive(password, salt, 32);
    if (!timingSafeEqual(actual, Buffer.from(digest,'hex'))) return 403;
    attempts.delete(key);
    return 200;
  }

  function availableSeat(state, number, member, isOwner = false) {
    return Number.isInteger(number) && number >= (isOwner ? 1 : 2) && number <= state.seatLimit &&
      !state.locked.has(number) && (isOwner || number !== state.hostSeat) && ![...state.seats].some(([id, seat]) => id !== member && seat === number);
  }

  function reconcileSeats(state, participants, host) {
    const speakers = participants.filter(p => p.identity !== host?.identity && hasMic(p));
    const online = new Set(participants.map(p => p.identity));
    const publishing = new Set(speakers.map(p => p.identity));
    const now = Date.now();
    for (const id of state.seats.keys()) {
      // Do not downgrade a just-granted seat because another request read the
      // roster before LiveKit published the updated participant permission.
      if (state.pending.has(id) || publishing.has(id) || state.seatGrantGrace.get(id)>now) continue;
      if (!online.has(id) && state.resumes.get(id)?.until > Date.now()) continue;
      state.seats.delete(id);
    }
    for (const p of speakers) {
      if (state.seats.has(p.identity)) continue;
      for (let number=2; number<=state.seatLimit; number++) {
        if (availableSeat(state, number, p.identity)) { state.seats.set(p.identity, number); break; }
      }
    }
  }

  function owner(room, participants) {
    const id=room.slice(6);
    return participants.find(p=>p.identity===id)||participants.find(p=>p.identity===monitorPrefix+id);
  }

  function roomState(room, configuredSeatLimit) {
    const now = Date.now();
    for (const [key, state] of rooms) {
      if (state.lastSeen < now - 3_600_000) rooms.delete(key);
    }
    const previous = rooms.get(room);
    if (!previous) {
      rooms.set(room, { seatLimit:room===feedbackRoom ? 3 : configuredSeatLimit ?? defaultSeatLimit, removed: new Set(), chat: [], chatSerial:0, chatPeers:new Map(), chatTimes: new Map(), videoReactions: [], videoReactionTimes: new Map(), seats: new Map(), locked: new Set(), pending: new Set(), seatGrantGrace: new Map(), hostSeat:1, invitations:new Map(), resumes:new Map() });
    }
    const state = rooms.get(room);
    state.lastSeen = now;
    rotateVoiceChat(state,now);
    for (const [id, resume] of state.resumes) if (resume.until <= now) state.resumes.delete(id);
    for (const [id, until] of state.seatGrantGrace) if (until <= now) state.seatGrantGrace.delete(id);
    for (const [id, invite] of state.invitations) if (invite.until <= now) state.invitations.delete(id);
    return state;
  }

  function videoSeatOccupied(state, participant, host) {
    if(!isVisiblePerson(participant)||
      participant.state!=null&&participant.state!==ParticipantInfo_State.ACTIVE||
      typeof participant.sid!=='string'||!participant.sid||participant.sid.length>100)return false;
    if(participant.identity===host?.identity)return Number.isInteger(state.hostSeat)&&state.hostSeat>=1&&state.hostSeat<=state.seatLimit;
    const seat=state.seats.get(participant.identity);
    return hasMic(participant)&&Number.isInteger(seat)&&seat>=2&&seat<=state.seatLimit&&seat!==state.hostSeat;
  }

  function recentVideoReactions(state,participants,host,now) {
    state.videoReactions=state.videoReactions.filter(event=>now-event.at<videoReactionWindow);
    return state.videoReactions.filter(event=>participants.some(p=>p.identity===event.member&&
      p.sid===event.sid&&videoSeatOccupied(state,p,host)));
  }

  async function eligible(id, executor = db) {
    return (await executor.query(
      "SELECT COALESCE(username,'uye'||public_id::text) AS name FROM users WHERE id=$1 AND NOT blocked",
      [id]
    )).rows[0];
  }

  async function setSeat(client, room, identity, enabled, music) {
    await client.updateParticipant(room, identity, {
      permission: {
        canSubscribe: true,
        canPublish: enabled || music,
        canPublishSources: mediaSources(enabled,music),
        canPublishData: false,
        canUpdateMetadata: false,
      },
    });
  }

  function appearance(config) {
    return {title:config.title, artVersion:config.art_version, hasAvatar:config.has_avatar, hasCover:config.has_cover};
  }

  function validPhoto(value, limit) {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'string' || value.length > limit || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
    const bytes = Buffer.from(value.slice(23),'base64');
    return bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 &&
      bytes[bytes.length-2] === 255 && bytes[bytes.length-1] === 217;
  }

  async function list(client) {
    const live = (await client.listRooms()).filter(room => roomPattern.test(room.name));
    await ensureSettings();
    const {rows:openRooms} = await db.query(`SELECT s.owner_id, u.public_id, s.title, s.art_version,
      s.password_hash IS NOT NULL AS locked, s.avatar IS NOT NULL AS has_avatar, s.cover IS NOT NULL AS has_cover,
      CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name
      FROM voice_room_settings s JOIN users u ON u.id=s.owner_id WHERE s.is_open AND NOT u.blocked`);
    const liveNames = new Set(live.map(room=>room.name));
    const openByName = new Map(openRooms.map(config=>['voice-'+config.owner_id,config]));
    const names = new Set([...liveNames,...openByName.keys()]);
    const events=await (roomEvents?.activeTitles?.([...names,feedbackRoom])||Promise.resolve(new Map())).catch(()=>new Map());
    const results = await Promise.allSettled([...names].map(async name => {
      const participants = liveNames.has(name) ? await readParticipants(client,name) : [];
      const open = openByName.get(name);
      const host = owner(name, participants);
      const ownerId = name.slice(6);
      const count = participants.filter(isVisiblePerson).length;
      if (!count) return null;
      if (open) return {room:name,id:roomPublicId('voice',open.public_id),name:open.name,listeners:count,locked:open.locked,eventTitle:events.get(name)||null,...appearance(open)};
      if (!host || !await eligible(ownerId)) return null;
      const config = await settings(ownerId);
      if (config.is_open===false) return null;
      if (config.is_open==null) await setRoomOpen(ownerId,true,true);
      return {room:name,id:roomPublicId('voice',config.public_id),name:isMonitor(host)?'Sesli oda':host.name,listeners:count,locked:Boolean(config.password_hash),eventTitle:events.get(name)||null,...appearance(config)};
    }));
    const participants = await readParticipants(client,feedbackRoom).catch(()=>[]);
    const permanent = {room:feedbackRoom,id:feedbackRoomId,name:feedbackTitle,listeners:participants.filter(isVisiblePerson).length,supportPresent:true,locked:false,permanent:true,eventTitle:events.get(feedbackRoom)||null,...feedbackAppearance};
    return [permanent,...results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : [])];
  }

  async function handle(req, url, reply, imageReply) {
    const user = await account(req);
    if (!user) return reply(401, { error: 'Sesli odalar için giriş yapın.' });
    if (req.method === 'GET' && url === '/voice/art') {
      const params = new URL(req.url,siteOrigin).searchParams;
      const room = params.get('room');
      const kind = params.get('kind');
      if (!roomPattern.test(room || '') || !['avatar','cover'].includes(kind)) return reply(400,{error:'Geçersiz görsel.'});
      await settings(room.slice(6));
      const photo = (await db.query(`SELECT ${kind} AS photo FROM voice_room_settings WHERE owner_id=$1`,[room.slice(6)])).rows[0]?.photo;
      return photo ? imageReply(Buffer.from(photo.slice(23),'base64')) : reply(404,{error:'Görsel yok.'});
    }
    const client = service();
    if (!client) return reply(503, { error: 'Sesli oda altyapısı hazır değil.' });
    if (req.method === 'GET' && url === '/voice/rooms') return reply(200, await list(client));
    if (req.method !== 'POST' || req.headers.origin !== siteOrigin) {
      return reply(403, { error: 'Bu işleme izin verilmiyor.' });
    }
    const data = await body(req) || {};
    const { action, room, target, message, seat, locked, background, password, title, avatar, cover, effect } = data;
    if (typeof room !== 'string' || (room!==feedbackRoom && !roomPattern.test(room))) {
      return reply(400, { error: 'Geçersiz oda.' });
    }
    const permanent=room===feedbackRoom;
    const admin = user.role === 'admin';
    const staffRole=admin?'management':(await moderation?.getRole(user.id))==='moderator'?'moderator':null;
    const hostId = permanent ? (await db.query("SELECT id FROM users WHERE public_id=1 AND role='admin' AND NOT blocked")).rows[0]?.id : room.slice(6);
    const isOwner = user.id===hostId && (!permanent || admin);
    const canManage = isOwner || (!permanent && admin);
    const hidden=data.invisible===true;
    if(hidden&&!staffRole)return reply(403,{error:'Görünmez mod yalnızca Yönetim ve ADMİN hesaplarına açık.'});
    if (action==='join' || action==='state' || action==='video-reaction') {
      const expiresAt=await moderation?.isAccountBanned(user.id);
      if (expiresAt) return reply(403,{code:'account_temporarily_banned',error:'Hesabın geçici olarak uzaklaştırıldı.',expiresAt});
    }
    if (permanent && ['close','password','background','appearance','seat-limit'].includes(action))
      return reply(403,{error:'Yönetim Feedback sürekli açık bir odadır.'});
    if ((['mute', 'revoke', 'close', 'seat-lock'].includes(action) && !canManage) ||
        (['background', 'password', 'invite', 'appearance', 'seat-limit', 'room-moderator'].includes(action) && !isOwner)) {
      return reply(403, { error: 'Bu işlemi oda sahibi yapabilir.' });
    }
    const participants = await readParticipants(client,room);
    const host = permanent ? participants.find(p=>p.identity===hostId) : owner(room, participants);
    const config = permanent ? {background:'lounge'} : await settings(hostId);
    const moderators = new Set(config.moderators || []);
    const moderator = moderators.has(String(user.id)) && !hidden;
    const canPlayMedia = isOwner || moderator;
    if (action==='remove' && !canManage && !moderator)
      return reply(403,{error:'Odadan üye çıkarmak için yetkin yok.'});
    const isOpen = permanent || config.is_open === true || (config.is_open == null && Boolean(host));
    const opening = isOwner && action === 'join' && !data.resume;
    if (!isOpen && !opening) return reply(404, { error: 'Oda şu anda kapalı.' });
    if (!permanent && isOpen && config.is_open == null) await setRoomOpen(hostId,true,true);
    const state = roomState(room, config.seat_limit);
    if (!(permanent ? isOwner || staffRole==='moderator' : staffRole) && state?.removed.has(String(user.id))) return reply(403, { error: 'Oda sahibi seni bu oturumdan çıkardı.' });

    if (action === 'join') {
      if (!permanent && !isOwner && !await eligible(hostId)) return reply(404, { error: 'Oda şu anda kapalı.' });
      const identity = hidden ? monitorPrefix+user.id : String(user.id);
      const lease = state?.resumes.get(identity);
      const resuming = typeof data.resume === 'string' && data.resume === lease?.key &&
        lease.until > Date.now() && lease.passwordHash === config.password_hash;
      const hasOccupant=participants.some(isConnectedPerson);
      // A server restart can discard its in-memory resume lease while the media room is
      // still occupied. An old key never bypasses the password or reopens an empty room.
      const recovering=typeof data.resume==='string' && memberPattern.test(data.resume)
        && !resuming && hasOccupant && (!config.password_hash || isOwner || admin);
      if (data.resume && !resuming && !recovering) return reply(409,{error:'Önceki oda oturumu sona erdi.'});
      if (!permanent && !isOwner && !resuming && !hasOccupant)
        return reply(404,{error:'Oda şu anda kapalı.'});
      if (!resuming && !isOwner && !admin && config.password_hash) {
        if (password == null) return reply(403, { code:'password_required', error:'Oda şifresi gerekli.' });
        const result = await checkPassword(config.password_hash, password, room + ':' + user.id);
        if (result !== 200) return reply(result, { code:'password_required', error:result === 429 ? 'Çok fazla deneme. Bir dakika sonra tekrar dene.' : 'Oda şifresi yanlış.' });
      }
      const profile = await eligible(user.id);
      if (!profile) return reply(403, { error: 'Üye girişi gerekli.' });
      const [progress,entry] = await Promise.all([
        level(user.id,{admin}).catch(()=>null),
        hidden||resuming||recovering?null:entryAccess(user.id,{admin}).catch(()=>null),
      ]);
      const chatJoin=resuming&&lease.chatJoin?lease.chatJoin:randomUUID();
      const token = new AccessToken(process.env.LIVEKIT_API_KEY.trim(), process.env.LIVEKIT_API_SECRET.trim(), {
        identity: hidden ? monitorPrefix+user.id : String(user.id), name: admin ? 'ARAS' : await displayName(user.id,profile.name), ttl: roomTokenSeconds, metadata:JSON.stringify({admin,staffRole,chatJoin,username:admin?'ARAS':profile.name,...entryAccessMetadata(entry),level:progress?.level ?? (admin ? 180 : 0),badge:progress?.badge,roles:await rolesFor(user.id)}),
      });
      const sources = hidden ? [] : mediaSources(isOwner || (resuming && state.seats.has(identity)),canPlayMedia);
      token.addGrant({
        room, roomJoin: true, canSubscribe: true, hidden, canPublish: sources.length>0,
        canPublishSources:sources, canPublishData: false, canUpdateOwnMetadata: false,
      });
      token.roomConfig=new RoomConfiguration({name:room,emptyTimeout:60,departureTimeout:60});
      const jwt = await token.toJwt();
      if (!permanent && !await reserveRoomJoin(hostId,opening)) return reply(404,{error:'Oda şu anda kapalı.'});
      const resume = {key: resuming ? lease.key : randomUUID(), until: Date.now()+resumeWindow};
      const joinedState=roomState(room,config.seat_limit);
      joinedState.joinGeneration=(joinedState.joinGeneration??0)+1;
      joinedState.resumes.set(identity,{...resume,passwordHash:config.password_hash,chatJoin,chatView:resuming?lease.chatView:undefined});
      return reply(200, { room, url: process.env.LIVEKIT_URL.trim(), token: jwt, hostId, roomModerator:moderator, staffRole, resume, serverNow:Date.now() });
    }

    const visibleSelf=participants.find(p=>p.identity===String(user.id));
    const monitor=staffRole&&participants.find(p=>p.identity===monitorPrefix+user.id);
    const self=hidden?monitor:visibleSelf;
    if(hidden&&!['state','leave','close','ban','temporary-ban','mute','revoke','remove','seat-lock'].includes(action))
      return reply(403,{error:'Bu işlem için görünmez modu kapat.'});
    if(action==='temporary-ban'){
      if(!staffRole||!moderation)return reply(403,{error:'Bu işlem yalnızca Yönetim ve ADMİN hesaplarına açık.'});
      if(!isConnectedPerson(self))return reply(409,{error:'Önce odaya bağlan.'});
      if(![2,24].includes(data.hours))return reply(400,{error:'Süre 2 veya 24 saat olmalı.'});
      if(typeof target!=='string'||target===String(user.id)||!participants.some(p=>isVisiblePerson(p)&&p.identity===target))
        return reply(404,{error:'Üye artık odada değil.'});
      try{
        const result=await moderation.banAccountById(user.id,target,data.hours);
        const identities=[target,monitorPrefix+target];
        for(const id of identities){
          state.seatGrantGrace.delete(id);state.invitations.delete(id);
          state.resumes.delete(id);state.seats.delete(id);
        }
        const connections=participants.filter(p=>identities.includes(p.identity)&&isConnectedPerson(p));
        const removed=await Promise.allSettled(connections.map(async p=>client.removeParticipant(room,p.identity)));
        if(onAccountBanned)void Promise.resolve().then(()=>onAccountBanned(target)).catch(()=>{});
        return reply(200,{ok:true,expiresAt:result.expiresAt,disconnected:removed.every(r=>r.status==='fulfilled')});
      }catch(error){
        if([400,403,404,409].includes(error.status))return reply(error.status,{error:error.message});
        throw error;
      }
    }
    if(action==='ban'){
      if(!admin)return reply(403,{error:'Bu işlem yalnızca Yönetim’e açık.'});
      if(!self)return reply(409,{error:'Önce odaya bağlan.'});
      if(typeof target!=='string'||!participants.some(p=>!isMonitor(p)&&p.identity===target)||target===user.id)
        return reply(404,{error:'Üye artık odada değil.'});
      const result=await db.query(`WITH banned AS (
        UPDATE users SET blocked=true WHERE id=$1 AND role='user' RETURNING id
      ), revoked AS (DELETE FROM sessions USING banned WHERE sessions.user_id=banned.id)
      SELECT id FROM banned`,[target]);
      if(!result.rowCount)return reply(403,{error:'Bu hesap banlanamaz.'});
      state.removed.add(target);
        state.invitations.delete(target);
      await client.removeParticipant(room,target).catch(()=>{});
      return reply(200,{ok:true});
    }
    if (!self) return reply(409, { error: 'Önce odaya bağlan.' });
    if (action === 'room-moderator') {
      if (permanent) return reply(403,{error:'Bu yetki kişisel odalarda kullanılabilir.'});
      const enabled = data.enabled;
      if (typeof target!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(target) ||
          target===hostId || typeof enabled!=='boolean')
        return reply(400,{error:'Geçerli bir oda üyesi seç.'});
      const member = participants.find(p=>p.identity===target);
      if (enabled && (!member || !await eligible(target)))
        return reply(404,{error:'Üye artık odada değil.'});
      const {rows:[updated]} = await db.query(`UPDATE voice_room_settings SET moderators =
        CASE WHEN $3 THEN CASE WHEN $2::uuid=ANY(moderators) THEN moderators ELSE array_append(moderators,$2::uuid) END
        ELSE array_remove(moderators,$2::uuid) END
        WHERE owner_id=$1 AND is_open AND (NOT $3 OR $2::uuid=ANY(moderators) OR cardinality(moderators)<5)
        RETURNING moderators`,[hostId,target,enabled]);
      if (!updated) return reply(409,{error:'Odada en fazla 5 yetkili olabilir.'});
      if (member) await setSeat(client,room,target,hasMic(member),enabled);
      return reply(200,{moderators:updated.moderators});
    }
    if (action === 'room-music') {
      if (!canPlayMedia || hidden) return reply(403,{error:'Oda müziği için yetkin yok.'});
      if (!isOwner) await setSeat(client,room,self.identity,hasMic(self),true);
      return reply(200,{ok:true});
    }
    if (action === 'room-follow') {
      if (typeof data.enabled!=='boolean' || isOwner) return reply(400,{error:'Takip seçimi geçersiz.'});
      await roomEvents.follow(room,user.id,data.enabled);
      return reply(200,{following:data.enabled});
    }
    if (action === 'room-push-key') {
      const key=await roomEvents.keys();
      return reply(200,{key:key.public_key});
    }
    if (action === 'room-push-subscribe') {
      if (!await roomEvents.subscribe(user.id,sessionHash(req),data.subscription))
        return reply(400,{error:'Bu tarayıcının bildirim aboneliği desteklenmiyor.'});
      return reply(200,{ok:true});
    }
    if (action === 'room-push-unsubscribe') {
      await roomEvents.unsubscribe(user.id,typeof data.endpoint==='string'?data.endpoint:'');
      return reply(200,{ok:true});
    }
    if (action === 'room-event') {
      if (!isOwner) return reply(403,{error:'Etkinliği yalnızca oda sahibi yönetebilir.'});
      if (data.title===null) {
        await roomEvents.stop(room);
        return reply(200,{event:null});
      }
      const title=typeof data.title==='string'?data.title.trim():'';
      if (!title || title.length>64) return reply(400,{error:'Etkinlik adı 1–64 karakter olmalı.'});
      const roomTitle=permanent?feedbackTitle:config.title||host?.name||'Sesli oda';
      if (!await roomEvents.start(room,title,roomTitle,user.id))
        return reply(409,{error:'Önce mevcut etkinliği bitir.'});
      return reply(200,{event:title});
    }
    if (action === 'youtube') {
      if (!canPlayMedia || hidden) return reply(403,{error:'YouTube videosunu oda sahibi veya yetkilileri yönetebilir.'});
      const videoId = data.videoId;
      if (videoId !== null && (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(videoId)))
        return reply(400,{error:'Geçerli bir YouTube video bağlantısı gir.'});
      state.youtube = videoId === null ? null : {videoId,startedAt:Date.now(),id:randomUUID()};
      return reply(200,{youtube:state.youtube,serverNow:Date.now()});
    }
    if (action === 'game') return playRoomGame(state, self, isOwner, participants, data, reply);
    reconcileSeats(state, participants, host);
    if(action==='video-reaction'){
      const {reactionId}=data;
      if(typeof reactionId!=='string'||!Object.hasOwn(videoReactions,reactionId))
        return reply(400,{error:'Geçersiz video tepkisi.'});
      if(!videoSeatOccupied(state,self,host))
        return reply(409,{error:'Video tepkisi için görünür bir mikrofon koltuğunda oturmalısın.'});
      const now=Date.now();
      if(now-(state.videoReactionTimes.get(self.identity)||0)<videoReactionDelay)
        return reply(429,{error:'Bir sonraki video tepkisi için biraz bekle.'});
      for(const [id,at] of state.videoReactionTimes)if(now-at>=videoReactionDelay)state.videoReactionTimes.delete(id);
      state.videoReactionTimes.set(self.identity,now);
      const event={type:'video-reaction',id:randomUUID(),member:self.identity,sid:self.sid,reactionId,at:now};
      state.videoReactions=recentVideoReactions(state,participants,host,now).slice(-31);
      state.videoReactions.push(event);
      // Return the authorized local echo promptly. The same ID can arrive
      // over LiveKit and the room state fallback, where clients deduplicate.
      void Promise.resolve().then(()=>client.sendData(room,Buffer.from(JSON.stringify(event)),
        DataPacket_Kind.RELIABLE,{topic:videoReactionTopic})).catch(()=>{});
      return reply(201,event);
    }
    let memberLevel = admin ? 180 : 0;
    let badge;
    try {
      const metadata=JSON.parse(self.metadata || '{}');
      if (!admin && Number.isInteger(metadata.level) && metadata.level >= 0) memberLevel=metadata.level;
      badge=metadata.badge;
    } catch {}
    const perks=['state','chat','reaction'].includes(action)
      ? voicePerks(memberLevel,await vipFor(user).catch(()=>0)) : null;
    if (action === 'state') {
      const initialView=voiceChatView(state,self,hidden);
      if (permanent && !hidden) {
        const welcome = welcomeMember(state,self.identity);
        if (welcome) addVoiceChat(state,welcome);
      }
      const existingLease=state.resumes.get(self.identity);
      const key=existingLease?.key || randomUUID();
      const until=Date.now()+resumeWindow;
      state.resumes.set(self.identity,{...existingLease,key,until,passwordHash:config.password_hash,
        chatView:existingLease?.chatJoin?existingLease.chatView:state.chatPeers.get(self.identity)});
      const [giftPoints,eventPreferences,customBackground]=await Promise.all([
        voiceSessionScores(room,participants.filter(isVisiblePerson)).catch(error=>{
          console.error('Oda hediye puanı:',error.code||error.name);
          return null;
        }),
        hidden?null:roomEvents.preferences(room,user.id),
        permanent?null:customBackgroundVersion(hostId).catch(()=>undefined)
      ]);
      const serverNow=Date.now(),start=rotateVoiceChat(state,serverNow);
      const chatView={...initialView,start,endsAt:start+voiceChatWindow,floor:Math.max(initialView.floor,start)};
      return reply(200, {
        resume:{key,until},
        giftPoints,customBackgroundVersion:customBackground,
        roomEvents:eventPreferences,
        roomModerator:moderator, staffRole, moderators:isOwner ? [...moderators] : [],
        youtube:state.youtube || null, serverNow,
        // Legacy room tabs may still render these fields; there is no approval queue.
        requested:false, requests:[],
        chat:publicVoiceChat(state,chatView),chatView:{key:chatView.key,start:chatView.start,endsAt:chatView.endsAt,floor:chatView.floor},
        videoReactions:recentVideoReactions(state,participants,host,Date.now()),
        roomId:permanent ? feedbackRoomId : roomPublicId('voice',config.public_id),
        appearance:permanent ? feedbackAppearance : appearance(config),
        perks,
        hostSeat: state.hostSeat, seatLimit: state.seatLimit,
        invited: state.invitations.get(self.identity)?.sid === self.sid,
        seats: Object.fromEntries(state.seats), lockedSeats: [...state.locked],
        locked: Boolean(config.password_hash), background: config.background, canManage,
      });
    }
    if (action === 'appearance') {
      const name = typeof title === 'string' ? title.trim() : '';
      if (name.length > 48 || !validPhoto(avatar,120_000) || !validPhoto(cover,450_000))
        return reply(400,{error:'Oda adı veya görsel geçersiz.'});
      await db.query(`INSERT INTO voice_room_settings(owner_id,title,avatar,cover,art_version)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id) DO UPDATE SET title=EXCLUDED.title,
        avatar=CASE WHEN $6 THEN EXCLUDED.avatar ELSE voice_room_settings.avatar END,
        cover=CASE WHEN $7 THEN EXCLUDED.cover ELSE voice_room_settings.cover END,
        art_version=EXCLUDED.art_version`,[user.id,name || null,avatar ?? null,cover ?? null,
        randomUUID(),avatar !== undefined,cover !== undefined]);
      return reply(200,{ok:true});
    }
    if (action === 'background') {
      if (!backgrounds.has(background)) return reply(400,{error:'Geçersiz arka plan.'});
      await db.query(`INSERT INTO voice_room_settings(owner_id,background) VALUES($1,$2)
        ON CONFLICT(owner_id) DO UPDATE SET background=EXCLUDED.background`, [user.id,background]);
      return reply(200,{ok:true});
    }
    if (action === 'password') {
      if (password !== null && (typeof password !== 'string' || password.length < 4 || password.length > 64))
        return reply(400,{error:'Şifre 4–64 karakter olmalı.'});
      const salt = randomBytes(16).toString('hex');
      const hash = password === null ? null : salt+':'+(await derive(password,salt,32)).toString('hex');
      await db.query(`INSERT INTO voice_room_settings(owner_id,password_hash) VALUES($1,$2)
        ON CONFLICT(owner_id) DO UPDATE SET password_hash=EXCLUDED.password_hash`, [user.id,hash]);
      return reply(200,{ok:true});
    }
    if (state.resizing && ['seat-limit', 'seat-lock', 'move', 'accept-invite', 'request'].includes(action)) {
      return reply(409,{error:'Koltuk sayısı güncelleniyor. Tekrar dene.'});
    }
    if (action === 'seat-limit') {
      const limit = data.seatLimit;
      if (!seatLimits.has(limit)) return reply(400,{error:'Geçersiz mikrofon koltuğu sayısı.'});
      if (limit === state.seatLimit) return reply(200,{seatLimit:limit});
      const speakers = participants.filter(p => p.identity !== hostId && !isMonitor(p) && hasMic(p));
      if (limit < state.seatLimit && (speakers.length >= limit || state.hostSeat > limit ||
          [...state.seats.values()].some(number => number > limit))) {
        return reply(409,{error:'Koltuk sayısını azaltmak için önce kapanacak koltukları boşalt.'});
      }
      state.resizing = true;
      try {
        await db.query(`INSERT INTO voice_room_settings(owner_id,seat_limit) VALUES($1,$2)
          ON CONFLICT(owner_id) DO UPDATE SET seat_limit=EXCLUDED.seat_limit`, [hostId,limit]);
        state.seatLimit = limit;
        for (const number of state.locked) if (number > limit) state.locked.delete(number);
      } finally {
        state.resizing = false;
      }
      return reply(200,{seatLimit:limit});
    }
    if (action === 'seat-lock') {
      if (!Number.isInteger(seat) || seat < 2 || seat > state.seatLimit || typeof locked !== 'boolean')
        return reply(400,{error:'Geçersiz koltuk.'});
      if (locked && (state.hostSeat === seat || [...state.seats.values()].includes(seat))) return reply(409,{error:'Önce koltuğu boşalt.'});
      if (locked) state.locked.add(seat);
      else state.locked.delete(seat);
      return reply(200,{ok:true});
    }
    if (action === 'invite') {
      const listener = participants.find(p => p.identity === target && p.identity !== host?.identity && !hasMic(p));
      if (!listener) return reply(409,{error:'Bu üye artık dinleyici değil.'});
      state.invitations.set(target,{sid:listener.sid,until:Date.now()+60_000});
      return reply(200,{ok:true});
    }
    if (action === 'decline-invite') {
      state.invitations.delete(self.identity);
      return reply(200,{ok:true});
    }
    // A legacy request from an already-open old client now sits directly too.
    if (action==='move' || action==='accept-invite' || action==='request') {
      const id=self.identity;
      if(!isVisiblePerson(self)||self.state!=null&&self.state!==ParticipantInfo_State.ACTIVE)
        return reply(409,{error:'Önce odaya bağlan.'});
      if(action==='accept-invite'&&state.invitations.get(id)?.sid!==self.sid)
        return reply(409,{error:'Mikrofon daveti artık geçerli değil.'});
      const number=action==='move'||(action==='request'&&seat!=null)
        ? seat
        : Array.from({length:state.seatLimit-1},(_,index)=>index+2)
          .find(n=>availableSeat(state,n,id,isOwner));
      if(state.pending.has(id)||!availableSeat(state,number,id,isOwner))
        return reply(409,{error:'Bu koltuk dolu, kilitli veya işlemde.'});
      if(isOwner){
        if(permanent&&number!==1)return reply(409,{error:'Yönetim’in sabit koltuğu 1 numaradır.'});
        state.hostSeat=number;
        return reply(200,{ok:true,seat:number});
      }
      const previousSeat=state.seats.get(id);
      state.seats.set(id,number);
      if(!hasMic(self)){
        state.pending.add(id);
        try{
          await setSeat(client,room,id,true,moderators.has(id));
          state.seatGrantGrace.set(id,Date.now()+5_000);
        }catch(error){
          if(previousSeat==null)state.seats.delete(id);
          else state.seats.set(id,previousSeat);
          throw error;
        }finally{state.pending.delete(id);}
      }
      state.invitations.delete(id);
      return reply(200,{ok:true,seat:number});
    }
    if (action === 'chat' || action === 'reaction') {
      const text = typeof message === 'string' ? message.trim() : '';
      if (!text || text.length > perks.chatLimit)
        return reply(400,{error:'Mesaj 1–'+perks.chatLimit+' karakter olmalı.'});
      const reaction = action === 'reaction';
      const selectedEffect = effect || 'normal';
      const recipient = reaction
        ? participants.find(p=>p.identity===(target || hostId) && (p.identity===hostId || (hasMic(p) && state.seats.has(p.identity))))
        : null;
      if (reaction && !recipient) return reply(409,{error:'Bu üye artık mikrofon koltuğunda değil.'});
      if (reaction && (!perks.reactions.includes(text) || !perks.effects.some(item=>item.key===selectedEffect)))
        return reply(403,{error:'Bu emoji veya efekt seviyende henüz açılmadı.'});
      const now = Date.now();
      const last = state.chatTimes.get(self.identity) || 0;
      if (now - last < 1200) return reply(429, { error: 'Tekrar yazmadan önce biraz bekle.' });
      state.chatTimes.set(self.identity, now);
      if (state.chatTimes.size > 250) {
        for (const [id, at] of state.chatTimes) if (now - at > 1200) state.chatTimes.delete(id);
      }
      const chatSession=voiceChatView(state,self,hidden,now);
      const roles=await rolesFor(user.id);
      const event = addVoiceChat(state,{ id: randomUUID(), member: self.identity, name: admin ? 'ARAS' : (self.name || 'Üye'), admin, staffRole, level:memberLevel, badge, roles, text, ...(reaction ? {reaction:true,effect:selectedEffect,target:recipient.identity,targetName:recipient.name || 'Üye'} : {}) });
      let supportReply;
      if (permanent && !hidden && !reaction) {
        const answer = supportAnswer(text);
        if (answer) {
          const spoken = /^@destek\b/i.test(text) && (data.spoken !== true || hasMic(self));
          supportReply=addVoiceChat(state,spoken?{...answer,spoken:true}:answer);
        }
      }
      const serverNow=Date.now(),start=rotateVoiceChat(state,serverNow);
      const chatView={key:chatSession.key,start,endsAt:start+voiceChatWindow,floor:Math.max(chatSession.floor,start)};
      return reply(201,{...event,...(supportReply?{supportReply}:{}),chatView,serverNow});
    }
    if (action === 'leave') {
      state.resumes.delete(self.identity);
      state.chatPeers.delete(self.identity);
      state.seats.delete(self.identity);
      state.seatGrantGrace.delete(self.identity);
      if (!permanent && !participants.some(participant=>participant.identity!==self.identity && isConnectedPerson(participant))) {
        const at=lifecycleClock();
        lastLeave.set(room,{sid:self.sid,at,until:at+explicitLeaveWindow});
      }
      return reply(200,{ok:true});
    }
    if (action === 'release' && !isOwner) {
      if(state.pending.has(self.identity))return reply(409,{error:'Koltuk işlemi sürüyor. Tekrar dene.'});
      await setSeat(client, room, self.identity, false, moderators.has(self.identity));
      state.seats.delete(self.identity);
      state.seatGrantGrace.delete(self.identity);
      return reply(200, { ok: true });
    }
    if (action === 'close') {
      const otherVisible=participants.filter(p=>p.identity!==String(user.id)&&isVisiblePerson(p));
      if (!admin && (moderation
        ? (await Promise.all(otherVisible.map(p=>moderation.getRole(p.identity)))).some(Boolean)
        : (await db.query("SELECT 1 FROM users WHERE role='admin' AND id=ANY($1::uuid[])", [otherVisible.map(p=>p.identity)])).rowCount))
        return reply(403,{error:'Bir yetkili odadayken odayı yalnızca Yönetim kapatabilir.'});
      await setRoomOpen(hostId,false);
      await roomEvents.stop(room);
      rooms.delete(room);
      if (participants.length) await client.deleteRoom(room);
      return reply(200, { ok: true });
    }

    if (!['mute', 'revoke', 'remove'].includes(action)) {
      return reply(400, { error: 'Geçersiz işlem.' });
    }
    const participant = participants.find(item => isVisiblePerson(item) && item.identity === target && (item.identity !== hostId || (!permanent && admin && action === 'remove')));
    if (!participant) return reply(404, { error: 'Üye artık odada değil.' });
    if (action === 'remove') {
      const role = moderation ? await moderation.getRole(target) :
        ((await db.query('SELECT role FROM users WHERE id=$1',[target])).rows[0]?.role==='admin'?'management':null);
      if (role === 'management' || role==='moderator')
        return reply(403,{error:'Bu yetkili odadan çıkarılamaz.'});
      if (participant.identity === hostId) {
        await setRoomOpen(hostId,false);
        await roomEvents.stop(room);
        rooms.delete(room);
        await client.deleteRoom(room);
        return reply(200,{ok:true});
      }
    }
    if (action === 'mute') {
      for (const track of participant.tracks || []) {
        if (track.source === TrackSource.MICROPHONE) await client.mutePublishedTrack(room, target, track.sid, true);
      }
    }
    if (action === 'revoke' || action === 'remove') {
      if (action === 'revoke') {
        if(state.pending.has(target))return reply(409,{error:'Koltuk işlemi sürüyor. Tekrar dene.'});
        await setSeat(client, room, target, false, moderators.has(target));
        state.seats.delete(target);
        state.seatGrantGrace.delete(target);
      }
      else {
        state.removed.add(target);
        try {
          await client.removeParticipant(room, target);
          state.resumes.delete(target);
          state.seats.delete(target);
          state.seatGrantGrace.delete(target);
        } catch (error) {
          state.removed.delete(target);
          throw error;
        }
      }
    }
    return reply(200, { ok: true });
  }

  return { handle, ensureSettings, reconcileEmptyRooms };
}

module.exports = { createVoiceRooms, feedbackRoom };
