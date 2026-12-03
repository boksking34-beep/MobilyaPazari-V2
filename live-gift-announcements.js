'use strict';
(() => {
  const banner = document.getElementById('giftAnnouncement');
  const catalog = window.partyGoGiftCatalog;
  let pending = [], showing = false, loading = false, lastAnnouncement;
  const seen = new Set();

  function showNext() {
    if (showing || document.hidden) return;
    const item = pending.shift();
    if (!item) {
      banner.hidden = true;
      return;
    }
    showing = true;
    const location = item.source==='voice' ? 'Sesli oda' : 'Canlı yayın';
    banner.textContent = '🎁 ' + location + ' · ' + item.sender + ' → ' + item.recipient + ' · ' + catalog[item.gift].name;
    banner.hidden = false;
    setTimeout(() => { showing = false; showNext(); }, 6500);
  }

  async function poll() {
    if (document.hidden || loading) return;
    loading = true;
    try {
      const response = await fetch('/live-gifts/announcements', { signal: AbortSignal.timeout(7500) });
      if (!response.ok) return;
      const events = await response.json();
      if (!Array.isArray(events)) return;
      const valid = events.filter(item => item && Object.hasOwn(catalog, item.gift) &&
        typeof item.sender === 'string' && typeof item.recipient === 'string' && typeof item.id === 'string');
      const unseen = valid.filter(item => !seen.has(item.id));
      if (!lastAnnouncement) pending.push(...unseen.slice(-1));
      else pending.push(...unseen);
      pending = pending.slice(-5);
      for (const item of valid) seen.add(item.id);
      while (seen.size > 128) seen.delete(seen.values().next().value);
      lastAnnouncement = true;
      showNext();
    } catch {} finally {
      loading = false;
    }
  }
  poll();
  setInterval(poll, 3000);
  document.addEventListener('visibilitychange', poll);
})();
