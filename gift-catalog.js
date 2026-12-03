'use strict';
(() => {
  // Keep legacy IDs, prices, and XP stable for existing ledgers and clients.
  const rows = [
    ['rose','Gül',5,1], ['heart','Kalp',15,2], ['diamond','Elmas',60,4],
    ['money','Para yağmuru',120,6], ['crown','Taç',300,9], ['rocket','Roket',600,14],
    ['lion','Aslan',1200,20], ['car','Spor araba',2800,32], ['jet','Jet',5000,48],
    ['vault','Hazine Sandığı',2000,26,'#ffcc61','treasure'],
    ['yacht','Lüks Yat',7500,64,'#58def7','cruise'],
    ['phoenix','Anka Kuşu',12000,88,'#ff8549','rise'],
  ];
  const premium = [
    // id, Turkish label, coin cost, EXP, light colour, motion.
    ['balloons','Kutlama Balonları',500,12,'#ff8ca2','float'],
    ['toast','Kristal Kadehler',1000,18,'#ffcf81','toast'],
    ['parcel','Sürpriz Kutusu',1500,23,'#cb9aff','unveil'],
    ['cake','Doğum Günü Pastası',2500,30,'#ffab7c','candle'],
    ['perfume','Yakut Parfüm',3500,37,'#fe719d','mist'],
    ['mask','Venedik Maskesi',5000,48,'#72e5b3','curtain'],
    ['film','Altın Objektif',7500,64,'#ffe1a1','project'],
    ['gramophone','Altın Gramofon',10000,76,'#ffc760','record'],
    ['aerostat','Gökyüzü Balonu',12500,90,'#ffa066','lift'],
    ['locomotive','Gece Ekspresi',15000,104,'#c6acf9','steam'],
    ['speedboat','Gümüş Sürat Teknesi',20000,130,'#66e5ff','wake'],
    ['roadster','Klasik Cabrio',25000,154,'#ffdc97','road'],
    ['swan','Beyaz Kuğu',35000,198,'#9edaff','splash'],
    ['butterfly','Mor Kelebek',50000,250,'#ca9fff','flutter'],
    ['peacock','Zümrüt Tavus Kuşu',65000,298,'#76f6e1','fan'],
    ['koi','Altın Koi',80000,344,'#ffc363','ripple'],
    ['dragon','Gümüş Ejderha',100000,400,'#72ffe4','soar'],
    ['hourglass','Zaman Kumsaati',125000,466,'#ffd671','sand'],
    ['moon','Kristal Ay',150000,530,'#bad5ff','lunar'],
    ['planet','Satürn Sarayı',200000,650,'#ffcc88','orbit'],
  ];
  const sets = ['party','style','travel','nature','legend'];
  const catalog = Object.freeze(Object.fromEntries([
    ...rows.map(([id,name,coins,xp,color,motion],index)=>[
      id,Object.freeze({name,coins,xp,color,motion,active:false,sprite:index<9?index:null,
        asset:index<9?null:'/gift-art/'+id+'.webp'})
    ]),
    ...premium.map(([id,name,coins,xp,color,motion],index)=>[
      id,Object.freeze({name,coins,xp,color,motion,active:true,sprite:null,tile:index%4,
        asset:'/gift-art/dec26-'+sets[Math.floor(index/4)]+'.webp'})
    ]),
  ]));
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else window.partyGoGiftCatalog = catalog;
})();
