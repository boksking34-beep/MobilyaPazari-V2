'use strict';
(()=>{
 const $=id=>document.getElementById(id), dialog=$('tokenReport'), toggle=$('reportToggle'), list=$('reportRows');
 const scope=$('reportScope'), period=$('reportPeriod'), lookup=$('reportLookup'), filter=$('reportMember');
 const back=$('reportPrev'), forward=$('reportNext'), status=$('reportStatus'), pager=$('reportPager');
 const fmt=new Intl.NumberFormat('tr-TR');
 const date=new Intl.DateTimeFormat('tr-TR',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Istanbul'});
 const labels={cards:'Kart adedi',rounds:'Kart alınan tur',spent:'Oynanan jeton',won:'Kazanılan jeton',lost:'Net kayıp',net:'Net oyun sonucu',granted:'Yönetimden alınan',reset:'Yönetimce sıfırlanan'};
 let account=null,after='0',history=[],next=null,memberId='',seq=0,inflight=null;
 const num=v=>fmt.format(BigInt(v));
 function element(tag,label,cls){const e=document.createElement(tag);if(label!==undefined)e.textContent=label;if(cls)e.className=cls;return e}
 function reportRow(row,isTeam){
  const box=element(isTeam?'details':'section',undefined,'report-card');
  box.dataset.memberId=row.memberId;
  if(isTeam){
   const title=element('summary',row.name+' · ID '+row.memberId);
   title.append(element('small','Alınan '+num(row.granted)+' · Net kayıp '+num(row.lost)+(row.older!=='0'?' · Tarihsiz kayıt var':'')));
   box.append(title);
  }else box.append(element('h3',row.name));
  const dl=element('dl');
  for(const [key,label] of Object.entries(labels)){
   const tile=element('div');
   tile.append(element('dt',label),element('dd',num(row[key]),key==='net'?(BigInt(row.net)<0n?'report-down':'report-up'):undefined));
   dl.append(tile);
  }
  if(row.older!=='0'){
   const tile=element('div');tile.append(element('dt','Tarihsiz eski aktarım'),element('dd',num(row.older)));dl.append(tile);
  }
  box.append(dl);return box;
 }
 function team(){return Boolean(account?.management&&scope.value==='team')}
 function invalidate(){++seq;inflight?.abort();inflight=null}
 function clearView(){list.replaceChildren();pager.hidden=true;next=null;status.textContent='Yükleniyor…'}
 async function refresh(){
  if(!dialog.open||!account||document.hidden||inflight)return;
  const request=new AbortController(), gen=seq, isTeam=team();
  inflight=request;
  const qp=new URLSearchParams({period:period.value});
  if(isTeam){if(after!=='0')qp.set('after',after);if(memberId)qp.set('memberId',memberId)}
  try{
   const r=await fetch('/api/tombala/report'+(isTeam?'/team':'')+'?'+qp,{cache:'no-store',signal:request.signal});
   if(gen!==seq||!dialog.open)return;
   if(r.status===401||r.status===403){clearView();status.textContent='Bu raporu görmek için yetkili hesabınla giriş yap.';return}
   if(!r.ok)throw Error();
   const data=await r.json();
   if(gen!==seq||!dialog.open)return;
   const stamp=JSON.stringify(data.rows);
   if(list.dataset.stamp!==stamp||!list.childNodes.length){
    const expanded=new Set([...list.querySelectorAll('details[open]')].map(e=>e.dataset.memberId));
    list.replaceChildren(...data.rows.map(row=>{const e=reportRow(row,isTeam);if(e.tagName==='DETAILS'&&(memberId||expanded.has(row.memberId)))e.open=true;return e}));
    list.dataset.stamp=stamp;
   }
   status.textContent=data.rows.length?'Son güncelleme: '+date.format(data.updatedAt):'Bu üye ID’si bulunamadı.';
   next=data.next;pager.hidden=!isTeam||(!history.length&&!next);back.disabled=!history.length;forward.disabled=!next;
  }catch(e){if(e.name!=='AbortError'&&gen===seq)status.textContent='Rapor güncellenemedi. Yeniden deneniyor…'}
  finally{if(inflight===request)inflight=null}
 }
 function reload(reset=true){invalidate();if(reset){after='0';history=[]}lookup.hidden=!team();clearView();void refresh()}
 window.addEventListener('tg-account',e=>{
  const incoming=e.detail??null;
  if(account?.publicId!==incoming?.publicId||account?.management!==incoming?.management){
   invalidate();if(dialog.open)dialog.close();list.replaceChildren();
  }
  account=incoming;toggle.hidden=!account;
 });
 toggle.onclick=()=>{
  if(!account||dialog.open)return;
  scope.hidden=!account.management;scope.value=account.management?'team':'self';
  period.value='round';memberId='';filter.value='';
  dialog.showModal();reload();
 };
 $('reportClose').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{invalidate();list.replaceChildren();status.textContent=''});
 period.onchange=()=>reload();
 scope.onchange=()=>{memberId='';filter.value='';reload()};
 lookup.onsubmit=e=>{e.preventDefault();memberId=filter.value.trim();reload()};
 $('reportClear').onclick=()=>{memberId='';filter.value='';reload()};
 forward.onclick=()=>{if(!next)return;history.push(after);after=next;reload(false)};
 back.onclick=()=>{if(!history.length)return;after=history.pop();reload(false)};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
 setInterval(()=>void refresh(),5000);
})();
