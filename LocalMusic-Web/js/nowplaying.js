// Miniplayer, großer Player und Liedtext-Ansicht.
import { h, icon } from './dom.js';
import * as player from './player.js';
import { album, coverURL, subscribe } from './state.js';
import { formatTime } from './library.js';
import { editLyrics, importLyrics, trackMenu } from './actions.js';

let mini = null;
let big = null;
let scrubbing = false;
let closing = 0;

export const miniPlayer = () => mini.root;
export const nowPlayingOpen = () => big.root.classList.contains('open');

export function openNowPlaying() {
  if (!player.current()) return;
  clearTimeout(closing);
  big.root.hidden = false;
  big.root.getBoundingClientRect(); // Ausgangslage festhalten, damit die Bewegung sichtbar ist
  big.root.classList.add('open');
  update('track');
}

export function closeNowPlaying() {
  big.root.style.transform = '';
  big.root.classList.remove('open', 'dragging');
  clearTimeout(closing);
  closing = setTimeout(() => { big.root.hidden = true; }, 330);
}

function buildMini() {
  const art = h('div', { class: 'art mini-art' });
  const name = h('div', { class: 'name' });
  const sub = h('div', { class: 'sub' });
  const play = h('button', { class: 'mini-btn', onclick: e => { e.stopPropagation(); player.toggle(); } });
  const next = h('button', { class: 'mini-btn', 'aria-label': 'Nächster Titel', onclick: e => { e.stopPropagation(); player.next(); } }, icon('next', 26));
  const bar = h('i');
  const root = h('div', {
    class: 'mini', role: 'button', tabIndex: 0, hidden: true, 'aria-label': 'Player vergrößern',
    onclick: openNowPlaying,
    onkeydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) openNowPlaying(); },
  }, art, h('div', { class: 'mini-text' }, name, sub), play, next, h('div', { class: 'mini-progress' }, bar));
  return { root, art, name, sub, play, bar };
}

function buildBig() {
  const root = document.getElementById('player');
  const context = h('div', { class: 'np-context' });
  const cover = h('div', { class: 'art np-cover' });
  const title = h('div', { class: 'np-title' });
  const artist = h('div', { class: 'np-artist' });
  const range = h('input', {
    type: 'range', min: 0, max: 1000, step: 1, value: 0, 'aria-label': 'Stelle im Titel',
    oninput: () => { scrubbing = true; showTime(range.value / 1000 * player.duration()); },
    onchange: () => { scrubbing = false; player.seek(range.value / 1000 * player.duration()); },
    onpointercancel: () => { scrubbing = false; },
  });
  const elapsed = h('span');
  const remaining = h('span');
  const button = (cls, label, onclick, ...content) => h('button', { class: `np-btn ${cls}`, 'aria-label': label, onclick }, content);
  const shuffle = button('mode', 'Zufällige Reihenfolge', () => player.setShuffle(!player.modes().shuffle), icon('shuffle', 24));
  const prev = button('skip', 'Voriger Titel', player.prev, icon('prev', 32));
  const play = button('main', 'Abspielen', player.toggle);
  const next = button('skip', 'Nächster Titel', player.next, icon('next', 32));
  const repeat = button('mode', 'Wiederholen: aus', player.cycleRepeat, icon('repeat', 24), h('b', { class: 'one' }, '1'));
  const lyricsButton = h('button', { class: 'chip np-chip', 'aria-pressed': 'false', onclick: toggleLyrics }, icon('lyrics', 18), h('span', null, 'Liedtext'));
  const airplay = h('button', { class: 'chip np-chip', hidden: true, onclick: player.showAirPlay }, icon('airplay', 18), h('span', null, 'AirPlay'));
  const lyrics = h('div', { class: 'np-lyrics-scroll' });
  const edit = h('button', { class: 'btn small', onclick: () => editLyrics(player.currentID()) }, 'Bearbeiten');

  root.append(
    h('div', { class: 'np-main' },
      h('div', { class: 'np-head' },
        h('button', { class: 'np-icon', 'aria-label': 'Player verkleinern', onclick: closeNowPlaying }, icon('chevron', 26)),
        context,
        h('button', { class: 'np-icon', 'aria-label': 'Weitere Aktionen', onclick: () => trackMenu(player.currentID(), { fromPlayer: true }) }, icon('more', 22))),
      h('div', { class: 'np-art' }, cover),
      // Hochformat: zwischen Cover und Knöpfen. Querformat: rechte Hälfte (siehe styles.css).
      h('section', { class: 'np-lyrics', 'aria-label': 'Liedtext' },
        h('div', { class: 'np-lyrics-head' }, h('h2', null, 'Liedtext'), edit),
        lyrics),
      h('div', { class: 'np-bottom' },
        h('div', { class: 'np-info' }, title, artist),
        h('div', { class: 'np-scrub' }, range, h('div', { class: 'np-times' }, elapsed, remaining)),
        h('div', { class: 'np-controls' }, shuffle, prev, play, next, repeat),
        h('div', { class: 'np-extra' }, lyricsButton, airplay))));
  dragToClose(root);
  return { root, context, cover, title, artist, range, elapsed, remaining, shuffle, play, repeat, lyricsButton, airplay, lyrics, edit };
}

function toggleLyrics() {
  const on = !big.root.classList.contains('with-lyrics');
  big.root.classList.toggle('with-lyrics', on);
  big.lyricsButton.classList.toggle('on', on);
  big.lyricsButton.setAttribute('aria-pressed', String(on));
}

/** Setzt ein Bild nur neu, wenn es sich geändert hat (sonst flackert es). */
function setArt(el, url, size) {
  if (el.dataset.src === (url ?? '') && el.firstChild) return;
  el.dataset.src = url ?? '';
  el.replaceChildren(url ? h('img', { src: url, alt: '', draggable: false }) : h('div', { class: 'ph' }, icon('note', size)));
}

function drawTrack(t) {
  const owner = album(t.albumID);
  setArt(mini.art, coverURL(t), 22);
  setArt(big.cover, coverURL(t), 72);
  mini.name.textContent = t.title;
  mini.sub.textContent = t.artist || owner?.title || '';
  big.title.textContent = t.title;
  big.artist.textContent = t.artist;
  big.context.textContent = owner?.title ?? '';
  drawLyrics(t);
}

function drawLyrics(t) {
  big.edit.hidden = !t.lyrics;
  big.lyrics.replaceChildren(t.lyrics
    ? h('div', { class: 'np-text' }, t.lyrics)
    : h('div', { class: 'np-nolyrics' },
      h('p', { class: 'dim' }, 'Noch kein Liedtext.'),
      h('button', { class: 'btn small', onclick: () => importLyrics(t.id) }, 'Textdatei wählen'),
      h('button', { class: 'btn small', onclick: () => editLyrics(t.id) }, 'Selbst eintippen')));
  if (big.lyrics.dataset.song !== t.id) {
    big.lyrics.dataset.song = t.id;
    big.lyrics.scrollTop = 0;
  }
}

function drawState() {
  const playing = player.isPlaying();
  for (const [button, size] of [[mini.play, 26], [big.play, 38]]) {
    button.replaceChildren(icon(playing ? 'pause' : 'play', size));
    button.setAttribute('aria-label', playing ? 'Pause' : 'Abspielen');
  }
  big.root.classList.toggle('paused', !playing);
}

function drawModes() {
  const { shuffle, repeat } = player.modes();
  big.shuffle.classList.toggle('on', shuffle);
  big.shuffle.setAttribute('aria-pressed', String(shuffle));
  big.repeat.classList.toggle('on', repeat !== 'off');
  big.repeat.classList.toggle('single', repeat === 'one');
  big.repeat.setAttribute('aria-label', `Wiederholen: ${{ off: 'aus', all: 'alle', one: 'ein Titel' }[repeat]}`);
}

function showTime(at) {
  const total = player.duration();
  big.elapsed.textContent = formatTime(at);
  big.remaining.textContent = total ? `−${formatTime(total - at)}` : '–:––';
  big.range.style.setProperty('--p', `${big.range.value / 10}%`);
}

function drawTime() {
  const total = player.duration();
  const at = total ? Math.min(player.position(), total) : player.position();
  mini.bar.style.width = total ? `${at / total * 100}%` : '0';
  if (scrubbing) return;
  big.range.value = total ? Math.round(at / total * 1000) : 0;
  showTime(at);
}

function update(type) {
  const t = player.current();
  mini.root.hidden = !t;
  if (!t) {
    if (nowPlayingOpen()) closeNowPlaying();
    return;
  }
  if (type === 'track') {
    drawTrack(t);
    drawModes();
    big.airplay.hidden = !player.airplayAvailable;
  }
  if (type === 'track' || type === 'state') drawState();
  if (type === 'mode') drawModes();
  if (type === 'airplay') big.airplay.hidden = !player.airplayAvailable;
  drawTime();
}

/** Nach unten ziehen verkleinert den Player wieder. */
function dragToClose(root) {
  let startX = 0;
  let startY = null;
  let startedAt = 0;
  let mode = null; // null = noch offen, 'drag' = Player ziehen, 'none' = etwas anderes
  let scroller = null;

  const begin = (x, y, target) => {
    startY = null;
    if (target.closest('input, textarea')) return;
    [startX, startY, startedAt, mode] = [x, y, performance.now(), null];
    scroller = target.closest('.np-lyrics-scroll');
  };
  const move = (x, y, event) => {
    if (startY == null) return;
    const dx = x - startX;
    const dy = y - startY;
    const atTop = !scroller || scroller.scrollTop <= 0; // im Liedtext erst ziehen, wenn er ganz oben steht
    if (!mode) {
      if (event.cancelable && (!scroller || (atTop && dy > 0))) event.preventDefault();
      if (Math.hypot(dx, dy) < 8) return;
      mode = dy > Math.abs(dx) && atTop ? 'drag' : 'none';
      if (mode === 'drag') root.classList.add('dragging');
    }
    if (mode !== 'drag') return;
    if (event.cancelable) event.preventDefault();
    root.style.transform = `translateY(${Math.max(0, dy)}px)`;
  };
  const end = y => {
    if (startY == null) return;
    const dy = y - startY;
    startY = null;
    if (mode !== 'drag') return;
    root.classList.remove('dragging');
    const fast = dy > 50 && dy / (performance.now() - startedAt) > 0.5;
    if (fast || dy > root.clientHeight * 0.22) closeNowPlaying();
    else root.style.transform = '';
  };

  root.addEventListener('touchstart', e => {
    if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY, e.target);
  }, { passive: true });
  root.addEventListener('touchmove', e => move(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false });
  root.addEventListener('touchend', e => end(e.changedTouches[0].clientY));
  root.addEventListener('touchcancel', () => end(startY));

  // Maus und Trackpad (iPad mit Tastatur, Mac)
  root.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button, .np-text')) return;
    begin(e.clientX, e.clientY, e.target);
    const onMove = ev => move(ev.clientX, ev.clientY, ev);
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', ev => { removeEventListener('pointermove', onMove); end(ev.clientY); }, { once: true });
  });
}

export function initNowPlaying() {
  mini = buildMini();
  big = buildBig();
  player.onPlayer(update);
  subscribe(() => update('track'));
}
