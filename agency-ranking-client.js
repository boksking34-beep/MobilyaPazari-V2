(() => {
  const directory = document.getElementById('directory');
  const banner = document.getElementById('agencyRankingOpen');
  const podium = document.getElementById('agencyPodium');
  const dialog = document.getElementById('agencyRankingDialog');
  const dateLine = document.getElementById('agencyRankingPeriod');
  const standings = document.getElementById('agencyStandings');
  const format = new Intl.NumberFormat('tr-TR',{maximumFractionDigits:1});
  let loading;
  let nextRefresh = 0;

  function entry(agency, rank, detailed) {
    const row = document.createElement(detailed ? 'li' : 'span');
    row.className = 'agencyRankEntry';
    const medal = document.createElement('span');
    medal.className = 'agencyRankNumber';
    medal.textContent = String(rank);
    const art = document.createElement('span');
    art.className = 'agencyRankArt';
    art.setAttribute('aria-hidden','true');
    art.textContent = agency.emblem || '🏆';
    if (agency.has_photo) {
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error',() => image.remove(),{once:true});
      image.src = '/broadcaster?photo='+encodeURIComponent(agency.public_id);
      art.append(image);
    }
    const details = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = agency.name;
    const score = document.createElement('small');
    score.textContent = format.format(Number(agency.points))+' puan';
    details.append(name,score);
    row.append(medal,art,details);
    return row;
  }

  function load() {
    if (loading) return loading;
    loading = fetch('/broadcaster?ranking=1')
      .then(response => {
        if (!response.ok) throw Error('Ajans sıralaması alınamadı.');
        return response.json();
      })
      .then(({ranking,period}) => {
        const top = ranking.filter(agency => Number(agency.points)>0).slice(0,3);
        podium.replaceChildren(...top.map((agency,i) => entry(agency,i+1,false)));
        if (!top.length) podium.textContent = 'Bu dönemde henüz puan alan ajans yok.';
        const date = value => value?.split('-').reverse().join('.') || '';
        dateLine.textContent = date(period?.start)+' – '+date(period?.end);
        standings.replaceChildren(...ranking.map((agency,i) => entry(agency,i+1,true)));
        if (!ranking.length) {
          const empty = document.createElement('li');
          empty.textContent='Henüz kayıtlı ajans yok.';
          standings.append(empty);
        }
        banner.hidden = false;
      })
      .catch(() => {
        dateLine.textContent = 'Ajans sıralaması alınamadı.';
      })
      .finally(() => {
        loading = null;
        nextRefresh = Date.now()+60000;
      });
    return loading;
  }

  function refreshVisible() {
    if (!directory.hidden && !document.hidden && Date.now() >= nextRefresh) load();
  }

  banner.addEventListener('click',() => {
    if (directory.hidden || dialog.open) return;
    dialog.showModal();
    load();
  });
  new MutationObserver(refreshVisible).observe(directory,{attributes:true,attributeFilter:['hidden']});
  setInterval(refreshVisible,10000);
  document.addEventListener('visibilitychange',refreshVisible);
  refreshVisible();
})();
