'use strict';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const voiceRoom=/^voice-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const liveRoom=/^seller-[a-zA-Z0-9-]{1,80}$/;
const validRoom=(kind,room)=>typeof room==='string' &&
  (kind==='voice' ? (room==='voice-feedback'||voiceRoom.test(room)) : kind==='live' && liveRoom.test(room));
const validId=id=>typeof id==='string' && uuid.test(id);

function publicNumber(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value)) return null;
  if(typeof value!=='string'&&typeof value!=='number') return null;
  const id=String(value).trim();
  return /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id)<=9223372036854775807n ? id : null;
}
class ModerationError extends Error{
  constructor(status,message){super(message);this.status=status;}
}
const denied=()=>new ModerationError(403,'Bu işlem için yetkin yok.');
const invalid=()=>new ModerationError(400,'Geçersiz moderasyon isteği.');

const schema=`
  CREATE TABLE IF NOT EXISTS delegated_room_moderators (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
    granted_at timestamptz NOT NULL DEFAULT statement_timestamp()
  );
  CREATE TABLE IF NOT EXISTS delegated_room_bans (
    room_kind text NOT NULL CHECK (room_kind IN ('voice','live')),
    room_id text NOT NULL,
    target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (room_kind,room_id,target_id)
  );
  CREATE TABLE IF NOT EXISTS delegated_account_bans (
    target_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    issued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS delegated_moderation_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
    target_id uuid REFERENCES users(id) ON DELETE SET NULL,
    actor_public_id bigint NOT NULL,
    target_public_id bigint NOT NULL,
    action text NOT NULL CHECK (action IN ('grant','revoke','room_ban','account_ban')),
    room_kind text CHECK (room_kind IN ('voice','live')),
    room_id text,
    duration_hours smallint CHECK (duration_hours IN (2,24)),
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CHECK ((action='room_ban') = (room_kind IS NOT NULL AND room_id IS NOT NULL)),
    CHECK ((action IN ('room_ban','account_ban')) = (duration_hours IS NOT NULL AND expires_at IS NOT NULL))
  );
`;

function createDelegatedModeration({db}){
  let ready;
  function prepare(){
    return ready ||= db.query(schema).catch(error=>{ready=null;throw error;});
  }

  async function tx(fn){
    await prepare();
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const result=await fn(c);
      await c.query('COMMIT');
      return result;
    }catch(error){
      try{await c.query('ROLLBACK');}catch{}
      throw error;
    }finally{c.release();}
  }

  // Shared lock order for all writes: role changes and bans on overlapping
  // members are serialized, then permissions are re-read under those locks.
  async function lock(c,ids){
    await c.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',[ids]);
  }
  async function members(c,ids){
    const {rows}=await c.query(`
      SELECT u.id,u.public_id::text AS public_id,u.username,u.role,u.blocked,
             (m.user_id IS NOT NULL) AS delegated,(b.target_id IS NOT NULL) AS suspended
      FROM users u LEFT JOIN delegated_room_moderators m ON m.user_id=u.id
      LEFT JOIN delegated_account_bans b ON b.target_id=u.id AND b.expires_at>statement_timestamp()
      WHERE u.id=ANY($1::uuid[])
    `,[ids]);
    return new Map(rows.map(row=>[row.id,row]));
  }
  const roleOf=user=>!user||user.blocked ? null : user.role==='admin' ? 'management' : user.suspended ? null : user.delegated ? 'moderator' : null;
  const publicView=(user,active)=>({publicId:user.public_id,username:user.username||'uye'+user.public_id,active});

  async function getRole(id){
    if(!validId(id)) return null;
    await prepare();
    return roleOf((await members(db,[id])).get(id.toLowerCase()));
  }

  async function getRoles(ids){
    if(!Array.isArray(ids)) return {};
    const valid=[...new Set(ids.filter(validId).map(id=>id.toLowerCase()))];
    if(!valid.length) return {};
    await prepare();
    const result={};
    for(const [id,user] of await members(db,valid)){
      const role=roleOf(user);
      if(role) result[id]=role;
    }
    return result;
  }

  async function setModerator(actorId,targetPublicId,active){
    const targetNumber=publicNumber(targetPublicId);
    if(!validId(actorId)||!targetNumber||typeof active!=='boolean') throw invalid();
    actorId=actorId.toLowerCase();
    return tx(async c=>{
      const {rows:[lookup]}=await c.query('SELECT id FROM users WHERE public_id=$1::bigint',[targetNumber]);
      const targetId=lookup?.id;
      await lock(c,targetId?[actorId,targetId]:[actorId]);
      const byId=await members(c,targetId?[actorId,targetId]:[actorId]);
      const actor=byId.get(actorId), target=byId.get(targetId);
      if(roleOf(actor)!=='management') throw denied();
      // A blocked moderator can still be revoked, but never be appointed or listed.
      if(!target||target.public_id!==targetNumber||target.role==='admin'||(target.blocked&&active))
        throw new ModerationError(404,'Uygun bir üye bulunamadı.');
      const change=active
        ? await c.query('INSERT INTO delegated_room_moderators(user_id,granted_by) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING user_id',[targetId,actorId])
        : await c.query('DELETE FROM delegated_room_moderators WHERE user_id=$1 RETURNING user_id',[targetId]);
      if(change.rows.length){
        await c.query(`
          INSERT INTO delegated_moderation_audit(actor_id,target_id,actor_public_id,target_public_id,action)
          VALUES($1,$2,$3,$4,$5)
        `,[actorId,targetId,actor.public_id,target.public_id,active?'grant':'revoke']);
      }
      return {targetId,...publicView(target,active)};
    });
  }

  async function listModerators(actorId){
    if(!validId(actorId)) throw denied();
    await prepare();
    const {rows:[result]}=await db.query(`
      SELECT COALESCE((
        SELECT json_agg(json_build_object('publicId',u.public_id::text,
               'username',COALESCE(u.username,'uye'||u.public_id::text),'active',true)
               ORDER BY m.granted_at DESC,u.public_id)
        FROM delegated_room_moderators m JOIN users u ON u.id=m.user_id
        WHERE NOT u.blocked AND u.role<>'admin'
      ),'[]'::json) AS items
      FROM users actor WHERE actor.id=$1 AND actor.role='admin' AND NOT actor.blocked
    `,[actorId]);
    if(!result) throw denied();
    return result.items;
  }

  async function applyBan(c,actorId,targetId,hours,roomKind=null,roomId=null,expectedPublicId=null){
    await lock(c,targetId?[actorId,targetId]:[actorId]);
    const byId=await members(c,targetId?[actorId,targetId]:[actorId]);
    const actor=byId.get(actorId),target=byId.get(targetId);
    const role=roleOf(actor);
    if(!role || actorId===targetId || target?.role==='admin' || (role==='moderator' && target?.delegated)) throw denied();
    if(!target || target.blocked || (expectedPublicId && target.public_id!==expectedPublicId))
      throw new ModerationError(404,'Uygun bir üye bulunamadı.');
    if(role==='moderator'){
      const current=roomKind
        ? await c.query(`
          SELECT 1 FROM delegated_room_bans WHERE room_kind=$1 AND room_id=$2 AND target_id=$3
            AND expires_at>statement_timestamp()
        `,[roomKind,roomId,targetId])
        : await c.query(`
          SELECT 1 FROM delegated_account_bans WHERE target_id=$1 AND expires_at>statement_timestamp()
        `,[targetId]);
      if(current.rows.length) throw new ModerationError(409,'Bu üyenin uzaklaştırması zaten etkin.');
    }
    const {rows:[record]}=roomKind
      ? await c.query(`
        INSERT INTO delegated_room_bans(room_kind,room_id,target_id,expires_at)
        VALUES($1,$2,$3,statement_timestamp()+($4::integer*INTERVAL '1 hour'))
        ON CONFLICT(room_kind,room_id,target_id) DO UPDATE SET expires_at=EXCLUDED.expires_at
        RETURNING expires_at,statement_timestamp() AS applied_at
      `,[roomKind,roomId,targetId,hours])
      : await c.query(`
        INSERT INTO delegated_account_bans(target_id,expires_at)
        VALUES($1,statement_timestamp()+($2::integer*INTERVAL '1 hour'))
        ON CONFLICT(target_id) DO UPDATE SET expires_at=EXCLUDED.expires_at,issued_at=EXCLUDED.issued_at
        RETURNING expires_at,statement_timestamp() AS applied_at
      `,[targetId,hours]);
    await c.query(`
      INSERT INTO delegated_moderation_audit
      (actor_id,target_id,actor_public_id,target_public_id,action,room_kind,room_id,duration_hours,expires_at,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    `,[actorId,targetId,actor.public_id,target.public_id,roomKind?'room_ban':'account_ban',roomKind,roomId,hours,record.expires_at,record.applied_at]);
    const result={expiresAt:new Date(record.expires_at).toISOString()};
    return roomKind?result:{
      targetId,publicId:target.public_id,username:target.username||'uye'+target.public_id,...result
    };
  }

  async function ban(actorId,roomKind,roomId,targetId,hours){
    if(!validRoom(roomKind,roomId)||!validId(actorId)||!validId(targetId)||![2,24].includes(hours)) throw invalid();
    // Do not change case of room keys: LiveKit names are case-sensitive.
    return tx(c=>applyBan(c,actorId.toLowerCase(),targetId.toLowerCase(),hours,roomKind,roomId));
  }

  async function banAccount(actorId,targetPublicId,hours){
    const id=publicNumber(targetPublicId);
    if(!validId(actorId)||!id||![2,24].includes(hours)) throw invalid();
    return tx(async c=>{
      const {rows:[target]}=await c.query('SELECT id FROM users WHERE public_id=$1::bigint',[id]);
      return applyBan(c,actorId.toLowerCase(),target?.id,hours,null,null,id);
    });
  }

  async function banAccountById(actorId,targetId,hours){
    if(!validId(actorId)||!validId(targetId)||![2,24].includes(hours)) throw invalid();
    return tx(c=>applyBan(c,actorId.toLowerCase(),targetId.toLowerCase(),hours));
  }

  async function listAccountBannedIds(recent){
    const seconds=typeof recent==='object' && recent!==null?recent.recentSeconds:recent;
    const window=Number.isSafeInteger(seconds)&&seconds>0&&seconds<=86400?seconds:null;
    await prepare();
    const {rows}=await db.query(`
      SELECT b.target_id FROM delegated_account_bans b JOIN users u ON u.id=b.target_id
      WHERE b.expires_at>statement_timestamp() AND u.role<>'admin'
        AND ($1::integer IS NULL OR b.issued_at>=statement_timestamp()-($1::integer*INTERVAL '1 second'))
    `,[window]);
    return rows.map(row=>row.target_id);
  }

  async function isAccountBanned(userId){
    if(!validId(userId)) return null;
    await prepare();
    const {rows:[record]}=await db.query(`
      SELECT b.expires_at FROM delegated_account_bans b JOIN users u ON u.id=b.target_id
      WHERE b.target_id=$1 AND b.expires_at>statement_timestamp() AND u.role<>'admin'
    `,[userId]);
    return record?new Date(record.expires_at).toISOString():null;
  }

  async function isBanned(roomKind,roomId,userId){
    if(!validRoom(roomKind,roomId)||!validId(userId)) return null;
    await prepare();
    const {rows:[record]}=await db.query(`
      SELECT b.expires_at FROM delegated_room_bans b JOIN users u ON u.id=b.target_id
      WHERE b.room_kind=$1 AND b.room_id=$2 AND b.target_id=$3
        AND b.expires_at>statement_timestamp() AND u.role<>'admin' AND NOT u.blocked
    `,[roomKind,roomId,userId]);
    return record?new Date(record.expires_at).toISOString():null;
  }

  return {getRole,getRoles,setModerator,listModerators,ban,isBanned,banAccount,banAccountById,isAccountBanned,listAccountBannedIds};
}
module.exports={createDelegatedModeration};
