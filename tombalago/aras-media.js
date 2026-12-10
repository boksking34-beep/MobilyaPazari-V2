'use strict';
const prefix='/host/aras/v1/';
const versions='aras-v1';
const video=['acilis.mp4','birinci-cinko.mp4','ikinci-cinko.mp4','tombala.mp4'];
const cues=['anons-birinci-cinko.m4a','anons-ikinci-cinko.m4a','anons-tombala.m4a','anons-tombala-tam.m4a'];
const keys=Object.freeze([...video,'poster.webp',...cues,...Array.from({length:90},(_,i)=>String(i+1).padStart(2,'0')+'.m4a')]);
const types=new Map(keys.map(k=>[k,k.endsWith('.mp4')?'video/mp4':k.endsWith('.m4a')?'audio/mp4':'image/webp']));
const schema=`CREATE TABLE IF NOT EXISTS tombalago_presenter_media (
 collection text NOT NULL, media_key text NOT NULL,
 payload bytea NOT NULL CHECK(octet_length(payload) BETWEEN 1 AND 2097152),
 checksum text NOT NULL CHECK(checksum ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(collection,media_key)
)`;
function getRange(range,len){
 const m=range.match(/^bytes=(\d{0,12})-(\d{0,12})$/);
 if(!m||(!m[1]&&!m[2]))return null;
 if(!m[1]){const amount=Number(m[2]);return amount>0?[Math.max(len-amount,0),len-1]:null}
 const a=Number(m[1]),b=m[2]?Math.min(Number(m[2]),len-1):len-1;
 return a<=b?[a,b]:null;
}
function createArasMedia(db){
 const cache=new Map;
 return async function(req,res,path){
  const key=path.slice(prefix.length),mime=types.get(key);
  if(!mime){res.writeHead(404);res.end();return}
  let blob=cache.get(key);
  if(!blob){
   blob=db.query('SELECT payload,checksum FROM tombalago_presenter_media WHERE collection=$1 AND media_key=$2',[versions,key]).then(({rows:[r]})=>{
    if(!r||!(r.payload instanceof Uint8Array)||!r.payload.length||r.payload.length>2097152){cache.delete(key);return null}
    return {...r,payload:Buffer.isBuffer(r.payload)?r.payload:Buffer.from(r.payload)}
   },e=>{cache.delete(key);throw e});
   cache.set(key,blob);
  }
  const row=await blob;
  if(!row){res.writeHead(404);res.end();return}
  const bytes=row.payload,tag='"'+row.checksum+'"',headers={'Content-Type':mime,'Cache-Control':'public, max-age=900','Accept-Ranges':'bytes',ETag:tag};
  if(req.headers['if-none-match']===tag&&!req.headers.range){res.writeHead(304,headers);res.end();return}
  if(req.headers.range&&(!req.headers['if-range']||req.headers['if-range']===tag)){
   const span=getRange(req.headers.range,bytes.length);
   if(!span){res.writeHead(416,{...headers,'Content-Range':'bytes */'+bytes.length});res.end();return}
   const [a,b]=span;res.writeHead(206,{...headers,'Content-Range':`bytes ${a}-${b}/${bytes.length}`,'Content-Length':b-a+1});res.end(req.method==='HEAD'?undefined:bytes.subarray(a,b+1));return;
  }
  res.writeHead(200,{...headers,'Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes)
 }
}
module.exports={prefix,versions,keys,schema,createArasMedia};
