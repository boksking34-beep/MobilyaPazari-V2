'use strict';

// Only official-channel clips whose public YouTube player metadata permitted embedding
// when selected. PartyGo never downloads, proxies or retransmits video or audio.
const playlist = Object.freeze([
  ['qgfLk8Uksxo','Gülümse','Sezen Aksu',299,"Sezen Aksu - Gülümse (Official Video)"],
  ['-XEX_HyrQs4','Gitsem','Sertab Erener',305,"Sertab Erener - Gitsem (10.Yıl Dönümü)"],
  ['8dzV0B3iCsM','Galiba','Sagopa Kajmer',301,"Galiba - Sagopa Kajmer [Official Video]"],
  ['7EJA1hY19N0','Kara Toprak','Tarkan',248,"TARKAN - Kara Toprak (Official Music Video)"],
  ['SxXYAvbaGFw','Tek Başıma','Sertab Erener',248,"Sertab Erener - Tek Başıma (10.Yıl Dönümü)"],
  ['n7iuaTlGbd4','Sevmeyi Denemedin','BLOK3',172,"BLOK3 - SEVMEYİ DENEMEDİN (Official Music Video)"],
  ['NoV-_VupGHU','Beni Çok Sev','Tarkan',257,"TARKAN - Beni Çok Sev (Official Music Video)"],
  ['8x5FhOFk58o','Yedek Anahtarım','Sena Gül & Sertab Erener',227,"Sena Gül & Sertab Erener - Yedek Anahtarım (Official Video)"],
  ['Eo_nV-Yrg0s','Toz Taneleri','Sagopa Kajmer',269,"Sagopa Kajmer - Toz Taneleri (Official Video)"],
  ['CKVvQ-hsWWM','Şiirin Bir Üstü','Sertab Erener',286,"Sertab Erener - Şiirin Bir Üstü (10. Yıl Dönümü)"],
  ['Y9AXKgqGwN4','Kusura Bakma','BLOK3',173,"BLOK3 - KUSURA BAKMA (Official Music Video)"],
  ['WLLIIicE1Pc','İnsanım Nihayetinde','Sertab Erener',287,"Sertab Erener - İnsanım Nihayetinde (10. Yıl Dönümü)"],
  ['xwOto0m-sXg','Avutsun Bahaneler','Sagopa Kajmer',343,"Sagopa Kajmer - Avutsun Bahaneler (Official Video)"],
  ['JBtj1IDWKk0','Böyledir Benim Ayrılıklarım','Sertab Erener',303,"Sertab Erener - Böyledir Benim Ayrılıklarım (Official Video)"],
  ['-FBwd9cWJoQ','Kırgınım','BLOK3',161,"BLOK3 - KIRGINIM (Official Music Video)"],
  ['wBKuRih3aA4','Olsun','Sertab Erener',298,"Sertab Erener - Olsun (10. Yıl Dönümü)"]
].map(([id,title,artist,duration,youtubeTitle])=>Object.freeze({id,title,artist,duration,youtubeTitle})));
const startOfProgram=Date.UTC(2026,11,3,0,0,0);
const cycleMs=playlist.reduce((total,row)=>total+row.duration*1000,0);
const dj=Object.freeze({name:'PartyGo DJ',kind:'system',active:true,seat:1});
function getMusicRoomNow(serverNow=Date.now()){
  if(!Number.isSafeInteger(serverNow))throw new TypeError('Invalid schedule time');
  let position=((serverNow-startOfProgram)%cycleMs+cycleMs)%cycleMs;
  let index=0;
  for(;index<playlist.length-1;index++){
    const duration=playlist[index].duration*1000;
    if(position<duration)break;
    position-=duration;
  }
  const track=playlist[index], startsAt=serverNow-position;
  const next=playlist[(index+1)%playlist.length];
  return {serverNow,track,startSeconds:Math.floor(position/1000),startsAt,
    endsAt:startsAt+track.duration*1000,next,dj,
    fallback:Array.from({length:Math.min(3,playlist.length-1)},(_,step)=>playlist[(index+step+1)%playlist.length])};
}
module.exports={getMusicRoomNow,playlist,cycleMs,startOfProgram};
