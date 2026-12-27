// Bereich „Hinzufügen“: Dateien wählen, Angaben prüfen, nach Alben übernehmen.
import { alertDialog, h, icon, pickFiles, promptDialog, runWithProgress, toast } from './dom.js';
import { AUDIO_TYPES, canPlay, isAudio, isImage, isText, probe, readText } from './files.js';
import { readTags } from './tags.js';
import { byNumber, commonArtist, compare, countTracks, formatBytes, groupEntries, norm, parseFileName } from './library.js';
import { importEntries, isKnown, state, storageInfo } from './state.js';
import { go, nav, render } from './router.js';
import { header, installHint } from './views.js';

let groups = []; // noch nicht übernommene Alben
let busy = null; // Text während der Prüfung
let report = null; // Ergebnis der letzten Aktion
let importing = false;
const previews = new Map(); // Cover-Datei -> Objekt-URL

export const pendingCount = () => groups.reduce((n, g) => n + g.entries.length, 0);

const folderOf = f => (f.webkitRelativePath || '').split('/').slice(0, -1).join('/');
const stem = name => name.replace(/\.[^.]+$/, '').toLocaleLowerCase('de');
const groupKey = g => (g.album ? `${norm(g.album)}|${norm(g.artist)}` : '');
const nameList = names => (names.length > 5 ? `${names.slice(0, 5).join(', ')} und ${names.length - 5} weitere` : names.join(', '));
const DISC_FOLDER = /^(?:cd|dis[ck])\s*[-_.]?\s*(\d{1,2})$/i;

/** Künstlerordner: Der gewählte Ordner ist der Künstler, jeder Unterordner darin ein Album. */
function artistPlace(folder) {
  const [artist, album = '', ...deeper] = folder.split('/').map(part => part.normalize('NFC'));
  return {
    artist, album,
    albumFolder: album ? folder.split('/').slice(0, 2).join('/') : '',
    disc: Number(deeper.at(-1)?.match(DISC_FOLDER)?.[1] ?? 0), // „CD1“, „Disc 2“ im Albumordner
  };
}

async function analyze(files, onStep, asArtist) {
  const audio = files.filter(isAudio).sort((a, b) => compare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
  const images = files.filter(isImage);
  const texts = files.filter(isText);
  // Im Künstlerordner darf dieselbe Datei in zwei Albumordnern liegen (etwa Album und „Best of“).
  const keyOf = (folder, file) => `${asArtist ? folder : ''}|${file.name}|${file.size}`;
  const waiting = new Set(groups.flatMap(g => g.entries.map(e => keyOf(e.folder, e.file))));
  const entries = [];
  const duplicates = [];
  const unplayable = [];
  let probing = true;

  for (const [n, file] of audio.entries()) {
    onStep(n + 1, audio.length, file.name);
    const folder = folderOf(file);
    const key = keyOf(folder, file);
    if (waiting.has(key)) continue;
    if (isKnown(file)) {
      duplicates.push(file.name);
      continue;
    }
    if (!canPlay(file)) {
      unplayable.push(file.name);
      continue;
    }
    const tags = await readTags(file);
    let { duration } = tags;
    if (!duration && probing) {
      const result = await probe(file);
      if (!result.ok) {
        unplayable.push(file.name);
        continue;
      }
      if (result.timedOut) probing = false; // iOS lädt nicht immer ohne Tippen: dann nicht weiter warten
      duration = result.duration;
    }
    waiting.add(key);
    const guess = parseFileName(file.name);
    const place = asArtist ? artistPlace(folder) : null;
    // Im Künstlerordner ist „Intro - Teil 2“ ein Titel und nicht „Interpret - Titel“.
    const guessTitle = place && guess.artist && norm(guess.artist) !== norm(place.artist) ? `${guess.artist} - ${guess.title}` : guess.title;
    const text = texts.find(t => folderOf(t) === folder && stem(t.name) === stem(file.name));
    entries.push({
      file, folder, duration,
      title: tags.title || guessTitle,
      artist: tags.artist || tags.albumArtist || place?.artist || guess.artist,
      albumArtist: place?.artist || tags.albumArtist,
      // Im Künstlerordner geht der Unterordner vor der Angabe in der Datei.
      album: place ? place.album || tags.album || '' : tags.album || folder.split('/').pop() || '',
      albumFolder: place?.albumFolder ?? '',
      suggest: place ? '' : folder.split('/')[0].normalize('NFC'), // Namensvorschlag für „Alle in ein Album“
      compilation: tags.compilation,
      trackNo: tags.trackNo || guess.trackNo,
      discNo: tags.discNo || place?.disc || guess.discNo,
      year: tags.year,
      released: tags.released,
      picture: tags.picture,
      lyrics: text ? await readText(text) : tags.lyrics,
    });
  }

  // Cover: aus der Datei, sonst ein Bild aus demselben Ordner (cover.jpg, folder.jpg …).
  const rank = f => (/^(cover|folder|front|album)/i.test(f.name) ? 0 : 1);
  const imageFor = folder => images.filter(i => folderOf(i) === folder).sort((a, b) => rank(a) - rank(b) || compare(a.name, b.name))[0];
  for (const e of entries) e.image = imageFor(e.folder) ?? null; // Bild aus dem Ordner des Titels
  for (const group of groupEntries(entries)) {
    const { folder, albumFolder } = group.entries[0];
    const cover = group.entries.find(e => e.picture)?.picture ?? imageFor(folder) ?? (albumFolder ? imageFor(albumFolder) : null) ?? null;
    const existing = groups.find(g => groupKey(g) === groupKey(group));
    if (existing) {
      existing.entries.push(...group.entries);
      existing.entries.sort(byNumber);
      existing.cover ??= cover;
    } else groups.push({ ...group, cover, open: false });
  }
  const flat = asArtist && entries.length && entries.every(e => !e.albumFolder) ? entries[0].folder.split('/')[0] : '';
  return { duplicates, unplayable, found: audio.length, texts: texts.length, flat };
}

export async function startAnalysis(files, asArtist = false) {
  if (nav.section !== 'add' || nav.stack.length) go('add');
  if (busy) return;
  report = null;
  busy = 'Prüfe Dateien …';
  render();
  try {
    const result = await analyze(files, (n, total, name) => {
      busy = `Prüfe ${n} von ${total}: ${name}`;
      const line = document.querySelector('.busy');
      if (line) line.textContent = busy;
    }, asArtist);
    const notes = [];
    if (result.flat) notes.push(`„${result.flat}“ hat keine Unterordner. Für ein einzelnes Album nimm „Ordner wählen“.`);
    if (result.duplicates.length) notes.push(`Schon vorhanden: ${nameList(result.duplicates)}`);
    if (result.unplayable.length) notes.push(`Nicht abspielbar und übersprungen: ${nameList(result.unplayable)}`);
    if (!result.found) {
      notes.push(result.texts
        ? 'Nur Textdateien gewählt. Einen Liedtext fügst du beim Titel über „…“ hinzu.'
        : 'Keine Musikdateien gefunden.');
    }
    report = notes.join('\n') || null;
  } catch (e) {
    alertDialog('Das hat nicht geklappt', e.message);
  } finally {
    busy = null;
    render();
  }
}

// Ohne Bildtypen öffnet iOS direkt die Dateien-App statt erst nach der Fotomediathek zu fragen.
function pick(directory, asArtist = false) {
  pickFiles({ directory, accept: directory ? '' : `${AUDIO_TYPES},.txt,.lrc` })
    .then(files => { if (files.length) startAnalysis(files, asArtist); });
}

async function mergeAll() {
  // Ein gewählter Ordner gibt den Namen vor; bei mehreren stehen sie zum Antippen da.
  const folders = [...new Set(groups.flatMap(g => g.entries.map(e => e.suggest)).filter(Boolean))];
  const name = await promptDialog({
    title: 'Alle in ein Album', placeholder: 'Name des Albums',
    value: folders.length === 1 ? folders[0] : '',
    suggestions: folders.length > 1 ? folders : [],
  });
  if (!name) return;
  const entries = groups.flatMap(g => g.entries);
  groups = [{ album: name, artist: commonArtist(entries.map(e => e.artist)), entries, cover: groups.find(g => g.cover)?.cover ?? null, open: false }];
  render();
}

function previewURL(blob) {
  if (!previews.has(blob)) previews.set(blob, URL.createObjectURL(blob));
  return previews.get(blob);
}

function clearPreviews() {
  previews.forEach(url => URL.revokeObjectURL(url));
  previews.clear();
}

function remove(group, entry) {
  group.entries = group.entries.filter(e => e !== entry);
  groups = groups.filter(g => g.entries.length);
  render();
}

function card(group) {
  const field = (label, key, props) => h('label', { class: 'field' }, h('span', null, label),
    h('input', { type: 'text', value: group[key], autocomplete: 'off', oninput: e => { group[key] = e.target.value; }, ...props }));
  const shown = group.open ? group.entries : group.entries.slice(0, 6);
  return h('div', { class: 'card' },
    h('div', { class: 'card-head' },
      h('button', {
        class: 'art group-cover', 'aria-label': 'Cover wählen',
        onclick: () => pickFiles({ accept: 'image/*', multiple: false }).then(([file]) => {
          if (file) { group.cover = file; group.picked = true; render(); }
        }),
      }, group.cover ? h('img', { src: previewURL(group.cover), alt: '' }) : h('div', { class: 'ph' }, icon('image', 24))),
      h('div', { class: 'group-fields' },
        field('Album', 'album', { list: 'album-names', placeholder: 'Ohne Album' }),
        field('Künstler des Albums', 'artist')),
      h('button', { class: 'plain', 'aria-label': 'Album nicht hinzufügen', onclick: () => { groups = groups.filter(g => g !== group); render(); } }, '✕')),
    shown.map(e => h('div', { class: 'group-track' },
      h('span', { class: 'number dim' }, e.trackNo || '–'),
      h('div', { class: 'ttext' },
        h('input', { type: 'text', value: e.title, 'aria-label': 'Titel', oninput: ev => { e.title = ev.target.value; } }),
        h('div', { class: 'sub' }, [e.artist, e.lyrics && 'mit Liedtext', formatBytes(e.file.size)].filter(Boolean).join(' · '))),
      h('button', { class: 'plain', 'aria-label': 'Titel nicht hinzufügen', onclick: () => remove(group, e) }, '✕'))),
    group.entries.length > 6 && h('button', { class: 'link', onclick: () => { group.open = !group.open; render(); } },
      group.open ? 'Weniger anzeigen' : `Alle ${group.entries.length} Titel anzeigen`));
}

async function doImport() {
  if (importing) return; // doppeltes Antippen
  importing = true;
  try {
    await importAll();
  } finally {
    importing = false;
  }
}

async function importAll() {
  const entries = groups.flatMap(g => g.entries.map(e => ({
    ...e, albumTitle: g.album, albumArtist: g.artist,
    // Ohne Album behält jeder Titel sein eigenes Bild und erbt keines von einem anderen, außer du hast eines gewählt.
    cover: g.album || g.picked ? g.cover ?? e.picture : e.picture ?? e.image,
  })));
  const { usage, quota } = await storageInfo();
  const need = entries.reduce((sum, e) => sum + e.file.size, 0);
  if (quota && need > quota - usage) {
    alertDialog('Nicht genug Speicherplatz', `Benötigt: ${formatBytes(need)}, frei für die App: ${formatBytes(quota - usage)}.`);
    return;
  }
  const before = state.lib.tracks.length;
  await runWithProgress('Musik hinzufügen', (progress, signal) => importEntries(entries, progress, signal));
  const added = state.lib.tracks.slice(before);
  // Importiert wird der Reihe nach: Die ersten added.length Einträge sind angekommen.
  const done = new Set(groups.flatMap(g => g.entries).slice(0, added.length));
  for (const g of groups) g.entries = g.entries.filter(e => !done.has(e));
  groups = groups.filter(g => g.entries.length);
  if (!groups.length) clearPreviews();
  if (added.length) {
    report = `${countTracks(added.length)} hinzugefügt.`;
    toast(report);
  }
  render();
}

function reviewList() {
  return [
    h('div', { class: 'toolbar' },
      h('button', { class: 'btn small', onclick: mergeAll }, 'Alle in ein Album …'),
      h('button', { class: 'btn small', onclick: () => { groups = []; clearPreviews(); render(); } }, 'Liste leeren')),
    h('datalist', { id: 'album-names' }, state.lib.albums.map(a => h('option', { value: a.title }))),
    h('div', { class: 'cards' }, groups.map(card)),
    h('button', { class: 'btn primary wide big', onclick: doImport }, `${countTracks(pendingCount())} hinzufügen`),
  ];
}

export function addPage() {
  return [
    header('Hinzufügen'),
    installHint(),
    h('div', { class: 'pick' },
      h('button', { class: 'btn primary big', onclick: () => pick(false) }, icon('plus'), 'Dateien wählen'),
      h('button', { class: 'btn big', onclick: () => pick(true) }, icon('folder'), 'Ordner wählen'),
      h('button', { class: 'btn big', onclick: () => pick(true, true) }, icon('person'), 'Künstlerordner wählen')),
    h('p', { class: 'dim small pad' }, 'MP3, M4A, FLAC, WAV und AIFF aus der Dateien-App, auch vom USB-Stick. Cover und Angaben werden aus den Dateien gelesen, bei einem Ordner auch ein Bild daraus. „Künstlerordner wählen“ macht den Ordner zum Künstler und jeden Unterordner zu einem Album. Eine gleichnamige .txt-Datei, die du mitwählst, wird zum Liedtext. Titel aus dem Apple-Music-Abo sind geschützt und lassen sich nicht hinzufügen.'),
    busy && h('p', { class: 'busy pad' }, busy),
    report && h('div', { class: 'hint' }, h('p', null, report)),
    groups.length > 0 && reviewList(),
  ];
}
