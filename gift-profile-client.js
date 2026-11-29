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
  const frameLevel = 20;
  const styles = document.createElement('style');
  styles.textContent = `
    .giftRewardFrame {
      position: relative;
      display: inline-flex;
      vertical-align: middle;
      flex: none;
      padding: 5px;
      margin: 6px 4px 9px;
      border-radius: 50%;
      background: conic-gradient(from 25deg, #fff0ab, #aa6525 17%, #fbd77c 30%,
        #fff5bc 43%, #ab6524 63%, #fccf6b 82%, #fff0ab);
      box-shadow: 0 0 0 1px #b88741, 0 0 16px #dda54e70, inset 0 0 0 1px #fff2b7;
      isolation: isolate;
    }
    .giftRewardFrame > span { box-shadow: 0 0 0 2px #123c31; }
    .giftRewardFrame::before, .giftRewardFrame::after {
      content: '';
      position: absolute;
      pointer-events: none;
    }
    .giftRewardFrame::before {
      inset: 0;
      z-index: -1;
      border-radius: inherit;
      background: conic-gradient(transparent 75%, #fffad1 84%, transparent 92%);
      animation: giftRewardShine 7s linear infinite;
    }
    .giftRewardFrame::after {
      width: 20%;
      aspect-ratio: 1;
      left: 50%;
      bottom: -7%;
      transform: translateX(-50%);
      clip-path: polygon(50% 0, 100% 42%, 50% 100%, 0 42%);
      background: conic-gradient(from 45deg, #087568, #38d9b0, #baffdf, #087568);
      box-shadow: inset 0 0 0 2px #ffdf87;
    }
    .giftFrameReward {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 10px;
      color: #fff3cf;
      background: linear-gradient(115deg, #113d35, #172921);
      border: 1px solid #967741;
      border-radius: 12px;
      padding: 8px 10px;
    }
    .giftFrameReward small { display: block; color: #eaddb9; }
    .giftFrameRewardSample {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: radial-gradient(circle at 35% 25%, #2c967c, #072b25 75%);
    }
    @keyframes giftRewardShine { to { transform: rotate(1turn); } }
    @media (prefers-reduced-motion: reduce) {
      .giftRewardFrame::before { animation: none; }
    }
`;
  document.head.append(styles);

  function frameAvatar(avatar) {
    if (!avatar?.parentElement || avatar.parentElement.classList.contains('giftRewardFrame')) return;
    const frame = element('span');
    frame.className = 'giftRewardFrame';
    avatar.before(frame);
    frame.append(avatar);
  }

  function frameReward(unlocked) {
    const card = element('div');
    card.className = 'giftFrameReward';
    const sample = element('span');
    sample.className = 'giftRewardFrame';
    sample.setAttribute('aria-hidden', 'true');
    const center = element('span');
    center.className = 'giftFrameRewardSample';
    sample.append(center);

    const copy = element('div');
    copy.append(element('strong', 'Zümrüt Taç'));
    copy.append(element('small', unlocked ? 'Profil çerçevesi kazanıldı' : '20. seviyede açılan profil çerçevesi'));
    card.append(sample, copy);
    return card;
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
      const frameUnlocked = data.level >= frameLevel;
      if (frameUnlocked) frameAvatar(avatar);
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
      if (data.next && !(own && data.next === frameLevel)) {
        section.append(element('p', data.next + '. seviyede ' + data.rewards[data.next] + ' açılır.'));
      }
      if (own) section.append(frameReward(frameUnlocked));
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
