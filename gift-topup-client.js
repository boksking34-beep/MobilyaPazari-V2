'use strict';

window.setupGiftTopup = function ({el, api, refresh, operation, message}) {
  const formatMoney = new Intl.NumberFormat('tr-TR', {style:'currency',currency:'TRY'});
  const orderStatus = {pending:'İnceleniyor',approved:'Onaylandı',rejected:'Reddedildi'};
  const formatCoins = new Intl.NumberFormat('tr-TR');
  const label = (coins, amount) => formatCoins.format(coins)+' jeton · '+formatMoney.format(amount/100);

  function packageOption({coins,amountKurus}) {
    const option=new Option(label(coins,amountKurus),coins);
    option.dataset.amountKurus=String(amountKurus);
    return option;
  }

  function render(data) {
    el('giftTopup').hidden=!data.payment;
    el('giftOrders').replaceChildren(...data.orders.map(order=>{
      const row=document.createElement('p');
      row.textContent=label(order.coins,order.amount_kurus)+' · '+orderStatus[order.status];
      return row;
    }));
    if(!data.payment)return;
    el('giftBank').textContent=data.payment.bank;
    el('giftIban').textContent=data.payment.iban;
    el('giftRecipient').textContent=data.payment.recipient;
    const select=el('giftPackage');
    const selected=select.value;
    select.replaceChildren(...data.packages.map(item=>packageOption(item)));
    if(data.packages.some(item=>String(item.coins)===selected))select.value=selected;
  }

  async function copyPayment(field, name) {
    const text=el(field);
    if(!text.textContent)return;
    try {
      await navigator.clipboard.writeText(text.textContent);
      el('giftCopyStatus').textContent=name+' kopyalandı.';
    } catch {
      const selection=window.getSelection();
      const range=document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      el('giftCopyStatus').textContent=name+' seçildi. Telefonun kopyalama menüsünü kullanabilirsin.';
    }
  }

  el('copyGiftIban').onclick=()=>copyPayment('giftIban','IBAN');
  el('copyGiftRecipient').onclick=()=>copyPayment('giftRecipient','Hesap sahibi');
  el('giftTopupForm').onsubmit=event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const pack=el('giftPackage').selectedOptions[0];
    if(!pack)return;
    const coins=Number(pack.value),amountKurus=Number(pack.dataset.amountKurus);
    const reference=el('giftReference').value;
    operation(async()=>{
      const file=el('giftReceipt').files[0];
      let receipt=null;
      if(file){
        if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>1_400_000)
          throw Error('1,4 MB altında JPG, PNG veya WebP yükleyin.');
        receipt=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(reader.result);
          reader.onerror=()=>reject(Error('Dekont okunamadı.'));
          reader.readAsDataURL(file);
        });
      }
      await api('/topup',{coins,amountKurus,reference,receipt});
      form.reset();
      const confirmation='Ödeme bildirimin alındı. Yönetici onayı bekleniyor.';
      try { await refresh(); }
      catch { message.textContent=confirmation+' Listeyi görmek için sayfayı yenileyebilirsin.'; return; }
      message.textContent=confirmation;
    });
  };
  return {render};
};
