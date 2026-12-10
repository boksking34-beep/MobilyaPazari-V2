'use strict';
(()=>{
 const $=id=>document.getElementById(id), dialog=$('tokenReport'), toggle=$('reportToggle'), list=$('reportRows');
 const scope=$('reportScope'), period=$('reportPeriod'), filter=$('reportFilter'), status=$('reportStatus');
 const head=$('reportHead'), grid=$('reportGrid'), table=$('reportTable'), columns=$('reportColumns');
 const basic=[['name','Üye / ID'],['granted','Alınan'],['spent','Harcanan'],['won','Kazanılan'],['net','Net sonuç']];
 const details=[['lost','Net kayıp'],['rounds','Tur'],['cards','Kart'],['reset','Sıfırlanan'],['older','Tarihsiz aktarım']];
 const outputs={granted:$('sheetGranted'),spent:$('sheetSpent'),won:$('sheetWon'),net:$('sheetNet')};
 const fmt=new Intl.NumberFormat('tr-TR'), collator=new Intl.Collator('tr',{numeric:true,sensitivity:'base'});
 const date=new Intl.DateTimeFormat('tr-TR',{hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Europe/Istanbul'});
 let account=null, seq=0,inflight=null, rows=[],rawStamp='', updated=0, busy=false, message='', full=false, sort={key:'name',dir:1};
 const num=v=>fmt.format(BigInt(v));
 const el=(tag,label)=>{const e=document.createElement(tag);if(label!==undefined)e.textContent=label;return e};
 const active=()=>full?basic.concat(details):basic;
 const team=()=>Boolean(account?.management&&scope.value==='team');
 const normalize=s=>s.toLocaleLowerCase('tr-TR').replaceAll('ı','i').normalize('NFD').replace(/\p{M}/gu,'');
 function invalidate(){++seq;inflight?.abort();inflight=null}
 function setStatus(value){if(status.textContent!==value)status.textContent=value}
 function colors(e,key,value){
  if(key==='net'||key==='lost')e.className=value===0n?'':(key==='lost'||value<0n?'report-down':'report-up');
 }
 function buildHead(focusKey){
  const tr=el('tr');
  for(const [key,label] of active()){
   const th=el('th');th.scope='col';
   const sorted=sort.key===key;
   if(sorted)th.setAttribute('aria-sort',sort.dir===1?'ascending':'descending');
   const button=el('button',label+(sorted?(sort.dir===1?' ↑':' ↓'):''));
   button.type='button';button.dataset.key=key;
   button.onclick=()=>{
    sort={key,dir:sorted?-sort.dir:(key==='name'?1:-1)};
    buildHead(key);render();
   };
   th.append(button);tr.append(th);
  }
  head.replaceChildren(tr);if(focusKey)head.querySelector('[data-key="'+focusKey+'"]')?.focus({preventScroll:true});
 }
 function render({statusOnly=false}={}){
  const query=normalize(filter.value.trim());
  const shown=rows.filter(row=>!query||normalize(row.name).includes(query)||row.memberId.includes(query));
  if(!statusOnly){
   shown.sort((a,b)=>{
    if(sort.key==='name')return sort.dir*collator.compare(a.name,b.name)||collator.compare(a.memberId,b.memberId);
    const aa=BigInt(a[sort.key]),bb=BigInt(b[sort.key]);return sort.dir*(aa>bb?1:aa<bb?-1:0)||collator.compare(a.memberId,b.memberId);
   });
   const fragment=document.createDocumentFragment();
   const sums={granted:0n,spent:0n,won:0n,net:0n};
   const cols=active();
   for(const row of shown){
    const tr=el('tr');
    const net=BigInt(row.net);if(net!==0n)tr.className=net<0n?'report-loss':'report-profit';
    for(const key of Object.keys(sums))sums[key]+=BigInt(row[key]);
    for(const [key] of cols){
     if(key==='name'){
      const th=el('th');th.scope='row';th.append(document.createTextNode(row.name),el('small','ID '+row.memberId));tr.append(th);
     }else{
      const value=BigInt(row[key]),td=el('td',num(value));colors(td,key,value);tr.append(td);
     }
    }
    fragment.append(tr);
   }
   list.replaceChildren(fragment);
   for(const [k,output] of Object.entries(outputs)){output.value=updated?num(sums[k]):'—';colors(output,k,sums[k]);}
   $('reportLossLabel').textContent=team()?'Tüm üyelerin toplam net kaybı':'Toplam net kaybım';
   $('reportTotalLoss').value=updated?num(rows.reduce((sum,row)=>sum+BigInt(row.lost),0n)):'—';
  }
  const count=team()?(query?shown.length+' / '+rows.length+' üye':rows.length+' üye'):'Kişisel rapor';
  setStatus((message||(busy?'Yükleniyor…':(query&&!shown.length?'Eşleşen üye yok':count)))+(updated?' · '+date.format(updated):''));
 }
 async function refresh(){
  if(!dialog.open||!account||document.hidden||inflight)return;
  const request=new AbortController(),gen=seq,isTeam=team();
  inflight=request;
  const qp=new URLSearchParams({period:period.value});
  if(isTeam)qp.set('format','sheet');
  try{
   const r=await fetch('/api/tombala/report'+(isTeam?'/team':'')+'?'+qp,{cache:'no-store',signal:request.signal});
   if(gen!==seq||!dialog.open)return;
   if(r.status===401||r.status===403){rows=[];rawStamp='';updated=0;busy=false;message='Rapor için yetkili hesabınla giriş yap.';render();return}
   if(!r.ok)throw Error();
   const data=await r.json();
   if(gen!==seq||!dialog.open)return;
   const stamp=JSON.stringify(data.rows),changed=stamp!==rawStamp;
   rawStamp=stamp;rows=data.rows;updated=data.updatedAt;busy=false;message='';
   render({statusOnly:!changed});
  }catch(e){if(e.name!=='AbortError'&&gen===seq){busy=false;message='Güncellenemedi, yeniden deneniyor…';render({statusOnly:true})}}
  finally{if(inflight===request)inflight=null}
 }
 function reload(){invalidate();rows=[];rawStamp='';updated=0;busy=true;message='';filter.hidden=!team();grid.scrollTop=0;render();void refresh()}
 function setColumns(value){
  full=value;if(!active().some(([key])=>key===sort.key))sort={key:'name',dir:1};
  table.classList.toggle('is-detailed',full);columns.setAttribute('aria-pressed',String(full));columns.textContent=full?'Özet':'Detaylı';
  grid.scrollLeft=0;buildHead();render();
 }
 window.addEventListener('tg-account',e=>{
  const incoming=e.detail??null;
  if(account?.publicId!==incoming?.publicId||account?.management!==incoming?.management){
   invalidate();if(dialog.open)dialog.close();list.replaceChildren();rows=[];updated=0;
  }
  account=incoming;toggle.hidden=!account;
 });
 toggle.onclick=()=>{
  if(!account||dialog.open)return;
  scope.hidden=!account.management;scope.value=account.management?'team':'self';
  period.value='round';filter.value='';sort={key:'name',dir:1};
  dialog.showModal();setColumns(window.innerWidth>=840);reload();
 };
 $('reportClose').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{invalidate();rows=[];rawStamp='';updated=0;list.replaceChildren()});
 columns.onclick=()=>setColumns(!full);
 period.onchange=reload;
 scope.onchange=()=>{filter.value='';reload()};
 filter.oninput=()=>{grid.scrollTop=0;render()};
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()});
 setInterval(()=>void refresh(),5000);
})();
