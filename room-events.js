const webPush = require('web-push');
const { randomUUID } = require('node:crypto');

const allowedPushHosts = new Set([
  'fcm.googleapis.com', 'updates.push.services.mozilla.com',
  'web.push.apple.com', 'wns2-by3p.notify.windows.com'
]);
const roomPattern = /^voice-(?:feedback|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

function pushSubscription(value) {
  if (typeof value?.endpoint !== 'string' || value.endpoint.length>2048) return null;
  let url;
  try { url=new URL(value.endpoint); } catch { return null; }
  if (url.protocol!=='https:' || url.port || url.username || url.password || url.hash ||
      !allowedPushHosts.has(url.hostname)) return null;
  const {p256dh,auth}=value.keys || {};
  if (typeof p256dh!=='string' || typeof auth!=='string' ||
      !/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) return null;
  return {endpoint:url.href,keys:{p256dh,auth}};
}

function createRoomEvents(db, origin) {
  let ready;
  function init() {
    return ready ||= db.query(
      'CREATE TABLE IF NOT EXISTS voice_room_follows ('+
      'room text NOT NULL, member uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(room,member));'+
      'CREATE TABLE IF NOT EXISTS voice_event_push ('+
      'endpoint text PRIMARY KEY, member uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash text NOT NULL, subscription jsonb NOT NULL);'+
      'CREATE INDEX IF NOT EXISTS voice_event_push_member_idx ON voice_event_push(member);'+
      'CREATE TABLE IF NOT EXISTS voice_event_keys (id integer PRIMARY KEY CHECK(id=1), public_key text NOT NULL, private_key text NOT NULL);'+
      'CREATE TABLE IF NOT EXISTS voice_room_events ('+
      'room text PRIMARY KEY, event_id uuid NOT NULL, title text NOT NULL, started_at timestamptz NOT NULL, active boolean NOT NULL)'
    ).catch(error=>{ready=null;throw error});
  }

  async function keys() {
    await init();
    let {rows:[key]}=await db.query('SELECT public_key,private_key FROM voice_event_keys WHERE id=1');
    if (!key) {
      const generated=webPush.generateVAPIDKeys();
      await db.query('INSERT INTO voice_event_keys VALUES(1,$1,$2) ON CONFLICT DO NOTHING',[generated.publicKey,generated.privateKey]);
      ({rows:[key]}=await db.query('SELECT public_key,private_key FROM voice_event_keys WHERE id=1'));
    }
    return key;
  }

  async function preferences(room,member) {
    await init();
    const {rows:[row]}=await db.query(
      'SELECT EXISTS(SELECT 1 FROM voice_room_follows WHERE room=$1 AND member=$2) AS following,'+
      '(SELECT title FROM voice_room_events WHERE room=$1 AND active) AS event',[room,member]);
    return row;
  }

  async function activeTitles(rooms){
    const names=[...new Set(rooms)].filter(room=>typeof room==='string'&&roomPattern.test(room));
    if(!names.length)return new Map();
    await init();
    const {rows}=await db.query('SELECT room,title FROM voice_room_events WHERE active AND room=ANY($1::text[])',[names]);
    return new Map(rows.map(({room,title})=>[room,title]));
  }

  async function follow(room,member,enabled) {
    await init();
    await db.query(enabled
      ? 'INSERT INTO voice_room_follows(room,member) VALUES($1,$2) ON CONFLICT DO NOTHING'
      : 'DELETE FROM voice_room_follows WHERE room=$1 AND member=$2',[room,member]);
  }

  async function subscribe(member,token,subscription) {
    const valid=pushSubscription(subscription);
    if (!valid || !token) return false;
    await init();
    await db.query('INSERT INTO voice_event_push(endpoint,member,token_hash,subscription) VALUES($1,$2,$3,$4) '+
      'ON CONFLICT(endpoint) DO UPDATE SET member=EXCLUDED.member,token_hash=EXCLUDED.token_hash,subscription=EXCLUDED.subscription',
      [valid.endpoint,member,token,valid]);
    return true;
  }

  async function unsubscribe(member, endpoint) {
    await init();
    await db.query('DELETE FROM voice_event_push WHERE member=$1 AND endpoint=$2',[member,endpoint]);
  }

  async function logout(token) {
    await init();
    await db.query('DELETE FROM voice_event_push WHERE token_hash=$1',[token]);
  }

  async function send(room,event,roomTitle,owner) {
    try {
      const {rows}=await db.query(
        'SELECT DISTINCT p.subscription FROM voice_event_push p JOIN voice_room_follows f ON f.member=p.member '+
        'JOIN users u ON u.id=p.member JOIN sessions s ON s.token_hash=p.token_hash AND s.user_id=p.member '+
        'WHERE f.room=$1 AND p.member<>$2 AND NOT u.blocked AND s.expires_at>now()',[room,owner]);
      if (!rows.length) return;
      const key=await keys();
      const payload=JSON.stringify({title:roomTitle+' odasında etkinlik başladı',
        body:event.title, url:'/sesli-odalar?room='+encodeURIComponent(room),id:event.event_id});
      for(let i=0;i<rows.length;i+=20) await Promise.all(rows.slice(i,i+20).map(async ({subscription})=>{
        if (!pushSubscription(subscription)) return;
        try {
          await webPush.sendNotification(subscription,payload,{TTL:300,timeout:5000,vapidDetails:{
            subject:origin,publicKey:key.public_key,privateKey:key.private_key
          }});
        } catch(error) {
          if (error.statusCode===404||error.statusCode===410)
            await db.query('DELETE FROM voice_event_push WHERE endpoint=$1 AND subscription=$2::jsonb',[subscription.endpoint,subscription]);
        }
      }));
    } catch(error) { console.warn('Voice event push failed',error.code || error.name); }
  }

  async function start(room,title,roomTitle,owner) {
    if (!roomPattern.test(room)) return false;
    await init();
    const {rows:[event]}=await db.query(
      'INSERT INTO voice_room_events(room,event_id,title,started_at,active) VALUES($1,$2,$3,now(),true) '+
      'ON CONFLICT(room) DO UPDATE SET event_id=EXCLUDED.event_id,title=EXCLUDED.title,started_at=EXCLUDED.started_at,active=true '+
      "WHERE NOT voice_room_events.active RETURNING event_id,title",
      [room,randomUUID(),title]);
    if (!event) return false;
    void send(room,event,roomTitle,owner);
    return true;
  }

  async function stop(room) {
    await init();
    await db.query('UPDATE voice_room_events SET active=false WHERE room=$1 AND active',[room]);
  }

  return {keys,preferences,activeTitles,follow,subscribe,unsubscribe,logout,start,stop};
}

module.exports={createRoomEvents};
