(() => {
  'use strict';
  const byId = (id) => document.getElementById(id);
  const shell = byId('musicPlayerShell');
  const play = byId('musicPlay');
  const placeholder = byId('musicPlaceholder');
  const destination = byId('musicYoutube');
  const status = byId('musicStatus');
  const knownId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);
  const validTrack = (track) => track && knownId(track.id) && typeof track.title === 'string' &&
    track.title.trim() && Number.isFinite(track.duration) && track.duration > 0;
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const msg = (value) => text(status, value);
  const note = (value) => { text(placeholder, value); placeholder.hidden = !value; };
  const watchLink = (track) => {
    destination.hidden = !track;
    if (track) destination.href = 'https://www.youtube.com/watch?v=' + track.id;
    else destination.removeAttribute('href');
  };
  const playLabel = (label) => {
    if (play.dataset.label === label) return;
    play.dataset.label = label;
    play.lastChild.textContent = ' ' + label;
  };
  let schedule, clockOffset = 0, poll, inflight = false, keyed, player, ready = false;
  let loadingPlayer = false, playerFailed = false, iframeScript, apiTimeout, positionOnCue = 0;
  let loaded, loadedKey, failedIds = new Set();
  let mayContinue = false, startedBefore = false, hasEnded = false;
  let waitingForProvider = false, accessDenied=false;
  function stopForAccess(value){
    if(accessDenied)return;
    accessDenied=true;
    clearTimeout(poll);
    stopForVisibility();
    byId('musicAccessText').textContent=value||'Bu odaya şu anda erişilemiyor.';
    byId('musicAccessNotice').hidden=false;
    shell.hidden=true;
    destination.hidden=true;
    play.hidden=true;
  }
  window.addEventListener('partygo:music-room-denied',event=>stopForAccess(event.detail));
  const now = () => Date.now() + clockOffset;
  const key = () => schedule && schedule.startsAt + ':' + schedule.track.id;
  const visible = () => {
    if (document.hidden) return false;
    const rect = shell.getBoundingClientRect();
    const viewport=window.visualViewport;
    const left=viewport?.offsetLeft||0, top=viewport?.offsetTop||0;
    const right=left+(viewport?.width||innerWidth), bottom=top+(viewport?.height||innerHeight);
    const area = Math.max(0, Math.min(right, rect.right) - Math.max(left, rect.left)) *
      Math.max(0, Math.min(bottom, rect.bottom) - Math.max(top, rect.top));
    return rect.width >= 200 && rect.height >= 200 && area > rect.width * rect.height * .5;
  };
  const setButton = () => {
    play.disabled = !schedule || loadingPlayer || (ready && (!visible() || !loaded));
    playLabel(ready ? (startedBefore ? 'Yayına devam et' : 'Yayını başlat') : 'Oynatıcıyı aç');
  };
  function renderProgram() {
    if (!schedule) return;
    const next = schedule.next, title = byId('musicNext'), thumb = byId('musicNextThumb');
    text(title, next ? (next.youtubeTitle || next.title) : 'Sıradaki video henüz belli değil');
    if (!next) { title.removeAttribute('href'); thumb.hidden = true; thumb.removeAttribute('src'); return; }
    title.href = 'https://www.youtube.com/watch?v=' + next.id;
    const url = 'https://i.ytimg.com/vi/' + next.id + '/mqdefault.jpg';
    if (thumb.getAttribute('src') !== url) {
      thumb.hidden = true;
      thumb.src = url;
    }
  }
  byId('musicNextThumb').addEventListener('load', (event) => { event.target.hidden = false; });
  byId('musicNextThumb').addEventListener('error', (event) => { event.target.hidden = true; });
  function normalize(data) {
    if (!data || !validTrack(data.track) || !Number.isFinite(data.serverNow) ||
      !Number.isFinite(data.startsAt) || !Number.isFinite(data.endsAt) || data.endsAt <= data.startsAt) return null;
    return { track: data.track, next: validTrack(data.next) ? data.next : null,
      fallback: Array.isArray(data.fallback) ? data.fallback.filter(validTrack).slice(0, 4) : [],
      serverNow: data.serverNow, startsAt: data.startsAt, endsAt: data.endsAt,
      startSeconds: Number.isFinite(data.startSeconds) ? data.startSeconds : 0 };
  }
  function chooseTrack() {
    return [schedule.track, ...schedule.fallback].find((track) => !failedIds.has(track.id));
  }
  function cue(track, auto = false) {
    if (!ready) return;
    loaded = track || null;
    loadedKey = key();
    hasEnded = false;
    waitingForProvider = false;
    setButton();
    watchLink(track || schedule.track);
    if (!track) {
      mayContinue = false;
      msg('Bu parçalar oda içinde oynatılamıyor. YouTube’da açabilirsin.');
      return;
    }
    positionOnCue = track.id === schedule.track.id ? Math.min(track.duration - 1,
      Math.max(0, schedule.startSeconds, (now() - schedule.startsAt) / 1000)) : 0;
    const config = { videoId: track.id, startSeconds: Math.max(0, positionOnCue) };
    if (auto && visible()) {
      waitingForProvider = true;
      player.loadVideoById(config);
    } else {
      player.cueVideoById(config);
    }
    msg(track.id === schedule.track.id ? '' : 'Programdaki video açılamadı. Yedek video hazır: ' + track.title);
  }
  function syncSchedule() {
    const scheduleKey = key();
    if (keyed !== scheduleKey) {
      keyed = scheduleKey;
      failedIds = new Set();
    }
    renderProgram();
    if (!ready) {
      watchLink(schedule.track);
    } else if (!loadedKey || (loadedKey !== scheduleKey &&
      (!loaded || hasEnded || (!mayContinue && !startedBefore)))) {
      cue(chooseTrack(), mayContinue && hasEnded);
    }
    setButton();
  }
  async function refresh() {
    if (accessDenied || inflight || document.hidden) return;
    inflight = true;
    clearTimeout(poll);
    let retry = false;
    try {
      const sent = Date.now();
      const request = await fetch('/api/music-room/now', { cache: 'no-store', credentials: 'same-origin',
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(6500) : undefined });
      if(!request.ok){
        const failure=await request.json().catch(()=>({}));
        if(request.status===401||failure.code==='ROOM_REMOVED'||failure.code==='ACCOUNT_BANNED')
          return stopForAccess(failure.error);
        throw Error('schedule');
      }
      const response = normalize(await request.json());
      if (!response) throw Error('schedule');
      clockOffset = response.serverNow - Math.round((sent + Date.now()) / 2);
      schedule = response;
      if (!ready && !loadingPlayer && !playerFailed) msg('Oynatıcıyı açtığında YouTube’a bağlanılır.');
      syncSchedule();
    } catch {
      retry = true;
      if (!schedule) msg('Yayın akışı şu anda alınamadı. Yeniden deneniyor…');
    } finally {
      inflight = false;
      const delay = !schedule || retry ? 6500 : Math.max(1200, Math.min(20000, schedule.endsAt - now() + 350));
      if (!accessDenied && !document.hidden) poll = setTimeout(refresh, delay);
    }
  }
  function stopForVisibility() {
    if (!ready) return;
    const state = player.getPlayerState();
    const active = waitingForProvider || state === 1 || state === 3;
    if (active || mayContinue) {
      mayContinue = false;
      waitingForProvider = false;
      if (active) player.pauseVideo();
      msg('Yayın duraklatıldı. Devam etmek için oynatıcıyı kullan.');
    }
  }
  function onState({ data }) {
    if (data === 1 || data === 3) {
      if (!visible()) return stopForVisibility();
      mayContinue = true;
      if (data === 1) {
        hasEnded = false;
        startedBefore = true;
        waitingForProvider = false;
        msg(loaded && loaded.id !== schedule.track.id ? 'Yedek video: ' + loaded.title : '');
      }
    } else if (data === 2) {
      mayContinue = false;
      waitingForProvider = false;
    } else if (data === 0) {
      hasEnded = true;
      if (loadedKey !== key()) syncSchedule();
      else refresh();
    }
    setButton();
  }
  function onVideoError({ data }) {
    if (!schedule || !loaded) return;
    waitingForProvider = false;
    if (data === 153) {
      loaded = null;
      mayContinue = false;
      setButton();
      msg('YouTube oynatıcısına bağlanılamadı. Videoyu YouTube’da açabilirsin.');
      return;
    }
    if (loadedKey === key()) failedIds.add(loaded.id);
    // A cue uses official playback; never seek or force a replacement during a playing video or ad.
    cue(chooseTrack());
  }
  function startupFailure() {
    if (ready) return;
    clearTimeout(apiTimeout);
    loadingPlayer = false;
    playerFailed = true;
    if (iframeScript) { iframeScript.remove(); iframeScript = null; }
    if (player) { try { player.destroy(); } catch {} player = null; }
    if (!byId('musicPlayerMount')) {
      const mount = document.createElement('div');
      mount.id = 'musicPlayerMount';
      shell.prepend(mount);
    }
    note('YouTube oynatıcısı şu anda açılamadı.');
    msg('Yeniden deneyebilir veya videoyu YouTube’da açabilirsin.');
    setButton();
  }
  function loadPlayer() {
    if (!schedule || loadingPlayer) return;
    loadingPlayer = true;
    playerFailed = false;
    setButton();
    note('YouTube oynatıcısı hazırlanıyor…');
    msg('');
    apiTimeout = setTimeout(startupFailure, 13000);
    function mount() {
      if (!loadingPlayer || ready) return;
      try {
        player = new window.YT.Player('musicPlayerMount', {
          width: '100%', height: '100%', videoId: (chooseTrack()||schedule.track).id,
          host: 'https://www.youtube.com',
          playerVars: { autoplay: 0, controls: 1, playsinline: 1, origin: location.origin, hl: 'tr', fs: 1, rel: 0 },
          events: {
            onReady: () => {
              if (!loadingPlayer) return;
              clearTimeout(apiTimeout);
              ready = true;
              loadingPlayer = false;
              note('');
              const frame = player.getIframe();
              frame.title = 'PartyGo Uyku Odası · YouTube video oynatıcısı';
              frame.referrerPolicy = 'strict-origin-when-cross-origin';
              cue(chooseTrack());
              if (loaded && loaded.id === schedule.track.id) msg('Hazır. Yayını başlatabilirsin.');
            },
            onStateChange: onState,
            onError: onVideoError,
            onAutoplayBlocked: () => {
              mayContinue = false;
              waitingForProvider = false;
              msg('Oynatmayı başlatmak için YouTube’un oynat düğmesine dokun.');
            }
          }
        });
      } catch { startupFailure(); }
    }
    if (window.YT?.Player) mount();
    else {
      window.onYouTubeIframeAPIReady = mount;
      iframeScript = document.createElement('script');
      iframeScript.src = 'https://www.youtube.com/iframe_api';
      iframeScript.onerror = startupFailure;
      document.head.append(iframeScript);
    }
  }
  play.addEventListener('click', () => {
    if (!ready) return loadPlayer();
    if (accessDenied || !visible() || !loaded) return;
    if (player.getPlayerState() === 1 || player.getPlayerState() === 3) return;
    mayContinue = true;
    waitingForProvider = true;
    if (hasEnded && loadedKey !== key()) cue(chooseTrack(), true);
    else player.playVideo();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(poll); stopForVisibility(); }
    else refresh();
    setButton();
  });
  window.addEventListener('pagehide', stopForVisibility);
  window.addEventListener('pageshow', refresh);
  let recheck;
  function viewportChanged(){
    setButton();
    clearTimeout(recheck);
    if(!visible()){
      // The keyboard can temporarily report pre-layout geometry during its animation.
      // Real backgrounding is handled immediately by visibilitychange/pagehide above.
      recheck=setTimeout(()=>{if(!visible())stopForVisibility();},160);
    }
  }
  if(typeof IntersectionObserver==='function')
    new IntersectionObserver(viewportChanged,{threshold:[0,.5,.51,1]}).observe(shell);
  window.addEventListener('resize',viewportChanged);
  window.addEventListener('scroll',viewportChanged,{passive:true});
  window.visualViewport?.addEventListener('resize',viewportChanged);
  window.visualViewport?.addEventListener('scroll',viewportChanged,{passive:true});
  refresh();
})();
