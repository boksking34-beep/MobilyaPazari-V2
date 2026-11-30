'use strict';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const membership = `SELECT g.id,g.name,g.owner_id FROM broadcaster_guilds g
  WHERE g.owner_id=$1 OR EXISTS (
    SELECT 1 FROM broadcaster_guild_members m WHERE m.guild_id=g.id AND m.user_id=$1
  )`;

function createAgencyFamily({db, account, initialize, origin}) {
  let ready;
  async function init() {
    await initialize();
    return ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS agency_family_messages (
        id bigserial PRIMARY KEY,
        guild_id uuid NOT NULL REFERENCES broadcaster_guilds(id) ON DELETE CASCADE,
        sender uuid REFERENCES users(id) ON DELETE SET NULL,
        message text NOT NULL,
        photo bytea,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS agency_family_thread_idx ON agency_family_messages(guild_id,id DESC);
      CREATE INDEX IF NOT EXISTS agency_family_sender_idx ON agency_family_messages(sender,created_at DESC)
    `).catch(error => { ready = null; throw error; });
  }

  return async function handle(req, res, url, reply) {
    const read = req.method === 'GET';
    if (!read && (req.method !== 'POST' || req.headers.origin !== origin)) {
      return reply(403, {error:'Geçersiz kaynak.'});
    }
    const user = await account(req);
    if (!user) return reply(401, {error:'Aile grubunu açmak için giriş yap.'});
    await init();
    const params = new URL(req.url, 'http://localhost').searchParams;

    if (read && url === '/agency-family/thread') {
      const group = params.get('group');
      if (group && !uuid.test(group)) return reply(400, {error:'Geçersiz aile grubu.'});
      const {rows:[thread]} = await db.query(`WITH access AS (
        SELECT * FROM (${membership}) g WHERE ($2::uuid IS NULL OR id=$2)
        ORDER BY (owner_id=$1) DESC,id LIMIT 1
      )
      SELECT a.id,a.name,a.owner_id=$1 AS owner,
        COALESCE((SELECT json_agg(recent ORDER BY recent.id::bigint) FROM (
          SELECT m.id::text, m.message,m.photo IS NOT NULL AS photo,m.created_at,
            COALESCE(u.username,'uye'||u.public_id::text,'Eski üye') AS sender,
            COALESCE(m.sender=a.owner_id,false) AS owner
          FROM agency_family_messages m LEFT JOIN users u ON u.id=m.sender
          WHERE m.guild_id=a.id ORDER BY m.id DESC LIMIT 50
        ) recent),'[]'::json) AS messages
      FROM access a`, [user.id,group]);
      return thread ? reply(200,thread) : reply(403,{error:'Bu aile grubuna yalnızca ajans üyeleri erişebilir.'});
    }

    if (read && url === '/agency-family/photo') {
      const id = params.get('id');
      if (!/^[0-9]{1,18}$/.test(id || '')) return reply(404,{error:'Fotoğraf bulunamadı.'});
      const {rows:[image]} = await db.query(`SELECT m.photo FROM agency_family_messages m
        JOIN (${membership}) a ON a.id=m.guild_id WHERE m.id=$2 AND m.photo IS NOT NULL`,[user.id,id]);
      if (!image) return reply(404,{error:'Fotoğraf bulunamadı.'});
      res.writeHead(200, {'Content-Type':'image/jpeg','Cache-Control':'private, no-store'});
      return res.end(image.photo);
    }

    if (read || !['/agency-family/send','/agency-family/delete'].includes(url)) {
      return reply(404,{error:'İşlem bulunamadı.'});
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 700000) return reply(413,{error:'Fotoğraf çok büyük.'});
      chunks.push(chunk);
    }
    let data;
    try { data = JSON.parse(Buffer.concat(chunks)); }
    catch { return reply(400,{error:'Mesaj okunamadı.'}); }
    if (!uuid.test(data?.group || '')) return reply(400,{error:'Geçersiz aile grubu.'});

    if (url === '/agency-family/delete') {
      if (!/^[0-9]{1,18}$/.test(data.id || '')) return reply(400,{error:'Geçersiz mesaj.'});
      const result = await db.query(`DELETE FROM agency_family_messages m USING broadcaster_guilds g
        WHERE g.owner_id=$1 AND g.id=$2 AND m.guild_id=g.id AND m.id=$3`,[user.id,data.group,data.id]);
      return result.rowCount ? reply(200,{ok:true}) : reply(403,{error:'Mesajı ajans sahibi silebilir.'});
    }

    const message = typeof data.message === 'string' ? data.message.trim() : '';
    let photo = null;
    if (data.photo != null) {
      if (typeof data.photo !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(data.photo)) {
        return reply(400,{error:'Geçersiz fotoğraf.'});
      }
      photo = Buffer.from(data.photo,'base64');
      if (photo.length < 4 || photo.length > 500000 || photo[0] !== 255 || photo[1] !== 216
          || photo.at(-2) !== 255 || photo.at(-1) !== 217) {
        return reply(400,{error:'Fotoğraf JPEG olmalı ve 500 KB’ı geçmemeli.'});
      }
    }
    if (message.length > 2000 || (!message && !photo)) return reply(400,{error:'Mesaj veya fotoğraf ekle.'});
    const {rows:[result]} = await db.query(`WITH access AS (
      SELECT id FROM (${membership}) a WHERE id=$2
    ), sent AS (
      INSERT INTO agency_family_messages(guild_id,sender,message,photo)
      SELECT id,$1,$3,$4 FROM access WHERE (
        SELECT count(*) FROM agency_family_messages WHERE sender=$1 AND created_at>now()-interval '1 minute'
      )<15 RETURNING id
    )
    SELECT EXISTS(SELECT 1 FROM access) AS allowed, EXISTS(SELECT 1 FROM sent) AS sent`,
    [user.id,data.group,message,photo]);
    if (!result.allowed) return reply(403,{error:'Bu aile grubuna yalnızca ajans üyeleri yazabilir.'});
    return result.sent ? reply(201,{ok:true}) : reply(429,{error:'Biraz bekleyip tekrar dene.'});
  };
}

module.exports = {createAgencyFamily};
