'use strict';
(() => {
  const names = {
    rose:'Gül',heart:'Kalp',diamond:'Elmas',money:'Para yağmuru',crown:'Taç',
    rocket:'Roket',lion:'Aslan',car:'Spor araba',jet:'Jet',
  };
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  async function show(area, userId, own, {avatar = area.lastElementChild,name} = {}) {
    if (!userId) return;
    const section = element('section');
    section.className = 'giftProfileLevel';
    section.hidden = true;
    area.append(section);
    try {
      const response = await fetch('/live-gifts/level?id=' + encodeURIComponent(userId));
      if (!response.ok || !section.isConnected) return;
      const data = await response.json();
      if (data.level >= 20) avatar?.classList.add('giftLevelFrame');
      if (name) {
        const badge = element('span','Lv. ' + data.level);
        badge.className = 'profileNameLevel';
        name.append(' ',badge);
      }
      const heading = element('h3','Seviye ' + data.level);
      const maxed = data.level >= data.maxLevel;
      const amount = element('p', maxed ? 'En yüksek seviye' :
        data.xp + ' XP · Sonraki seviye için ' + (100 - data.xp % 100) + ' XP');
      const bar = element('progress');
      bar.max = 100;
      bar.value = data.xp % 100;
      bar.setAttribute('aria-label','Sonraki seviyeye ilerleme');
      section.append(heading, amount);
      if (!maxed) section.append(bar);
      if (data.next) section.append(element('p', data.next + '. seviyede ' + data.rewards[data.next] + ' açılır.'));
      if (data.showcase) {
        section.append(element('h4','Gönderilen hediyeler'));
        const list = element('ul');
        for (const item of data.showcase) list.append(element('li',names[item.gift] + ' × ' + item.count));
        section.append(list);
      }
      if (own && data.level >= 50) {
        const label = element('label','Sohbet rozeti');
        const select = element('select');
        for (const [key,name] of Object.entries(data.badges)) select.add(new Option(name,key));
        select.value = data.badge || 'emerald';
        label.append(select);
        const button = element('button','Rozeti kaydet');
        button.type = 'button';
        const status = element('p');
        status.setAttribute('role','status');
        button.onclick = async () => {
          button.disabled = true;
          try {
            const result = await fetch('/live-gifts/level', {
              method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({badge:select.value}),
            });
            if (!result.ok) throw Error((await result.json()).error);
            status.textContent = 'Sohbet rozeti kaydedildi.';
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        section.append(label,button,status);
      }
      section.hidden = false;
    } catch {}
  }
  window.giftProfile = { show };
})();
