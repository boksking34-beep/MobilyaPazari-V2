'use strict';

function createRoomNotices({db,account,origin}) {
  let ready;
  const streams=new Set();
  function init() {
    return ready ||= db.query(`
      CREATE TABLE IF NOT EXISTS room_notices (
        id bigserial PRIMARY KEY,
        message text NOT NULL,
        expires_at timestamptz NOT NULL DEFAULT (now()+interval '5 minutes')
      );
      CREATE INDEX IF NOT EXISTS room_notices_expiry_idx ON room_notices(expires_at)
    `).catch(error=>{ready=null;throw error});
  }
  const cleanup=setInterval(()=>{
    if (ready) db.query('DELETE FROM room_notices WHERE expires_at<=now()')
      .catch(error=>console.error('Duyuru temizliği:',error.code||error.name));
  },60000);
  cleanup.unref();

  async function snapshot() {
    await init();
    const {rows:[payload]}=await db.query(`SELECT now() AS now,COALESCE((
      SELECT json_agg(n ORDER BY n.id::bigint) FROM (
        SELECT id::text,message,expires_at FROM room_notices WHERE expires_at>now()
      ) n
    ),'[]'::json) AS items`);
    return payload;
  }
  const format=payload=>'data: '+JSON.stringify(payload)+'\n\n';
  const heartbeat=setInterval(()=>{
    for (const stream of streams) {
      if (!stream.write(': heartbeat\n\n')) stream.destroy();
    }
  },15000);
  heartbeat.unref();

  return async function handle(req,res,url,reply) {
    if (req.method==='GET'&&url==='/room-notices') return reply(200,await snapshot());
    if (req.method==='GET'&&url==='/room-notices/stream') {
      const initial=await snapshot();
      if (res.destroyed) return;
      res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform'});
      res.on('close',()=>streams.delete(res));
      streams.add(res);
      res.write('retry: 2500\n'+format(initial));
      const latest=await snapshot().catch(()=>null);
      if (latest&&!res.destroyed&&!res.write(format(latest))) res.destroy();
      return;
    }
    if (req.method!=='POST'||req.headers.origin!==origin||(await account(req))?.role!=='admin') {
      return reply(403,{error:'Duyuru yayınlama yetkisi Yönetim’e özel.'});
    }
    let raw='';
    for await (const chunk of req) {
      raw+=chunk;
      if (raw.length>10000)return reply(413,{error:'Duyuru çok uzun.'});
    }
    let body;
    try { body=JSON.parse(raw); }
    catch { return reply(400,{error:'Duyuru okunamadı.'}); }
    const message=typeof body?.message==='string'?body.message.trim():'';
    if (!message||message.length>400)return reply(400,{error:'Duyuru 1–400 karakter olmalı.'});
    await init();
    const {rows:[notice]}=await db.query('INSERT INTO room_notices(message) VALUES($1) RETURNING expires_at',[message]);
    if (streams.size) {
      const update=await snapshot().catch(()=>null);
      if (update) {
        const event=format(update);
        for (const stream of streams) {
          if (!stream.write(event)) stream.destroy();
        }
      }
    }
    return reply(201,notice);
  };
}

module.exports={createRoomNotices};
