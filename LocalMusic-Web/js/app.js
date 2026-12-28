// Start, Seitenaufbau (Seitenleiste oder Tab-Leiste) und Tastatur.
import { load, subscribe } from './state.js';
import { back, go, nav, onRender, pageKey, render } from './router.js';
import { closeTopSheet, h, icon, sheetOpen } from './dom.js';
import { albumPage, albumsPage, artistPage, artistsPage, homePage, markPlaying, searchPage, searchResults, songsPage } from './views.js';
import { addPage, pendingCount, startAnalysis } from './add.js';
import { settingsPage } from './settings.js';
import * as player from './player.js';
import { initTails } from './tail.js';
import { closeNowPlaying, initNowPlaying, miniPlayer, nowPlayingOpen } from './nowplaying.js';

const NAV = [
  ['home', 'Startseite', 'home'], ['artists', 'Künstler', 'person'], ['albums', 'Alben', 'album'], ['songs', 'Titel', 'note'],
  ['add', 'Hinzufügen', 'plus'], ['settings', 'Einstellungen', 'settings'],
];
const PAGES = { home: homePage, artists: artistsPage, albums: albumsPage, songs: songsPage, add: addPage, settings: settingsPage };
const wideQuery = matchMedia('(min-width: 700px) and (min-height: 500px)');
const scrolls = new Map();
let shell = null;

function typing(value) {
  nav.query = value;
  if (!value) {
    if (nav.section === 'search') go(nav.previous);
  } else if (nav.section !== 'search' || nav.stack.length) go('search');
  else shell.content.querySelector('.results')?.replaceWith(searchResults());
}

function buildShell(wide) {
  const content = h('main', { class: 'content' });
  const buttons = new Map(NAV.filter(([key]) => wide || key !== 'settings').map(([key, label, symbol]) => [key,
    h('button', { class: 'nav-item', onclick: () => go(key) },
      icon(symbol, wide ? 20 : 24), h('span', null, label),
      key === 'add' && h('b', { class: 'count', hidden: true }))]));
  const search = wide && h('input', {
    type: 'search', placeholder: 'Suchen', autocomplete: 'off', value: nav.query, oninput: e => typing(e.target.value),
  });
  const root = wide
    ? h('div', { class: 'shell wide' },
      h('aside', { class: 'sidebar' }, h('div', { class: 'search-box' }, icon('search', 16), search),
        h('nav', null, [...buttons.values()])),
      h('div', { class: 'main-column' }, content, miniPlayer()))
    : h('div', { class: 'shell narrow' }, content, miniPlayer(), h('nav', { class: 'tabbar' }, [...buttons.values()]));
  document.getElementById('app').replaceChildren(root);
  shell = { wide, content, buttons, search, key: null };
}

function page() {
  const top = nav.stack.at(-1);
  if (top) return top.type === 'artist' ? artistPage(top.id) : albumPage(top.id);
  if (nav.section === 'search') return searchPage(!shell.wide);
  return PAGES[nav.section]();
}

function draw() {
  if (!shell || shell.wide !== wideQuery.matches) buildShell(wideQuery.matches);
  const { content, buttons, search } = shell;
  if (shell.key) {
    scrolls.set(shell.key, {
      top: content.scrollTop,
      rows: [...content.querySelectorAll('[data-scroll]')].map(el => [el.dataset.scroll, el.scrollLeft]),
    });
  }
  const key = pageKey();
  if (nav.fresh) scrolls.delete(key);
  nav.fresh = false;
  const nodes = page();
  if (!nodes) { // Album bzw. Künstler gibt es nicht mehr
    nav.stack.pop();
    return draw();
  }
  const sameSearch = key === 'search' && shell.key === 'search';
  content.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
  shell.key = key;
  const saved = scrolls.get(key);
  content.scrollTop = saved?.top ?? 0;
  for (const [name, left] of saved?.rows ?? []) {
    const row = content.querySelector(`[data-scroll="${CSS.escape(name)}"]`);
    if (row) row.scrollLeft = left;
  }
  markPlaying(content);
  for (const [name, button] of buttons) button.classList.toggle('on', name === nav.section);
  const count = buttons.get('add').querySelector('.count');
  count.textContent = pendingCount();
  count.hidden = !pendingCount();
  if (search && search.value !== nav.query) search.value = nav.query;
  if (search && nav.section !== 'search') { search.value = ''; nav.query = ''; }
  if (!shell.wide && key === 'search' && !sameSearch && !nav.query) content.querySelector('.search-input')?.focus();
}

/** iPadOS legt im Fenstermodus die Fensterknöpfe oben links über den Inhalt. */
function detectWindowed() {
  const iPad = navigator.maxTouchPoints > 1 && /iPad|Macintosh/.test(navigator.userAgent);
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const [short, long] = [screen.width, screen.height].sort((a, b) => a - b);
  const full = (innerWidth >= short - 1 && innerHeight >= long - 40) || (innerWidth >= long - 1 && innerHeight >= short - 40);
  document.documentElement.classList.toggle('ipad-windowed', iPad && standalone && !full);
}

addEventListener('keydown', e => {
  const command = e.metaKey || e.ctrlKey;
  const typingNow = e.target.closest?.('input, textarea, select');
  if (command && e.key === 'f') {
    e.preventDefault();
    closeNowPlaying();
    if (shell.search) shell.search.focus();
    else go('search');
  } else if (command && !typingNow && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    if (e.key === 'ArrowRight') player.next();
    else player.prev();
  } else if (e.key === ' ' && !typingNow && !e.target.closest?.('button, [role=button]')) {
    e.preventDefault();
    player.toggle();
  } else if (e.key === 'Escape') {
    if (sheetOpen()) closeTopSheet();
    else if (nowPlayingOpen()) closeNowPlaying();
    else if (nav.section === 'search' && !nav.stack.length) {
      nav.query = '';
      go(nav.previous);
    } else if (nav.stack.length) back();
  }
});

addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', e => {
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  startAnalysis(files);
});

async function start() {
  detectWindowed();
  addEventListener('resize', detectWindowed);
  try {
    await load();
  } catch (e) {
    document.getElementById('app').textContent = `Die Mediathek konnte nicht geladen werden: ${e.message}`;
    return;
  }
  player.initPlayer();
  initNowPlaying();
  player.onPlayer(type => { if (type !== 'time') markPlaying(); });
  onRender(draw);
  subscribe(() => render());
  wideQuery.addEventListener('change', () => render());
  render();
  await player.restore();
  initTails(player.upNext);
  navigator.storage?.persist?.();
  navigator.serviceWorker?.register('./sw.js').catch(e => console.warn(e));
}

start();
