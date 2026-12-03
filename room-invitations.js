'use strict';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function roomType(room){
  if(room==='voice-feedback'||(room.startsWith('voice-')&&uuid.test(room.slice(6))))return 'voice';
  if(room.startsWith('seller-')&&uuid.test(room.slice(7)))return 'live';
}

const maxTargets=20;
function normalizeTargets(value){
  if(!Array.isArray(value)||!value.length||value.length>maxTargets*5)return null;
  const normalized=new Set();
  for(const target of value){
    if(typeof target!=='string'||!uuid.test(target))return null;
    normalized.add(target.toLowerCase());
    if(normalized.size>maxTargets)return null;
  }
  return [...normalized];
}
function participantMember(p,type){
  if(typeof p?.identity!=='string'||(p.kind!=null&&p.kind!==0&&p.kind!=='STANDARD')||
    (p.state!=null&&p.state!==2&&p.state!=='ACTIVE')||p.permission?.hidden)return null;
  if(type==='voice')return uuid.test(p.identity)?p.identity.toLowerCase():null;
  if(p.identity.startsWith('host-')&&uuid.test(p.identity.slice(5)))return p.identity.slice(5).toLowerCase();
  if(!p.identity.startsWith('viewer-'))return null;
  try{
    const metadata=JSON.parse(p.metadata||'{}');
    return metadata?.invisible!==true&&typeof metadata?.member==='string'&&uuid.test(metadata.member)?
      metadata.member.toLowerCase():null;
  }catch{return null;}
}

function createRoomInvitations({db,account,body,service,memberSocial,origin}){
  let ready;
  return async function handle(req,reply){
    const user=await account(req);
    if(!user)return reply(401,{error:'Oda davetleri için giriş yap.'});
    if(req.method!=='GET'&&(req.method!=='POST'||req.headers.origin!==origin))
      return reply(403,{error:'Bu işleme izin verilmiyor.'});
    await memberSocial.init();
    await (ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS room_invitations (
        sender uuid REFERENCES users(id) ON DELETE CASCADE,
        recipient uuid REFERENCES users(id) ON DELETE CASCADE,
        room text NOT NULL,
        expires_at timestamptz NOT NULL,
        seen_at timestamptz,
        PRIMARY KEY(recipient,sender,room)
      );
      ALTER TABLE room_invitations ADD COLUMN IF NOT EXISTS seen_at timestamptz;
      CREATE INDEX IF NOT EXISTS room_invitations_expiry_idx ON room_invitations(expires_at)
    `).catch(error=>{ready=null;throw error}));
    const eligible=(a,b)=>`${memberSocial.friendsOnly(a,b)} AND NOT EXISTS(
      SELECT 1 FROM member_blocks b WHERE (b.actor=${a} AND b.target=${b}) OR (b.actor=${b} AND b.target=${a})
    )`;
    if(req.method==='GET'){
      const {rows}=await db.query(`SELECT i.sender,i.room,i.expires_at,i.expires_at::text AS invite_version,i.seen_at IS NULL AS unread,
        CASE WHEN u.role='admin' THEN 'ARAS' ELSE COALESCE(u.username,'uye'||u.public_id::text) END AS sender_name
        FROM room_invitations i JOIN users u ON u.id=i.sender
        WHERE i.recipient=$1 AND i.expires_at>now() AND NOT u.blocked
        AND ${eligible('$1','i.sender')} ORDER BY i.expires_at DESC LIMIT 50`,[user.id]);
      return reply(200,rows);
    }
    let data;
    try{data=await body(req,16000)||{};}
    catch{return reply(400,{error:'Geçersiz davet bilgisi.'});}
    const {action,target,room}=data;
    if(action==='seen'){
      const invites=data.invites;
      if(!Array.isArray(invites)||invites.length>50||invites.some(item=>
        !item||typeof item.sender!=='string'||!uuid.test(item.sender)||typeof item.room!=='string'||!roomType(item.room)||
        typeof item.invite_version!=='string'||item.invite_version.length>55))
        return reply(400,{error:'Geçersiz davet bilgisi.'});
      if(invites.length)await db.query(`UPDATE room_invitations i SET seen_at=now()
        FROM jsonb_to_recordset($2::jsonb) AS shown(sender uuid,room text,invite_version text)
        WHERE i.recipient=$1 AND i.sender=shown.sender AND i.room=shown.room
        AND i.expires_at::text=shown.invite_version AND i.expires_at>now() AND i.seen_at IS NULL
        AND ${eligible('$1','i.sender')}`,[user.id,JSON.stringify(invites)]);
      return reply(200,{ok:true});
    }
    const type=typeof room==='string'&&roomType(room);
    const sender=user.id.toLowerCase();
    if(!type)return reply(400,{error:'Oda veya üye geçersiz.'});
    if(action==='dismiss'||action==='join'){
      if(typeof target!=='string'||!uuid.test(target)||target.toLowerCase()===sender)
        return reply(400,{error:'Oda veya üye geçersiz.'});
      const version=typeof data.invite_version==='string'?data.invite_version:null;
      if(version&&version.length>55)return reply(400,{error:'Geçersiz davet bilgisi.'});
      if(action==='dismiss'){
        await db.query(`DELETE FROM room_invitations
          WHERE recipient=$1 AND sender=$2 AND room=$3 AND ($4::text IS NULL OR expires_at::text=$4)`,
          [user.id,target,room,version]);
        return reply(200,{ok:true});
      }
      const joined=await db.query(`DELETE FROM room_invitations i
        WHERE i.recipient=$1 AND i.sender=$2 AND i.room=$3 AND i.expires_at>now()
          AND ($4::text IS NULL OR i.expires_at::text=$4)
          AND EXISTS(SELECT 1 FROM users u WHERE u.id=i.sender AND NOT u.blocked)
          AND ${eligible('$1','i.sender')} RETURNING i.room`,[user.id,target,room,version]);
      return joined.rowCount?reply(200,{ok:true}):reply(409,{error:'Davet artık geçerli değil.'});
    }
    const batch=action==='send-batch';
    if(action!=='send'&&!batch)return reply(400,{error:'Geçersiz davet işlemi.'});
    const targets=normalizeTargets(batch?data.targets:[target]);
    if(!targets||(!batch&&targets[0]===sender))return reply(400,{
      error:batch?'En fazla 20 farklı geçerli üye seçebilirsin.':'Oda veya üye geçersiz.'
    });
    if(!batch&&await memberSocial.friendship(sender,targets[0])!=='friends')
      return reply(403,{error:'Yalnızca arkadaşlarına oda daveti gönderebilirsin.'});
    const client=service();
    if(!client)return reply(503,{error:'Oda bağlantısı hazır değil.'});
    const participants=await client.listParticipants(room).catch(error=>{
      if(error.status===404||error.code==='not_found')return [];
      throw error;
    });
    const visible=participants.map(p=>({identity:p?.identity,member:participantMember(p,type)})).filter(p=>p.member);
    const inRoom=new Set(visible.map(p=>p.member));
    const hasHost=type==='voice'||visible.some(p=>p.identity==='host-'+room.slice(7));
    if(!hasHost||!inRoom.has(sender))
      return reply(409,{error:'Davet göndermek için odaya bağlı olmalısın.'});

    // Bound expiry cleanup so large historical tables do not make one invitation expensive.
    await db.query(`DELETE FROM room_invitations
      WHERE expires_at<=statement_timestamp() AND (recipient,sender,room) IN (SELECT recipient,sender,room FROM room_invitations
        WHERE expires_at<=statement_timestamp() ORDER BY expires_at LIMIT 250)`);
    // Resolve eligibility at insert time; an inaccessible account must not reveal presence.
    // Old rows may be refreshed after expiry, but active rows retain their unread state.
    const {rows}=await db.query(`
      WITH eligible AS (
        SELECT u.id FROM users u
        WHERE u.id=ANY($2::uuid[]) AND u.id<>$1::uuid AND NOT u.blocked
          AND NOT EXISTS (SELECT 1 FROM delegated_account_bans ban
            WHERE ban.target_id=u.id AND ban.expires_at>statement_timestamp() AND u.role<>'admin')
          AND ${eligible('$1','u.id')}
      ), sent AS (
        INSERT INTO room_invitations(sender,recipient,room,expires_at)
        SELECT $1::uuid,e.id,$3,statement_timestamp()+interval '15 minutes' FROM eligible e
        WHERE NOT(e.id=ANY($4::uuid[])) ORDER BY e.id
        ON CONFLICT(recipient,sender,room) DO UPDATE
          SET expires_at=EXCLUDED.expires_at,seen_at=NULL
          WHERE room_invitations.expires_at<=statement_timestamp()
        RETURNING recipient
      )
      SELECT e.id::text AS target,CASE WHEN e.id=ANY($4::uuid[]) THEN 'in_room'
        WHEN s.recipient IS NULL THEN 'already_invited' ELSE 'sent' END AS status
      FROM eligible e LEFT JOIN sent s ON s.recipient=e.id`,
      [sender,targets,room,targets.filter(id=>inRoom.has(id))]);
    const resultsById=new Map(rows.map(row=>[row.target,row.status]));
    const results=targets.map(target=>({target,status:resultsById.get(target)||'ineligible'}));
    return reply(200,batch?{results}:{sent:results[0].status==='sent'});
  };
}
module.exports={createRoomInvitations};
