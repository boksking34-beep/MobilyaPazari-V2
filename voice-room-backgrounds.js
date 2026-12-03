'use strict';

const {randomUUID}=require('node:crypto');
const {ParticipantInfo_State}=require('livekit-server-sdk');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const roomId=/^voice-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const maxBytes=1500000;
const maxBody=4*Math.ceil(maxBytes/3)+512;
const maxDimension=1920;

// The upload UI re-encodes to baseline JPEG through a canvas. Accept that
// narrow format only: no arbitrary APP/COM blocks, external color/profile
// payloads, other image representations, or suffix after the first EOI.
function validateScan(bytes,offset,frame,scan,huffman){
  let pos=offset,bits=0,data=0;
  function bit(){
    if(!bits){
      if(pos>=bytes.length-2)throw Error();
      data=bytes[pos++];
      if(data===255&&bytes[pos++]!==0)throw Error();
      bits=8;
    }
    return (data>>--bits)&1;
  }
  function symbol(table){
    let code=0;
    for(const codes of table){
      code=(code<<1)|bit();
      if(codes.has(code))return codes.get(code);
    }
    throw Error();
  }
  const shape=[...frame.components.values()];
  const shapeX=shape.length===1?1:Math.max(...shape.map(c=>c.x));
  const shapeY=shape.length===1?1:Math.max(...shape.map(c=>c.y));
  const mcus=Math.ceil(frame.width/(8*shapeX))*Math.ceil(frame.height/(8*shapeY));
  try{
    for(let mcu=0;mcu<mcus;mcu++){
      for(const {component,dc,ac} of scan){
        const blocks=shape.length===1?1:component.x*component.y;
        for(let block=0;block<blocks;block++){
          const dcBits=symbol(huffman.get(dc));
          for(let n=0;n<dcBits;n++)bit();
          let coefficient=1;
          while(coefficient<64){
            const s=symbol(huffman.get(ac));
            if(s===0)break;
            if(s===240){
              coefficient+=16;
              if(coefficient>64)return false;
            }else{
              coefficient+=(s>>4)+1;
              if(coefficient>64)return false;
              for(let n=0;n<(s&15);n++)bit();
            }
          }
        }
      }
    }
  }catch{return false;}
  // The final incomplete byte is padded with 1 bits; no unused payload,
  // extra scan, second image, or appended file is accepted.
  const padding=(1<<bits)-1;
  return (data&padding)===padding && pos===bytes.length-2 && bytes[pos]===255 && bytes[pos+1]===217;
}

function validBackgroundJpeg(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>maxBytes||
    bytes[0]!==255||bytes[1]!==216) return false;
  let offset=2,frame=null,jfif=false;
  const quantization=new Set(),huffman=new Map();
  while(offset+4<=bytes.length){
    if(bytes[offset++]!==255)return false;
    const marker=bytes[offset++], size=bytes.readUInt16BE(offset), start=offset+2, end=offset+size;
    if(size<2||end>bytes.length)return false;
    if(marker===0xe0){
      if(jfif||offset!==4||size!==16||bytes.toString('ascii',start,start+5)!=='JFIF\0'||
        bytes[start+5]!==1||bytes[start+7]>2||bytes[start+12]!==0||bytes[start+13]!==0)return false;
      jfif=true;
    }else if(marker===0xdb){
      // Baseline quantization coefficients are 8-bit and strictly positive.
      if((end-start)%65!==0||end===start)return false;
      for(let i=start;i<end;i+=65){
        if(bytes[i]>3)return false;
        for(let j=i+1;j<i+65;j++)if(bytes[j]===0)return false;
        quantization.add(bytes[i]);
      }
    }else if(marker===0xc4){
      let i=start;
      while(i<end){
        if(i+17>end)return false;
        const table=bytes[i++];
        if((table>>4)>1||(table&15)>3)return false;
        const lengths=bytes.subarray(i,i+16);
        let n=0, available=1;
        for(let j=0;j<16;j++){
          n+=bytes[i+j];
          available=available*2-bytes[i+j];
          if(available<=0)return false;
        }
        i+=16;
        if(!n||n>256||i+n>end)return false;
        const symbols=new Set();
        for(let j=i;j<i+n;j++){
          const symbol=bytes[j];
          if(symbols.has(symbol))return false;
          symbols.add(symbol);
          if((table>>4)===0 ? symbol>11 : (symbol&15)>10 || ((symbol&15)===0 && symbol!==0 && symbol!==240))return false;
        }
        let code=0;
        const codes=[];
        for(const length of lengths){
          const atLength=new Map();
          for(let j=0;j<length;j++)atLength.set(code++,bytes[i++]);
          codes.push(atLength);
          code*=2;
        }
        huffman.set(table,codes);
      }
      if(i===start)return false;
    }else if(marker===0xc0){
      if(frame||size<11||bytes[start]!==8)return false;
      const h=bytes.readUInt16BE(start+1),w=bytes.readUInt16BE(start+3),n=bytes[start+5];
      if(!w||!h||w>maxDimension||h>maxDimension||![1,3].includes(n)||size!==8+3*n)return false;
      const components=new Map();
      let blocks=0;
      for(let i=start+6;i<end;i+=3){
        const id=bytes[i], shape=bytes[i+1], q=bytes[i+2], x=shape>>4,y=shape&15;
        if(components.has(id)||x<1||x>4||y<1||y>4||q>3)return false;
        components.set(id,{q,x,y});
        blocks+=x*y;
      }
      if(blocks>10)return false;
      frame={width:w,height:h,components};
    }else if(marker===0xda){
      if(!frame||!quantization.size||!huffman.size||size<8)return false;
      const n=bytes[start];
      if(n!==frame.components.size||size!==6+2*n||
        bytes[end-3]!==0||bytes[end-2]!==63||bytes[end-1]!==0)return false;
      const selected=new Set(),scan=[];
      for(let i=start+1;i<end-3;i+=2){
        const id=bytes[i], tables=bytes[i+1], component=frame.components.get(id);
        const dc=tables>>4,ac=16|(tables&15);
        if(selected.has(id)||!quantization.has(component?.q)||!huffman.has(dc)||!huffman.has(ac))return false;
        selected.add(id);
        scan.push({component,dc,ac});
      }
      return validateScan(bytes,end,frame,scan,huffman);
    }else{
      return false;
    }
    offset=end;
  }
  return false;
}

const iccLabel=Buffer.from('ICC_PROFILE\0');
// Chrome and WebKit may add an ICC color profile to a canvas JPEG. Remove
// that bounded, recognized container rather than preserving opaque metadata.
function normalizeBackgroundJpeg(bytes){
  if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>maxBytes||
    bytes[0]!==255||bytes[1]!==216)return null;
  let offset=bytes[2]===255&&bytes[3]===224?4+bytes.readUInt16BE(4):2;
  const prefixEnd=offset;
  if(bytes[offset]!==255||bytes[offset+1]!==226)return validBackgroundJpeg(bytes)?bytes:null;
  const chunks=[];
  const maxProfile=65536;
  let total=0,count=0;
  while(bytes[offset]===255&&bytes[offset+1]===226){
    if(offset+4>bytes.length)return null;
    const size=bytes.readUInt16BE(offset+2), end=offset+2+size;
    if(size<17||end>bytes.length||!bytes.subarray(offset+4,offset+16).equals(iccLabel))return null;
    const index=bytes[offset+16], expected=bytes[offset+17];
    if(!count)count=expected;
    if(expected!==count||count>8||index!==chunks.length+1||index>count)return null;
    const chunk=bytes.subarray(offset+18,end);
    total+=chunk.length;
    if(total>maxProfile)return null;
    chunks.push(chunk);
    offset=end;
  }
  if(chunks.length!==count||total<128)return null;
  const profile=Buffer.concat(chunks,total);
  if(profile.readUInt32BE(0)!==total||profile.toString('latin1',36,40)!=='acsp'||
    profile.toString('latin1',16,20)!=='RGB ')return null;
  const normalized=Buffer.concat([bytes.subarray(0,prefixEnd),bytes.subarray(offset)]);
  return validBackgroundJpeg(normalized)?normalized:null;
}

function parseBackground(value){
  if(typeof value!=='string'||value.length>maxBody||!value.startsWith('data:image/jpeg;base64,'))return null;
  const encoded=value.slice(23);
  if(!encoded||encoded.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))return null;
  const bytes=Buffer.from(encoded,'base64');
  if(bytes.toString('base64')!==encoded)return null;
  return normalizeBackgroundJpeg(bytes);
}

function createVoiceRoomBackgrounds({db,account,body,service,origin,ensureSettings}){
  let ready;
  async function initialize(){
    return ready ||= (async()=>{
      await ensureSettings();
      return db.query(`
        CREATE TABLE IF NOT EXISTS voice_room_backgrounds (
          owner_id uuid PRIMARY KEY REFERENCES voice_room_settings(owner_id) ON DELETE CASCADE,
          version uuid NOT NULL,
          jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 100 AND 1500000)
        )
      `);
    })().catch(error=>{ready=null;throw error;});
  }

  async function version(ownerId,sql=db){
    if(typeof ownerId!=='string'||!uuid.test(ownerId))return null;
    await initialize();
    const {rows:[stored]}=await sql.query('SELECT version FROM voice_room_backgrounds WHERE owner_id=$1',[ownerId]);
    return stored?.version??null;
  }

  async function clear(ownerId,sql=db){
    if(typeof ownerId!=='string'||!uuid.test(ownerId))return false;
    await initialize();
    const result=await sql.query('DELETE FROM voice_room_backgrounds WHERE owner_id=$1',[ownerId]);
    return Boolean(result.rowCount);
  }

  async function connected(room,userId){
    const client=service();
    if(!client)return null;
    let people;
    try{people=await client.listParticipants(room);}
    catch(error){
      if(error.status===404||error.code==='not_found')return false;
      throw error;
    }
    return people.some(p=>p?.state===ParticipantInfo_State.ACTIVE &&
      (p.kind==null||p.kind===0) && typeof p.sid==='string' && p.sid &&
      ((p.identity===userId&&!p.permission?.hidden)||
       (p.identity==='voice-monitor-'+userId&&p.permission?.hidden===true)));
  }

  async function handle(req,url,reply,imageReply){
    const imageRequest=url==='/voice/background/image';
    if(!imageRequest&&url!=='/voice/background')return reply(404,{error:'Bulunamadı.'});
    if(req.method!=='GET'&&(req.method!=='POST'||imageRequest))return reply(405,{error:'Geçersiz işlem.'});
    if(req.method==='POST'&&(!origin||req.headers.origin!==origin))return reply(403,{error:'Yetki yok.'});
    const user=await account(req);
    if(!user||typeof user.id!=='string'||!uuid.test(user.id))return reply(401,{error:'Giriş gerekli.'});
    const userId=user.id.toLowerCase();
    if(req.method==='POST'){
      let data;
      try{data=await body(req,maxBody);}catch{return reply(400,{error:'Fotoğraf isteği geçersiz veya çok büyük.'});}
      const owner=typeof data?.room==='string'?roomId.exec(data.room)?.[1]:null;
      if(!owner||owner!==userId)return reply(403,{error:'Oda görselini yalnızca oda sahibi değiştirebilir.'});
      const jpeg=data.image===null?null:parseBackground(data.image);
      if(data.image!==null&&!jpeg)return reply(400,{error:'Geçerli bir JPEG yükle. En fazla 1920 × 1920 piksel ve 1,5 MB.'});
      await initialize();
      if(!jpeg){
        await db.query(`
          DELETE FROM voice_room_backgrounds AS b USING users AS owner
          WHERE b.owner_id=$1 AND owner.id=b.owner_id AND NOT owner.blocked
        `,[owner]);
        return reply(200,{version:null});
      }
      const {rows:[written]}=await db.query(`
        INSERT INTO voice_room_backgrounds(owner_id,version,jpeg)
        SELECT s.owner_id,$2,$3 FROM voice_room_settings s JOIN users u ON u.id=s.owner_id
        WHERE s.owner_id=$1 AND NOT u.blocked
        ON CONFLICT(owner_id) DO UPDATE SET version=EXCLUDED.version,jpeg=EXCLUDED.jpeg
        RETURNING version
      `,[owner,randomUUID(),jpeg]);
      return written?reply(200,{version:written.version}):reply(404,{error:'Oda bulunamadı.'});
    }

    const params=new URL(req.url,'http://localhost').searchParams;
    const room=params.get('room'), owner=typeof room==='string'?roomId.exec(room)?.[1]:null;
    const token=params.get('v');
    if(!owner||(imageRequest&&(!token||!uuid.test(token))))return reply(404,{error:'Bulunamadı.'});
    const inRoom=await connected(room,userId);
    if(inRoom===null)return reply(503,{error:'Odaya şu anda erişilemiyor.'});
    if(!inRoom)return reply(404,{error:'Bulunamadı.'});
    await initialize();
    const {rows:[record]}=await db.query(`
      SELECT ${imageRequest?'b.jpeg':'b.version'} FROM voice_room_backgrounds b
      JOIN users owner ON owner.id=b.owner_id AND NOT owner.blocked
      JOIN users viewer ON viewer.id=$2 AND NOT viewer.blocked
      WHERE b.owner_id=$1 ${imageRequest?'AND b.version=$3':''}
    `,imageRequest?[owner,userId,token]:[owner,userId]);
    if(!imageRequest)return reply(200,{version:record?.version??null});
    return record?imageReply(record.jpeg):reply(404,{error:'Bulunamadı.'});
  }
  return {handle,version,clear};
}

module.exports={createVoiceRoomBackgrounds,validBackgroundJpeg,normalizeBackgroundJpeg};
