'use strict';
(() => {
  const reactions = Object.freeze(Object.fromEntries([
    ['laugh','Koptum!','Kahkaha'],
    ['shock','Yok artık!','Şaşkınlık'],
    ['cat','Ben bittim…','Esneyen kedi'],
    ['dog','Peki hocam.','Gözlüklü köpek'],
    ['alpaca','Ne dedin sen?','Meraklı alpaka'],
    ['monkey','Ben izliyorum.','Atıştıran maymun'],
    ['over','Yine mi?','Göz devirme'],
    ['pug','Şüpheli…','Pug bakışı'],
    ['parrot','Parti başladı!','Dansçı papağan'],
    ['goat','Hımm, anladım.','Düşünen keçi'],
    ['hamster','Atıştırmalığım hazır.','Sincap molası'],
    ['clap','Helal!','Alkış'],
    ['facepalm','Eyvah…','Eller başta'],
    ['wink','Aramızda.','Göz kırpma']
  ].map(([id,title,emotion])=>[id,Object.freeze({title,emotion})])));
  if(typeof module==='object' && module.exports)module.exports=reactions;
  else window.partyGoVideoReactions=reactions;
})();
