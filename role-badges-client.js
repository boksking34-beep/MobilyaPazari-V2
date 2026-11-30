'use strict';

(() => {
  const roles={
    presenter:{icon:'🎙︎',name:'SUNUCU'},
    'agency-owner':{icon:'◆',name:'Ajans Sahibi'},
    'chief-assistant':{icon:'✦',name:'BaşAsistan'},
  };

  function show(container, badges) {
    if(!Array.isArray(badges)||!badges.length)return;
    const group=document.createElement('span');
    group.className='memberRoleBadges';
    for(const key of badges){
      if(!Object.hasOwn(roles,key))continue;
      const {icon,name}=roles[key];
      const badge=document.createElement('span');
      badge.className='memberRoleBadge';
      badge.dataset.roleBadge=key;
      const symbol=document.createElement('span');
      symbol.className='memberRoleIcon';
      symbol.setAttribute('aria-hidden','true');
      symbol.textContent=icon;
      const text=document.createElement('span');
      text.className='memberRoleName';
      text.textContent=name;
      badge.append(symbol,text);
      group.append(badge);
    }
    if(group.childElementCount)container.append(group);
  }

  window.roleBadges={show};
})();
