'use strict';

const entryGrantTiers=Object.freeze(['spotlight','gold','aurora','eclipse','management']);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function publicIdText(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))return null;
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const text=String(value).trim();
  return /^[1-9][0-9]{0,18}$/.test(text)&&BigInt(text)<=9223372036854775807n?text:null;
}

function roomEntryGrants(db){
  let ready;
  function init(){
    return ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS room_entry_grants (
        member_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
        tier text NOT NULL CHECK (tier IN ('spotlight','gold','aurora','eclipse','management')),
        granted_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        CHECK (expires_at = granted_at + INTERVAL '72 hours')
      )
    `).catch(error=>{ready=null;throw error;});
  }

  async function getActive(memberUuid){
    if(typeof memberUuid!=='string'||!uuid.test(memberUuid))return null;
    await init();
    const {rows}=await db.query(`
      SELECT g.tier,g.expires_at
      FROM room_entry_grants g JOIN users u ON u.id=g.member_id
      WHERE g.member_id=$1 AND g.expires_at>CURRENT_TIMESTAMP
        AND u.role<>'admin' AND NOT u.blocked
    `,[memberUuid]);
    const grant=rows[0];
    return grant?{tier:grant.tier,expiresAt:new Date(grant.expires_at).toISOString()}:null;
  }

  async function get(memberUuid){
    return (await getActive(memberUuid))?.tier??null;
  }

  async function give(actorAdminUuid,targetPublicId,tier){
    const id=publicIdText(targetPublicId);
    if(typeof actorAdminUuid!=='string'||!uuid.test(actorAdminUuid)||!id||!entryGrantTiers.includes(tier))
      throw new TypeError('Üye ID veya giriş efekti geçersiz.');
    await init();
    const {rows}=await db.query(`
      WITH awarded AS (
        INSERT INTO room_entry_grants (member_id,granted_by,tier,granted_at,expires_at)
        SELECT member.id,actor.id,$3,statement_timestamp(),
               statement_timestamp()+INTERVAL '72 hours'
        FROM users actor CROSS JOIN users member
        WHERE actor.id=$1 AND actor.role='admin' AND NOT actor.blocked
          AND member.public_id=$2::bigint AND member.role<>'admin' AND NOT member.blocked
        ON CONFLICT (member_id) DO UPDATE
          SET granted_by=EXCLUDED.granted_by, tier=EXCLUDED.tier,
              granted_at=EXCLUDED.granted_at, expires_at=EXCLUDED.expires_at
          WHERE room_entry_grants.granted_at<=EXCLUDED.granted_at
        RETURNING member_id,tier,expires_at
      )
      SELECT member.public_id::text AS public_id, awarded.tier, awarded.expires_at
      FROM awarded JOIN users member ON member.id=awarded.member_id
    `,[actorAdminUuid,id,tier]);
    const grant=rows[0];
    return grant?{publicId:grant.public_id,tier:grant.tier,expiresAt:new Date(grant.expires_at).toISOString()}:null;
  }

  return {get,getActive,give};
}

module.exports={roomEntryGrants,entryGrantTiers};
