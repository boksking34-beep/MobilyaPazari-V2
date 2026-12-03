'use strict';

function createRoomEntryAccess({grants, paid, now=Date.now}){
  async function valid(read,userId){
    const access=await read(userId).catch(()=>null);
    return access?.tier&&Date.parse(access.expiresAt)>now()?access:null;
  }
  return async function entryAccess(userId,{admin=false}={}){
    if(admin)return {tier:'management',granted:false,expiresAt:null};
    if(!userId)return null;
    const grant=await valid(grants,userId);
    if(grant)return {...grant,granted:true};
    const purchase=await valid(paid,userId);
    return purchase?{...purchase,granted:false}:null;
  };
}

function entryAccessMetadata(access){
  return {
    entryEffect:access?.tier??null,
    entryEffectGranted:access?.granted===true,
    entryEffectExpiresAt:access?.expiresAt??null,
  };
}

module.exports={createRoomEntryAccess,entryAccessMetadata};
