'use strict';
const {entryNames}=require('./room-rocket');
const {cosmeticItems,managementAppearance,moderatorAppearance}=require('./cosmetic-store');
const slots=['entry','frame','voice','name'];
const lookup=Object.fromEntries(cosmeticItems.map(item=>[item.id,item]));
const staffNames={
  'frame-imperial':'Aslanın Tacı','voice-imperial':'Altın Nabız',
  'frame-admin-neon':'ADMİN Neon Çerçevesi','voice-admin-neon':'ADMİN Neon Ses Balonu'
};
const reservedFor=(role,delegated)=>role==='admin'?managementAppearance:delegated==='moderator'?moderatorAppearance:null;
function createMemberBag({db,account,body,rocket,grants,paid,roles,prepareShop,initializeWallet,origin}){
  async function entries(id){
    const [grant,purchase]=await Promise.all([grants(id),paid(id)]);
    return {grant,purchase};
  }
  function resolveEntry({grant,purchase},choice){
    if(choice?.id===null)return null;
    if(choice?.id){
      if(grant?.tier===choice.id)return {...grant,granted:true};
      if(purchase?.tier===choice.id)return {...purchase,granted:false};
      if(choice.expiresAt&&Date.parse(choice.expiresAt)>Date.now())
        return {tier:choice.id,expiresAt:choice.expiresAt,granted:false};
    }
    return grant?{...grant,granted:true}:purchase?{...purchase,granted:false}:null;
  }
  async function entryForUser(id){
    const [rewards,prefs]=await Promise.all([entries(id),rocket.equipment([id],'entry')]);
    return resolveEntry(rewards,prefs[id]);
  }
  async function list(user){
    await prepareShop();
    const reserved=reservedFor(user.role,await roles(user.id));
    const [owned,rewards,temporaries,entryPrefs,voicePrefs]=await Promise.all([
      db.query(`
        SELECT o.item_id,o.source,e.item_id IS NOT NULL AS equipped
        FROM cosmetic_ownership o LEFT JOIN cosmetic_equipment e ON e.user_id=o.user_id AND e.item_id=o.item_id
        WHERE o.user_id=$1
      `,[user.id]),
      user.role==='admin'?{}:entries(user.id),
      rocket.inventory(user.id),
      rocket.equipment([user.id],'entry'),rocket.equipment([user.id],'voice')
    ]);
    const wornVoice=voicePrefs[user.id]?.expiresAt?voicePrefs[user.id].id:null;
    const entry=user.role==='admin'?{tier:'management'}:resolveEntry(rewards,entryPrefs[user.id]);
    const items=[];
    const append=item=>{
      const previous=items.find(x=>x.id===item.id&&x.category===item.category);
      if(!previous)items.push(item);
      else if(previous.expiresAt && (!item.expiresAt||previous.expiresAt<item.expiresAt))Object.assign(previous,item);
    };
    if(reserved)for(const [category,id] of Object.entries(reserved))append({id,category,name:staffNames[id],source:'staff',equipped:true,expiresAt:null,protected:true});
    if(user.role==='admin')append({id:'management',category:'entry',name:entryNames.management,source:'staff',equipped:true,expiresAt:null,protected:true});
    for(const row of owned.rows){
      const item=lookup[row.item_id];
      if(item)append({id:item.id,category:item.category,name:item.name,source:row.source,expiresAt:null,
        equipped:!reserved?.[item.category]&&(item.category==='voice'&&wornVoice?wornVoice===item.id:row.equipped),
        protected:Boolean(reserved?.[item.category])});
    }
    for(const active of temporaries){
      append({...active,equipped:active.category==='entry'?entry?.tier===active.id:
        !reserved?.voice&&wornVoice===active.id,protected:active.category==='entry'?user.role==='admin':Boolean(reserved?.voice)});
    }
    for(const [access,source] of [[rewards.grant,'management'],[rewards.purchase,'paid']]){
      if(access?.tier)append({id:access.tier,category:'entry',name:entryNames[access.tier],source,
        equipped:entry?.tier===access.tier,expiresAt:access.expiresAt,protected:false});
    }
    return {profileId:user.id,items};
  }
  async function put(user,category,id){
    if(!slots.includes(category)||(id!==null&&(typeof id!=='string'||id.length>40)))
      return {status:400,error:'Geçersiz efekt seçimi.'};
    await initializeWallet();await prepareShop();await rocket.init();
    const before=await list(user);
    if(before.items.some(item=>item.category===category&&item.equipped&&item.protected))
      return {status:403,error:'Bu özel rol efekti değiştirilemez.'};
    const chosen=id===null?null:before.items.find(item=>item.id===id&&item.category===category&&!item.protected);
    if(id!==null&&!chosen)return {status:403,error:'Bu efekt çantanda yok veya süresi doldu.'};
    const c=await db.connect();
    try{
      await c.query('BEGIN');
      const {rowCount}=await c.query('SELECT id FROM users WHERE id=$1 AND NOT blocked FOR UPDATE',[user.id]);
      if(!rowCount){await c.query('ROLLBACK');return {status:401,error:'Giriş gerekli.'}}
      if(chosen?.expiresAt&&Date.parse(chosen.expiresAt)<=Date.now()){
        await c.query('ROLLBACK');return {status:409,error:'Bu efektin süresi doldu.'};
      }
      if(category==='entry'||(category==='voice'&&chosen?.source==='rocket')){
        await c.query(`
          INSERT INTO room_rocket_equipment(user_id,category,item_id) VALUES($1,$2,$3)
          ON CONFLICT(user_id,category) DO UPDATE SET item_id=EXCLUDED.item_id
        `,[user.id,category,id]);
      }else{
        if(category==='voice')await c.query("DELETE FROM room_rocket_equipment WHERE user_id=$1 AND category='voice'",[user.id]);
        if(id===null)await c.query('DELETE FROM cosmetic_equipment WHERE user_id=$1 AND category=$2',[user.id,category]);
        else await c.query(`
          INSERT INTO cosmetic_equipment(user_id,category,item_id)
          SELECT user_id,$2,item_id FROM cosmetic_ownership WHERE user_id=$1 AND item_id=$3
          ON CONFLICT(user_id,category) DO UPDATE SET item_id=EXCLUDED.item_id
        `,[user.id,category,id]);
      }
      await c.query('COMMIT');
    }catch(error){try{await c.query('ROLLBACK')}catch{}throw error}finally{c.release()}
    return {status:200,...await list(user)};
  }
  async function handle(req,reply){
    if(req.method!=='GET'&&req.method!=='POST')return reply(405,{error:'Geçersiz işlem.'});
    if(req.method==='POST'&&req.headers.origin!==origin)return reply(403,{error:'Geçersiz kaynak.'});
    const user=await account(req);
    if(!user)return reply(401,{error:'Giriş gerekli.'});
    if(req.method==='GET')return reply(200,await list(user));
    let data;
    try{data=await body(req,4096)}catch{return reply(400,{error:'Geçersiz efekt seçimi.'})}
    const {status,...result}=await put(user,data?.category,data?.itemId);
    return reply(status,result);
  }
  return {entryForUser,handle};
}
module.exports={createMemberBag};
