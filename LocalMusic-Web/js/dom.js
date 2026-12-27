// Kleine Oberflächen-Bausteine: Elemente, Symbole, Dialoge, Menüs.

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key.startsWith('data-') || key.startsWith('aria-') || key === 'role' || key === 'list') el.setAttribute(key, value);
    else el[key] = value;
  }
  for (const child of children.flat(Infinity)) {
    if (child != null && child !== false) el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

const PATHS = {
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.400 3.600-7 8-7s8 2.600 8 7"/>',
  forward: '<path d="M9 5l7 7-7 7"/>',
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  album: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  note: '<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
  play: '<path d="M7.5 4.5v15l12-7.5z" fill="currentColor"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor"/>',
  prev: '<path d="M21 6.5v11L12.5 12zM12 6.5v11L3.5 12z" fill="currentColor"/>',
  next: '<path d="M3 6.5v11l8.5-5.5zM12 6.5v11l8.5-5.5z" fill="currentColor"/>',
  shuffle: '<path d="M3 7h3c5 0 6 10 11 10h3.5M3 17h3c1.800 0 3-1.300 4-3M14 10c1-1.700 2.200-3 4-3h2.500M18 4.500L20.5 7 18 9.500M18 14.500l2.500 2.500-2.500 2.500"/>',
  repeat: '<path d="M4 11.5V10a4 4 0 0 1 4-4h11M16.5 3.5L19 6l-2.5 2.5M20 12.5V14a4 4 0 0 1-4 4H5M7.5 20.5L5 18l2.5-2.5"/>',
  lyrics: '<path d="M4 5.5a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 5.500v9a1.500 1.500 0 0 1-1.500 1.500H11l-5 4v-4h-.5A1.500 1.500 0 0 1 4 14.500z"/><path d="M8 8.500h8M8 11.500h5"/>',
  airplay: '<path d="M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-2"/><path d="M12 14l5 6H7z" fill="currentColor"/>',
  check: '<circle cx="12" cy="12" r="10" fill="currentColor" stroke="none"/><path d="M7.5 12.5l3 3 6-6.5" stroke="#000"/>',
  circle: '<circle cx="12" cy="12" r="9.5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chevron: '<path d="M5 9l7 7 7-7"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.500h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.500" cy="9.500" r="1.500"/><path d="M20.500 16l-5-5-8.500 8.500"/>',
};

export function icon(name, size = 20) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return span;
}

// ---- Dialoge ----

const stack = [];
export const closeTopSheet = () => {
  const top = stack.at(-1);
  if (top && !top.locked) top();
};
export const sheetOpen = () => stack.length > 0;

export function sheet(content, { top = false, dismissable = true, onClose } = {}) {
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, content);
  const backdrop = h('div', { class: `backdrop${top ? ' top' : ''}` }, panel);
  let downOnBackdrop = false;
  const close = () => {
    const i = stack.indexOf(close);
    if (i < 0) return;
    stack.splice(i, 1);
    backdrop.remove();
    onClose?.();
  };
  backdrop.addEventListener('pointerdown', e => { downOnBackdrop = e.target === backdrop; });
  backdrop.addEventListener('click', e => { if (dismissable && downOnBackdrop && e.target === backdrop) close(); });
  if (!dismissable) close.locked = true;
  stack.push(close);
  document.getElementById('overlays').append(backdrop);
  return close;
}

export function confirmDialog({ title, message, ok = 'OK', cancel = 'Abbrechen', danger = false }) {
  return new Promise(resolve => {
    let answer = false;
    const close = sheet([
      h('h2', null, title),
      message && h('p', { class: 'dim' }, message),
      h('div', { class: 'buttons' },
        h('button', { class: 'btn', onclick: () => close() }, cancel),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => { answer = true; close(); } }, ok)),
    ], { onClose: () => resolve(answer) });
  });
}

export function alertDialog(title, message) {
  const close = sheet([
    h('h2', null, title),
    message && h('p', { class: 'dim' }, message),
    h('div', { class: 'buttons' }, h('button', { class: 'btn', onclick: () => close() }, 'OK')),
  ]);
}

export function promptDialog({ title, value = '', placeholder = '', ok = 'OK', suggestions = [] }) {
  return new Promise(resolve => {
    let answer = null;
    const input = h('input', { type: 'text', value, placeholder, autocomplete: 'off' });
    const form = h('form', {
      onsubmit: e => {
        e.preventDefault();
        if (!input.value.trim()) return;
        answer = input.value.trim();
        close();
      },
    },
    h('h2', null, title),
    input,
    suggestions.length > 0 && h('div', { class: 'chips' }, suggestions.map(s =>
      h('button', { type: 'button', class: 'chip', onclick: () => { answer = s; close(); } }, s))),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Abbrechen'),
      h('button', { type: 'submit', class: 'btn primary' }, ok)));
    const close = sheet(form, { top: true, onClose: () => resolve(answer) });
    input.focus();
    if (value) input.setSelectionRange(0, value.length); // Vorschlag ist markiert: Lostippen ersetzt ihn
  });
}

/** Aktionsmenü. items: [label, run, {danger}], null als Trenner oder false für „nicht anzeigen“. */
export function actionMenu(title, items) {
  const shown = items.filter(x => x !== false)
    .filter((x, i, all) => x !== null || (i > 0 && all[i - 1] !== null && all.slice(i + 1).some(y => y !== null)));
  const close = sheet([
    h('h3', null, title),
    h('div', { class: 'menu' }, shown.map(item => item === null
      ? h('hr')
      : h('button', {
        class: `menu-item${item[2]?.danger ? ' danger' : ''}`,
        onclick: () => { close(); item[1](); },
      }, item[0]))),
    h('button', { class: 'btn wide', onclick: () => close() }, 'Abbrechen'),
  ]);
}

export function toast(message) {
  const el = h('div', { class: 'toast', role: 'status' }, message);
  document.getElementById('overlays').append(el);
  setTimeout(() => el.remove(), 3500);
}

export async function runWithProgress(title, work) {
  const abort = new AbortController();
  const label = h('p', { class: 'dim breakable' }, 'Wird vorbereitet …');
  const fill = h('i');
  const close = sheet([
    h('h2', null, title), label, h('div', { class: 'bar' }, fill),
    h('p', { class: 'dim small' }, 'Lass die App dabei geöffnet.'),
    h('button', { class: 'btn wide', onclick: () => abort.abort() }, 'Abbrechen'),
  ], { dismissable: false });
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    return await work(p => {
      label.textContent = `${p.index + 1} von ${p.count}: ${p.name}`;
      fill.style.width = `${Math.round(p.fraction * 100)}%`;
    }, abort.signal);
  } catch (e) {
    if (e.name !== 'AbortError') alertDialog('Das hat nicht geklappt', e.message);
    return null;
  } finally {
    lock?.release().catch(() => {});
    close();
  }
}

/** Tippen öffnet, langes Drücken bzw. Rechtsklick zeigt das Menü. */
export function pressable(el, tap, menu) {
  let timer = null;
  let long = false;
  let x = 0;
  let y = 0;
  const cancel = () => clearTimeout(timer);
  el.addEventListener('pointerdown', e => {
    long = false;
    [x, y] = [e.clientX, e.clientY];
    if (menu && e.button === 0) timer = setTimeout(() => { long = true; menu(); }, 500);
  });
  el.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    cancel();
    if (menu && !long) { long = true; menu(); }
  });
  el.addEventListener('click', e => {
    if (long) { long = false; e.preventDefault(); return; }
    tap?.(e);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === el) tap?.(e); });
  return el;
}

/** Öffnet die Dateiauswahl. Muss direkt aus einem Tipp heraus aufgerufen werden. */
export function pickFiles({ accept, multiple = true, directory = false } = {}) {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', class: 'file-input', multiple });
    if (accept) input.accept = accept;
    if (directory) input.webkitdirectory = true;
    const done = files => { input.remove(); resolve(files); };
    input.addEventListener('change', () => done([...input.files]));
    input.addEventListener('cancel', () => done([]));
    document.body.append(input);
    input.click();
  });
}
