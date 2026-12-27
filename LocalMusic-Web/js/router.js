// Navigation: Bereich, Unterseiten und Auswahl. app.js meldet sich zum Zeichnen an.
import { closeTopSheet, sheetOpen } from './dom.js';

export const nav = {
  section: 'home',
  stack: [],
  previous: 'home',
  fresh: false, // nächste Seite oben beginnen
  query: '',
  filter: 'all',
  selection: null, // Set während der Mehrfachauswahl
};

let renderer = () => {};
export const onRender = fn => { renderer = fn; };
export const render = () => renderer();
export const pageKey = () => {
  const top = nav.stack.at(-1);
  return top ? `${top.type}:${top.id}` : nav.section;
};

export function go(section) {
  if (section === 'search' && nav.section !== 'search') {
    nav.previous = nav.section; // Escape bzw. Leeren führt dorthin zurück
    nav.filter = 'all';
  }
  nav.fresh = true;
  nav.section = section;
  nav.stack = [];
  nav.selection = null;
  render();
}

export function push(page) {
  const top = nav.stack.at(-1);
  if (top?.type === page.type && top.id === page.id) return render();
  nav.fresh = true;
  nav.stack.push(page);
  nav.selection = null;
  history.pushState({ depth: nav.stack.length }, '');
  render();
}

export const back = () => history.back();

addEventListener('popstate', () => {
  if (sheetOpen()) closeTopSheet();
  if (!nav.stack.length) return;
  nav.stack.pop();
  nav.selection = null;
  render();
});
