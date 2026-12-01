(() => {
  window.installPullRefresh = (enabled, refresh) => {
    let start;
    let refreshing = false;

    document.addEventListener('touchstart', event => {
      start = null;
      if (refreshing || event.touches.length !== 1 || !enabled() ||
          document.querySelector('dialog[open]') ||
          event.target.closest('input,textarea,select,[contenteditable]')) return;
      if (document.scrollingElement.scrollTop > 2) return;
      for (let node = event.target; node; node = node.parentElement) {
        if (node.scrollTop > 2) return;
      }
      const touch = event.touches[0];
      start = {id:touch.identifier, x:touch.clientX, y:touch.clientY};
    }, {passive:true});

    document.addEventListener('touchcancel', () => { start = null; }, {passive:true});
    document.addEventListener('touchend', async event => {
      const origin = start;
      start = null;
      if (!origin || refreshing || event.touches.length || !enabled() ||
          document.querySelector('dialog[open]')) return;
      const touch = Array.from(event.changedTouches).find(touch => touch.identifier === origin.id);
      if (!touch) return;
      const down = touch.clientY-origin.y;
      if (down < 75 || down <= 1.5*Math.abs(touch.clientX-origin.x)) return;
      refreshing = true;
      try { await refresh(); }
      finally { refreshing = false; }
    }, {passive:true});
  };
})();
