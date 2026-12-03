'use strict';

const crypto = require('node:crypto');

const SESSION_SECONDS = 365 * 24 * 60 * 60;
const ADMIN_SESSION_SECONDS = 7 * 24 * 60 * 60;
const AVATAR_MAX_TEXT = 2_000_000;
const SESSION_SQL = "INTERVAL '8760 hours'";
const RENEW_SQL = "INTERVAL '8592 hours'"; // 358 days: refresh after a week of activity.
const SESSION_COOKIE_PATTERN = /(?:^|;\s*)mp_session=([a-f0-9]{64})(?:;|$)/;
const PNG_MAGIC = Buffer.from('89504e470d0a1a0a','hex');
const PNG_END = Buffer.from('0000000049454e44ae426082','hex');
// PostgreSQL's default collation is deployment-dependent. Apply Turkish
// upper/lower pairs explicitly so signup collisions match these names too.
const usernameKey = expression => `lower(translate(${expression},'ÇĞIİÖŞÜ','çğıiöşü'))`;

function sessionToken(req) {
  return (req.headers.cookie || '').match(SESSION_COOKIE_PATTERN)?.[1] ?? null;
}

function sessionCookie(token, { admin=false }={}) {
  return `mp_session=${token || ''}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? (admin ? ADMIN_SESSION_SECONDS : SESSION_SECONDS) : 0}`;
}

function validateSignupUsername(value) {
  if (typeof value !== 'string') return null;
  const username = value.normalize('NFC').trim().replace(/ {2,}/g, ' ');
  const normalized = username.toLocaleLowerCase('tr-TR');
  if (!/^[\p{L}\p{N}_ .-]{3,40}$/u.test(username) || !/\p{L}/u.test(username) ||
      /^uye[0-9]+$/iu.test(username) || normalized === 'aras' || normalized === 'yönetim' ||
      username.toLowerCase() === 'yönetim') return null;
  return username;
}

function validateSignupAvatar(value) {
  if (typeof value !== 'string' || value.length > AVATAR_MAX_TEXT) return null;
  const match = /^data:(image\/(jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[3].length % 4 !== 0) return null;
  const bytes = Buffer.from(match[3], 'base64');
  if (bytes.length < 20 || bytes.toString('base64') !== match[3]) return null;
  if (match[2] === 'jpeg' && !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
      bytes[bytes.length-2] === 0xff && bytes[bytes.length-1] === 0xd9)) return null;
  if (match[2] === 'png' && !(bytes.length >= 45 && bytes.subarray(0,8).equals(PNG_MAGIC) &&
      bytes.readUInt32BE(8) === 13 && bytes.toString('ascii',12,16) === 'IHDR' &&
      bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0 &&
      bytes.subarray(-12).equals(PNG_END))) return null;
  if (match[2] === 'webp' && !(bytes.toString('ascii',0,4) === 'RIFF' &&
      bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString('ascii',8,12) === 'WEBP' &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii',12,16)) &&
      bytes.readUInt32LE(16) + 20 <= bytes.length)) return null;
  return value;
}

function hashSession(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function issueSession(db, userId, { admin=false }={}) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.query(`INSERT INTO sessions(token_hash,user_id,expires_at)
    VALUES($1,$2,CURRENT_TIMESTAMP+${admin ? "INTERVAL '168 hours'" : SESSION_SQL})`, [hashSession(token),userId]);
  return token;
}

async function lookupSession(db, token, { renew=false }={}) {
  if (!token) return {user:null,renewed:false};
  const tokenHash = hashSession(token);
  const {rows:[found]} = await db.query(`
    SELECT u.id,u.email,u.role,u.username,s.expires_at<=CURRENT_TIMESTAMP+${RENEW_SQL} AS renew_due
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=$1 AND s.expires_at>CURRENT_TIMESTAMP AND NOT u.blocked`, [tokenHash]);
  if (!found) return {user:null,renewed:false};
  const {renew_due,...user} = found;
  if (!renew || !renew_due || user.role!=='user') return {user,renewed:false};
  const r = await db.query(`
    UPDATE sessions s SET expires_at=CURRENT_TIMESTAMP+${SESSION_SQL}
    FROM users u WHERE s.token_hash=$1 AND u.id=s.user_id AND NOT u.blocked AND u.role='user'
      AND s.expires_at>CURRENT_TIMESTAMP AND s.expires_at<=CURRENT_TIMESTAMP+${RENEW_SQL}
    RETURNING s.user_id`, [tokenHash]);
  return {user,renewed:r.rowCount>0};
}

async function registerMember(db, { email, passwordHash, username, avatar }) {
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    // Serialize signups for the same case-insensitive name even when an older
    // deployment only has a case-sensitive database constraint.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext('partygo-signup:'||${usernameKey('$1::text')}))`,[username]);
    const name = await c.query(`SELECT 1 FROM users WHERE ${usernameKey('username')}=${usernameKey('$1::text')} LIMIT 1`,[username]);
    if (name.rowCount) {
      await c.query('ROLLBACK');
      return {error:'username'};
    }
    const {rows:[user]} = await c.query(`
      INSERT INTO users(email,password_hash,username) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING id,email,role,username`,[email,passwordHash,username]);
    if (!user) {
      await c.query('ROLLBACK');
      return {error:'conflict'};
    }
    await c.query(`
      INSERT INTO member_profiles(user_id,shop_name,bio,city,avatar,cover,theme)
      VALUES($1,$2,'','',$3,'','#176b4b')`,[user.id,username,avatar]);
    const token = await issueSession(c,user.id);
    await c.query('COMMIT');
    return {user,token};
  } catch (error) {
    await c.query('ROLLBACK').catch(()=>{});
    throw error;
  } finally {
    c.release();
  }
}

module.exports = { SESSION_SECONDS, sessionToken, sessionCookie, validateSignupUsername,
  validateSignupAvatar, lookupSession, issueSession, registerMember };
