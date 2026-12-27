// Einstellungen.
import { resetHistory, setPref, state, storageInfo } from './state.js';
import { confirmDialog, h } from './dom.js';
import { countAlbums, countTracks, formatBytes } from './library.js';
import { header } from './views.js';

export const VERSION = '1.2';

const toggle = (label, key) => h('label', { class: 'setting' }, h('span', null, label),
  h('input', { type: 'checkbox', class: 'switch', checked: state.prefs[key], onchange: e => setPref(key, e.target.checked) }));

/** Auswahl zwischen wenigen Möglichkeiten. options: [Wert, Beschriftung] */
const choice = (label, key, options) => h('div', { class: 'setting stacked' }, h('span', null, label),
  h('div', { class: 'segmented', role: 'group', 'aria-label': label }, options.map(([value, text]) => h('button', {
    class: state.prefs[key] === value ? 'on' : '',
    'aria-pressed': String(state.prefs[key] === value),
    onclick: () => setPref(key, value),
  }, text))));

const section = (title, ...children) => h('section', { class: 'panel' }, h('h2', null, title), children);

function storagePanel() {
  const line = h('p', { class: 'dim' }, 'Wird ermittelt …');
  const note = h('p', { class: 'dim small' });
  storageInfo().then(({ usage, quota, persisted }) => {
    line.textContent = quota ? `${formatBytes(usage)} belegt, bis zu ${formatBytes(quota)} für die App möglich.` : 'Keine Angabe vom System.';
    note.textContent = persisted
      ? 'Der Speicher ist als dauerhaft markiert.'
      : 'Das System hat den Speicher noch nicht als dauerhaft markiert. In der installierten App passiert das in der Regel automatisch.';
  });
  return section('Speicher', line, note);
}

export function settingsPage() {
  const { tracks, albums } = state.lib;
  return [
    header('Einstellungen', { top: false }),
    section('Wiedergabe',
      toggle('Wiederholung beim manuellen Titelwechsel beibehalten', 'keepRepeat'),
      h('p', { class: 'dim small' }, 'Gilt für „alle wiederholen“ und „Titel wiederholen“. Ausgeschaltet endet die Wiederholung, sobald du selbst den Titel wechselst: mit Vor oder Zurück (auch vom Sperrbildschirm) oder durch Antippen eines anderen Titels.'),
      choice('Nach dem Beenden und neu Öffnen steht der letzte Titel', 'resume', [['position', 'an gleicher Stelle'], ['start', 'am Anfang']])),
    storagePanel(),
    section('Mediathek',
      h('p', { class: 'dim' }, `${countTracks(tracks.length)} · ${countAlbums(albums.length)}`),
      h('button', {
        class: 'btn danger', onclick: async () => {
          if (await confirmDialog({ title: 'Wiedergabeverlauf zurücksetzen?', message: '„Zuletzt gehört“ wird geleert. Deine Musik bleibt erhalten.', ok: 'Zurücksetzen', danger: true })) resetHistory();
        },
      }, 'Wiedergabeverlauf zurücksetzen …')),
    section('Info',
      h('p', null, `Local Music ${VERSION} (Web-App)`),
      h('p', { class: 'dim small' }, 'Musik, Cover und Liedtexte liegen nur auf diesem Gerät. Wenn du das Symbol vom Home-Bildschirm löschst, werden sie mitgelöscht.')),
  ];
}
