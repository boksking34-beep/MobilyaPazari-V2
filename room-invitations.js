'use strict';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function roomType(room){
  if(room==='voice-feedback'||(room.startsWith('voice-')&&uuid.test(room.slice(6))))return 'voice';
  if(room.startsWith('seller-')&&uuid.test(room.slice(7)))return 'live';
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
    const data=await body(req)||{};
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
    if(!type||typeof target!=='string'||!uuid.test(target)||target.toLowerCase()===user.id)
      return reply(400,{error:'Oda veya üye geçersiz.'});
    if(action==='dismiss'||action==='join'){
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
    if(action!=='send')return reply(400,{error:'Geçersiz davet işlemi.'});
    if(await memberSocial.friendship(user.id,target)!=='friends')
      return reply(403,{error:'Yalnızca arkadaşlarına oda daveti gönderebilirsin.'});
    const client=service();
    if(!client)return reply(503,{error:'Oda bağlantısı hazır değil.'});
    const participants=await client.listParticipants(room).catch(error=>{
      if(error.status===404||error.code==='not_found')return [];
      throw error;
    });
    const present=type==='voice'?participants.some(p=>p.identity===user.id):
      participants.some(p=>p.identity==='host-'+room.slice(7))&&participants.some(p=>{
        if(p.identity==='host-'+user.id)return true;
        if(!p.identity.startsWith('viewer-'))return false;
        try{return JSON.parse(p.metadata||'{}').member===user.id}catch{return false}
      });
    if(!present)return reply(409,{error:'Davet göndermek için odaya bağlı olmalısın.'});
    await db.query('DELETE FROM room_invitations WHERE expires_at<=now()');
    const result=await db.query(`INSERT INTO room_invitations(sender,recipient,room,expires_at)
      SELECT $1,u.id,$3,now()+interval '15 minutes' FROM users u WHERE u.id=$2 AND NOT u.blocked
      AND ${eligible('$1','$2')} ON CONFLICT DO NOTHING RETURNING room`,[user.id,target,room]);
    return reply(200,{sent:result.rowCount>0});
  };
}
module.exports={createRoomInvitations};
