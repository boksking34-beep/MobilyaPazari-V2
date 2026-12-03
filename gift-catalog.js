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
  const catalog = Object.freeze(Object.fromEntries(rows.map(([id,name,coins,xp,color,motion],index)=>[
    id,Object.freeze({name,coins,xp,color,motion,sprite:index<9?index:null,
      asset:index<9?null:'/gift-art/'+id+'.webp'})
  ])));
  if (typeof module === 'object' && module.exports) module.exports = catalog;
  else window.partyGoGiftCatalog = catalog;
})();
