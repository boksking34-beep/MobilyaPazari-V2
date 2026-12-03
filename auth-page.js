'use strict';

(() => {
  const byId=id=>document.getElementById(id);
  const form=byId('auth-form');
  if(!form)return;

  const email=byId('email');
  const password=byId('password');
  const username=byId('username');
  const avatar=byId('avatar');
  const loginButton=byId('mode-login');
  const registerButton=byId('mode-register');
  const next=byId('register-next');
  const submit=byId('auth-submit');
  const registerFields=byId('register-fields');
  const notice=byId('auth-notice');
  const feedback=byId('photo-feedback');
  const preview=byId('avatar-preview');
  const placeholder=byId('avatar-placeholder');
  const photoMax=15*1024*1024;
  const avatarMax=600;
  let registering=false;
  let busy=false;
  let photoTask=Promise.resolve('');
  let photoVersion=0;

  function message(text,error=false){
    notice.textContent=text;
    notice.classList.toggle('error',error);
  }

  function photoMessage(text,error=false){
    feedback.textContent=text;
    feedback.toggleAttribute('data-error',error);
    byId('file-chooser').toggleAttribute('data-error',error);
    if(error)avatar.setAttribute('aria-invalid','true');else avatar.removeAttribute('aria-invalid');
    avatar.setCustomValidity(error?text:'');
  }

  function setMode(register,initial=false){
    if(busy||(!initial&&register===registering))return;
    registering=register;
    loginButton.setAttribute('aria-pressed',String(!register));
    registerButton.setAttribute('aria-pressed',String(register));
    registerFields.disabled=!register;
    registerFields.hidden=!register;
    next.hidden=!register;
    password.maxLength=register?8:128;
    password.autocomplete=register?'new-password':'current-password';
    if(register)password.setAttribute('aria-describedby','password-help');else password.removeAttribute('aria-describedby');
    byId('password-help').hidden=!register;
    if(register&&password.value.length>8)password.value='';
    form.action=register?'/auth/register':'/auth/login';
    const label=register?'Ücretsiz kayıt ol':'Giriş yap';
    submit.textContent=label;
    byId('auth-mode').textContent=label;
    username.setCustomValidity('');
    password.setCustomValidity('');
    message('');
  }

  function setBusy(value){
    busy=value;
    submit.disabled=value;
    loginButton.disabled=value;
    registerButton.disabled=value;
    form.setAttribute('aria-busy',String(value));
    submit.textContent=value?(registering?'Hesabın açılıyor…':'Giriş yapılıyor…'):(registering?'Ücretsiz kayıt ol':'Giriş yap');
  }

  function publicName(value){
    return value.normalize('NFC').trim().replace(/ {2,}/g,' ');
  }

  function validateUsername(){
    const name=publicName(username.value);
    const folded=name.toLocaleLowerCase('tr-TR');
    const valid=/^[\p{L}\p{N}_ .-]{3,40}$/u.test(name)&&/\p{L}/u.test(name)&&!/^uye[0-9]+$/iu.test(name)&&folded!=='aras'&&folded!=='yönetim'&&name.toLowerCase()!=='yönetim';
    username.setCustomValidity(valid?'':'3–40 karakter, en az bir harf kullan. ARAS, Yönetim ve ayrılmış üye adları kullanılamaz.');
    return name;
  }

  function readImage(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(new Error('Fotoğraf okunamadı.'));
      reader.onload=()=>{
        const image=new Image();
        image.onload=()=>resolve(image);
        image.onerror=()=>reject(new Error('Fotoğraf açılamadı. JPG, PNG veya WebP seçmeyi dene.'));
        image.src=reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function convertPhoto(file){
    if(file.size>photoMax)throw new Error('Fotoğraf 15 MB sınırını aşıyor. Daha küçük bir fotoğraf seç.');
    if(file.type&&(!file.type.startsWith('image/')||file.type==='image/svg+xml'))throw new Error('Bir fotoğraf dosyası seç.');
    let image;
    if(typeof window.createImageBitmap==='function'){
      try{image=await window.createImageBitmap(file,{imageOrientation:'from-image'});}catch{}
    }
    if(!image)image=await readImage(file);
    try{
      const w=image.naturalWidth||image.width;
      const h=image.naturalHeight||image.height;
      if(!w||!h||w*h>80_000_000)throw new Error('Bu fotoğrafın boyutu desteklenmiyor.');
      const scale=Math.min(1,avatarMax/Math.max(w,h));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(w*scale));
      canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx)throw new Error('Fotoğraf işlenemedi. Başka bir fotoğraf seç.');
      ctx.fillStyle='#ffffff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',0.85);
      if(!data.startsWith('data:image/jpeg;base64,')||data.length>2_000_000)
        throw new Error('Fotoğraf işlenemedi. Başka bir fotoğraf seç.');
      return data;
    }finally{
      if(typeof image.close==='function')image.close();
    }
  }

  function pickPhoto(){
    const file=avatar.files?.[0];
    const version=++photoVersion;
    byId('file-name').textContent=file?.name||'Seçilmedi';
    preview.hidden=true;
    preview.removeAttribute('src');
    placeholder.hidden=false;
    photoMessage(file?'Fotoğraf hazırlanıyor…':'');
    photoTask=file?convertPhoto(file).then(data=>{
      if(version!==photoVersion)return '';
      preview.src=data;
      preview.hidden=false;
      placeholder.hidden=true;
      photoMessage('Fotoğraf hazır.');
      return data;
    }).catch(error=>{
      if(version===photoVersion)photoMessage(error.message||'Fotoğraf işlenemedi.',true);
      return '';
    }):Promise.resolve('');
  }

  loginButton.addEventListener('click',()=>setMode(false));
  registerButton.addEventListener('click',()=>setMode(true));
  username.addEventListener('input',()=>username.setCustomValidity(''));
  password.addEventListener('input',()=>password.setCustomValidity(''));
  avatar.addEventListener('change',pickPhoto);
  const requestedPage=new URLSearchParams(location.search).get('next');
  const loginDestination=['/magaza','/cantam','/uyku-odasi'].includes(requestedPage)?requestedPage:'/';
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy)return;
    message('');
    const register=registering;
    const payload={email:email.value.trim(),password:password.value};
    if(register)payload.username=validateUsername();
    const maxPassword=register?8:128;
    password.setCustomValidity(payload.password.length>=4&&payload.password.length<=maxPassword?'':`Şifren 4–${maxPassword} karakter olmalı.`);
    if(!form.reportValidity())return;
    setBusy(true);
    let navigating=false;
    try{
      if(register){
        const version=photoVersion;
        payload.avatar=await photoTask;
        if(version!==photoVersion){
          message('Fotoğraf değişti. Hazır olduğunda tekrar kayıt ol.',true);
          return;
        }
        if(!payload.avatar){
          avatar.reportValidity();
          if(!avatar.validationMessage)message('Kayıt için geçerli bir profil fotoğrafı seç.',true);
          return;
        }
      }
      const response=await fetch(register?'/auth/register':'/auth/login',{
        method:'POST',
        headers:{'Content-Type':'application/json','Accept':'application/json'},
        credentials:'same-origin',
        body:JSON.stringify(payload)
      });
      const result=await response.json().catch(()=>null);
      if(!response.ok||!result?.user){
        message(typeof result?.error==='string'&&result.error?result.error:'İşlem tamamlanamadı. Tekrar dene.',true);
        return;
      }
      navigating=true;
      window.location.replace(register?'/hos-geldin':loginDestination);
    }catch{
      message('Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.',true);
    }finally{
      if(!navigating)setBusy(false);
    }
  });

  setMode(new URLSearchParams(window.location.search).get('kayit')==='1',true);
  // A cross-site link can omit Strict cookies on its first navigation.
  // The same-origin account check avoids showing a stale sign-in form.
  fetch('/auth/me',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{
    if(data?.user&&!busy)window.location.replace(loginDestination);
  }).catch(()=>{});

  if(window.isSecureContext&&'serviceWorker'in navigator){
    const registerWorker=()=>navigator.serviceWorker.register('/sw.js').catch(()=>{});
    if(document.readyState==='complete')registerWorker();
    else window.addEventListener('load',registerWorker,{once:true});
  }
})();
