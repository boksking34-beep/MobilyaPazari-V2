'use strict';
(() => {
  const el=id=>document.getElementById(id);
  const message=el('checkoutMessage');
  const coins=new Intl.NumberFormat('tr-TR');
  const money=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
  const submit=el('giftTopupForm').querySelector('button[type=submit]');

  async function api(path,data){
    const response=await fetch('/live-gifts'+path, data===undefined ? {} : {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
    });
    const result=await response.json();
    if(!response.ok)throw Object.assign(Error(result.error||'İşlem tamamlanamadı.'),{status:response.status});
    return result;
  }

  function updateAmount(){
    const option=el('giftPackage').selectedOptions[0];
    el('payableAmount').textContent=option?money.format(Number(option.dataset.amountKurus)/100):'';
  }

  async function load(){
    const data=await api('/topup-options');
    el('balance').hidden=false;
    if(data.unlimitedCoins===true){
      el('balance').textContent='Yönetim bakiyesi: Sınırsız';
      el('giftTopup').hidden=true;
      el('history').hidden=true;
      const panel=document.createElement('a');
      panel.href='/personel-paneli';
      panel.textContent='Yönetim panelinden jeton aktar';
      message.replaceChildren(panel);
      return;
    }
    topup.render(data);
    el('balance').textContent='Bakiye: '+coins.format(BigInt(data.balance))+' jeton';
    el('history').hidden=!data.orders.length;
    if(!data.payment)message.textContent='Jeton havalesi şu an kullanılamıyor. Lütfen ödeme yapmayın.';
    else message.textContent='';
    updateAmount();
  }

  const topup=window.setupGiftTopup({el,api,refresh:load,message,async operation(task){
    if(submit.disabled)return;
    submit.disabled=true;
    message.textContent='';
    try{await task();}
    catch(error){message.textContent=error.message;}
    finally{submit.disabled=false;}
  }});
  el('giftPackage').addEventListener('change',updateAmount);
  load().catch(error=>{
    if(error.status===401){
      el('loginHint').hidden=false;
      message.textContent='Havale bilgilerini görmek için giriş yap.';
    }else message.textContent='Jeton tarifesi yüklenemedi. Sayfayı yenileyip tekrar dene.';
  });
})();
