const el = id => document.getElementById(id);
const status = message => { el('status').textContent = message; };
let user;
let connection;
let joining = false;
let refreshing = false;
let music;
let musicBusy = false;
let requested = false;

async function api(path, data) {
  const response = await fetch(path, data ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  } : undefined);
  const result = await response.json();
  if (!response.ok) {
    const error = Error(result.error || 'İşlem tamamlanamadı.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function action(name, target, room = connection?.name) {
  return api('/voice/control', { action: name, room, target });
}

function item(text) {
  const node = document.createElement('li');
  node.textContent = text;
  return node;
}

function button(label, run) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.onclick = async () => {
    if (node.disabled) return;
    node.disabled = true;
    try { await run(); } catch (error) { status(error.message); }
    finally { node.disabled = false; }
  };
  return node;
}

const isOwner = room => room.name === 'voice-' + user.id;
const displayName = participant => participant.name || 'Üye';

function render(room) {
  if (connection !== room) return;
  const owner = isOwner(room);
  const hostId = room.name.slice(6);
  const local = room.localParticipant;
  const participants = [local, ...room.remoteParticipants.values()];
  const seats = participants.filter(participant => participant.identity === hostId || participant.permissions?.canPublish);
  const listeners = participants.filter(participant => !seats.includes(participant));
  const canSpeak = owner || local.permissions?.canPublish;
  el('roomName').textContent = (owner ? 'Kendi odam' : displayName(room.remoteParticipants.get(hostId) || {})) + ' · Sesli oda';
  el('mic').hidden = !canSpeak;
  el('mic').textContent = local.isMicrophoneEnabled ? 'Mikrofonu kapat' : 'Mikrofonu aç';
  el('request').hidden = Boolean(canSpeak);
  el('request').disabled = requested;
  el('request').textContent = requested ? 'İstek gönderildi' : 'Mikrofon iste';
  el('release').hidden = owner || !canSpeak;
  el('leave').textContent = owner ? 'Odayı kapat' : 'Odadan ayrıl';
  el('musicPanel').hidden = !owner;
  el('requestsPanel').hidden = !owner;
  el('seatCount').textContent = 'Mikrofon koltukları · ' + seats.length + '/20';
  el('listenerCount').textContent = 'Dinleyiciler · ' + listeners.length;
  el('seats').replaceChildren(...Array.from({ length: 20 }, (_, index) => {
    const participant = seats[index];
    if (!participant) return item('Boş koltuk');
    const row = item(displayName(participant) + (participant.identity === hostId ? ' · Oda sahibi' : ''));
    row.classList.toggle('speaking', participant.isSpeaking);
    if (owner && participant !== local) {
      row.append(
        button('Sustur', () => action('mute', participant.identity)),
        button('Koltuğu boşalt', () => action('revoke', participant.identity)),
        button('Çıkar', () => remove(participant))
      );
    }
    return row;
  }));
  el('listeners').replaceChildren(...listeners.map(participant => {
    const row = item(displayName(participant));
    if (owner) row.append(button('Çıkar', () => remove(participant)));
    return row;
  }));
}

async function remove(participant) {
  if (confirm(displayName(participant) + ' odadan çıkarılsın mı?')) await action('remove', participant.identity);
}

function musicVolume() {
  const volume = Number(el('volume').value) / 100;
  for (const audio of el('tracks').querySelectorAll('audio[data-music]')) audio.volume = volume;
}

function attach(track) {
  const audio = track.attach();
  if (track.source === window.LivekitClient.Track.Source.ScreenShareAudio) audio.dataset.music = '';
  el('tracks').append(audio);
  musicVolume();
}

async function stopMusic() {
  const active = music;
  if (!active) return;
  music = null;
  el('stopMusic').disabled = true;
  active.source.onended = null;
  try { active.source.stop(); } catch {}
  active.track.stop();
  await active.room.localParticipant.unpublishTrack(active.track).catch(() => {});
  await active.context.close().catch(() => {});
}

async function playMusic() {
  const room = connection;
  const file = el('musicFile').files[0];
  if (!room || !isOwner(room) || musicBusy) return;
  if (!file || file.size > 20 * 1024 * 1024) {
    status('En fazla 20 MB boyutunda bir ses dosyası seç.');
    return;
  }
  musicBusy = true;
  el('play').disabled = true;
  let context;
  let track;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    context = new AudioContext();
    await context.resume();
    await stopMusic();
    const buffer = await context.decodeAudioData(await file.arrayBuffer());
    if (connection !== room) throw Error('Oda bağlantısı kapandı.');
    const destination = context.createMediaStreamDestination();
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    source.connect(context.destination);
    track = destination.stream.getAudioTracks()[0];
    await room.localParticipant.publishTrack(track, {
      name: 'oda-muzigi', source: window.LivekitClient.Track.Source.ScreenShareAudio,
      dtx: false, forceStereo: true,
    });
    if (connection !== room) throw Error('Oda bağlantısı kapandı.');
    music = { context, source, track, room };
    source.onended = () => { if (music?.source === source) stopMusic(); };
    source.start();
    el('stopMusic').disabled = false;
    status('Oda müziği çalıyor.');
  } catch (error) {
    if (track) {
      track.stop();
      await room.localParticipant.unpublishTrack(track).catch(() => {});
    }
    if (context) await context.close().catch(() => {});
    status(error.message || 'Ses dosyası oynatılamadı.');
  } finally {
    musicBusy = false;
    el('play').disabled = false;
  }
}

function disconnected(room, message) {
  if (connection !== room) return;
  connection = null;
  stopMusic();
  requested = false;
  el('tracks').replaceChildren();
  el('room').hidden = true;
  el('directory').hidden = false;
  el('open').hidden = false;
  status(message);
}

async function join(name) {
  if (joining || connection) return;
  joining = true;
  let room;
  try {
    if (!window.LivekitClient) throw Error('Sesli oda oynatıcısı yüklenemedi.');
    const { Room, RoomEvent } = window.LivekitClient;
    room = new Room();
    room.on(RoomEvent.TrackSubscribed, attach);
    room.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(node => node.remove()));
    room.on(RoomEvent.ParticipantDisconnected, participant => {
      if (participant.identity === name.slice(6)) room.disconnect().catch(() => {});
      render(room);
    });
    for (const event of [RoomEvent.ParticipantConnected, RoomEvent.ActiveSpeakersChanged,
      RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted, RoomEvent.ParticipantPermissionsChanged]) {
      room.on(event, () => {
        if (!isOwner(room) && !room.localParticipant.permissions?.canPublish &&
            room.localParticipant.isMicrophoneEnabled) {
          room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        }
        render(room);
      });
    }
    room.on(RoomEvent.Disconnected, () => disconnected(room, 'Oda bağlantısı kapandı.'));
    const token = await action('join', undefined, name);
    connection = room;
    await room.connect(token.url, token.token, { maxRetries: 0 });
    if (connection !== room) return;
    if (!isOwner(room) && !room.remoteParticipants.has(name.slice(6))) {
      await room.disconnect();
      throw Error('Oda şu anda kapalı.');
    }
    await room.startAudio().catch(() => {});
    el('directory').hidden = true;
    el('open').hidden = true;
    el('room').hidden = false;
    status('Odaya bağlandın.');
    render(room);
    refresh();
  } catch (error) {
    if (room) await room.disconnect().catch(() => {});
    disconnected(room, error.message);
    status(error.message);
  } finally { joining = false; }
}

async function refresh() {
  if (!user || refreshing || joining || document.hidden) return;
  refreshing = true;
  const room = connection;
  try {
    if (room) {
      const state = await action('state');
      if (connection !== room) return;
      requested = state.requested;
      el('requests').replaceChildren(...state.requests.map(request => {
        const row = item(request.name);
        row.append(
          button('Onayla', async () => { await action('approve', request.id); await refresh(); }),
          button('Reddet', async () => { await action('deny', request.id); await refresh(); })
        );
        return row;
      }));
      render(room);
    } else {
      const rows = await api('/voice/rooms');
      if (joining || connection) return;
      el('rooms').replaceChildren(...(rows.length ? rows.map(row => {
        const node = item(row.name + ' · ' + row.listeners + ' kişi');
        node.append(button('Odaya gir', () => join(row.room)));
        return node;
      }) : [item('Şu anda açık oda yok.')]));
    }
  } catch (error) {
    if (room && connection === room && [401, 403, 404].includes(error.status)) {
      await room.disconnect().catch(() => {});
    }
    status(error.message);
  } finally { refreshing = false; }
}

el('open').onclick = () => join('voice-' + user.id);
el('leave').onclick = async () => {
  const room = connection;
  if (!room) return;
  try {
    if (isOwner(room)) await action('close');
    await room.disconnect();
  } catch (error) { status(error.message); }
};
el('request').onclick = async () => {
  el('request').disabled = true;
  try { await action('request'); requested = true; }
  catch (error) { status(error.message); }
  if (connection) render(connection);
};
el('release').onclick = async () => {
  try { await action('release'); } catch (error) { status(error.message); }
};
el('mic').onclick = async () => {
  const room = connection;
  if (!room) return;
  try {
    await room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled);
    render(room);
  } catch (error) { status(error.message); }
};
el('audio').onclick = () => connection?.startAudio().catch(error => status(error.message));
el('volume').oninput = musicVolume;
el('play').onclick = playMusic;
el('stopMusic').onclick = stopMusic;
addEventListener('pagehide', () => { stopMusic(); connection?.disconnect().catch(() => {}); });
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, 3500);
async function presence() {
  if (user && !document.hidden) await fetch('/presence', { method: 'POST' }).catch(() => {});
}
setInterval(presence, 30000);
(async () => {
  try {
    user = (await api('/auth/me')).user;
    if (!user) { status('Sesli odalara katılmak için ana sayfadan giriş yap.'); return; }
    status('');
    el('open').hidden = false;
    el('directory').hidden = false;
    presence();
    await refresh();
    const query = new URLSearchParams(location.search);
    const owner = query.get('uye');
    if (query.get('odam') === '1') await join('voice-' + user.id);
    else if (owner && /^[a-f0-9-]{36}$/i.test(owner) && owner !== user.id) await join('voice-' + owner);
  } catch (error) { status(error.message); }
})();
