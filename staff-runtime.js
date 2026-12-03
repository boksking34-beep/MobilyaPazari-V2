'use strict';

const uuidText='[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const uuid=new RegExp('^'+uuidText+'$','i');
const partyRoom=new RegExp('^(?:voice-feedback|(?:voice|seller)-'+uuidText+')$','i');
const hiddenIdentity=new RegExp('^(?:voice-)?monitor-'+uuidText+'$','i');
const knownIdentities=new RegExp('^(?:(?:voice-)?monitor-|host-)?('+uuidText+')$','i');
const trDate = new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'short',timeStyle:'short'});
const banMessage = expires => 'Hesabın geçici olarak uzaklaştırıldı. Bitiş: '+trDate.format(new Date(expires))+' (Türkiye saati).';

// Only use identity from the trusted SFU roster, never an unvalidated client-supplied target.
function participantAccount(person){
  let member;
  try {member=JSON.parse(person?.metadata||'{}').member;}catch{}
  if(typeof member==='string'&&uuid.test(member)) return member.toLowerCase();
  return knownIdentities.exec(person?.identity||'')?.[1]?.toLowerCase()||null;
}

function createStaffRuntime({moderation,account,body,service,origin}){
  const pending=new Map();
  let sweeping=null;
  function enqueueEviction(id,hiddenOnly=false){
    if(typeof id!=='string'||!uuid.test(id))return;
    id=id.toLowerCase();
    pending.set(id,pending.has(id)?pending.get(id)&&hiddenOnly:hiddenOnly);
    void sweep(false).catch(error=>console.error('Could not disconnect moderated participant:',error.code||error.name));
  }
  async function sweep(recheck=true){
    if(sweeping) return sweeping;
    sweeping=(async()=>{
      if(recheck){
        // Only old join tokens issued shortly before a sanction could still reconnect.
        for(const id of await moderation.listAccountBannedIds(360))pending.set(id,false);
      }
      if(!pending.size)return;
      const client=service();
      if(!client)return;
      const targets=new Map(pending);pending.clear();
      try{
        const rooms=(await client.listRooms()).filter(r=>partyRoom.test(r.name));
        for(let i=0;i<rooms.length;i+=8){
          await Promise.all(rooms.slice(i,i+8).map(async ({name})=>{
            try {
              const people=await client.listParticipants(name);
              await Promise.all(people.filter(p=>{
                const id=participantAccount(p);
                if(!targets.has(id))return false;
                return !targets.get(id)||p.permission?.hidden===true||hiddenIdentity.test(p.identity);
              }).map(p=>client.removeParticipant(name,p.identity).catch(error=>{
                if(error.status!==404&&error.code!=='not_found'){
                  const id=participantAccount(p);pending.set(id,pending.has(id)?pending.get(id)&&targets.get(id):targets.get(id));
                  console.error('Moderation disconnect:',error.code||error.name);
                }
              })));
            }catch(error){
              if(error.status!==404&&error.code!=='not_found'){
                for(const [id,hiddenOnly] of targets)pending.set(id,pending.has(id)?pending.get(id)&&hiddenOnly:hiddenOnly);
                console.error('Moderation roster:',error.code||error.name);
              }
            }
          }));
        }
      }catch(error){
        for(const [id,hiddenOnly] of targets)pending.set(id,pending.has(id)?pending.get(id)&&hiddenOnly:hiddenOnly);
        throw error;
      }
    })().finally(()=>{sweeping=null;});
    return sweeping;
  }
  async function handle(req,url,reply){
    if(!['/api/staff/state','/api/staff/role','/api/staff/ban'].includes(url)) return reply(404,{error:'İşlem bulunamadı.'});
    const write=url!=='/api/staff/state';
    if(req.method!==(write?'POST':'GET'))return reply(405,{error:'Geçersiz işlem.'});
    if(write&&req.headers.origin!==origin)return reply(403,{error:'Geçersiz kaynak.'});
    const user=await account(req);
    if(!user) return req.temporaryBanExpiresAt?reply(403,{error:banMessage(req.temporaryBanExpiresAt),expiresAt:req.temporaryBanExpiresAt}):reply(401,{error:'Giriş gerekli.'});
    const role=await moderation.getRole(user.id);
    if(!role) return reply(403,{error:'Bu panel ADMİN ve Yönetim hesaplarına özel.'});
    if(!write) return reply(200,{role,moderators:role==='management'?await moderation.listModerators(user.id):[]});
    if(url.endsWith('/role')&&role!=='management') return reply(403,{error:'ADMİN yetkisini yalnızca Yönetim değiştirebilir.'});
    let input;
    try{input=await body(req,4096);}catch{return reply(400,{error:'Geçersiz işlem bilgisi.'});}
    try{
      if(url.endsWith('/role')){
        const {targetId,...safe}=await moderation.setModerator(user.id,input?.publicId,input?.active);
        if(!safe.active) enqueueEviction(targetId,true);
        return reply(200,safe);
      }
      const {targetId,...safe}=await moderation.banAccount(user.id,input?.publicId,input?.hours);
      enqueueEviction(targetId);
      return reply(200,safe);
    }catch(error){
      if(Number.isInteger(error.status)&&error.status>=400&&error.status<500)return reply(error.status,{error:error.message});
      throw error;
    }
  }
  return {handle,sweep,enqueueEviction};
}

module.exports={createStaffRuntime,banMessage,participantAccount};
