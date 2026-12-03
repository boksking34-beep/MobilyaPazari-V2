'use strict';
(() => {
  const install = document.getElementById('installPartyGo');
  const help = document.getElementById('installHelp');
  const onward = document.getElementById('continuePartyGo');
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone()) { window.location.replace('/'); return; }

  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installEvent = null;
  let installed = false;
  function explain(detail) {
    help.textContent = detail;
    help.hidden = false;
  }
  function showInstalled() {
    installed = true;
    installEvent = null;
    install.hidden = true;
    onward.textContent = 'PartyGo’ya devam et';
    explain('PartyGo’yu telefonunun ana ekranındaki simgeden de açabilirsin.');
  }
  window.addEventListener('beforeinstallprompt', event => {
    if (installed) return;
    event.preventDefault();
    installEvent = event;
  });
  window.addEventListener('appinstalled', showInstalled);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

  install.addEventListener('click', async () => {
    const prompt = installEvent;
    if (prompt) {
      installEvent = null;
      install.disabled = true;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice?.outcome === 'accepted') showInstalled();
        else if (!installed) explain('Kurulum yapılmadı. İstersen tarayıcıda hemen devam edebilirsin.');
      } catch {
        if (!installed) explain('Tarayıcının menüsünden “Uygulamayı yükle” ya da “Ana ekrana ekle”yi seçebilirsin.');
      } finally {
        install.disabled = false;
      }
    } else if (ios) {
      explain('Safari’de Paylaş → Ana Ekrana Ekle seçeneğine dokun. “Web Uygulaması Olarak Aç” görünüyorsa açık bırak ve Ekle’ye bas.');
    } else {
      explain('Tarayıcının ⋮ menüsünden “Uygulamayı yükle” ya da “Ana ekrana ekle”yi seç. Seçenek görünmüyorsa sayfayı Chrome’da açabilir veya tarayıcıda devam edebilirsin.');
    }
  });
})();
