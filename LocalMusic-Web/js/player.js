// Wiedergabe: Warteschlange, Zufall, Wiederholung und Sperrbildschirm.
import { album, coverURL, loadPlayback, markPlayed, refreshFile, savePlayback, state, subscribe, track } from './state.js';
import { typed } from './files.js';
import { toast } from './dom.js';

// Ein einziges <audio> für alles: Nur so darf iOS auch bei gesperrtem Display den nächsten Titel starten.
const audio = document.createElement('audio');
audio.preload = 'auto';
audio.setAttribute('playsinline', '');
audio.setAttribute('x-webkit-airplay', 'allow');

const q = { ids: [], order: [], pos: -1, shuffle: false, repeat: 'off' };
let url = null;
let lastTime = 0; // letzte gesehene Stelle …
let lastAt = 0; // … und wann, um den Sprung an den Anfang zu erkennen
let ownSeek = false; // gerade spult die App selbst
let pendingSeek = 0; // vorgemerkte Stelle, bis sie wirklich angebracht ist
let seekTries = 0;
let wantsPlay = false;
let counted = false; // „zuletzt gehört“ schon vermerkt
let failures = 0;
let retried = { id: null, at: 0 };
let savedAt = 0;
let positionSavedAt = 0;
let endTimer = 0;
const POSITION_KEY = 'localmusic:position';
export let airplayAvailable = false;

const listeners = new Set();
export const onPlayer = fn => listeners.add(fn);
const emit = type => listeners.forEach(fn => fn(type));

export const currentID = () => (q.pos >= 0 ? q.ids[q.order[q.pos]] : null);
export const current = () => (currentID() ? track(currentID()) : null);
export const isPlaying = () => !!url && !audio.paused;
export const position = () => pendingSeek || audio.currentTime || 0;
export function duration() {
  const full = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : current()?.duration ?? 0;
  const stop = current()?.stop;
  return stop && full - stop > 0.5 ? stop : full; // spürbar früher zu Ende: dann zählt das
}
export const modes = () => ({ shuffle: q.shuffle, repeat: q.repeat });
/** Der laufende und die nächsten Titel. */
export const upNext = () => q.order.slice(Math.max(0, q.pos), q.pos + 4).map(i => q.ids[i]);

// ---- Warteschlange ----

function makeOrder(first) {
  const all = q.ids.map((_, i) => i);
  if (!q.shuffle) return all;
  const rest = all.filter(i => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 ? [first, ...rest] : rest;
}

/** Einstellung „Wiederholung beim manuellen Titelwechsel beibehalten“. */
function manualChange() {
  if (state.prefs.keepRepeat || q.repeat === 'off') return;
  q.repeat = 'off';
  emit('mode');
}

export function play(ids, startID, { shuffle } = {}) {
  if (!ids.length) return;
  const before = currentID();
  if (shuffle != null) q.shuffle = shuffle;
  q.ids = [...ids];
  let first = startID ? q.ids.indexOf(startID) : -1;
  if (first < 0 && !q.shuffle) first = 0;
  q.order = makeOrder(first);
  q.pos = q.shuffle ? 0 : first;
  if (before && currentID() !== before) manualChange();
  load(true);
}

function nextPos() {
  if (q.pos + 1 < q.order.length) return q.pos + 1;
  return q.repeat === 'off' ? null : 0;
}

export function next() {
  if (!current()) return;
  const wasRepeating = q.repeat !== 'off'; // zählt der Stand beim Drücken, nicht der danach
  manualChange();
  let playOn = isPlaying();
  let target = q.pos + 1;
  if (target >= q.order.length) {
    target = 0;
    if (!wasRepeating) playOn = false; // Ende erreicht
  }
  q.pos = target;
  load(playOn);
}

export function prev() {
  if (!current()) return;
  if (position() > 3 || (q.pos === 0 && q.repeat === 'off')) return seek(0);
  manualChange();
  const playOn = isPlaying();
  q.pos = q.pos > 0 ? q.pos - 1 : q.order.length - 1;
  load(playOn);
}

export function setShuffle(on) {
  q.shuffle = on;
  if (q.pos >= 0) {
    const index = q.order[q.pos];
    q.order = makeOrder(index);
    q.pos = on ? 0 : index;
  }
  emit('mode');
  persist();
}

export function cycleRepeat() {
  q.repeat = { off: 'all', all: 'one', one: 'off' }[q.repeat];
  emit('mode');
  persist();
}

/** Gelöschte Titel aus der Warteschlange nehmen. */
export function forget(ids) {
  const gone = new Set(ids);
  const playingID = currentID();
  const sequence = q.order.map(i => q.ids[i]).filter(id => !gone.has(id));
  q.ids = q.ids.filter(id => !gone.has(id));
  q.order = sequence.map(id => q.ids.indexOf(id));
  q.pos = sequence.indexOf(playingID);
  if (playingID && gone.has(playingID)) stop();
  else persist();
}

// ---- Abspielen ----

function note(time) {
  lastTime = time;
  lastAt = performance.now();
}

function load(autoplay, at = 0) {
  const t = current();
  if (!t) return;
  const file = state.files.get(t.id);
  const old = url;
  if (t.stop && at > t.stop - 0.5) at = 0;
  clearTimeout(endTimer);
  pendingSeek = at;
  seekTries = 0;
  note(0);
  ownSeek = false;
  counted = false;
  wantsPlay = autoplay;
  if (file) {
    url = URL.createObjectURL(typed(file, t.fileName));
    // Der Titel läuft nie „zu Ende“: Sonst schließt iOS im Hintergrund die Tonsitzung (siehe handleEnd).
    audio.loop = true;
    audio.src = url;
    if (autoplay) start();
    updateMetadata();
  } else {
    url = null;
    audio.removeAttribute('src');
    audio.load();
    toast(`„${t.title}“ liegt nicht mehr im App-Speicher.`);
  }
  if (old) setTimeout(() => URL.revokeObjectURL(old), 3000);
  emit('track');
  persist();
}

function start() {
  wantsPlay = true;
  audio.play()?.catch(e => { if (e.name !== 'AbortError') emit('state'); });
}

export function resume() {
  if (!current()) return;
  if (url) start();
  else load(true, position());
}

export function pause() {
  wantsPlay = false;
  audio.pause();
}

export const toggle = () => (isPlaying() ? pause() : resume());

export function seek(time) {
  if (!current()) return;
  const total = Math.min(duration(), current().stop || Infinity);
  const target = Math.max(0, total ? Math.min(time, total - 0.3) : time);
  // Vor dem ersten Abspielen gilt die Stelle erst, wenn iOS sie bestätigt hat.
  pendingSeek = audio.readyState < 1 || !counted ? target : 0;
  seekTries = 0;
  if (audio.readyState >= 1) {
    ownSeek = true;
    note(target);
    audio.currentTime = target;
  }
  savePosition();
  emit('time');
}

/** Bringt die vorgemerkte Stelle an. iOS verwirft sie vor dem ersten Abspielen mitunter. */
function applyPending() {
  if (!pendingSeek || audio.readyState < 1) return;
  if (Math.abs(audio.currentTime - pendingSeek) < 1.5 || seekTries >= 3) {
    pendingSeek = 0;
    ownSeek = false;
    note(audio.currentTime);
    return;
  }
  seekTries++;
  ownSeek = true;
  note(pendingSeek);
  audio.currentTime = pendingSeek;
}

function stop() {
  wantsPlay = false;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (url) URL.revokeObjectURL(url);
  url = null;
  pendingSeek = 0;
  Object.assign(q, { ids: [], order: [], pos: -1 });
  if (navigator.mediaSession) navigator.mediaSession.metadata = null;
  emit('track');
  persist();
}

/** Ist die Wiedergabe von selbst wieder an den Anfang gesprungen? Dann war der Titel zu Ende. */
function wrapped() {
  if (ownSeek || pendingSeek || !audio.loop || audio.readyState < 1 || audio.currentTime >= 1.5) return false;
  if (lastTime - audio.currentTime > 0.5) return true;
  // Falls im Hintergrund Zeitmeldungen ausbleiben, verrät die verstrichene Zeit, dass er durch ist.
  const elapsed = audio.paused ? 0 : (performance.now() - lastAt) / 1000;
  return elapsed > 2 && lastTime + elapsed >= audio.duration - 1;
}

/**
 * Schluss machen, bevor nach dem Ausfaden noch ein Störgeräusch kommt oder der Anfang wieder anspielt (siehe tail.js).
 * Bei gesperrtem Display gehen Zeitgeber ungenau, dort zählt die letzte Zeitmeldung davor.
 */
function reachedStop() {
  clearTimeout(endTimer);
  const stop = current()?.stop;
  if (!stop || audio.paused || ownSeek || pendingSeek || audio.readyState < 1) return false;
  const left = stop - audio.currentTime;
  const early = document.hidden && audio.duration - stop > 0.1 ? 0.25 : 0;
  if (left <= early) return true;
  if (left < 0.6) endTimer = setTimeout(() => { if (reachedStop()) handleEnd(); }, Math.max(5, left * 1000));
  return false;
}

/** Zurück an den Anfang, falls loop das nicht schon getan hat. */
function rewind() {
  if (audio.currentTime < 1.5) return;
  ownSeek = true;
  audio.currentTime = 0;
}

function handleEnd() {
  clearTimeout(endTimer);
  note(0);
  failures = 0;
  const target = q.repeat === 'one' ? q.pos : nextPos();
  if (target === q.pos) { // dasselbe noch einmal, auch „alle wiederholen“ mit nur einem Titel
    rewind();
    if (q.repeat === 'one') markPlayed(currentID());
    return;
  }
  audio.pause();
  if (target == null) { // Ende der Liste
    rewind();
    wantsPlay = false;
    emit('state');
    persist();
    return;
  }
  q.pos = target;
  load(true); // noch im selben Ereignis, später lässt iOS das im Hintergrund nicht mehr zu
}

async function failed() {
  const t = current();
  if (!t || !url || !audio.getAttribute('src')) return;
  // Safari verliert gelegentlich den Zugriff auf eine Datei: dann einmal neu holen.
  if (retried.id !== t.id || Date.now() - retried.at > 60000) {
    retried = { id: t.id, at: Date.now() };
    const at = position();
    const playOn = wantsPlay;
    await refreshFile(t.id);
    if (currentID() === t.id) load(playOn, at);
    return;
  }
  toast(`„${t.title}“ konnte nicht abgespielt werden.`);
  failures++;
  const target = nextPos();
  if (wantsPlay && target != null && target !== q.pos && failures < q.order.length) {
    q.pos = target;
    load(true);
  } else {
    wantsPlay = false;
    emit('state');
  }
}

// ---- Sperrbildschirm und Kontrollzentrum ----

function updateMetadata() {
  const t = current();
  if (!t || !navigator.mediaSession || !window.MediaMetadata) return;
  const cover = coverURL(t);
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title,
    artist: t.artist,
    album: album(t.albumID)?.title ?? '',
    artwork: [cover
      ? { src: cover, sizes: '1000x1000', type: 'image/jpeg' }
      : { src: new URL('../icons/icon-512.png', import.meta.url).href, sizes: '512x512', type: 'image/png' }],
  });
}

function registerActions() {
  if (!navigator.mediaSession) return;
  const actions = {
    play: resume,
    pause,
    previoustrack: prev,
    nexttrack: next,
    seekto: details => { if (details.seekTime != null) seek(details.seekTime); },
    seekbackward: null, // sonst zeigt iOS ±10 s statt Vor und Zurück
    seekforward: null,
  };
  for (const [name, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(name, handler); } catch { /* nicht unterstützt */ }
  }
}

function updatePosition() {
  if (!Number.isFinite(audio.duration) || !(audio.duration > 0)) return;
  try {
    navigator.mediaSession?.setPositionState?.({
      duration: duration(), playbackRate: 1, position: Math.min(audio.currentTime, duration()),
    });
  } catch { /* unkritisch */ }
}

const syncState = () => {
  if (navigator.mediaSession) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
};

// ---- Stand merken ----

/** Die Stelle sofort und synchron sichern: übersteht auch das Schließen der App. */
function savePosition() {
  positionSavedAt = audio.currentTime;
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify({ id: currentID(), time: position() }));
  } catch { /* dann gilt der Stand aus der Datenbank */ }
}

function storedPosition(id) {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITION_KEY));
    if (saved?.id === id && Number.isFinite(saved.time)) return saved.time;
  } catch { /* dito */ }
  return null;
}

function persist() {
  savedAt = audio.currentTime;
  savePosition();
  savePlayback({ ids: q.ids, order: q.order, pos: q.pos, time: position(), shuffle: q.shuffle, repeat: q.repeat });
}

/** Nach dem Öffnen liegt der zuletzt gehörte Titel angehalten im Miniplayer. */
export async function restore() {
  const saved = await loadPlayback().catch(() => null);
  if (!saved || q.pos >= 0) return; // inzwischen wurde schon etwas angetippt
  q.shuffle = !!saved.shuffle;
  q.repeat = saved.repeat || 'off';
  const playingID = saved.ids[saved.order[saved.pos]];
  const sequence = saved.order.map(i => saved.ids[i]).filter(id => track(id));
  q.ids = saved.ids.filter(id => track(id));
  q.order = sequence.map(id => q.ids.indexOf(id));
  q.pos = sequence.indexOf(playingID);
  if (q.pos < 0) return Object.assign(q, { ids: [], order: [] });
  load(false, state.prefs.resume === 'start' ? 0 : storedPosition(playingID) ?? saved.time);
}

export const showAirPlay = () => audio.webkitShowPlaybackTargetPicker?.();

export function initPlayer() {
  document.body.append(audio);
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
  } catch { /* älteres iOS */ }

  audio.addEventListener('timeupdate', () => {
    if (wrapped() || reachedStop()) return handleEnd();
    if (pendingSeek && !audio.paused) applyPending();
    if (!ownSeek && !pendingSeek) note(audio.currentTime);
    emit('time');
    if (!pendingSeek && Math.abs(audio.currentTime - positionSavedAt) >= 1) savePosition();
    if (Math.abs(audio.currentTime - savedAt) > 15) persist();
  });
  audio.addEventListener('seeking', () => { if (wrapped()) handleEnd(); });
  audio.addEventListener('seeked', () => {
    if (wrapped()) return handleEnd();
    if (pendingSeek && Math.abs(audio.currentTime - pendingSeek) < 1.5) pendingSeek = 0;
    ownSeek = false;
    note(audio.currentTime);
    savePosition();
    updatePosition();
    emit('time');
  });
  audio.addEventListener('loadedmetadata', () => {
    applyPending();
    updatePosition();
  });
  audio.addEventListener('canplay', applyPending);
  audio.addEventListener('durationchange', () => emit('time'));
  audio.addEventListener('play', () => { lastAt = performance.now(); syncState(); emit('state'); });
  audio.addEventListener('playing', () => {
    lastAt = performance.now(); // eine Pause zählt nicht als gespielte Zeit
    failures = 0;
    applyPending();
    registerActions(); // erst jetzt, vorher verwirft iOS die Knöpfe
    syncState();
    updatePosition();
    if (!counted) {
      counted = true;
      markPlayed(currentID());
    }
    emit('state');
  });
  audio.addEventListener('pause', () => {
    clearTimeout(endTimer);
    if (!audio.paused) return; // schon wieder gestartet (Titelwechsel)
    syncState();
    updatePosition();
    persist();
    emit('state');
  });
  audio.addEventListener('ended', () => { // nur falls loop einmal nicht greift
    handleEnd();
    if (wantsPlay && audio.ended) start(); // derselbe Titel soll noch einmal laufen
  });
  audio.addEventListener('error', failed);
  audio.addEventListener('webkitplaybacktargetavailabilitychanged', e => {
    airplayAvailable = e.availability === 'available';
    emit('airplay');
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });
  addEventListener('pagehide', persist);
  subscribe(() => { if (url) updateMetadata(); }); // neues Cover oder neuer Name auch auf dem Sperrbildschirm
}
