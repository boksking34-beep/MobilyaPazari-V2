const {ParticipantInfo_State} = require('livekit-server-sdk');
const memberId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const feedbackRoomId = 'S-0';

function roomPublicId(kind, ownerId) {
  return ownerId == null ? null : (kind === 'voice' ? 'S-' : 'C-') + ownerId;
}

function createRoomPresence({db, service, ensureVoiceSettings, blocked}) {
  let snapshot;
  let expiresAt = 0;
  let loading;

  async function loadRooms() {
    const client = service();
    if (!client) return [];
    const rooms = (await client.listRooms()).map(({name}) => {
      const kind = name.startsWith('voice-') ? 'voice' : name.startsWith('seller-') ? 'live' : null;
      const owner = kind === 'voice' ? name.slice(6) : name.slice(7);
      return {name, kind, owner};
    }).filter(room => room.name === 'voice-feedback' || (room.kind && memberId.test(room.owner)));
    const active = [];
    for (let i = 0; i < rooms.length; i += 12) {
      const batch = await Promise.allSettled(rooms.slice(i,i+12).map(async room => {
        const participants = (await client.listParticipants(room.name))
          .filter(p => p.state === ParticipantInfo_State.ACTIVE);
        if (room.kind === 'live' && !participants.some(p => p.identity === 'host-'+room.owner)) return null;
        const members = new Map();
        for (const p of participants) {
          if (p.permission?.hidden || p.identity.startsWith('monitor-') || p.identity.startsWith('voice-monitor-')) continue;
          let id = p.identity;
          if (room.kind === 'live') {
            if (p.identity === 'host-'+room.owner) id = room.owner;
            else if (p.identity.startsWith('viewer-')) {
              try { id = JSON.parse(p.metadata || '{}').member; } catch { continue; }
            } else continue;
          }
          if (typeof id !== 'string' || !memberId.test(id)) continue;
          const joined = Number(p.joinedAtMs || 0) || Number(p.joinedAt || 0)*1000;
          members.set(id, Math.max(joined, members.get(id) || 0));
        }
        return {...room, members};
      }));
      for (const result of batch) if (result.status === 'fulfilled' && result.value) active.push(result.value);
    }
    return active;
  }

  function activeRooms() {
    if (Date.now() < expiresAt) return snapshot;
    if (!loading) loading = loadRooms().then(rooms => {
      snapshot = rooms;
      expiresAt = Date.now()+3000;
      return rooms;
    }).finally(() => { loading = null; });
    return loading;
  }

  async function find(viewer, target) {
    if (viewer !== target && await blocked(viewer,target)) return null;
    const {rowCount} = await db.query('SELECT 1 FROM users WHERE id=$1 AND NOT blocked',[target]);
    if (!rowCount) return null;
    const rooms = (await activeRooms()).filter(room => room.members.has(target))
      .sort((a,b) => b.members.get(target)-a.members.get(target));
    for (const room of rooms) {
      if (room.name === 'voice-feedback') {
        return {kind:'voice',id:feedbackRoomId,title:'Yönetim Feedback',name:room.name};
      }
      if (viewer !== room.owner && await blocked(viewer,room.owner)) continue;
      if (room.kind === 'voice') await ensureVoiceSettings();
      const voice = room.kind === 'voice';
      const {rows:[owner]} = await db.query(`
        SELECT u.public_id,
          CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS name
          ${voice ? ',s.title,s.password_hash IS NOT NULL AS locked,s.is_open' : ''}
        FROM users u ${voice ? 'LEFT JOIN voice_room_settings s ON s.owner_id=u.id' : ''}
        WHERE u.id=$1 AND NOT u.blocked`,[room.owner]);
      if (!owner || owner.locked || owner.is_open === false ||
          (voice && owner.is_open == null && !room.members.has(room.owner))) continue;
      return {kind:room.kind,id:roomPublicId(room.kind,owner.public_id),
        title:owner.title||owner.name,name:room.name};
    }
    return null;
  }

  return {find};
}

module.exports = {createRoomPresence, roomPublicId, feedbackRoomId, memberId};
