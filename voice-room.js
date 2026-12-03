const el = id => document.getElementById(id);
const status = message => {
  const notice = el('status');
  notice.textContent = message;
  clearTimeout(roomNoticeTimer);
  if (message && document.body.classList.contains('in-room'))
    roomNoticeTimer = setTimeout(() => { notice.textContent = ''; },4000);
};
let user;
let connection;
let pendingRoomResume;
let nextRoomResumeAttempt = 0;
const connectingMessage = 'Bağlanıyor…';

function rememberRoom(resume) {
  try {
    const key = 'partygo-voice-room:' + user.id;
    if (resume) sessionStorage.setItem(key, JSON.stringify(resume));
    else sessionStorage.removeItem(key);
  } catch {}
}

function savedRoom() {
  try { return JSON.parse(sessionStorage.getItem('partygo-voice-room:' + user.id)); }
  catch { return null; }
}
let joining = false;
let refreshing = false;
let music;
let musicBusy = false;
let selectedMember = null;
let rosterKey = '';
let seatState = { seats:{}, lockedSeats:[] };
let selectedSeat = null;
let roomAudioOn = false;
const basicPerks = {reactions:['❤️','👏','🔥','😂','😍','🎉','👍','🙌','🤪','🐒','🐥','🐸','🦆','🤡','🥸','😜'],effects:[{key:'normal',name:'Klasik'}],chatLimit:300};
let perkKey;
const knownReactionEffects = new Set(['normal','spark','wave','comet','crown']);
let appearanceKey;
let roomNoticeTimer;
let chairTap = null;
const doubleTapDelay = 320;
let adminEntryTimer;
const recentAdminEntries = new Set();
const avatars = new Map();
const chatSeen = new Map();
const voiceChatWindow=300_000;
let voiceChatTimer;
const giftSeen = new Set();
const giftCatalog = window.partyGoGiftCatalog;
let giftBusy = false;
let voiceGiftScene;
let giftNoticeTimer;

async function api(path, data) {
  const response = await fetch(path, data ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  } : undefined);
  const result = await response.json();
  if (!response.ok) {
    const error = Error(result.error || 'İşlem tamamlanamadı.');
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

function action(name, target, room = connection?.name) {
  return api('/voice/control', { action: name, room, target, invisible:connection?.invisible===true });
}

function item(text) {
  const node = document.createElement('li');
  node.textContent = text;
  return node;
}

function button(label, run) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.onclick = async () => {
    if (node.disabled) return;
    node.disabled = true;
    try { await run(); } catch (error) { status(error.message); }
    finally { node.disabled = false; }
  };
  return node;
}

const feedbackRoom='voice-feedback';
const isFeedback=room=>room?.name===feedbackRoom;
const isOwner=room=>isFeedback(room)?user.role==='admin'&&room.feedbackHostId===user.id:room.name==='voice-'+user.id;
const canPlayRoomMedia = room => !room.invisible && (isOwner(room) || room.moderator === true);
const hasRoomMic = participant => {
  const permission = participant.permissions;
  return Boolean(permission?.canPublish && (!permission.canPublishSources?.length ||
    permission.canPublishSources.includes(2))); // LiveKit TrackSource.MICROPHONE
};

const displayName = participant => isAdminParticipant(participant) ? 'ARAS' : (participant.name || 'Üye');

function artUrl(room,kind,version) {
  if(room===feedbackRoom)return '/yonetim-feedback.gif';
  return '/voice/art?' + new URLSearchParams({room,kind,v:version || ''});
}
function coverImage(room,profile){
  const kind=profile.hasCover?'cover':profile.hasAvatar?'avatar':null;
  return kind?artUrl(room,kind,profile.artVersion):'/voice-lounge.webp';
}
function renderAppearance(room,profile) {
  const key = JSON.stringify([room.name,profile.artVersion||'',Boolean(profile.hasCover),Boolean(profile.hasAvatar)]);
  if (appearanceKey === key) return;
  appearanceKey = key;
  const icon = el('roomAvatar');
  const feedback=isFeedback(room);
  const cover=el('feedbackCover');
  cover.hidden=!feedback;
  if(feedback && !cover.hasAttribute('src'))cover.src=artUrl(room.name,'cover',profile.artVersion);
  icon.toggleAttribute('data-permanent',feedback);
  icon.src=feedback?artUrl(room.name,'cover',profile.artVersion):coverImage(room.name,profile);
  const panel = el('room');
  panel.toggleAttribute('data-cover',Boolean(profile.hasCover && !feedback));
  if (profile.hasCover && !feedback) panel.style.setProperty('--room-cover','url("' + artUrl(room.name,'cover',profile.artVersion) + '")');
  else panel.style.removeProperty('--room-cover');
  const bubbleLogo=el('minimizedRoomLogo');
  if(profile.hasAvatar)bubbleLogo.src=artUrl(room.name,'avatar',profile.artVersion);
  else if(profile.hasCover)bubbleLogo.src=artUrl(room.name,'cover',profile.artVersion);
  else bubbleLogo.src='/voice-lounge.webp';
  if (isOwner(room)) el('customRoomName').value = profile.title || '';
}

async function roomPhoto(file,maxSide) {
  if (file.size > 12*1024*1024 || !['image/jpeg','image/png','image/webp'].includes(file.type))
    throw Error('12 MB altında JPG, PNG veya WebP seç.');
  const image = await createImageBitmap(file);
  try {
    const ratio = Math.min(1,maxSide/Math.max(image.width,image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(image.width*ratio));
    canvas.height = Math.max(1,Math.round(image.height*ratio));
    const context = canvas.getContext('2d',{alpha:false});
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.76);
  } finally { image.close(); }
}
function participantBadge(participant) {
  try { return JSON.parse(participant?.metadata || '{}').badge; } catch { return null; }
}
function participantRoles(participant) {
  try { return JSON.parse(participant?.metadata || '{}').roles; } catch { return []; }
}
function participantLevel(participant) {
  try {
    const level = JSON.parse(participant?.metadata || '{}').level;
    if (Number.isInteger(level) && level >= 0) return level;
  } catch {}
  return isAdminParticipant(participant) ? 180 : 0;
}
function ownVoiceStaffRole(){
  if(user?.role==='admin')return 'management';
  return (connection&&Object.hasOwn(connection,'staffRole')?connection.staffRole:user?.staffRole)==='moderator'?'moderator':null;
}
function voiceStaffRole(participant){
  if(!participant)return null;
  if(participant.identity===String(user?.id))return ownVoiceStaffRole();
  try {
    const data=JSON.parse(participant.metadata||'{}');
    if(data.admin===true||data.staffRole==='management')return 'management';
    if(data.staffRole==='moderator')return 'moderator';
  } catch {}
  return null;
}
function drawVoiceStaffCosmetic(anchor,role,speaking=false){
  if(!anchor)return;
  anchor.classList.toggle('pg-staff-admin-avatar',role==='moderator');
  for(const [part,visible] of [['frame',role==='moderator'],['voice',role==='moderator'&&speaking]]){
    let layer=anchor.querySelector(':scope > [data-pg-staff-layer="'+part+'"]');
    if(!visible){layer?.remove();continue;}
    if(layer)continue;
    layer=document.createElement('span');
    layer.dataset.pgStaffLayer=part;
    layer.className='pg-cosmetic-'+part+' pg-'+part+'-admin-neon';
    layer.setAttribute('aria-hidden','true');
    anchor.append(layer);
  }
}
function nameBadges(container, level, admin, theme, roles, {staffRole,hideLevel=false}={}) {
  if(!admin&&staffRole==='moderator'){
    const adminBadge=document.createElement('span');
    adminBadge.className='pg-admin-badge';adminBadge.textContent='ADMİN';
    container.append(' ',adminBadge);
  }
  if(!hideLevel){
    const badge = document.createElement('span');
    badge.className = 'voiceLevel' + (admin ? ' gold' : '');
    if (theme) badge.dataset.badge = theme;
    const number = Number.isInteger(level) ? level : (admin ? 180 : 0);
    badge.textContent = 'Lv. ' + number;
    badge.dataset.levelTier = String(Math.min(180,Math.max(0,Math.floor(number/10)*10)));
    container.append(badge);
  }
  window.roleBadges?.show(container,roles);
  if (admin) {
    const role = document.createElement('span');
    role.className = 'voiceAdminBadge';
    role.textContent = '♛ YÖNETİM';
    container.append(role);
  }
}
const isAdminParticipant=participant=>voiceStaffRole(participant)==='management';
function adminEntry(participant) {
  if (!isAdminParticipant(participant) || recentAdminEntries.has(participant.sid)) return;
  if (recentAdminEntries.size >= 100) recentAdminEntries.delete(recentAdminEntries.values().next().value);
  recentAdminEntries.add(participant.sid);
  const notice = el('adminEntry');
  notice.textContent = '✦ ' + displayName(participant) + ' · Yönetim odaya katıldı';
  notice.hidden = false;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    notice.animate?.([{opacity:0,transform:'scale(.92)'},{opacity:1,transform:'scale(1)'}],420);
  clearTimeout(adminEntryTimer);
  adminEntryTimer=setTimeout(()=>{notice.hidden=true;},5000);
}

function memberRoomEntry(participant){
  if(window.partygoEntryFx?.isEnabled?.()===false)return;
  if(!participant||participant.permissions?.hidden===true||/^(?:voice-)?monitor-/.test(participant.identity||''))return;
  const room=connection;
  const stillPresent=()=>!el('room').hidden && connection===room && window.partygoEntryFx?.isEnabled?.()!==false && (participant===room?.localParticipant
    ? !room.invisible : room?.remoteParticipants.has(participant.identity));
  if(stillPresent())window.partygoCosmetics?.arrival(el('voiceCosmeticArrivals'),participant,stillPresent,displayName(participant));
  if(window.partygoEntryFx?.show(participant))return;
  // Older room tokens can still use the previous text-only administrator notice.
  try{if(Object.hasOwn(JSON.parse(participant.metadata||'{}'),'entryEffect'))return;}catch{}
  adminEntry(participant);
}

let pushEnabledFor;
function renderRoomEvents(room) {
  const settings=room.events || {};
  const owner=isOwner(room);
  const visible=!room.invisible;
  el('roomEventSettings').hidden=!owner || !visible;
  el('roomEventStop').disabled=!settings.event;
  const title=el('roomEventTitle');
  title.hidden=!visible || !settings.event;
  const label=settings.event?'🎉 '+settings.event:'';
  if(title.textContent!==label)title.textContent=label;
  el('roomFollowControls').hidden=owner || !visible;
  el('roomFollow').setAttribute('aria-pressed',String(Boolean(settings.following)));
  el('roomFollow').textContent=settings.following?'Takip ediliyor':'Odayı takip et';
  const push=el('roomPush');
  push.hidden=!settings.following || !('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);
  push.textContent=pushEnabledFor===user.id?'Bu cihazda bildirimleri kapat':'Etkinlik bildirimlerini aç';
}

async function roomEventAction(button, work) {
  const room=connection;
  if(!room || button.disabled || room.invisible)return;
  button.disabled=true;
  const request=(name,values={})=>api('/voice/control',{action:name,room:room.name,...values});
  try {
    await work(room,request);
  } catch(error) { if(connection===room)status(error.message); }
  finally {
    button.disabled=false;
    if(connection===room)render(room);
  }
}

el('roomFollow').onclick=event=>roomEventAction(event.currentTarget,async(room,request)=>{
  const {following}=await request('room-follow',{enabled:!room.events?.following});
  room.events={...room.events,following};
  status(following?'Odayı takip ediyorsun.':'Oda takibi bırakıldı.');
});
el('roomEventForm').onsubmit=event=>{
  event.preventDefault();
  const form=event.currentTarget;
  roomEventAction(form.querySelector('[type=submit]'),async(room,request)=>{
    const {event:title}=await request('room-event',{title:el('roomEventName').value});
    room.events={...room.events,event:title};
    form.reset();
    closeRoomMenu();
    status('Etkinlik başladı.');
  });
};
el('roomEventStop').onclick=event=>roomEventAction(event.currentTarget,async(room,request)=>{
  await request('room-event',{title:null});
  room.events={...room.events,event:null};
  status('Etkinlik bitti.');
});
el('roomPush').onclick=event=>roomEventAction(event.currentTarget,async(room,request)=>{
  const disabling=pushEnabledFor===user.id;
  if(!disabling && await Notification.requestPermission()!=='granted')
    throw Error('Bildirimler için tarayıcı izni gerekli.');
  const worker=await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let subscription=await worker.pushManager.getSubscription();
  if(disabling){
    if(subscription){
      await request('room-push-unsubscribe',{endpoint:subscription.endpoint});
      await subscription.unsubscribe();
    }
    pushEnabledFor=null;
    sessionStorage.removeItem('partygo-room-push:'+user.id);
    status('Bu cihazda etkinlik bildirimleri kapatıldı.');
    return;
  }
  if(!subscription){
    const {key}=await request('room-push-key');
    const raw=atob(key.replace(/-/g,'+').replace(/_/g,'/'));
    subscription=await worker.pushManager.subscribe({
      userVisibleOnly:true,applicationServerKey:Uint8Array.from(raw,c=>c.charCodeAt(0))
    });
  }
  await request('room-push-subscribe',{subscription:subscription.toJSON()});
  pushEnabledFor=user.id;
  sessionStorage.setItem('partygo-room-push:'+user.id,'1');
  status('Bu cihazda etkinlik bildirimleri açık.');
});

const giftScoreUser=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const giftScoreDecimal=/^[1-9][0-9]{0,35}$/;
const giftScoreNumber=new Intl.NumberFormat('tr-TR');
function giftScoreSession(participant){
  return participant?.sid||participant;
}
function giftScoreRoster(room){
  return new Map([
    ...(room.invisible?[]:[room.localParticipant]),...room.remoteParticipants.values(),
  ].filter(p=>p&&giftScoreUser.test(p.identity)&&p.permissions?.hidden!==true)
    .map(p=>[p.identity.toLowerCase(),giftScoreSession(p)]));
}
function readGiftScores(room,raw,before){
  if(raw===null)return; // A transient score query failure does not reset the session.
  const current=giftScoreRoster(room);
  const scores=new Map();
  for(const [id,session] of current){
    // A response that started before a seat holder rejoined must not paint
    // the previous person's score over the new LiveKit participant instance.
    if(!before.has(id)||before.get(id)!==session)continue;
    const amount=raw?.[id];
    if(typeof amount==='string'&&giftScoreDecimal.test(amount))scores.set(id,{session,amount});
  }
  room.giftScores=scores;
}
function compactGiftScore(value){
  if(value<10000n)return giftScoreNumber.format(value);
  const units=['','B','Mn','Mr','T','Ktr','Knt','Sks','Spt','Okt','Nn','Dk'];
  const position=Math.min(units.length-1,Math.floor((String(value).length-1)/3));
  const scale=1000n**BigInt(position);
  const digits=value/scale;
  const decimal=(value%scale)*10n/scale;
  return digits+(decimal&&digits<100n?','+decimal:'')+units[position];
}
function paintSeatGiftScore(room,row,participant){
  const score=room.giftScores?.get(participant?.identity?.toLowerCase());
  const occupied=participant && giftScoreUser.test(participant.identity)
    && participant.permissions?.hidden!==true;
  const visible=score&&score.session===giftScoreSession(participant);
  const amount=visible?score.amount:(occupied&&room.events?.event?'0':null);
  let badge=row.querySelector(':scope > .voiceGiftPoints');
  row.toggleAttribute('data-has-gift-points',amount!==null);
  if(amount===null){badge?.remove();return '';}
  if(badge?.dataset.amount===amount)return badge.title;
  const value=BigInt(amount);
  const exact=giftScoreNumber.format(value);
  const label=exact+' hediye puanı';
  if(!badge){
    badge=document.createElement('span');
    badge.className='voiceGiftPoints';
    row.insertBefore(badge,row.querySelector('.voiceIdentity'));
  }
  badge.dataset.amount=amount;
  // Visual tiers are based on the exact amount, not its compact display form.
  badge.dataset.tier=value>=200000n?'gold':value>=50000n?'violet':'turquoise';
  badge.title=label;
  const full=document.createElement('span');
  full.className='voiceGiftPointsFull';
  full.textContent=value<10000000n?exact:compactGiftScore(value);
  full.setAttribute('aria-hidden','true');
  const compact=document.createElement('span');
  compact.className='voiceGiftPointsCompact';
  compact.textContent=compactGiftScore(value);
  compact.setAttribute('aria-hidden','true');
  const sr=document.createElement('span');
  sr.className='voiceGiftPointsAccessible';
  sr.textContent=label;
  badge.replaceChildren(full,compact,sr);
  return label;
}
function requestGiftScoreRefresh(room){
  if(!room||room!==connection)return;
  room.giftScorePending=true;
  if(room.giftScoreTimer||document.hidden)return;
  room.giftScoreTimer=setTimeout(()=>{
    room.giftScoreTimer=null;
    if(room===connection&&room.giftScorePending)refresh();
  },100);
}

function render(room) {
  if (!room || connection !== room) return;
  renderRoomEvents(room);
  const owner = isOwner(room);
  const admin = user.role === 'admin';
  const permanent=isFeedback(room);
  const canManage = owner || (!permanent && admin);
  const hostId = permanent ? room.feedbackHostId : room.name.slice(6);
  const local = room.localParticipant;
  const participants = [...(room.invisible?[]:[local]), ...room.remoteParticipants.values()];
  const seats = participants.filter(participant => participant.identity === hostId || hasRoomMic(participant));
  const listeners = participants.filter(participant => !seats.includes(participant) &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(participant.identity||'') &&
    participant.permissions?.hidden!==true)
    .sort((a,b)=>participantLevel(b)-participantLevel(a));
  const canSpeak = !room.invisible && (owner || hasRoomMic(local));
  const profile = seatState.appearance || {};
  el('roomName').textContent = permanent ? 'Yönetim Feedback' : profile.title || ((owner ? 'Kendi odam' : displayName(room.remoteParticipants.get(hostId) || {})) + ' · Sesli oda');
  el('voiceRoomId').textContent = seatState.roomId ? 'Oda ID · '+seatState.roomId : '';
  el('voiceRoomId').hidden = !seatState.roomId;
  renderAppearance(room, profile);
  el('mic').hidden = !canSpeak;
  paintAudioControls(room);
  syncSupportRecognition();
  const invisible=el('voiceInvisible');
  invisible.hidden=!ownVoiceStaffRole();
  invisible.setAttribute('aria-pressed',String(Boolean(room.invisible)));
  invisible.lastElementChild.textContent=room.invisible?'Görünmez modu kapat':'Görünmez modu aç';
  el('roomChatTile').hidden=room.invisible;
  for(const id of ['chatForm','giftButton','roomGamesOpen'])el(id).hidden=Boolean(room.invisible);
  el('release').hidden = owner || !canSpeak;
  const leaveLabel = 'Odadan ayrıl';
  el('confirmCloseRoom').hidden = !owner || permanent;
  el('leave').setAttribute('aria-label',leaveLabel);
  el('leave').title = leaveLabel;
  el('musicPanel').hidden = !canPlayRoomMedia(room);
  el('roomYoutubeMenu').hidden = !canPlayRoomMedia(room);
  const canEditRoom = owner && !permanent && !room.invisible;
  for(const id of ['roomSettings','roomWallTile','roomLockTile']) el(id).hidden=!canEditRoom;
  el('guildApplication').hidden = !owner || permanent;
  el('seatInvite').hidden = room.invisible || !seatState.invited || Boolean(canSpeak);
  el('adminClose').hidden = permanent || !admin || owner || room.invisible;
  el('unlockRoom').hidden = !seatState.locked;
  el('roomBackground').value = seatState.background || 'lounge';
  el('room').dataset.theme=permanent?'feedback':(seatState.background || 'lounge');
  el('roomLockTile').lastElementChild.textContent=seatState.locked?'Oda kilidi':'Odayı kilitle';
  el('room').querySelector('.stage').dataset.background = seatState.background || 'lounge';
  const seatLimit = permanent ? 3 : seatState.seatLimit ?? 20;
  el('roomSeatTile').hidden = !canEditRoom || seatState.seatLimit == null;
  const shownPanel=el('roomMenu').querySelector('.roomMenuDetail:not([hidden])');
  if(shownPanel&&el('roomMenu').querySelector('[data-room-panel="'+shownPanel.id+'"]')?.hidden) paintRoomMenu();
  if (!el('roomSeatLimit').disabled) el('roomSeatLimit').value = String(seatLimit);
  el('seatCount').textContent = seats.length + '/' + seatLimit;
  el('room').dataset.seatLayout = permanent ? 'feedback' : String(seatLimit);
  if (selectedSeat > seatLimit) selectedSeat = null;
  const listenerLabel = permanent ? listeners.length + ' dinleyici + 1 bot' : listeners.length + ' dinleyici';
  el('listenerCount').textContent = permanent ? listenerLabel : 'Dinleyiciler · ' + listeners.length;
  const host = seats.find(participant => participant.identity === hostId);
  const others = seats.filter(participant => participant !== host);
  if (selectedMember && !seats.some(participant => participant.identity === selectedMember)) selectedMember = null;
  const key = JSON.stringify([permanent, owner, admin,room.invisible, canSpeak, selectedMember, selectedSeat, local.isMicrophoneEnabled,
    seatLimit, seatState.seats, seatState.lockedSeats, seatState.hostSeat,
    [host, ...others, ...listeners].map(participant => participant &&
      [participant.identity, participant.name, hasRoomMic(participant), participant.metadata])]);
  if (key !== rosterKey) {
    rosterKey = key;
    if(el('giftDialog').open)paintGiftRecipients(room);
    paintReactionTargets(host,others);
    const assigned = new Map(others.map(participant => [seatState.seats[participant.identity],participant]));
    if (host) assigned.set(seatState.hostSeat || 1, host);
    const grid = el('seats');
    const chairs = Array.from({ length: seatLimit }, (_, index) => {
      const number = index + 1;
      const reserved = number === 1;
      return seatNode(assigned.get(number), number,
        reserved ? !permanent && (owner || admin) : canManage,
        reserved ? !permanent && owner : true, host);
    });
    if (permanent) chairs.splice(1,0,supportSeat());
    grid.replaceChildren(...chairs);
    const lockTools = el('seatActions');
    lockTools.replaceChildren();
    if (selectedSeat && !assigned.has(selectedSeat)) {
      const number = selectedSeat;
      const locked = seatState.lockedSeats.includes(number);
      if (canManage && number > 1) lockTools.append(button(number + '. koltuk · ' + (locked?'Kilidi aç':'Kilitle'),
        () => updateRoom('seat-lock',{seat:number,locked:!locked})));
      if (!room.invisible && !locked && ((!permanent && owner) || (number > 1 && !owner)))
        lockTools.append(button('Bu koltuğa otur', () => takeVoiceSeat(room,number)));
    }
    el('listenerTotal').textContent = listenerLabel;
    function listenerFace(person) {
      const name=displayName(person);
      const open=button('',()=>{
        const current=person===room.localParticipant?(room.invisible?null:person):room.remoteParticipants.get(person.identity);
        if(connection!==room||current!==person||current.permissions?.hidden===true||hasRoomMic(current))return;
        closeRoomMenu();
        return openPerson(current,canManage,false,true);
      });
      open.className='listenerAvatarButton';
      open.setAttribute('aria-label',name+' üye kartı');
      open.append(avatar(person.identity,name));
      return open;
    }
    function listenerSupport() {
      const face=button('',()=>{
        if(connection!==room||!isFeedback(room))return;
        closeRoomMenu();
        const info=el('listenerSupportCard');
        el('listenerSupportAvatar').replaceChildren(avatar('partygo-support','PartyGo Destek'));
        if(!info.open)info.showModal();
      });
      face.className='listenerAvatarButton listenerSupport';
      face.setAttribute('aria-label','PartyGo Destek botu · Kişi kartı');
      face.setAttribute('aria-haspopup','dialog');
      face.append(avatar('partygo-support','PartyGo Destek'));
      return face;
    }
    const shownFaces=listeners.slice(0,permanent?7:8).map(listenerFace);
    if(permanent)shownFaces.push(listenerSupport());
    el('listenerFaces').replaceChildren(...shownFaces);
    const listenerRows=listeners.map(person=>{
      const row=item('');row.className='listener';row.append(listenerFace(person));return row;
    });
    if(permanent){
      const support=item('');support.className='listener';support.append(listenerSupport());listenerRows.push(support);
    }
    if(!listenerRows.length)listenerRows.push(Object.assign(item('Şu anda dinleyici yok.'),{className:'listener-empty'}));
    el('listeners').replaceChildren(...listenerRows);
    const selected = seats.find(participant => participant.identity === selectedMember);
    el('memberTools').hidden = !selected;
    if (selected) {
      el('memberName').textContent = displayName(selected);
      const controls = el('memberActions');
      controls.replaceChildren();
      if (selected === local) {
        controls.append(button(local.isMicrophoneEnabled ? 'Mikrofonu kapat' : 'Mikrofonu aç',
          () => toggleMic(room)));
        if (!owner) controls.append(button('Koltuğu bırak', () => action('release')));
      } else if (canManage) {
        if (selected.identity !== hostId) controls.append(
          button('Mikrofonu kapat', () => action('mute', selected.identity)),
          button('Koltuğu boşalt', () => action('revoke', selected.identity))
        );
        if (!voiceStaffRole(selected)) controls.append(button('Çıkar', () => remove(selected)));
      }
      controls.append(button('Kapat', () => { selectedMember = null; render(room); }));
    }
  }
  const speakers = new Set(participants.filter(participant => participant.isSpeaking).map(participant => participant.identity));
  for (const node of el('room').querySelectorAll('.seat[data-member]')) {
    node.classList.toggle('speaking', speakers.has(node.dataset.member));
    const participant = seats.find(member => member.identity === node.dataset.member);
    const mic = node.querySelector('.seat-mic');
    mic.hidden = Boolean(participant?.isMicrophoneEnabled);
    const chair = node.querySelector('.chair');
    const cosmetics=window.partygoCosmetics;
    if(cosmetics)cosmetics.bindAnchor(chair,cosmetics.member(participant),{speaking:speakers.has(node.dataset.member)});
    drawVoiceStaffCosmetic(chair,voiceStaffRole(participant),speakers.has(node.dataset.member));
    const scoreLabel=paintSeatGiftScore(room,node,participant);
    chair.setAttribute('aria-label', chair.dataset.label + (mic.hidden ? ', mikrofon açık' : ', mikrofon kapalı') +
      (scoreLabel?', '+scoreLabel:''));
  }
  retainSeatVideoReactions(room);
  paintVideoReactionPicker(room);
}

function seatIcon(path) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}

function supportSeat() {
  const row = item('');
  row.className = 'seat seat-host supportSeat';
  const chair = document.createElement('span');
  chair.className = 'chair';
  chair.append(avatar('partygo-support','PartyGo Destek'));
  const name = document.createElement('span');
  name.className = 'seat-name';
  name.textContent = 'PartyGo Destek';
  const label = document.createElement('span');
  label.className = 'seat-role';
  label.id = 'supportVoiceStatus';
  label.textContent = connection?.supportVoiceStatus || '“Destek” diye seslen';
  row.append(chair,name,label);
  return row;
}

function seatNode(participant, number, canManage, canUse, owner) {
  const host = Boolean(participant && participant === owner);
  const locked = seatState.lockedSeats.includes(number);
  const row = item('');
  row.className = 'seat' + (host ? ' seat-host' : '') + (!participant ? ' seat-empty' : '') + (locked?' seat-locked':'');
  if (number === selectedSeat) row.setAttribute('aria-current','true');
  if (participant) row.dataset.member = participant.identity;
  if (host && number===1 && !isFeedback(connection)) row.dataset.hostFeature='';
  const name = participant ? displayName(participant) : number === 1 ? (isFeedback(connection)?'Yönetim’e ayrıldı':'Sahibe ayrıldı') : locked ? 'Kilitli' : isFeedback(connection)?'Misafir':'Boş';
  const label = participant ? name + (host ? ', oda sahibi' : ', mikrofon koltuğunda') : 'Boş mikrofon koltuğu';
  let chair;
  const maySit = !connection.invisible && !participant && !locked && canUse &&
    (!isFeedback(connection) || (number>1 && !isOwner(connection)));
  if (participant || (!participant && (canManage || maySit))) {
    chair = document.createElement('button');
    chair.type = 'button';
    chair.dataset.label = number + '. koltuk · ' + name;
    chair.setAttribute('aria-label', maySit && !canManage ? number+'. koltuğa otur' : chair.dataset.label);
    const selected = participant ? selectedMember === participant.identity : number === selectedSeat;
    if(participant || canManage)chair.setAttribute('aria-expanded', String(selected));
    if (selected) row.setAttribute('aria-current','true');
    chair.onclick = event => {
      if (participant) openPerson(participant,canManage,true);
      else tapChair(connection,number,maySit,canManage,event.detail===0);
    };
  } else {
    chair = document.createElement('span');
    chair.setAttribute('aria-hidden', 'true');
  }
  chair.className = 'chair';
  const mark = document.createElement('span');
  mark.className = 'chair-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.innerHTML = locked || (number === 1 && !participant)
    ? seatIcon('M6 11h12v9H6z M9 11V7a3 3 0 0 1 6 0v4')
    : seatIcon('M6 12V8a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v4 M6 11a2 2 0 0 0-2 2v4h16v-4a2 2 0 0 0-4 0v1H8v-1a2 2 0 0 0-2-2 M7 17v2m10-2v2');
  if (participant) {
    const level = participantLevel(participant);
    row.dataset.frame = host || isAdminParticipant(participant) || level >= 60 ? 'gold'
      : level >= 30 ? 'blue' : level >= 10 ? 'silver' : 'violet';
    const mic = document.createElement('span');
    mic.className = 'seat-mic';
    mic.setAttribute('aria-hidden', 'true');
    mic.innerHTML = seatIcon('M9 9V6a3 3 0 0 1 6 0v5 M6 10v2a6 6 0 0 0 10 4m2-5v1l-.2 1 M12 18v3 M3 3l18 18');
    chair.append(avatar(participant.identity, name), mic);
  } else chair.append(mark);
  const caption = document.createElement('span');
  caption.className = 'seat-name' + (isAdminParticipant(participant) ? ' gold-name' : '');
  caption.textContent = participant ? name : String(number);
  caption.title = label;
  const identity = document.createElement('span');
  identity.className = 'voiceIdentity';
  identity.append(caption);
  if (participant) nameBadges(identity,participantLevel(participant),isAdminParticipant(participant),participantBadge(participant),participantRoles(participant),{staffRole:voiceStaffRole(participant)});
  row.append(chair, identity);
  if (host) {
    const role = document.createElement('span');
    role.className = 'seat-role';
    role.textContent = isFeedback(connection)?'Yönetim koltuğu':'Oda sahibi';
    row.append(role);
  }
  return row;
}

async function openPerson(participant,canManage,hasSeat=false,fromListeners=false) {
  const room=connection;
  if(!room)return;
  const card=el('personCard');
  const id=participant.identity;
  const peer={id,participant};
  card.peer=peer;
  const profile=el('personProfile');
  profile.href='/#profil/'+encodeURIComponent(id);
  const name=document.createElement('strong');
  name.id='personProfileName';
  name.textContent=displayName(participant);
  const level=participantLevel(participant);
  const staffRole=voiceStaffRole(participant);
  const admin=staffRole==='management';
  if (admin) name.classList.add('gold-name');
  card.dataset.staffRole=staffRole||'';
  card.dataset.frame=admin || level>=60 ? 'gold' : level>=30 ? 'blue' : level>=10 ? 'silver' : 'violet';
  const badges=document.createElement('span');
  badges.className='voiceIdentity';
  nameBadges(badges,level,admin,participantBadge(participant),participantRoles(participant),{staffRole,hideLevel:staffRole==='moderator'});
  const portrait=avatar(id,name.textContent,true);
  drawVoiceStaffCosmetic(portrait,staffRole);
  profile.replaceChildren(portrait,name,badges,window.memberPresence.badge(id,()=>card.open));
  api('/profile/symbol/'+encodeURIComponent(id)).then(({profile_symbol:value})=>{
    if (card.peer!==peer || !card.open || !['woman','man'].includes(value)) return;
    const label=value==='woman'?'Kadın':'Erkek';
    const icon=document.createElement('span');
    icon.className='profileGenderSymbol';
    icon.dataset.symbol=value;
    icon.setAttribute('role','img');
    icon.setAttribute('aria-label',label);
    icon.title=label;
    name.append(icon);
  }).catch(()=>{});
  el('personCurrentRoom').replaceChildren(window.memberPresence.roomLink(id,()=>card.open));
  const feedback=el('personFeedback');
  feedback.textContent='';
  const shortcuts=window.partygoRoomPersonActions;
  const mention=el('personMention'),friend=el('personFriend'),message=el('personMessage');
  const shortcutAllowed=Boolean(shortcuts?.available({id,viewer:user?.id,participant,actorHidden:room.invisible===true}));
  el('personShortcuts').hidden=!shortcutAllowed;
  const block=el('personBlock');
  const own=id===String(user.id);
  block.hidden=own;
  block.disabled=true;
  block.textContent='Engelle';
  mention.disabled=friend.disabled=true;
  const tag=shortcuts?.mentionFor(participant,displayName(participant));
  shortcuts?.icon(mention,'mention','Odada etiketle');
  shortcuts?.icon(friend,'friend','Arkadaş ekle');
  shortcuts?.messageLink(message,id,false);
  block.onclick=friend.onclick=mention.onclick=message.onclick=null;
  const gift=el('personGift');
  const giftRoom=connection;
  gift.hidden=own || !giftRoom || giftRoom.invisible || !/^[a-f0-9-]{36}$/i.test(id);
  gift.onclick=()=>{
    if(connection!==giftRoom || !giftMembers(giftRoom).some(({person})=>person.identity===id)){
      feedback.textContent='Bu kişi artık odada değil.';return;
    }
    card.close();
    openGifts(id);
  };
  const ban=el('personBan');
  ban.hidden=user.role!=='admin'||isAdminParticipant(participant)||id===user.id;
  ban.disabled=false;
  ban.onclick=async()=>{
    if(ban.hidden||ban.disabled||!confirm(displayName(participant)+' PartyGo’dan banlansın mı?'))return;
    ban.disabled=true;
    try{await action('ban',id);card.close();status('Üye banlandı.');await refresh()}
    catch(error){feedback.textContent=error.message}
    finally{ban.disabled=false}
  };
  const tempBan=el('personRoomBan');
  const myStaffRole=ownVoiceStaffRole();
  tempBan.hidden=own || !myStaffRole || staffRole==='management' ||
    (myStaffRole==='moderator' && staffRole==='moderator') || !/^[a-f0-9-]{36}$/i.test(id);
  const tempButtons=[...tempBan.querySelectorAll('[data-hours]')];
  for(const control of tempButtons){
    control.disabled=false;
    control.onclick=async()=>{
      if(tempBan.hidden||control.disabled||connection!==room||card.peer!==peer)return;
      const hours=Number(control.dataset.hours);
      if(!confirm(displayName(participant)+' hesabının PartyGo erişimi '+hours+' saat durdurulsun mu?'))return;
      for(const other of tempButtons)other.disabled=true;
      try{
        await api('/voice/control',{action:'temporary-ban',room:room.name,target:id,hours,invisible:room.invisible===true});
        if(connection===room)status('Üyenin PartyGo erişimi '+hours+' saat durduruldu.');
        if(card.peer===peer&&card.open)card.close();
        await refresh();
      }catch(error){if(card.peer===peer)feedback.textContent=error.message;}
      finally{if(card.peer===peer)for(const other of tempButtons)other.disabled=false;}
    };
  }
  const delegate=el('personDelegate');
  delegate.hidden=own || room.invisible || isFeedback(room) || !isOwner(room);
  const paintDelegate=()=>{
    const enabled=room.moderators?.includes(id);
    delegate.textContent=enabled?'Oda yetkisini kaldır':'Oda yetkisi ver';
    delegate.setAttribute('aria-pressed',String(Boolean(enabled)));
  };
  paintDelegate();
  delegate.disabled=false;
  delegate.onclick=async()=>{
    if(delegate.hidden||delegate.disabled||connection!==room)return;
    delegate.disabled=true;
    try {
      const result=await api('/voice/control',{action:'room-moderator',room:room.name,target:id,enabled:!room.moderators?.includes(id)});
      room.moderators=result.moderators;
      if(card.peer===peer) {
        paintDelegate();
        feedback.textContent='Oda yetkilileri · '+room.moderators.length+'/5';
      }
    } catch(error) { if(card.peer===peer)feedback.textContent=error.message; }
    finally { if(card.peer===peer)delegate.disabled=false; }
  };
  const inviteMic=el('personInviteMic');
  inviteMic.hidden=!fromListeners||own||room.invisible||!isOwner(room);
  inviteMic.disabled=false;
  inviteMic.onclick=async()=>{
    if(inviteMic.hidden||inviteMic.disabled||connection!==room||card.peer!==peer||!room.remoteParticipants.has(id))return;
    inviteMic.disabled=true;
    try{
      await action('invite',id);
      if(connection===room)status(displayName(participant)+' mikrofona davet edildi.');
      if(card.peer===peer&&card.open)card.close();
    }catch(error){if(card.peer===peer)feedback.textContent=error.message;}
    finally{if(card.peer===peer)inviteMic.disabled=false;}
  };
  const kick=el('personKick');
  const hostId=isFeedback(room)?room.feedbackHostId:room.name.slice(6);
  kick.hidden=own || room.invisible || (!isOwner(room) && !room.moderator && !(fromListeners&&canManage)) || id===hostId || Boolean(staffRole);
  kick.onclick=async()=>{
    if(kick.hidden||connection!==room||!confirm(displayName(participant)+' odadan çıkarılsın mı?'))return;
    try { await action('remove',id); if(card.peer===peer)card.close(); }
    catch(error) { if(card.peer===peer)feedback.textContent=error.message; }
  };
  const moderate=el('personModerate');
  moderate.hidden=!hasSeat||(!own&&!canManage);
  moderate.onclick=()=>{
    card.close();
    if(connection!==room)return;
    clearChairTap();
    selectedSeat=null;
    selectedMember=selectedMember===id?null:id;
    render(room);
    const panel=el('memberTools');
    if(!panel.hidden&&panel.textContent.trim())panel.scrollIntoView({block:'nearest'});
  };
  if (!card.open) card.showModal();
  if (own || !/^[a-f0-9-]{36}$/i.test(id)) return;
  const isCurrent=()=>card.open && card.peer===peer && connection===room;
  const canUseShortcuts=()=>shortcutAllowed&&isCurrent()&&room.remoteParticipants?.has(id)&&
    shortcuts.available({id,viewer:user?.id,participant:room.remoteParticipants.get(id),actorHidden:room.invisible===true});
  const friendship=(operation)=>api('/member-social/friend',{target:id,action:operation});
  const labels=shortcuts?.friendshipLabels||{none:'Arkadaş ekle',friends:'Arkadaşsınız'};
  function paint() {
    block.textContent=peer.blocked?'Engeli kaldır':'Engelle';
    const allowed=canUseShortcuts()&&!peer.blocked&&Boolean(peer.friendship)&&peer.friendship!=='unavailable';
    shortcuts?.icon(friend,'friend',labels[peer.friendship]||labels.none);
    friend.disabled=!allowed||!['none','incoming'].includes(peer.friendship);
    mention.disabled=!allowed||!tag;
    shortcuts?.messageLink(message,id,allowed&&peer.friendship==='friends');
  }
  async function update(operation) {
    block.disabled=friend.disabled=mention.disabled=true;
    shortcuts?.messageLink(message,id,false);
    try {
      const notice=await operation();
      if (isCurrent()) feedback.textContent=notice;
    } catch(error) {
      if (isCurrent()) feedback.textContent=error.message;
    } finally {
      if (isCurrent()) {
        block.disabled=typeof peer.blocked!=='boolean';
        paint();
      }
    }
  }
  friend.onclick=()=>{
    if(!canUseShortcuts()||friend.disabled)return;
    return update(async()=>{
      const {state}=await friendship(peer.friendship==='incoming'?'accept':'request');
      peer.friendship=state;
      return labels[state] || '';
    });
  };
  mention.onclick=()=>{
    if(!canUseShortcuts()||mention.disabled)return;
    if(!shortcuts.insertMention(el('chatInput'),tag,card))feedback.textContent='Etiket için mesajında yeterli yer yok.';
  };
  message.onclick=event=>{
    if(!canUseShortcuts()||peer.blocked||peer.friendship!=='friends'||message.getAttribute('aria-disabled')==='true'){
      event.preventDefault();return;
    }
    card.close();
  };
  block.onclick=()=>update(async()=>{
    const {active}=await api('/member-social/block',{target:id,active:!peer.blocked});
    peer.blocked=active;
    peer.friendship='unavailable';
    if (!active) peer.friendship=(await friendship('status')).state;
    return active?'Üye engellendi.':'Engel kaldırıldı.';
  });
  await update(async()=>{
    const [blockStatus, friendStatus]=await Promise.all([
      api('/member-social/block-status',{target:id}),
      friendship('status'),
    ]);
    peer.blocked=blockStatus.active;
    peer.friendship=friendStatus.state;
    return peer.friendship==='none'?'Mesajlaşmak için önce arkadaşlık isteği gönder.':'';
  });
}

function clearChairTap() {
  if (chairTap) clearTimeout(chairTap.timer);
  chairTap = null;
}

async function takeVoiceSeat(room,number) {
  if(!room||room!==connection||room.seatMovePending)return;
  room.seatMovePending=true;
  try {
    await updateRoom('move',{seat:number});
    if(connection===room){
      selectedSeat=selectedMember=null;
      render(room);
    }
  }catch(error){if(connection===room)status(error.message);}
  finally{room.seatMovePending=false;}
}

function tapChair(room,number,maySit,canManage,keyboard) {
  if(!room||room!==connection)return;
  if(maySit&&!canManage) {
    clearChairTap();
    void takeVoiceSeat(room,number);
    return;
  }
  const show=()=>{
    clearChairTap();
    if(room!==connection)return;
    selectedSeat=selectedSeat===number?null:number;
    selectedMember=null;
    render(room);
    const panel=el('seatActions');
    if(!panel.hidden&&panel.textContent.trim())panel.scrollIntoView({block:'nearest'});
  };
  if(!maySit||keyboard){show();return;}
  if(chairTap?.room===room&&chairTap.number===number){
    clearChairTap();
    void takeVoiceSeat(room,number);
    return;
  }
  clearChairTap();
  chairTap={room,number,timer:setTimeout(show,doubleTapDelay)};
}

function avatar(id, name, withCosmetics=false) {
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = name.trim().split(/\s+/).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase('tr') || 'Ü';
  if (id === 'partygo-support') {
    const logo = document.createElement('img');
    logo.src = '/icon-192.png';
    logo.alt = '';
    avatar.classList.add('supportAvatar');
    avatar.append(logo);
    return avatar;
  }
  if (!/^[a-f0-9-]{36}$/i.test(id || '')) return avatar;
  if (!avatars.has(id)) {
    if (avatars.size >= 100) avatars.delete(avatars.keys().next().value);
    avatars.set(id, api('/live-avatar?id=' + encodeURIComponent(id))
      .then(data => data.avatar).catch(() => null));
  }
  avatars.get(id).then(source => {
    if (typeof source !== 'string') return;
    const image = /^data:image\/(?:jpeg|png|webp|gif);base64,/i.test(source);
    const video = /^data:video\/(?:mp4|webm);base64,/i.test(source);
    if (!image && !video) return;
    const media = document.createElement(image ? 'img' : 'video');
    if (image) media.alt = '';
    else { media.muted = true; media.autoplay = true; media.loop = true; media.playsInline = true; }
    media.addEventListener('error', () => media.remove(), { once: true });
    media.src = source;
    avatar.append(media);
  });
  return withCosmetics ? window.partygoCosmetics?.wrapAvatar(avatar,id)||avatar : avatar;
}

const SupportSpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const supportLanguage = {langs:['tr-TR'],processLocally:true};
let supportRecognition;
let supportRecognitionRetry;
let supportSpeaking = false;

function supportVoiceStatus(room, message) {
  if (connection !== room) return;
  room.supportVoiceStatus = message;
  const label = el('supportVoiceStatus');
  if (label) label.textContent = message;
}

async function prepareSupportRecognition(room, localOnly = false) {
  if (!SupportSpeechRecognition) {
    if (localOnly) return;
    supportVoiceStatus(room,'Ses tanıma yok');
    status('Bu tarayıcı sesli soruyu desteklemiyor. Sohbete @destek yazarak sorabilirsin.');
    return;
  }
  if (room.supportRecognitionMode || room.supportLanguageRequest) return;
  room.supportLanguageRequest = true;
  supportVoiceStatus(room,'Mikrofon hazırlanıyor…');
  try {
    const availability = room.supportLocalFailed ? null :
      await SupportSpeechRecognition.available?.(supportLanguage).catch(() => null);
    if (connection !== room || !room.localParticipant.isMicrophoneEnabled || document.hidden) return;
    if (availability === 'available') room.supportRecognitionMode = 'local';
    else if (localOnly) return;
    else if (confirm('Sesli Destek için tarayıcın, mikrofonun açıkken konuşmanı kendi ses tanıma servisine gönderebilir. PartyGo sohbetine yalnızca “Destek” diye sorduğun soru yazılır. Sesli Destek açılsın mı?')) {
      room.supportRecognitionMode = 'browser';
    } else {
      supportVoiceStatus(room,'Yazılı destek açık');
      status('Sorunu yazılı sohbette @destek ile sorabilirsin.');
    }
    syncSupportRecognition();
  } finally { room.supportLanguageRequest = false; }
}

function stopSupportRecognition() {
  clearTimeout(supportRecognitionRetry);
  const recognition = supportRecognition;
  supportRecognition = null;
  recognition?.abort();
}

function syncSupportRecognition() {
  const room = connection;
  if (!isFeedback(room) || room.invisible || room.state !== 'connected' || document.hidden ||
      el('room').hidden || !room.localParticipant.isMicrophoneEnabled || supportSpeaking) {
    stopSupportRecognition();
    return;
  }
  const mode = room.supportRecognitionMode;
  if (!mode || supportRecognition || Date.now() < (room.supportVoiceRetryAt || 0)) return;
  const track = room.localParticipant.getTrackPublication('microphone')?.track?.mediaStreamTrack;
  if (mode === 'local' && (!track || track.readyState !== 'live')) {
    supportVoiceStatus(room,'Mikrofon hazırlanıyor…');
    return;
  }
  const recognition = new SupportSpeechRecognition();
  if ('processLocally' in recognition) recognition.processLocally = mode === 'local';
  recognition.lang = 'tr-TR';
  recognition.continuous = mode === 'local';
  supportRecognition = recognition;
  recognition.onaudiostart = () => {
    if (supportRecognition === recognition) supportVoiceStatus(room,'Dinliyor · “Destek” diye seslen');
  };
  recognition.onresult = async event => {
    if (supportRecognition !== recognition || connection !== room || supportSpeaking ||
        !room.localParticipant.isMicrophoneEnabled || document.hidden) return;
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (!event.results[i].isFinal) continue;
      const text = event.results[i][0].transcript.trim();
      const call = /^(?:hey\s+)?(?:party\s*go\s+)?destek\b[\s,.:!?]*/i.exec(text);
      if (!call && Date.now() > (room.supportWaitingUntil || 0)) continue;
      const question = (call ? text.slice(call[0].length) : text).trim();
      if (!question) {
        room.supportWaitingUntil = Date.now()+8000;
        supportVoiceStatus(room,'Dinliyor · Sorunu söyle');
        continue;
      }
      room.supportWaitingUntil = 0;
      supportVoiceStatus(room,'Soru alındı');
      const message = '@destek '+question.slice(0,Math.max(0,el('chatInput').maxLength-8));
      try {
        const reply = await api('/voice/control',{action:'chat',room:room.name,message,spoken:true});
        if (connection === room) {
          showSupportReply(reply);
          if (!roomAudioOn) status('Yanıt sohbetten okunabilir. Sesli yanıtı duymak için oda sesini aç.');
        }
      } catch (error) { if (connection === room) status(error.message); }
      return;
    }
  };
  recognition.onerror = event => {
    if (supportRecognition !== recognition) return;
    if (event.error === 'network') {
      room.supportVoiceRetryAt = Date.now()+8000;
      stopSupportRecognition();
      supportVoiceStatus(room,'Ses tanıma bağlantısı yok');
      supportRecognitionRetry = setTimeout(syncSupportRecognition,8100);
      return;
    }
    if (['not-allowed','service-not-allowed','language-not-supported','audio-capture'].includes(event.error)) {
      supportVoiceStatus(room,'Ses tanıma kullanılamıyor');
      room.supportVoiceRetryAt = Infinity;
      stopSupportRecognition();
      if (mode === 'local') {
        room.supportLocalFailed = true;
        room.supportRecognitionMode = null;
        status('Cihaz içi Türkçe tanıma çalışmadı. Mikrofonu kapatıp açarak tarayıcı tanımayı kullanabilirsin.');
      } else status('Sesli soru alınamadı. Mikrofon iznini kontrol et veya sohbete @destek yaz.');
    }
  };
  recognition.onend = () => {
    if (supportRecognition !== recognition) return;
    supportRecognition = null;
    room.supportVoiceRetryAt = Date.now()+1200;
    supportRecognitionRetry = setTimeout(syncSupportRecognition,1250);
  };
  try {
    if (mode === 'local') recognition.start(track);
    else recognition.start();
  }
  catch {
    supportVoiceStatus(room,'Ses tanıma başlatılamadı');
    room.supportVoiceRetryAt = Infinity;
    stopSupportRecognition();
    if (mode === 'local') {
      room.supportLocalFailed = true;
      room.supportRecognitionMode = null;
    }
    status('Sesli soru başlatılamadı. Mikrofonu kapatıp aç veya sohbete @destek yaz.');
  }
}

function speakSupport(text) {
  if (!roomAudioOn || document.hidden || el('room').hidden) return;
  const room = connection;
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
    supportVoiceStatus(room,'Seslendirme yok · Yanıt sohbette');
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'tr-TR';
  const turkish = speechSynthesis.getVoices().find(voice => voice.lang === 'tr-TR') ||
    speechSynthesis.getVoices().find(voice => voice.lang.startsWith('tr'));
  if (turkish) utterance.voice = turkish;
  supportSpeaking = true;
  stopSupportRecognition();
  utterance.onend = utterance.onerror = event => {
    if (event?.type === 'error' && !['canceled','interrupted'].includes(event.error))
      supportVoiceStatus(room,'Seslendirilemedi · Yanıt sohbette');
    supportSpeaking = speechSynthesis.pending;
    syncSupportRecognition();
  };
  speechSynthesis.speak(utterance);
}

function silenceSupport() {
  if (supportSpeaking) window.speechSynthesis?.cancel();
  supportSpeaking = false;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) silenceSupport();
  syncSupportRecognition();
});

function paintAudioControls(room) {
  const micOn = Boolean(room.localParticipant.isMicrophoneEnabled);
  const mic = el('mic');
  mic.disabled = Boolean(room.micChanging);
  mic.setAttribute('aria-pressed', String(micOn));
  mic.setAttribute('aria-label', micOn ? 'Mikrofonu kapat' : 'Mikrofonu aç');
  mic.title = mic.getAttribute('aria-label');
  const audio = el('audio');
  audio.setAttribute('aria-pressed',String(roomAudioOn));
  audio.setAttribute('aria-label',roomAudioOn ? 'Sesi kapat' : 'Sesi aç');
  audio.title = audio.getAttribute('aria-label');
}
function applyRoomAudio(room) {
  window.partygoEntryFx?.setRoomAudio(roomAudioOn);
  for (const audio of el('tracks').querySelectorAll('audio')) audio.muted = !roomAudioOn;
  if (music?.monitor) music.monitor.gain.value = roomAudioOn ? Number(el('volume').value)/100 : 0;
  updateMediaSession(room);
  paintAudioControls(room);
}
const playful = {
  '🤪':['rotate(-25deg)','rotate(25deg)'],
  '🐒':['translate(-125%,-12px) rotate(-20deg)','translate(25%,-32px) rotate(16deg)'],
  '🐥':['translate(-50%,3px) scale(.72)','translate(-50%,-39px) scale(1.12)'],
  '🐸':['translate(-50%,8px) scaleX(1.25)','translate(-50%,-43px) scaleX(.85)'],
  '🦆':['translate(-125%,-5px)','translate(25%,-13px) rotate(-12deg)'],
  '🤡':['translate(-50%,-8px) rotate(-30deg)','translate(-50%,-25px) rotate(33deg)'],
  '🥸':['translate(-50%,-9px) scale(.5)','translate(-50%,-20px) scale(1.32)'],
  '😜':['translate(-50%,-4px) rotate(12deg)','translate(-50%,-24px) rotate(-18deg)'],
};
function paintReactionTargets(host,speakers) {
  const select=el('reactionTarget');
  const selected=select.value;
  const targets=[host,...speakers].filter(Boolean);
  select.replaceChildren(...targets.map(person=>new Option(displayName(person),person.identity)));
  if(targets.some(person=>person.identity===selected))select.value=selected;
}
function floatReaction(emoji,effect,target) {
  const room = connection;
  requestAnimationFrame(()=>{
    if (connection !== room || !room) return;
    const seats=el('room').querySelectorAll('.seat[data-member]');
    const chair = target
      ? [...seats].find(seat=>seat.dataset.member===target)
      : el('room').querySelector('.seat-host');
    if (!chair) return;
    const mark = document.createElement('span');
    mark.className='roomReaction';
    if (knownReactionEffects.has(effect)) mark.dataset.effect=effect;
    mark.setAttribute('aria-hidden','true');
    mark.textContent=emoji;
    chair.append(mark);
    const moves=playful[emoji];
    if(moves)mark.classList.add('playful');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const frames=moves ? [
        {opacity:0,transform:'translate(-50%,8px) scale(.7)'},
        {opacity:1,transform:moves[0],offset:.24},
        {opacity:1,transform:moves[1],offset:.51},
        {opacity:1,transform:moves[0],offset:.72},
        {opacity:0,transform:'translate(-50%,-45px) scale(.76)'},
      ] : [{opacity:0,transform:'translate(-50%,8px) scale(.7)'},{opacity:1,transform:'translate(-50%,-8px)',offset:.23},{opacity:0,transform:'translate(-50%,-43px) scale(1.25)'}];
      mark.animate?.(frames,1700);
    }
    setTimeout(()=>mark.remove(),1700);
  });
}
const videoReactionCatalog=window.partyGoVideoReactions || {};
const videoReactionMember=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const videoReactionTopic='partygo.voice-video-reaction';
const reduceVideoReaction=matchMedia('(prefers-reduced-motion: reduce)');
const activeVideoReactions=new Map();
let videoReactionSending=false;
let videoReactionNotice='';
function videoReactionAvatar(room,participant){
  if(!participant||participant.permissions?.hidden===true||!videoReactionMember.test(participant.identity||''))return null;
  return [...el('seats').querySelectorAll('.seat[data-member]')]
    .find(node=>node.dataset.member===participant.identity)?.querySelector('.chair > .avatar')||null;
}
function stopVideoReaction(play){
  if(!play)return;
  if(activeVideoReactions.get(play.member)===play)activeVideoReactions.delete(play.member);
  clearTimeout(play.timer);
  if(play.video){
    try{play.video.pause();play.video.removeAttribute('src');play.video.load();}catch{}
  }
  play.layer.remove();
}
function clearVideoReactions(room=connection){
  for(const play of activeVideoReactions.values())stopVideoReaction(play);
  if(room)room.videoReactionSince=Math.max(room.videoReactionSince||0,Date.now()+(room.videoReactionClock||0));
}
function videoReactionParticipant(room,member){
  return room.localParticipant?.identity===member?room.localParticipant:room.remoteParticipants.get(member);
}
function retainSeatVideoReactions(room){
  for(const play of activeVideoReactions.values()){
    const participant=room===play.room?videoReactionParticipant(room,play.member):null;
    const avatar=participant?.sid===play.sid?videoReactionAvatar(room,participant):null;
    if(!avatar||document.hidden||el('room').hidden)stopVideoReaction(play);
    else if(play.layer.parentElement!==avatar)avatar.append(play.layer);
  }
}
function displayVideoReaction(room,event){
  if(room!==connection||room.state!=='connected'||document.hidden||el('room').hidden||
    event?.type!=='video-reaction'||!videoReactionMember.test(event.id||'')||!videoReactionMember.test(event.member||'')||
    typeof event.reactionId!=='string'||!Object.hasOwn(videoReactionCatalog,event.reactionId)||
    typeof event.sid!=='string'||!event.sid||event.sid.length>100||!Number.isFinite(event.at))return;
  const now=Date.now()+(room.videoReactionClock||0);
  if(event.at<(room.videoReactionSince||0)||event.at<now-4800||event.at>now+5000)return;
  const seen=room.seenVideoReactions ||= new Set();
  if(seen.has(event.id))return;
  const participant=videoReactionParticipant(room,event.member);
  const avatar=participant?.sid===event.sid?videoReactionAvatar(room,participant):null;
  if(!avatar)return;
  seen.add(event.id);
  while(seen.size>120)seen.delete(seen.values().next().value);
  const last=activeVideoReactions.get(event.member);
  if(last&&last.at>event.at)return;
  stopVideoReaction(last);
  if(activeVideoReactions.size>=4)stopVideoReaction(activeVideoReactions.values().next().value);
  const layer=document.createElement('span');
  layer.className='pgSeatVideoReaction';
  layer.dataset.reaction=event.reactionId;
  layer.setAttribute('aria-hidden','true');
  const poster=document.createElement('img');
  poster.className='pgSeatVideoPoster';poster.alt='';poster.decoding='async';
  poster.addEventListener('error',()=>poster.remove(),{once:true});
  poster.src='/reaction-media/'+event.reactionId+'.webp';
  layer.append(document.createTextNode('🎬'),poster);
  const play={room,member:event.member,sid:event.sid,at:event.at,layer,video:null,timer:null};
  activeVideoReactions.set(event.member,play);
  avatar.append(layer);
  play.timer=setTimeout(()=>stopVideoReaction(play),2330);
  if(!reduceVideoReaction.matches){
    const video=document.createElement('video');
    play.video=video;video.className='pgSeatVideoPlayer';
    video.muted=true;video.defaultMuted=true;video.playsInline=true;
    video.disablePictureInPicture=true;video.disableRemotePlayback=true;
    video.preload='auto';
    video.addEventListener('playing',()=>layer.dataset.playing='true');
    for(const type of ['waiting','stalled','error','pause'])video.addEventListener(type,()=>delete layer.dataset.playing);
    video.addEventListener('ended',()=>stopVideoReaction(play),{once:true});
    video.src='/reaction-media/'+event.reactionId+'.mp4';
    layer.append(video);
    video.play().catch(()=>{delete layer.dataset.playing;});
  }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearVideoReactions();});
reduceVideoReaction.addEventListener?.('change',()=>clearVideoReactions());

function paintVideoReactionPicker(room){
  const ready=Boolean(room&&room===connection&&!room.invisible&&!el('room').hidden&&videoReactionAvatar(room,room.localParticipant));
  for(const control of el('voiceVideoReactionChoices').querySelectorAll('button'))control.disabled=!ready||videoReactionSending;
  const helper=el('voiceVideoReactionHint');
  const next=videoReactionNotice||(ready?'Seçtiğin video kendi profil resminin içinde oynar.':'Video tepkisi için mikrofon koltuğuna otur.');
  if(helper.textContent!==next)helper.textContent=next;
}
function chooseReactionTab(mode,focus=false){
  const video=mode==='video';
  const selected=el(video?'voiceVideoTab':'voiceEmojiTab');
  const other=el(video?'voiceEmojiTab':'voiceVideoTab');
  selected.setAttribute('aria-selected','true');selected.tabIndex=0;
  other.setAttribute('aria-selected','false');other.tabIndex=-1;
  el('voiceVideoPanel').hidden=!video;
  el('voiceEmojiPanel').hidden=video;
  el('emojiTray').dataset.mode=mode;
  if(video)paintVideoReactionPicker(connection);
  if(focus)selected.focus();
}
function initVoiceVideoReactions(){
  const emojiTab=el('voiceEmojiTab'),videoTab=el('voiceVideoTab');
  videoTab.hidden=!Object.keys(videoReactionCatalog).length;
  emojiTab.onclick=()=>chooseReactionTab('emoji');
  videoTab.onclick=()=>chooseReactionTab('video');
  for(const control of [emojiTab,videoTab])control.addEventListener('keydown',event=>{
    if(videoTab.hidden||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();
    chooseReactionTab(event.key==='Home'?'emoji':event.key==='End'?'video':control===emojiTab?'video':'emoji',true);
  });
  for(const [id,item] of Object.entries(videoReactionCatalog)){
    const choice=button('',async()=>{
      const room=connection;
      if(!room||room.invisible||videoReactionSending||!videoReactionAvatar(room,room.localParticipant))return;
      cancelVoiceRoomSwipe();
      videoReactionSending=true;videoReactionNotice='';
      paintVideoReactionPicker(room);
      try{
        const event=await api('/voice/control',{action:'video-reaction',room:room.name,reactionId:id});
        if(room!==connection)return;
        el('emojiTray').hidden=true;
        el('emojiButton').setAttribute('aria-expanded','false');
        el('emojiButton').focus({preventScroll:true});
        displayVideoReaction(room,event);
      }catch(error){
        if(room===connection)videoReactionNotice=error.message||'Video tepkisi gönderilemedi.';
      }finally{
        videoReactionSending=false;
        paintVideoReactionPicker(connection);
      }
    });
    choice.className='pgVideoReactionChoice';
    choice.dataset.reaction=id;
    choice.setAttribute('aria-label',item.title+' video tepkisi gönder');
    choice.title=item.title;
    const art=document.createElement('span');art.className='pgVideoReactionThumb';art.textContent='🎬';
    const image=document.createElement('img');image.alt='';image.loading='lazy';image.decoding='async';
    image.addEventListener('error',()=>image.remove(),{once:true});
    image.src='/reaction-media/'+id+'.webp';
    art.append(image);
    const title=document.createElement('span');title.textContent=item.title;
    choice.append(art,title);
    el('voiceVideoReactionChoices').append(choice);
  }
  chooseReactionTab('emoji');
}

function liveVoiceChatNow(room){
  return room.chatClock?room.chatClock.server+Math.max(0,performance.now()-room.chatClock.at):0;
}
function resetVoiceChat(){
  clearTimeout(voiceChatTimer);
  chatSeen.clear();
  el('chatLog').replaceChildren();
}
function advanceVoiceChat(room){
  if(connection!==room||!room?.chatView)return;
  const view=room.chatView;
  const serverNow=liveVoiceChatNow(room);
  const currentStart=Math.floor(serverNow/voiceChatWindow)*voiceChatWindow;
  if(currentStart>view.start){
    resetVoiceChat();
    view.start=currentStart;
    view.floor=Math.max(view.floor,currentStart);
    view.endsAt=currentStart+voiceChatWindow;
    showChat([]);
  }
  clearTimeout(voiceChatTimer);
  voiceChatTimer=setTimeout(()=>advanceVoiceChat(room),Math.max(10,view.endsAt-serverNow+2));
}
function syncVoiceChat(room,response){
  if(connection!==room)return false;
  const view=response.chatView, sample=response.serverNow;
  if(!view||typeof view.key!=='string'||![sample,view.start,view.floor,view.endsAt].every(Number.isFinite)||
    view.start%voiceChatWindow!==0||view.endsAt!==view.start+voiceChatWindow)return false;
  const current=room.chatView;
  if(current&&sample<current.sample&&current.key!==view.key)return false;
  if(!current||current.key!==view.key){
    resetVoiceChat();
    room.chatView={...view,sample};
  }else{
    if(view.start>current.start){resetVoiceChat();current.start=view.start;current.endsAt=view.endsAt;}
    current.floor=Math.max(current.floor,view.floor,current.start);
    current.sample=Math.max(current.sample,sample);
  }
  room.chatClock={server:Math.max(sample,liveVoiceChatNow(room)),at:performance.now()};
  advanceVoiceChat(room);
  return true;
}
function showSupportReply(result) {
  const room=connection;
  if(!room||!syncVoiceChat(room,result))return;
  showChat(result.supportReply?[result,result.supportReply]:[result],true,result.serverNow);
}

function showChat(messages, forceScroll = false, serverNow = null) {
  const room=connection,view=room?.chatView;
  if(!view)return;
  const log = el('chatLog');
  const clock=liveVoiceChatNow(room);
  const activeStart=Math.max(view.start,Math.floor(clock/voiceChatWindow)*voiceChatWindow);
  messages=messages.filter(event=>typeof event?.id==='string'&&Number.isFinite(event.at)&&event.at>=Math.max(view.floor,activeStart)&&event.at<activeStart+voiceChatWindow);
  if (messages.length) log.querySelector('.chat-empty')?.remove();
  else if (!log.children.length) log.append(Object.assign(item('Henüz mesaj yok.'),{className:'chat-empty'}));
  const follow = forceScroll || log.scrollHeight - log.scrollTop - log.clientHeight < 35;
  for (const event of messages) {
    if (chatSeen.has(event.id)) continue;
    const row = item('');
    const name = document.createElement('strong');
    name.textContent = event.admin ? 'ARAS' : event.name;
    if (event.support) name.classList.add('supportChatName');
    else {
      const peer=event.member===user?.id?connection?.localParticipant:connection?.remoteParticipants.get(event.member);
      const staffRole=Object.hasOwn(event,'staffRole')?event.staffRole:voiceStaffRole(peer);
      nameBadges(name,event.level,event.admin,event.badge,event.roles,{staffRole});
    }
    if (event.admin) name.className = 'gold-name';
    const content = document.createElement('span');
    const message = document.createElement('span');
    if(window.partygoRoomPersonActions)window.partygoRoomPersonActions.addressMentions(message,event.text);
    else message.textContent=event.text;
    if (event.admin) message.classList.add('adminChatText');
    if (event.reaction) {
      message.classList.add('chatReaction');
      if (Math.abs(clock-event.at)<7000) floatReaction(event.text,event.effect,event.target);
    }
    content.append(name,' ',message);
    if (event.support && ['/yayinci#guildName','/sesli-odalar','/canli','/'].includes(event.href)) {
      const link = document.createElement('a');
      link.href = event.href;
      link.textContent = ' İlgili bölümü aç →';
      content.append(link);
    }
    if(event.reaction && event.targetName) {
      const target=document.createElement('span');
      target.className='reactionTargetName';
      target.textContent=' → '+event.targetName;
      content.append(target);
    }
    row.append(avatar(event.member, event.name), content);
    chatSeen.set(event.id, row);
    log.append(row);
    if (event.support && event.spoken && serverNow !== null && clock-event.at < 12000 && event.at<=clock+1200)
      speakSupport(event.text);
    if (chatSeen.size > 50) {
      const first = chatSeen.keys().next().value;
      chatSeen.get(first).remove();
      chatSeen.delete(first);
    }
  }
  if (follow) log.scrollTop = log.scrollHeight;
}

function showGift(event) {
  if (event?.type !== 'gift' || !Object.hasOwn(giftCatalog, event.gift) ||
      typeof event.id !== 'string' || giftSeen.has(event.id)) return;
  giftSeen.add(event.id);
  // Existing authenticated send response or server-origin LiveKit gift packet.
  // Use it only as a refresh signal; its payload is never used as a score.
  requestGiftScoreRefresh(connection);
  if (giftSeen.size > 60) giftSeen.delete(giftSeen.keys().next().value);
  if (el('room').hidden) return;
  const caption = (event.sender || 'Üye') + ' → ' + (event.recipient || 'Oda sahibi') + ' · ' + giftCatalog[event.gift].name;
  const hasRibbon=window.partygoGiftRibbon?.local(event,'voice');
  window.alsatGiftEffects?.dismiss(voiceGiftScene);
  voiceGiftScene=window.alsatGiftEffects?.play(event.gift,caption);
  if(!hasRibbon){
    const notice=el('giftNotice');
    notice.textContent=caption;
    notice.hidden=false;
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
      notice.animate?.([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],240);
    clearTimeout(giftNoticeTimer);
    giftNoticeTimer=setTimeout(()=>{notice.hidden=true;},6000);
  }
}

function giftArtNode(id) {
  return window.alsatGiftEffects.thumbnail(id,'giftArt');
}
const giftRecipients=new Set();
const giftRecipientCards=new Map();
let giftDirectRecipient=null;
function giftMembers(room) {
  const owner=isFeedback(room)?room.feedbackHostId:room.name.slice(6);
  const members=[room.localParticipant,...room.remoteParticipants.values()].filter(p=>/^[a-f0-9-]{36}$/i.test(p.identity));
  const hasMic=p=>p.identity===owner||hasRoomMic(p);
  return members.sort((a,b)=>Number(hasMic(b))-Number(hasMic(a))).map(person=>({person,mic:hasMic(person)}));
}
function paintGiftRecipients(room) {
  const members=giftMembers(room);
  const list=el('giftRecipientList');
  const summary=el('giftRecipientSummary');
  const all=el('giftPickAll');
  const change=el('giftChangeRecipient');
  const liveIds=new Set(members.map(({person})=>person.identity));
  const shown=giftDirectRecipient?members.filter(({person})=>person.identity===giftDirectRecipient):members;
  const shownIds=new Set(shown.map(({person})=>person.identity));
  if(!giftDirectRecipient)for(const id of giftRecipients)if(!liveIds.has(id))giftRecipients.delete(id);
  for(const [id,view] of giftRecipientCards)if(!shownIds.has(id)){view.card.remove();giftRecipientCards.delete(id);}
  const update=()=>{
    for(const [id,{card}] of giftRecipientCards)card.setAttribute('aria-pressed',String(giftRecipients.has(id)));
    const names=members.filter(({person})=>giftRecipients.has(person.identity)).map(({person})=>displayName(person));
    summary.textContent=giftDirectRecipient&&!names.length?'Alıcı odadan ayrıldı. Başka bir alıcı seç.':
      names.length===1?'Alıcı: '+names[0]:names.length>1?names.length+' alıcı seçildi':'Bir veya birkaç alıcı seç.';
  };
  const order=[];
  for(const {person,mic} of shown){
    const id=person.identity,name=displayName(person);
    let view=giftRecipientCards.get(id);
    if(!view){
      const card=button('',()=>{
        if(connection!==room||giftDirectRecipient)return;
        if(giftRecipients.has(id))giftRecipients.delete(id);
        else if(giftRecipients.size<20)giftRecipients.add(id);
        else {el('giftError').textContent='En fazla 20 alıcı seçebilirsin.';return}
        el('giftError').textContent='';
        paintGiftRecipients(room);
      });
      card.className='giftRecipientCard';
      card.dataset.recipient=id;
      const label=document.createElement('span');
      card.append(avatar(id,name),label);
      view={card,label};
      giftRecipientCards.set(id,view);
    }
    view.label.textContent=(mic?'🎙 ':'')+name+(person===room.localParticipant?' (sen)':'');
    view.label.title=name;
    view.card.setAttribute('aria-disabled',String(Boolean(giftDirectRecipient)));
    order.push(view.card);
  }
  order.forEach((card,index)=>{if(list.children[index]!==card)list.insertBefore(card,list.children[index]||null);});
  all.hidden=Boolean(giftDirectRecipient);
  const micIds=members.filter(item=>item.mic).map(({person})=>person.identity);
  all.disabled=!micIds.length||micIds.length>20;
  all.title=micIds.length>20?'Toplu gönderimde en fazla 20 kişi seçilebilir.':'';
  all.onclick=()=>{
    if(connection!==room||giftDirectRecipient||all.disabled)return;
    giftRecipients.clear();
    for(const id of micIds)giftRecipients.add(id);
    el('giftError').textContent='';
    update();
  };
  change.hidden=!giftDirectRecipient;
  change.onclick=()=>{giftDirectRecipient=null;el('giftError').textContent='';paintGiftRecipients(room);};
  update();
}
el('giftDialog').addEventListener('close',()=>{
  if(el('giftDialog').open)return;
  giftRecipients.clear();
  giftDirectRecipient=null;
  el('giftRecipientList').replaceChildren();
  giftRecipientCards.clear();
});
const voiceGiftTopup=window.setupGiftTopup({
  el,
  api:(path,data)=>api('/live-gifts'+path,data),
  refresh:openGifts,
  message:el('giftError'),
  async operation(action) {
    const submit=el('giftTopupForm').querySelector('button');
    if(submit.disabled)return;
    submit.disabled=true;
    el('giftError').textContent='';
    try{await action()}
    catch(error){el('giftError').textContent=error.message}
    finally{submit.disabled=false}
  },
});
async function openGifts(recipient) {
  const room=connection;
  if(!room||room.invisible||giftBusy)return;
  const dialog=el('giftDialog');
  const error=el('giftError');
  const choices=el('giftChoices');
  error.textContent='';
  choices.replaceChildren();
  if (typeof recipient === 'string') {
    giftRecipients.clear();
    giftDirectRecipient=recipient;
    giftRecipients.add(recipient);
  }
  paintGiftRecipients(room);
  el('giftBalance').textContent='Bakiye yükleniyor…';
  if(!dialog.open)dialog.showModal();
  try {
    const data=await api('/live-gifts');
    if(connection!==room||!dialog.open)return;
    voiceGiftTopup.render(data);
    el('giftBalance').textContent=data.admin?'Yönetim · Sınırsız hediye':'Bakiye · '+data.balance+' jeton';
    for(const [id,price] of Object.entries(data.gifts)) {
      if(!Object.hasOwn(giftCatalog,id))continue;
      const label=giftCatalog[id].name;
      const xp=data.admin?0:data.giftXp[id];
      const tile=button('',async()=>{
        if(giftBusy||connection!==room||!dialog.open)return;
        const selected=giftMembers(room).filter(({person})=>giftRecipients.has(person.identity));
        const count=selected.length;
        if(!count){error.textContent=giftDirectRecipient?'Alıcı odadan ayrıldı. Başka bir alıcı seç.':'Bir alıcı seç.';return}
        if(!data.admin){
          const target=count===1?displayName(selected[0].person):count+' kişi';
          if(!confirm(target+' → '+label+' · '+(price*count).toLocaleString('tr-TR')+' jeton. Gönderilsin mi?'))return;
        }
        const recipients=selected.map(({person})=>person.identity);
        giftBusy=true;
        error.textContent='';
        try {
          const result=await api('/live-gifts/send',{room:room.name,gift:id,recipients,price});
          if(connection!==room)return;
          dialog.close();
          showGift(result.event);
          if(result.xp)status('Hediye gönderildi · +'+result.xp+' XP');
        } catch(failure){error.textContent=failure.message}
        finally{giftBusy=false}
      });
      tile.className='giftTile';
      const title=document.createElement('strong');
      title.textContent=label;
      const cost=document.createElement('small');
      cost.textContent=(data.admin?'Ücretsiz':price+' jeton')+' · '+xp+' XP';
      tile.append(giftArtNode(id),title,cost);
      choices.append(tile);
    }
  } catch(failure){error.textContent=failure.message}
}

async function remove(participant) {
  if (voiceStaffRole(participant))return;
  if (confirm(displayName(participant) + ' odadan çıkarılsın mı?')) await action('remove', participant.identity);
}

function musicVolume() {
  const volume = Number(el('volume').value) / 100;
  for (const audio of el('tracks').querySelectorAll('audio[data-music]')) audio.volume = volume;
  if (music?.monitor) music.monitor.gain.value = roomAudioOn ? volume : 0;
}

function attach(track) {
  const audio = track.attach();
  audio.muted = !roomAudioOn;
  if (track.source === window.LivekitClient.Track.Source.ScreenShareAudio) audio.dataset.music = '';
  el('tracks').append(audio);
  musicVolume();
}

const musicQueue=[];
const maxSongs=100;
const maxSongBytes=20*1024*1024;

function renderMusic(){
  const list=el('musicQueue');
  list.replaceChildren();
  el('musicCount').textContent=musicQueue.length+' / '+maxSongs+' parça';
  el('musicFile').disabled=musicQueue.length>=maxSongs;
  el('play').disabled=musicBusy||!musicQueue.length;
  el('stopMusic').disabled=!music;
  const current=musicQueue.indexOf(music?.file);
  el('nextMusic').disabled=musicBusy||current<0||current>=musicQueue.length-1;
  for(const [index,file] of musicQueue.entries()){
    const row=document.createElement('li');
    const name=document.createElement('span');
    name.textContent=(index===current?'▶ ':'')+file.name;
    const play=button('Çal',()=>playMusic(file));
    play.disabled=musicBusy;
    const remove=button('Kaldır',()=>{
      if(music?.file===file)stopMusic();
      musicQueue.splice(musicQueue.indexOf(file),1);
      renderMusic();
    });
    remove.disabled=musicBusy;
    row.append(name,play,remove);
    list.append(row);
  }
}

function releaseSong(active){
  active.audio.onended=null;
  active.audio.onerror=null;
  active.audio.pause();
  active.audio.removeAttribute('src');
  active.audio.load();
  if(active.url)URL.revokeObjectURL(active.url);
  active.url=null;
}

async function stopMusic(){
  const active=music;
  if(!active)return;
  music=null;
  releaseSong(active);
  active.track.stop();
  renderMusic();
  await active.room.localParticipant.unpublishTrack(active.track).catch(()=>{});
  await active.context.close().catch(()=>{});
}

async function startSong(active,file){
  releaseSong(active);
  active.file=file;
  active.url=URL.createObjectURL(file);
  active.audio.src=active.url;
  active.audio.onended=()=>{
    if(music===active)advanceMusic(active);
  };
  active.audio.onerror=()=>{
    if(music===active&&!musicBusy)advanceMusic(active);
  };
  await active.audio.play();
  if(music===active){
    status('Çalıyor · '+file.name);
    renderMusic();
  }
}

async function advanceMusic(active){
  if(music!==active||musicBusy)return;
  const next=musicQueue[musicQueue.indexOf(active.file)+1];
  if(next)await playMusic(next);
  else{
    await stopMusic();
    status('Çalma listesi bitti.');
  }
}

async function playMusic(first=musicQueue[0]){
  const room=connection;
  if(!first||!room||!canPlayRoomMedia(room)||musicBusy)return;
  musicBusy=true;
  renderMusic();
  let active=music;
  let context;
  try{
    if(!active){
      const AudioContext=window.AudioContext||window.webkitAudioContext;
      context=new AudioContext();
      await context.resume();
      if(connection!==room)throw Error('Oda bağlantısı kapandı.');
      if (!isOwner(room)) await action('room-music');
      if(connection!==room)throw Error('Oda bağlantısı kapandı.');
      const audio=new Audio();
      const source=context.createMediaElementSource(audio);
      const destination=context.createMediaStreamDestination();
      const monitor=context.createGain();
      monitor.gain.value=roomAudioOn?Number(el('volume').value)/100:0;
      source.connect(destination);
      source.connect(monitor);
      monitor.connect(context.destination);
      const track=destination.stream.getAudioTracks()[0];
      active={context,audio,track,room,monitor};
      music=active;
      renderMusic();
      await room.localParticipant.publishTrack(track,{
        name:'oda-muzigi',source:window.LivekitClient.Track.Source.ScreenShareAudio,
        dtx:false,forceStereo:true,
      });
      if(music!==active||connection!==room){
        track.stop();
        await room.localParticipant.unpublishTrack(track).catch(()=>{});
        return;
      }
    }
    const start=musicQueue.indexOf(first);
    for(const file of musicQueue.slice(start)){
      if(music!==active||connection!==room)return;
      try{await startSong(active,file);return}
      catch{if(music===active)status('Çalınamadı · '+file.name)}
    }
    if(music===active){
      await stopMusic();
      status('Listede çalınabilecek başka parça kalmadı.');
    }
  }catch(error){
    if(active&&music===active)await stopMusic();
    else if(context)await context.close().catch(()=>{});
    if(connection===room)status(error.message||'Oda müziği başlatılamadı.');
  }finally{
    musicBusy=false;
    renderMusic();
  }
}

function updateMediaSession(room){
  if(!navigator.mediaSession)return;
  if(room&&roomAudioOn&&typeof MediaMetadata==='function'){
    const title=el('roomName').textContent||'Sesli oda';
    if(navigator.mediaSession.metadata?.title!==title)
      navigator.mediaSession.metadata=new MediaMetadata({title,artist:'PartyGo · Sesli oda'});
    navigator.mediaSession.playbackState='playing';
  }else{
    navigator.mediaSession.metadata=null;
    navigator.mediaSession.playbackState='none';
  }
}

function minimizeRoom(minimized){
  if(!connection)return;
  if(minimized){
    closeRoomMenu();
    window.partygoCosmetics?.clearArrivals(el('voiceCosmeticArrivals'));
    window.partygoGiftRibbon?.clearLocal();
    window.alsatGiftEffects?.dismiss(voiceGiftScene);
    clearVideoReactions();
  }
  el('room').hidden=minimized;
  el('minimizedRoom').hidden=!minimized;
  syncSupportRecognition();
  if(minimized){
    silenceSupport();
    const home=el('minimizedHome');
    if(!home.hasAttribute('src'))home.src='/sesli-oda-anasayfa';
    const restore=el('restoreRoom');
    restore.setAttribute('aria-label',(el('roomName').textContent||'Sesli oda')+' odasına dön');
    restore.focus();
  }else{
    if(roomAudioOn)window.partygoEntryFx?.primeAudio();
    el('leave').focus();
  }
}

let youtubeSession;
let youtubeApi;
let youtubeStateAt = 0;

function youtubeId(input) {
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    let id;
    if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
    else if (['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)) {
      id = url.pathname === '/watch' ? url.searchParams.get('v') :
        url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)$/)?.[1];
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
}

function loadYoutubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!youtubeApi) youtubeApi = new Promise((resolve,reject)=>{
    const script = document.createElement('script');
    const timer = setTimeout(()=>fail(),12000);
    const fail = ()=>{
      clearTimeout(timer);
      script.remove();
      youtubeApi = null;
      reject(new Error('YouTube oynatıcısına bağlanılamadı.'));
    };
    window.onYouTubeIframeAPIReady = ()=>{
      clearTimeout(timer);
      resolve(window.YT);
    };
    script.onerror = fail;
    script.src = 'https://www.youtube.com/iframe_api';
    document.head.append(script);
  });
  return youtubeApi;
}

function youtubePosition(session) {
  return Math.max(0,(session.serverAt + performance.now() - session.receivedAt - session.startedAt)/1000);
}

function syncYoutube(session, manual = false) {
  const player = session?.ready ? session.player : null;
  if (!player) return;
  const position = youtubePosition(session);
  const duration = player.getDuration();
  if (duration > 0 && position >= duration) return;
  if (manual || (player.getPlayerState() === 1 && Math.abs(player.getCurrentTime()-position)>5)) {
    player.seekTo(position,true);
    if (manual) player.playVideo();
  }
}

function renderYoutube(video, serverNow = 0) {
  if (serverNow && serverNow < youtubeStateAt) return;
  youtubeStateAt = serverNow;
  el('roomYoutubeStop').disabled = !video;
  if (!video || !connection || connection.invisible) {
    youtubeSession?.player?.destroy();
    youtubeSession = null;
    el('roomYoutubePlayer').replaceChildren();
    el('roomYoutube').hidden = true;
    return;
  }
  if (youtubeSession?.id === video.id) {
    youtubeSession.serverAt = serverNow;
    youtubeSession.receivedAt = performance.now();
    syncYoutube(youtubeSession);
    return;
  }
  youtubeSession?.player?.destroy();
  const session = {...video,serverAt:serverNow,receivedAt:performance.now()};
  youtubeSession = session;
  el('roomYoutube').hidden = false;
  el('roomYoutubeStatus').textContent = '';
  const frame = document.createElement('iframe');
  frame.title = 'YouTube · Birlikte izle';
  frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
  frame.allowFullscreen = true;
  const params = new URLSearchParams({autoplay:1,playsinline:1,enablejsapi:1,origin:location.origin,
    start:Math.floor(youtubePosition(session))});
  frame.src = 'https://www.youtube.com/embed/'+video.videoId+'?'+params;
  el('roomYoutubePlayer').replaceChildren(frame);
  loadYoutubeApi().then(YT=>{
    if (youtubeSession!==session) return;
    session.player = new YT.Player(frame,{
      events:{
        onReady(event) {
          session.player = event.target;
          session.ready = true;
        },
        onAutoplayBlocked() {
          if (youtubeSession===session) el('roomYoutubeStatus').textContent='Videoyu oynatmak için dokun.';
        },
        onStateChange(event) {
          if (youtubeSession!==session) return;
          if (event.data===1) {
            el('roomYoutubeStatus').textContent='';
            syncYoutube(session);
          }
        },
        onError() {
          if (youtubeSession===session) el('roomYoutubeStatus').textContent='Bu video oda içinde oynatılamıyor.';
        }
      }
    });
  }).catch(error=>{
    if (youtubeSession===session) el('roomYoutubeStatus').textContent=error.message;
  });
}

async function updateYoutube(videoId) {
  const room = connection;
  if (!room || !canPlayRoomMedia(room)) return;
  try {
    const result = await api('/voice/control',{action:'youtube',room:room.name,videoId});
    if (connection!==room) return;
    renderYoutube(result.youtube,result.serverNow);
    closeRoomMenu();
  } catch(error) { status(error.message); }
}

el('roomYoutubeLink').onclick=()=>{
  if (!connection || !canPlayRoomMedia(connection)) return;
  try { localStorage.setItem('partygo-youtube-room:'+user.id, JSON.stringify({name:connection.name,until:Date.now()+30*60_000})); } catch {}
};

function readYoutubeShare(query) {
  const urls = [query.get('yt_url'), query.get('yt_text')].flatMap(value =>
    value?.slice(0,4000).match(/https:\/\/[^\s<>"']+/g) || []);
  const videoId = urls.map(url=>youtubeId(url.replace(/[),.]+$/,''))).find(Boolean);
  const clean = new URL(location.href);
  for (const key of ['yt_url','yt_text','yt_title']) clean.searchParams.delete(key);
  history.replaceState(history.state,'',clean);
  if (!videoId) {
    status('Paylaşılan içerikte oynatılabilir bir YouTube video bağlantısı bulunamadı.');
    return;
  }
  const title = query.get('yt_title')?.trim().slice(0,160);
  let destination;
  try {
    const key='partygo-youtube-room:'+user.id;
    const selection=JSON.parse(localStorage.getItem(key));
    localStorage.removeItem(key);
    if(selection?.until>Date.now())destination=selection.name;
  } catch {}
  el('roomYoutubeShareName').textContent = title || 'Seçtiğin video sesli odada açılacak.';
  const dialog=el('roomYoutubeShare');
  dialog.returnValue='cancel';
  dialog.addEventListener('close',async()=>{
    if (dialog.returnValue!=='play') return;
    const resume=savedRoom();
    const target=destination || 'voice-'+user.id;
    if (!connection) {
      if (resume?.name===target && !resume.invisible && resume.until>Date.now())
        await join(target,false,null,resume);
      if (!connection) await join(target);
    }
    if (connection?.name!==target || !canPlayRoomMedia(connection)) {
      status('Bu odada YouTube videosu açmak için oda yetkisi gerekli.');
      return;
    }
    await updateYoutube(videoId);
  },{once:true});
  dialog.showModal();
}
el('roomYoutubeStop').onclick = ()=>updateYoutube(null);
el('roomYoutubeSync').onclick = ()=>syncYoutube(youtubeSession,true);

function clearRoomView() {
  clearVideoReactions();
  videoReactionNotice='';
  chooseReactionTab('emoji');
  stopSupportRecognition();
  silenceSupport();
  renderYoutube(null);
  if (el('leaveRoomDialog').open) el('leaveRoomDialog').close();
  if (!el('roomGameConsole').hidden) el('roomGamesClose').click();
  el('emojiTray').hidden = true;
  paintPerks(basicPerks);
  el('emojiButton').setAttribute('aria-expanded','false');
  appearanceKey = undefined;
  el('roomAppearanceForm').reset();
  stopMusic();
  selectedMember = null;
  selectedSeat = null;
  seatState = { seats:{}, lockedSeats:[] };
  rosterKey = '';
  avatars.clear();
  resetVoiceChat();
  giftSeen.clear();
  window.alsatGiftEffects?.dismiss(voiceGiftScene);
  window.partygoGiftRibbon?.clearLocal();
  clearChairTap();
  recentAdminEntries.clear();
  window.partygoEntryFx?.clear();
  window.partygoCosmetics?.clearArrivals(el('voiceCosmeticArrivals'));
  clearTimeout(adminEntryTimer);
  el('adminEntry').hidden = true;
  closeRoomMenu();
  clearTimeout(giftNoticeTimer);
  el('chatLog').replaceChildren();
  el('chatForm').reset();
  el('giftNotice').hidden = true;
  if (el('giftDialog').open) el('giftDialog').close();
  if (el('personCard').open) el('personCard').close();
  if (el('listenerSupportCard').open) el('listenerSupportCard').close();
  el('tracks').replaceChildren();
}

function disconnected(room, message) {
  if (connection !== room) return;
  connection = null;
  clearRoomView();
  el('minimizedRoom').hidden=true;
  document.body.classList.remove('in-room');
  window.partygoRoomInvitations?.setRoom('');
  roomAudioOn = false;
  window.partygoEntryFx?.setRoomAudio(false);
  updateMediaSession(null);
  el('room').hidden = true;
  el('directory').hidden = false;
  el('open').hidden = false;
  status(message);
}

async function applyDefaultMicrophone(room) {
  if (connection !== room || room.state !== 'connected' || room.invisible) return;
  if (!hasRoomMic(room.localParticipant)) {
    room.autoMicTried = false;
    if (room.localParticipant.isMicrophoneEnabled)
      await room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
    return;
  }
  if (!room.micWanted || room.autoMicTried || room.micChanging) return;
  room.autoMicTried = true;
  try {
    await setRoomMic(room,true);
    if (connection === room && isFeedback(room) && room.localParticipant.isMicrophoneEnabled)
      await prepareSupportRecognition(room,true);
  } catch {
    if (connection === room) status('Mikrofon otomatik açılamadı. Açmak için mikrofon düğmesine dokun.');
  }
}

async function join(name, invisible=false, previous=null, resume=null) {
  if (joining || (connection && connection!==previous)) return;
  if (previous ? roomAudioOn : resume?.audio ?? true) window.partygoEntryFx?.primeAudio();
  joining = true;
  const changingRoom = previous && previous.name !== name;
  if (resume || changingRoom) status(connectingMessage);
  pendingRoomResume = null;
  if (!previous && !resume) rememberRoom(null);
  let room;
  try {
    if (!window.LivekitClient) throw Error('Sesli oda oynatıcısı yüklenemedi.');
    const { Room, RoomEvent, DisconnectReason } = window.LivekitClient;
    // A browser background lifecycle transition is not the room's explicit leave action.
    room = new Room({disconnectOnPageLeave:false});
    room.micWanted = resume?.mic ?? previous?.micWanted ?? true;
    room.on(RoomEvent.ParticipantPermissionsChanged,(_previous,participant)=>{
      if (participant === room.localParticipant) applyDefaultMicrophone(room);
    });
    room.on(RoomEvent.TrackSubscribed, track=>{if(connection===room)attach(track)});
    room.on(RoomEvent.ParticipantConnected,participant=>{if(connection===room)memberRoomEntry(participant);});
    room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
      if (connection !== room || participant) return;
      if(topic==='alsat360.gift'){
        try { showGift(JSON.parse(new TextDecoder().decode(payload))); } catch {}
      }else if(topic===videoReactionTopic&&payload.length<1024){
        try { displayVideoReaction(room,JSON.parse(new TextDecoder().decode(payload))); } catch {}
      }
    });
    room.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(node => node.remove()));
    room.on(RoomEvent.ParticipantDisconnected,participant=>{
      const id=participant?.identity?.toLowerCase();
      if(room.giftScores?.get(id)?.session===giftScoreSession(participant))room.giftScores?.delete(id);
      render(room);
    });
    for (const event of [RoomEvent.ParticipantConnected, RoomEvent.ActiveSpeakersChanged,
      RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted, RoomEvent.ParticipantPermissionsChanged]) {
      room.on(event, () => {
        if ((room.invisible || !isOwner(room)) && !hasRoomMic(room.localParticipant) &&
            room.localParticipant.isMicrophoneEnabled) {
          room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        }
        render(room);
      });
    }
    for(const event of [RoomEvent.ParticipantMetadataChanged,RoomEvent.ParticipantNameChanged])
      if(event)room.on(event,()=>render(room));
    room.on(RoomEvent.Reconnecting,()=>{
      if (connection===room) { stopSupportRecognition(); status(connectingMessage); }
    });
    room.on(RoomEvent.Reconnected,()=>{
      if (connection===room&&!document.hidden) { syncSupportRecognition(); resumeRoomAudio(); }
    });
    room.on(RoomEvent.Disconnected, reason => {
      if (connection !== room) return;
      const terminal = ['CLIENT_INITIATED','DUPLICATE_IDENTITY','PARTICIPANT_REMOVED','ROOM_DELETED']
        .some(key => DisconnectReason?.[key] !== undefined && DisconnectReason[key] === reason);
      if (!room.leaving && !terminal && room.resume?.until > Date.now()) {
        pendingRoomResume = {...room.resume, audio:roomAudioOn, mic:room.micWanted};
      } else if (!room.leaving) {
        rememberRoom(null);
      }
      disconnected(room, pendingRoomResume ? connectingMessage : 'Oda bağlantısı kapandı.');
      if (!document.hidden) resumeRoomAudio();
    });
    let token;
    try { token = await api('/voice/control',{action:'join',room:name,invisible,resume:resume?.key}); }
    catch (error) {
      if (resume || changingRoom || error.code !== 'password_required') throw error;
      const password = prompt('Bu oda kilitli. Oda şifresini gir.');
      if (password === null) return;
      token = await api('/voice/control',{action:'join',room:name,password,invisible});
    }
    room.feedbackHostId=token.hostId;
    room.moderator=token.roomModerator===true;
    if(Object.hasOwn(token,'staffRole'))room.staffRole=token.staffRole;
    room.invisible=invisible;
    room.videoReactionSince=Number.isFinite(token.serverNow)?token.serverNow:Date.now();
    room.videoReactionClock=room.videoReactionSince-Date.now();
    if(!previous)connection=room;
    await room.connect(token.url, token.token, { maxRetries: 0 });
    // LiveKit 2.15.6 registers freeze separately even with disconnectOnPageLeave disabled.
    // Explicit leave still disconnects below, but Android background freeze must not.
    if (typeof room.onPageLeave === 'function') {
      document.removeEventListener('freeze', room.onPageLeave);
    }
    if(previous){
      if(connection!==previous){await room.disconnect();return}
      clearVideoReactions(previous);
      connection=room;
      if (changingRoom) {
        clearRoomView();
        rememberRoom(null);
        history.replaceState(history.state, '', '?room='+encodeURIComponent(name));
      } else {
        renderYoutube(null);
        stopMusic();
        el('tracks').replaceChildren();
        if (el('giftDialog').open) el('giftDialog').close();
        if (el('personCard').open) el('personCard').close();
        if (el('listenerSupportCard').open) el('listenerSupportCard').close();
        closeRoomMenu();
      }
      for (const participant of room.remoteParticipants.values())
        for (const publication of participant.audioTrackPublications.values())
          if (publication.track) attach(publication.track);
      if (changingRoom) await api('/voice/control',{action:'leave',room:previous.name,
        invisible:previous.invisible===true}).catch(()=>{});
      await previous.disconnect().catch(()=>{});
    }
    if (connection !== room) return;
    if (!previous) roomAudioOn = resume?.audio ?? true;
    if (token.resume) {
      room.resume = {...token.resume, name, invisible, audio:roomAudioOn, mic:room.micWanted};
      rememberRoom(room.resume);
    }
    el('directory').hidden = true;
    el('open').hidden = true;
    el('room').hidden = false;
    document.body.classList.add('in-room');
    window.partygoRoomInvitations?.setRoom(room.invisible?'':room.name);
    window.partygoVoiceBackground?.update(room.name,undefined,isOwner(room)&&!room.invisible);
    window.scrollTo(0,0);
    status('');
    applyRoomAudio(room);
    if(!room.invisible&&!resume)memberRoomEntry(room.localParticipant);
    render(room);
    if (roomAudioOn) room.startAudio().catch(() => {});
    applyDefaultMicrophone(room);
    refresh();
  } catch (error) {
    if (room) await room.disconnect().catch(() => {});
    if(!previous)disconnected(room, error.message);
    if (resume?.until > Date.now() && (!error.status || error.status >= 500 || error.status === 429)) {
      pendingRoomResume = resume;
      nextRoomResumeAttempt = Date.now()+3500;
      rememberRoom(resume);
      status(connectingMessage);
    } else {
      if (resume) rememberRoom(null);
      status(error.message);
    }
  } finally { joining = false; refresh(); }
}

let browsingRooms = false;
let roomSwipe, roomSwipeVersion=0;
function cancelVoiceRoomSwipe(){
  roomSwipe=null;
  roomSwipeVersion++;
}
function canSwipeVoiceRoom(room,version=roomSwipeVersion){
  return Boolean(room&&connection===room&&version===roomSwipeVersion&&!joining&&!room.leaving&&
    room.state==='connected'&&!el('room').hidden&&!videoReactionSending&&el('emojiTray').hidden&&
    !document.querySelector('dialog[open]'));
}
async function nextVoiceRoom(room,version=roomSwipeVersion) {
  if(browsingRooms||!canSwipeVoiceRoom(room,version))return;
  browsingRooms = true;
  try {
    const rows = await api('/voice/rooms');
    // A directory read may finish after the user opens the reaction tray.
    if(!canSwipeVoiceRoom(room,version))return;
    const rooms = rows.filter(row => !row.locked && row.room !== room.name).map(row => row.room).sort();
    const next = rooms.find(name => name > room.name) || rooms[0];
    if (!next) { status('Geçilebilecek başka açık oda yok.'); return; }
    await join(next, room.invisible === true, room);
  } catch (error) { if (canSwipeVoiceRoom(room,version)) status(error.message); }
  finally { browsingRooms = false; }
}

const voiceRoomPanel = el('room');
const voiceSwipeExclusions='button,a,input,select,textarea,summary,details,[contenteditable],#roomChat,#emojiTray,#roomGamesMenu,#roomYoutube,#roomAudienceBar';
function voiceSwipeSurface(target){
  return Boolean(target&&voiceRoomPanel.contains(target)&&!target.closest?.(voiceSwipeExclusions));
}
function voiceSwipeLocation(touch){
  return document.elementFromPoint(touch.clientX,touch.clientY);
}
voiceRoomPanel.addEventListener('touchstart', event => {
  cancelVoiceRoomSwipe();
  const scroll = document.scrollingElement;
  if(!canSwipeVoiceRoom(connection)||event.touches.length!==1||
     !scroll||scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop>2||!voiceSwipeSurface(event.target))return;
  const touch = event.touches[0];
  roomSwipe = {id:touch.identifier,x:touch.clientX,y:touch.clientY,room:connection,version:roomSwipeVersion};
}, {passive:true});
voiceRoomPanel.addEventListener('touchmove', event => {
  const swipe=roomSwipe;
  if(!swipe)return;
  const touch=Array.from(event.touches).find(item=>item.identifier===swipe.id);
  if(event.touches.length!==1||!touch||!canSwipeVoiceRoom(swipe.room,swipe.version)||
    !voiceSwipeSurface(voiceSwipeLocation(touch)))cancelVoiceRoomSwipe();
}, {passive:true});
voiceRoomPanel.addEventListener('touchcancel', cancelVoiceRoomSwipe, {passive:true});
voiceRoomPanel.addEventListener('touchend', event => {
  const start = roomSwipe;
  roomSwipe = null;
  if (!start || !canSwipeVoiceRoom(start.room,start.version) || event.touches.length) return;
  const touch = Array.from(event.changedTouches).find(item => item.identifier === start.id);
  if (!touch || !voiceSwipeSurface(voiceSwipeLocation(touch))) return;
  const up = start.y - touch.clientY;
  if (up >= 72 && up > 1.5*Math.abs(start.x-touch.clientX)) nextVoiceRoom(start.room,start.version);
}, {passive:true});

function makeSleepRoomCard(people=0){
  const card=item('');
  card.className='directoryRoom';
  card.id='partygoSleepRoom';
  const link=document.createElement('a');
  link.href='/uyku-odasi';
  link.className='directoryRoomLink sleepRoomLink';
  link.setAttribute('aria-label','Uyku Odası · '+people+' üye + 1 bot · 7/24 açık · Türkçe klipler');
  const artwork=document.createElement('span');
  artwork.className='directoryRoomArtwork';
  const image=document.createElement('img');
  image.className='directoryRoomCover';
  image.width=160;image.height=160;image.alt='';image.loading='lazy';image.src='/music-room-cover.svg';
  const name=document.createElement('strong');
  name.className='directoryRoomTitle';
  name.textContent='Uyku Odası';
  const badge=document.createElement('span');
  badge.className='directoryRoomCount';
  badge.textContent=people+' üye + 1 bot';
  badge.setAttribute('aria-hidden','true');
  const note=document.createElement('span');
  note.className='directorySupportLabel';
  note.textContent='PartyGo DJ aktif';
  artwork.append(image,name,badge,note);
  link.append(artwork);card.append(link);
  return card;
}

async function refresh() {
  if (!user || refreshing || joining || document.hidden || connection?.state==='reconnecting') return;
  refreshing = true;
  const room = connection;
  try {
    if (room) {
      const giftMembersBeforeRead=giftScoreRoster(room);
      room.giftScorePending=false;
      const state = await action('state');
      if (connection !== room) return;
      readGiftScores(room,state.giftPoints,giftMembersBeforeRead);
      if (el('status').textContent===connectingMessage) status('');
      if(Number.isFinite(state.serverNow))room.videoReactionClock=state.serverNow-Date.now();
      seatState = state;
      room.events=state.roomEvents;
      room.moderator = state.roomModerator === true;
      if(Object.hasOwn(state,'staffRole'))room.staffRole=state.staffRole;
      room.moderators = state.moderators || [];
      window.partygoVoiceBackground?.update(room.name,state.customBackgroundVersion,isOwner(room)&&!room.invisible);
      if (music?.room===room && !canPlayRoomMedia(room)) stopMusic();
      renderYoutube(state.youtube,state.serverNow);
      if (state.resume) {
        room.resume = {...state.resume, name:room.name, invisible:room.invisible, audio:roomAudioOn, mic:room.micWanted};
        rememberRoom(room.resume);
      }
      paintPerks(state.perks || basicPerks);
      const recent = isFeedback(room) && !room.invisible;
      if(syncVoiceChat(room,state))showChat(state.chat || [],false,recent ? state.serverNow : null);
      render(room);
      if(Array.isArray(state.videoReactions))for(const event of state.videoReactions)displayVideoReaction(room,event);
    } else {
      const sleepSummary = api('/api/music-room/listeners').catch(()=>null);
      const rows = await api('/voice/rooms');
      const sleep = await sleepSummary;
      const sleepMembers = Number.isSafeInteger(sleep?.people) && sleep.people>=0 ? sleep.people : 0;
      if (joining || connection) return;
      const list=el('rooms');
      const signature=JSON.stringify([rows,sleepMembers]);
      if(list.dataset.rooms===signature)return;
      list.dataset.rooms=signature;
      list.replaceChildren(...(rows.length ? rows.map(row=>{
        const card=item('');
        card.className='directoryRoom';
        const enter=button('',()=>join(row.room));
        enter.className='directoryRoomLink';
        const title=row.title||row.name||'Sesli oda';
        enter.setAttribute('aria-label',title+' odasına gir');
        const cover=document.createElement('img');
        cover.className='directoryRoomCover';
        cover.alt='';
        cover.loading='lazy';
        cover.width=160;
        cover.height=160;
        cover.src=coverImage(row.room,row);
        if(row.permanent)cover.classList.add('directoryRoomPermanent');
        cover.addEventListener('error',()=>{cover.src='/voice-lounge.webp'},{once:true});
        const wrap=document.createElement('span');
        wrap.className='directoryRoomArtwork';
        const name=document.createElement('strong');
        name.className='directoryRoomTitle';
        const nameText=document.createElement('span');
        nameText.textContent=(row.locked?'🔒 ':'')+title;
        name.append(nameText);
        if(row.id){
          const key=document.createElement('span');
          key.className='directoryRoomKey';
          key.textContent=row.id;name.append(key);
        }
        name.title=title;
        const count=document.createElement('span');
        count.className='directoryRoomCount';
        count.textContent=row.supportPresent?row.listeners+' üye + 1 bot':row.listeners+' kişi';
        count.setAttribute('aria-hidden','true');
        const spoken=[title,count.textContent];
        if(row.locked)spoken.push('Kilitli');
        if(row.id)spoken.push(row.id);
        if(row.supportPresent)spoken.push('PartyGo Destek hazır');
        else if(row.permanent)spoken.push('Sürekli açık');
        wrap.append(cover,name,count);
        if(typeof row.eventTitle==='string'&&row.eventTitle.trim()){
          const event=document.createElement('span');
          event.className='directoryRoomEvent';
          event.title=row.eventTitle;
          const text=document.createElement('span');
          text.textContent=row.eventTitle;
          event.append(text);wrap.append(event);
          spoken.push('Etkinlik: '+row.eventTitle);
        }else if(row.supportPresent){
          const status=document.createElement('span');
          status.className='directorySupportLabel';
          status.textContent='PartyGo Destek hazır';
          wrap.append(status);
        }
        enter.setAttribute('aria-label',spoken.join(' · '));
        enter.append(wrap);
        card.append(enter);
        return card;
      }) : []));
      const position=rows.findIndex(row=>row.room===feedbackRoom);
      list.insertBefore(makeSleepRoomCard(sleepMembers),position>=0?list.children[position+1]||null:list.firstChild);
    }
  } catch (error) {
    if(room&&connection!==room)return;
    if(!room&&!joining&&!connection&&!el('directory').hidden&&error.status!==401&&!el('partygoSleepRoom')){
      el('rooms').append(makeSleepRoomCard());
    }
    if (room && error.status===409 && error.message==='Önce odaya bağlan.') {
      if (room.resume?.until > Date.now() && !room.leaving) {
        pendingRoomResume = {...room.resume, audio:roomAudioOn, mic:room.micWanted};
        nextRoomResumeAttempt = 0;
        disconnected(room, connectingMessage);
        await room.disconnect().catch(() => {});
        await resumeRoomAudio();
      } else {
        rememberRoom(null);
        disconnected(room, 'Oda bağlantısı kapandı.');
        await room.disconnect().catch(() => {});
      }
      return;
    }
    if (room && connection === room && [401, 403, 404].includes(error.status)) {
      await room.disconnect().catch(() => {});
    }
    status(error.message);
  } finally {
    refreshing = false;
    if(connection?.giftScorePending&&!joining)requestGiftScoreRefresh(connection);
  }
}

const roomMenu=el('roomMenu');
const roomMenuToggle=el('roomMenuToggle');
function paintRoomMenu(panelId){
  const selected=panelId&&el(panelId);
  const back=el('roomMenuBack');
  if(!selected && document.activeElement===back && roomMenu.open) el('roomMenuClose').focus();
  el('roomMenuMain').hidden=Boolean(selected);
  back.hidden=!selected;
  for(const panel of roomMenu.querySelectorAll('.roomMenuDetail')) panel.hidden=panel!==selected;
  el('roomMenuTitle').textContent=selected?.dataset.panelTitle||'Oda menüsü';
  roomMenu.scrollTop=0;
}
function openRoomMenu(panelId){
  if(!connection || el('room').hidden)return;
  const source=panelId&&roomMenu.querySelector('[data-room-panel="'+panelId+'"]');
  if(source?.hidden)return;
  paintRoomMenu(panelId);
  if(!roomMenu.open)roomMenu.showModal();
  roomMenuToggle.setAttribute('aria-expanded','true');
  if(panelId)el('roomMenuBack').focus();
}
function closeRoomMenu(){
  if(roomMenu.open)roomMenu.close();
}
roomMenuToggle.onclick=()=>openRoomMenu();
el('roomMenuBack').onclick=()=>{
  const selected=roomMenu.querySelector('.roomMenuDetail:not([hidden])');
  paintRoomMenu();
  if(selected)roomMenu.querySelector('[data-room-panel="'+selected.id+'"]:not([hidden])')?.focus();
};
for(const tile of roomMenu.querySelectorAll('[data-room-panel]'))tile.onclick=()=>openRoomMenu(tile.dataset.roomPanel);
roomMenu.addEventListener('click',event=>{
  if(event.target!==roomMenu)return;
  const box=roomMenu.getBoundingClientRect();
  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closeRoomMenu();
});
roomMenu.addEventListener('close',()=>{
  if(!roomMenu.open)roomMenuToggle.setAttribute('aria-expanded','false');
});
el('roomAvatar').addEventListener('error',()=>{
  const icon=el('roomAvatar');
  if(icon.getAttribute('src')!=='/voice-lounge.webp')icon.src='/voice-lounge.webp';
});
el('listenerTotal').onclick=()=>openRoomMenu('listenerMenu');
el('roomChatTile').onclick=()=>{
  closeRoomMenu();
  el('chatInput').focus();
};
el('roomKeepTile').onclick=()=>minimizeRoom(true);
el('roomExitTile').onclick=()=>{
  closeRoomMenu();
  openLeaveOptions();
};
el('acceptInvite').onclick = () => updateRoom('accept-invite',{}).catch(error=>status(error.message));
el('declineInvite').onclick = () => updateRoom('decline-invite',{}).catch(error=>status(error.message));
el('giftButton').onclick = openGifts;
const emojiTray = el('emojiTray');
el('emojiButton').onclick = () => {
  cancelVoiceRoomSwipe();
  emojiTray.hidden = !emojiTray.hidden;
  el('emojiButton').setAttribute('aria-expanded',String(!emojiTray.hidden));
  if(!emojiTray.hidden){videoReactionNotice='';paintVideoReactionPicker(connection);}
};
initVoiceVideoReactions();
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||emojiTray.hidden||document.querySelector('dialog[open]'))return;
  if(!emojiTray.contains(document.activeElement)&&document.activeElement!==el('emojiButton'))return;
  emojiTray.hidden=true;el('emojiButton').setAttribute('aria-expanded','false');
  el('emojiButton').focus({preventScroll:true});
});
function paintPerks(perks) {
  const key=JSON.stringify(perks);
  if (key===perkKey) return;
  perkKey=key;
  el('chatInput').maxLength=perks.chatLimit;
  const select=el('reactionEffect');
  const selected=select.value;
  select.replaceChildren(...perks.effects.map(effect=>new Option(effect.name,effect.key)));
  if (perks.effects.some(effect=>effect.key===selected)) select.value=selected;
  el('reactionEffectField').hidden=perks.effects.length<=1;
  el('emojiChoices').replaceChildren(...perks.reactions.map(emoji=>button(emoji,async()=>{
    const room=connection;
    if(!room)return;
    const event=await api('/voice/control',{action:'reaction',room:room.name,message:emoji,effect:select.value,target:el('reactionTarget').value});
    if(room!==connection)return;
    emojiTray.hidden=true;
    el('emojiButton').setAttribute('aria-expanded','false');
    if(syncVoiceChat(room,event))showChat([event],true);
  })));
}
paintPerks(basicPerks);
el('chatForm').onsubmit = async event => {
  event.preventDefault();
  const room = connection;
  const input = el('chatInput');
  const send = event.submitter || event.currentTarget.querySelector('button[type=submit]');
  const message = input.value.trim();
  if (!room || !message || send.disabled) return;
  send.disabled = true;
  try {
    const result = await api('/voice/control', { action: 'chat', room: room.name, message });
    if (connection === room) {
      if (input.value.trim() === message) input.value = '';
      showSupportReply(result);
    }
  } catch (error) { status(error.message); }
  finally { send.disabled = false; }
};
el('open').onclick = () => join('voice-' + user.id);
el('voiceInvisible').onclick=()=>{
  const room=connection;
  if(ownVoiceStaffRole()&&room)join(room.name,!room.invisible,room);
};
const leaveRoomDialog=el('leaveRoomDialog');
const openLeaveOptions=()=>{
  if(connection&&!leaveRoomDialog.open)leaveRoomDialog.showModal();
};
el('leave').onclick=openLeaveOptions;
el('cancelLeaveRoom').onclick=()=>leaveRoomDialog.close();
leaveRoomDialog.addEventListener('click',event=>{
  if(event.target!==leaveRoomDialog)return;
  const box=leaveRoomDialog.getBoundingClientRect();
  if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)leaveRoomDialog.close();
});
el('hideRoom').onclick=()=>{
  leaveRoomDialog.close();
  minimizeRoom(true);
};
el('restoreRoom').onclick=()=>minimizeRoom(false);
el('minimizedRoomLogo').onerror=event=>{
  const logo=event.currentTarget;
  if(logo.getAttribute('src')!=='/voice-lounge.webp')logo.src='/voice-lounge.webp';
};
el('minimizedHome').addEventListener('load',()=>{
  const home=el('minimizedHome');
  const doc=home.contentDocument;
  if(!doc)return;
  doc.addEventListener('click',event=>{
    const anchor=event.target?.closest?.('a[href]');
    if(!anchor||anchor.target||anchor.hasAttribute('download'))return;
    const link=new URL(anchor.href,location.origin);
    if(link.origin!==location.origin||link.pathname!=='/'&&link.pathname!=='/sesli-oda-anasayfa'){
      if(link.protocol==='https:'||link.protocol==='http:'){
        anchor.target='_blank';
        anchor.rel='noopener';
      }
    }else if(!anchor.getAttribute('href').startsWith('#')){
      link.pathname='/sesli-oda-anasayfa';
      anchor.href=link.href;
    }
  });
});

async function leaveVoiceRoom(close){
  const room=connection;
  const confirm=el(close?'confirmCloseRoom':'confirmLeaveRoom');
  if(!room||room.leaving)return;
  confirm.disabled=true;
  room.leaving=true;
  try{
    if(close)await action('close');
    else await action('leave').catch(()=>{});
    rememberRoom(null);
    await room.disconnect();
    disconnected(room,'');
  }catch(error){
    leaveRoomDialog.close();
    status(error.message);
  }finally{room.leaving=false;confirm.disabled=false}
}
el('confirmLeaveRoom').onclick=()=>leaveVoiceRoom(false);
el('confirmCloseRoom').onclick=()=>{
  if (confirm('Oda herkes için kapatılsın mı?')) leaveVoiceRoom(true);
};
async function updateRoom(action, values) {
  if (!connection) return;
  await api('/voice/control',{action,room:connection.name,invisible:connection.invisible===true,...values});
  await refresh();
}
el('roomSeatLimit').onchange = async event => {
  const room = connection;
  const select = event.currentTarget;
  if (!room || !isOwner(room) || isFeedback(room) || room.invisible) return;
  select.disabled = true;
  try {
    await updateRoom('seat-limit', {seatLimit:Number(select.value)});
    if (connection === room) status('Mikrofon koltuğu sayısı güncellendi.');
  } catch (error) {
    if (connection === room) status(error.message);
  } finally {
    select.disabled = false;
    if (connection === room) render(room);
  }
};
el('roomAppearanceForm').onsubmit = async event => {
  event.preventDefault();
  const room = connection;
  if (!room || !isOwner(room)) return;
  const form = event.currentTarget;
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const fields = {title:el('customRoomName').value};
    for (const [kind,maxSide] of [['avatar',300],['cover',1280]]) {
      const name = kind === 'avatar' ? 'Avatar' : 'Cover';
      const file = el('room'+name+'File').files[0];
      if (el('removeRoom'+name).checked) fields[kind] = null;
      else if (file) fields[kind] = await roomPhoto(file,maxSide);
    }
    if (connection !== room) return;
    await updateRoom('appearance',fields);
    for (const name of ['Avatar','Cover']) {
      el('room'+name+'File').value = '';
      el('removeRoom'+name).checked = false;
    }
    status('Oda profili kaydedildi.');
  } catch (error) { status(error.message); }
  finally { submit.disabled = false; }
};
el('roomBackground').onchange = event => updateRoom('background',{background:event.target.value}).catch(error=>status(error.message));
el('roomPasswordForm').onsubmit = async event => {
  event.preventDefault();
  try { await updateRoom('password',{password:el('roomPassword').value}); event.target.reset(); status('Oda şifresi kaydedildi.'); }
  catch (error) { status(error.message); }
};
el('unlockRoom').onclick = () => updateRoom('password',{password:null}).then(()=>status('Oda kilidi açıldı.')).catch(error=>status(error.message));
el('adminClose').onclick = () => {
  if (confirm('Oda herkes için kapatılsın mı?')) action('close').catch(error=>status(error.message));
};
el('release').onclick = async () => {
  try { await action('release'); } catch (error) { status(error.message); }
};
function rememberAudioChoices(room) {
  if (!room.resume) return;
  room.resume.audio = roomAudioOn;
  room.resume.mic = room.micWanted;
  rememberRoom(room.resume);
}

async function setRoomMic(room, enabled) {
  if (!room || connection !== room || room.micChanging || (enabled && (room.invisible || !hasRoomMic(room.localParticipant)))) return;
  room.micChanging = true;
  el('mic').disabled = true;
  try { await room.localParticipant.setMicrophoneEnabled(enabled); }
  finally {
    room.micChanging = false;
    if (connection === room) render(room);
  }
}

el('mic').onclick = async () => {
  const room = connection;
  if (!room || room.micChanging) return;
  room.micWanted = !room.localParticipant.isMicrophoneEnabled;
  room.autoMicTried = true;
  rememberAudioChoices(room);
  try {
    room.supportVoiceRetryAt = 0;
    await setRoomMic(room,room.micWanted);
    if (connection === room && isFeedback(room) && !room.invisible && room.localParticipant.isMicrophoneEnabled)
      await prepareSupportRecognition(room);
    else if (connection === room && isFeedback(room)) supportVoiceStatus(room,'Sesli soru için mikrofonu aç');
  } catch (error) { status(error.message); }
};
document.addEventListener('click', () => {
  const room = connection;
  if (roomAudioOn && room?.state === 'connected' && room.canPlaybackAudio === false)
    room.startAudio().catch(() => {});
});
el('audio').onclick = async () => {
  const room = connection;
  if (!room) return;
  roomAudioOn = !roomAudioOn;
  if (roomAudioOn) window.partygoEntryFx?.primeAudio();
  rememberAudioChoices(room);
  if (!roomAudioOn) { silenceSupport(); syncSupportRecognition(); }
  applyRoomAudio(room);
  if (!roomAudioOn) return;
  try {
    await room.startAudio();
    if (room === connection) applyRoomAudio(room);
  }
  catch (error) {
    if (room === connection) {
      roomAudioOn = false;
      rememberAudioChoices(room);
      applyRoomAudio(room);
      status(error.message);
    }
  }
};
el('volume').oninput = musicVolume;
el('musicFile').onchange=()=>{
  const files=Array.from(el('musicFile').files);
  const accepted=files.filter(file=>file.size>0&&file.size<=maxSongBytes);
  const added=accepted.slice(0,maxSongs-musicQueue.length);
  musicQueue.push(...added);
  el('musicFile').value='';
  renderMusic();
  if(added.length!==files.length)status('Liste en fazla 100 parça alır. Her dosya en fazla 20 MB olmalı.');
};
el('play').onclick=()=>playMusic();
el('nextMusic').onclick=()=>{if(music)advanceMusic(music)};
renderMusic();
el('stopMusic').onclick = stopMusic;
async function resumeRoomAudio(){
  if(connection)advanceVoiceChat(connection);
  if (!connection && !joining && !document.hidden && pendingRoomResume && Date.now() >= nextRoomResumeAttempt) {
    const resume=pendingRoomResume;
    pendingRoomResume=null;
    if (resume.until>Date.now()) return join(resume.name,resume.invisible,null,resume);
    rememberRoom(null);
  }
  const room=connection;
  if(room&&roomAudioOn){
    await room.startAudio().catch(()=>{});
    if(room===connection)applyRoomAudio(room);
  }
  refresh();
}
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden)resumeRoomAudio();
});
addEventListener('pageshow',resumeRoomAudio);
document.addEventListener('resume',()=>{
  if(!document.hidden)resumeRoomAudio();
});
window.installPullRefresh?.(
  () => Boolean(user && !connection && !joining && !refreshing && !el('directory').hidden),
  async () => {
    status('Yenileniyor…');
    await refresh();
    if (el('status').textContent==='Yenileniyor…') status('');
  }
);
addEventListener('online',resumeRoomAudio);
setInterval(() => {
  if (pendingRoomResume) resumeRoomAudio();
  else refresh();
}, 3500);
async function presence() {
  if (user && !document.hidden) await fetch('/presence', { method: 'POST' }).catch(() => {});
}
setInterval(presence, 30000);
(async () => {
  try {
    user = (await api('/auth/me')).user;
    if (!user) { status('Sesli odalara katılmak için ana sayfadan giriş yap.'); return; }
    try { if(sessionStorage.getItem('partygo-room-push:'+user.id))pushEnabledFor=user.id; } catch {}
    status('');
    el('open').hidden = false;
    el('directory').hidden = false;
    presence();
    await refresh();
    const query = new URLSearchParams(location.search);
    if (['yt_url','yt_text','yt_title'].some(key=>query.has(key))) {
      readYoutubeShare(query);
      return;
    }
    const owner = query.get('uye');
    const invited=query.get('room');
    const resume=savedRoom();
    if (resume?.until>Date.now() && (!location.search || invited===resume.name ||
      (query.get('odam')==='1' && resume.name==='voice-'+user.id) || 'voice-'+owner===resume.name)) await join(resume.name,resume.invisible,null,resume);
    else if(invited==='voice-feedback'||/^voice-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invited||''))await join(invited);
    else if (query.get('odam') === '1') await join('voice-' + user.id);
    else if (owner && /^[a-f0-9-]{36}$/i.test(owner) && owner !== user.id) await join('voice-' + owner);
  } catch (error) { status(error.message); }
})();
