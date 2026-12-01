(() => {
  if (window !== window.top || !navigator.wakeLock) return;

  let lock;
  let requesting = false;
  let pageActive = true;
  const visible = () => pageActive && document.visibilityState === 'visible';

  async function keepScreenAwake() {
    if (!visible() || requesting || (lock && !lock.released)) return;
    requesting = true;
    try {
      const acquired = await navigator.wakeLock.request('screen');
      if (visible()) lock = acquired;
      else await acquired.release();
    } catch {
      // The browser or OS can deny a wake lock, for example in power-saving mode.
    } finally {
      requesting = false;
    }
  }

  function releaseScreen() {
    const current = lock;
    lock = undefined;
    if (current && !current.released) current.release().catch(() => {});
  }

  document.addEventListener('visibilitychange', () => {
    if (visible()) keepScreenAwake();
    else releaseScreen();
  });
  window.addEventListener('pagehide', () => {
    pageActive = false;
    releaseScreen();
  });
  window.addEventListener('pageshow', () => {
    pageActive = true;
    keepScreenAwake();
  });
  // Retry on interaction if a previous request was denied or released by the OS.
  document.addEventListener('click', keepScreenAwake, {passive:true});
  keepScreenAwake();
})();
