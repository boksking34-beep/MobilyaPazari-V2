'use strict';

const items = Object.freeze([
  ['frame-violet','frame','Mor Yıldız',20000],
  ['frame-royal','frame','Altın Kanatlar',80000],
  ['frame-ember','frame','Kor Tacı',150000],
  ['voice-stardust','voice','Yıldız Tozu',50000],
  ['voice-aurora','voice','Kuzey Işıkları',50000],
  ['name-dusk','name','Mor Şafak',20000],
  ['name-emerald','name','Zümrüt İz',80000],
  ['name-solar','name','Altın Parıltı',80000]
].map(([id,category,name,price]) => Object.freeze({id,category,name,price})));
const itemById = new Map(items.map(item=>[item.id,item]));
const managementAppearance=Object.freeze({frame:'frame-imperial',voice:'voice-imperial'});
const moderatorAppearance=Object.freeze({frame:'frame-admin-neon',voice:'voice-admin-neon'});
const slots = ['frame','voice','name'];
const empty = () => ({frame:null,voice:null,name:null});
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const publicId = value => {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const id = String(value).trim();
  return /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id)<=9223372036854775807n ? id : null;
};

class ShopError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const schema = `
  CREATE TABLE IF NOT EXISTS cosmetic_ownership (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id text NOT NULL,
    actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
    source text NOT NULL CHECK (source IN ('purchase','management')),
    coins_charged integer NOT NULL,
    acquired_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (user_id,item_id),
    CHECK ((source='purchase' AND coins_charged>0) OR (source='management' AND coins_charged=0))
  );
  CREATE TABLE IF NOT EXISTS cosmetic_equipment (
    user_id uuid NOT NULL,
    category text NOT NULL CHECK (category IN ('frame','voice','name')),
    item_id text NOT NULL,
    PRIMARY KEY (user_id,category),
    FOREIGN KEY (user_id,item_id) REFERENCES cosmetic_ownership(user_id,item_id) ON DELETE CASCADE,
    CHECK (item_id LIKE category || '-%')
  );
`;

function createCosmeticStore({db, account, body, initializeWallet, origin, staffRoles = async()=>({}), temporaryVoice=async()=>({}), prepareTemporary=async()=>{}, clearTemporaryVoice=async()=>{}}) {
  let ready;
  function prepare(){
    return ready ||= db.query(schema).catch(error=>{ready=null;throw error;});
  }

  async function tx(fn){
    await initializeWallet();
    await prepare();
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const result=await fn(c);
      await c.query('COMMIT');
      return result;
    } catch(error){
      try{await c.query('ROLLBACK');}catch{}
      throw error;
    } finally{c.release();}
  }

  async function shop(id, sql=db) {
    const guest={items,owned:[],equipped:empty(),balance:null,canGrant:false,unlimitedCoins:false,authenticated:false};
    if(!id) return guest;
    if(sql===db){await initializeWallet();await prepare();}
    const {rows:[state]}=await sql.query(`
      SELECT u.role,COALESCE(w.balance,0)::text AS balance,
             ARRAY(SELECT o.item_id FROM cosmetic_ownership o WHERE o.user_id=u.id ORDER BY o.item_id) AS owned,
             COALESCE((SELECT json_object_agg(e.category,e.item_id) FROM cosmetic_equipment e WHERE e.user_id=u.id),'{}'::json) AS equipped
      FROM users u LEFT JOIN gift_wallets w ON w.user_id=u.id WHERE u.id=$1 AND NOT u.blocked
    `,[id]);
    if(!state) return guest;
    for(const category of slots){
      const item=state.equipped[category];
      if(itemById.get(item)?.category===category) guest.equipped[category]=item;
    }
    return {...guest,owned:state.owned.filter(id=>itemById.has(id)),balance:Number(state.balance),canGrant:state.role==='admin',unlimitedCoins:state.role==='admin',authenticated:true};
  }

  async function active(ids){
    if(!ids.length) return {};
    await prepare();
    const [roles,temporary]=await Promise.all([staffRoles(ids),temporaryVoice(ids).catch(()=>({}))]);
    const {rows}=await db.query(`
      SELECT u.id AS user_id,u.role,e.category,e.item_id FROM users u
      LEFT JOIN cosmetic_equipment e ON e.user_id=u.id
      WHERE NOT u.blocked AND u.id=ANY($1::uuid[]) AND (e.item_id IS NOT NULL OR u.role='admin' OR u.id=ANY($2::uuid[]) OR u.id=ANY($3::uuid[]))
    `,[ids,Object.keys(roles),Object.keys(temporary)]);
    const result={};
    for(const row of rows){
      const item = itemById.get(row.item_id);
      if (row.role === 'admin' || roles[row.user_id]==='moderator') {
        const reserved=row.role==='admin'?managementAppearance:moderatorAppearance;
        const equipped = result[row.user_id] ||= {...empty(),...reserved};
        if (item?.category==='name' && row.category==='name') equipped.name=row.item_id;
      } else {
        if (item && item.category===row.category) (result[row.user_id] ||= empty())[row.category]=row.item_id;
        const voice=temporary[row.user_id];
        if(voice?.expiresAt&&itemById.get(voice.id)?.category==='voice') (result[row.user_id] ||= empty()).voice=voice.id;
      }
    }
    return result;
  }

  async function lockMember(c,id){
    const {rows:[member]}=await c.query('SELECT role FROM users WHERE id=$1 AND NOT blocked FOR UPDATE',[id]);
    if(!member) throw new ShopError(401,'Giriş gerekli.');
    return member.role;
  }

  function buy(id,item){
    return tx(async c=>{
      const unlimited=await lockMember(c,id)==='admin';
      const {rowCount}=await c.query(`
        INSERT INTO cosmetic_ownership(user_id,item_id,actor_id,source,coins_charged)
        VALUES($1,$2,$1,$3,$4) ON CONFLICT DO NOTHING
      `,[id,item.id,unlimited?'management':'purchase',unlimited?0:item.price]);
      if(rowCount&&!unlimited){
        const debit=await c.query('UPDATE gift_wallets SET balance=balance-$2 WHERE user_id=$1 AND balance >= $2',[id,item.price]);
        if(!debit.rowCount) throw new ShopError(409,'Yetersiz jeton bakiyesi.');
      }
      return {ok:true,alreadyOwned:!rowCount,...await shop(id,c)};
    });
  }

  function grant(id,target,item){
    return tx(async c=>{
      const admin=await c.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND NOT blocked FOR SHARE",[id]);
      if(!admin.rowCount) throw new ShopError(403,'Bu işlem Yönetim hesabına özeldir.');
      const {rows:[member]}=await c.query("SELECT id,public_id::text AS public_id,username FROM users WHERE public_id=$1::bigint AND NOT blocked AND role<>'admin' FOR UPDATE",[target]);
      if(!member) throw new ShopError(404,'Bu ID ile etkin bir üye bulunamadı.');
      const {rowCount}=await c.query(`
        INSERT INTO cosmetic_ownership(user_id,item_id,actor_id,source,coins_charged)
        VALUES($1,$2,$3,'management',0) ON CONFLICT DO NOTHING
      `,[member.id,item.id,id]);
      return {ok:true,alreadyOwned:!rowCount,publicId:member.public_id,username:member.username||'uye'+member.public_id,...await shop(id,c)};
    });
  }

  async function equip(id,category,item){
    if(category==='voice')await prepareTemporary();
    return tx(async c=>{
      await lockMember(c,id);
      if(category==='voice')await clearTemporaryVoice(c,id);
      if(item){
        const {rowCount}=await c.query(`
          INSERT INTO cosmetic_equipment(user_id,category,item_id)
          SELECT user_id,$2,item_id FROM cosmetic_ownership WHERE user_id=$1 AND item_id=$3
          ON CONFLICT(user_id,category) DO UPDATE SET item_id=EXCLUDED.item_id
        `,[id,category,item.id]);
        if(!rowCount) throw new ShopError(403,'Önce bu ürünü edinmelisin.');
      }else{
        await c.query('DELETE FROM cosmetic_equipment WHERE user_id=$1 AND category=$2',[id,category]);
      }
      return {ok:true,...await shop(id,c)};
    });
  }

  async function handle(req,url,reply){
    try{
      if(url==='/api/cosmetics/active' && req.method==='GET'){
        const input=new URL(req.url,'http://localhost').searchParams.get('ids')||'';
        if(input.length>3699) throw new ShopError(400,'Çok fazla üye ID’si.');
        const ids=input?input.split(','):[];
        if(ids.length>100||ids.some(id=>!uuid.test(id))) throw new ShopError(400,'Geçersiz üye ID’si.');
        return reply(200,{equippedByUserId:await active([...new Set(ids.map(id=>id.toLowerCase()))])});
      }
      if(url==='/api/cosmetics/shop' && req.method==='GET') return reply(200,await shop((await account(req))?.id));
      if(!['/api/cosmetics/buy','/api/cosmetics/grant','/api/cosmetics/equip'].includes(url))
        throw new ShopError(404,'İşlem bulunamadı.');
      if(req.method!=='POST') throw new ShopError(405,'Geçersiz işlem.');
      if(!origin || req.headers.origin!==origin) throw new ShopError(403,'Yetki yok.');
      const user=await account(req);
      if(!user) throw new ShopError(401,'Giriş gerekli.');
      if(url.endsWith('/grant') && user.role!=='admin') throw new ShopError(403,'Bu işlem Yönetim hesabına özeldir.');
      let data;
      try{data=await body(req,4096);}catch{throw new ShopError(400,'Geçersiz istek.');}
      if(!data || typeof data!=='object' || Array.isArray(data)) throw new ShopError(400,'Geçersiz istek.');
      const item=itemById.get(data.itemId);
      if(url.endsWith('/equip')){
        if(!slots.includes(data.category) || (data.itemId!==null && item?.category!==data.category))
          throw new ShopError(400,'Ürün veya kategori geçersiz.');
        return reply(200,await equip(user.id,data.category,item));
      }
      if(!item) throw new ShopError(400,'Ürün bulunamadı.');
      if(url.endsWith('/buy')) return reply(200,await buy(user.id,item));
      const target=publicId(data.publicId);
      if(!target) throw new ShopError(400,'Geçerli bir üye ID’si girin.');
      return reply(200,await grant(user.id,target,item));
    }catch(error){
      if(error instanceof ShopError) return reply(error.status,{error:error.message});
      throw error;
    }
  }

  return {handle,prepare};
}
module.exports={createCosmeticStore,cosmeticItems:items,managementAppearance,moderatorAppearance};
