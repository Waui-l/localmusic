// Aktionen, die Dialoge brauchen: Menüs, Bearbeiten, Liedtext, Cover, Entfernen.
import { actionMenu, alertDialog, confirmDialog, h, pickFiles, promptDialog, sheet, toast } from './dom.js';
import {
  album, albumDate, albumNamed, albumTracks, applyAlbumCover, artistID, clearAlbumCover, clearTrackCover, moveTracks,
  NO_ALBUM, ownCovers, releaseOf, removeTracks, setAlbumCover, setLyrics, setTrackCover, state, track, updateAlbum,
  updateTrack,
} from './state.js';
import * as player from './player.js';
import { readText } from './files.js';
import { countTracks, formatDate, parseDate, sortBy } from './library.js';
import { nav, push, render } from './router.js';
import { closeNowPlaying } from './nowplaying.js';

const TEXT_TYPES = '.txt,.lrc,text/plain';
const DATE_HINT = 'TT.MM.JJJJ oder JJJJ';
const DATE_ERROR = 'Bitte das Datum als TT.MM.JJJJ, MM.JJJJ oder nur JJJJ eingeben.';

export function playAlbum(id, { shuffle = false } = {}) {
  player.play(albumTracks(id).map(t => t.id), null, { shuffle });
}

function show(type, id) {
  closeNowPlaying();
  push({ type, id });
}

export function trackMenu(id, { context, fromPlayer = false } = {}) {
  const t = track(id);
  if (!t) return;
  actionMenu(t.title, [
    !fromPlayer && ['Abspielen', () => player.play(context ?? [id], id)],
    null,
    ['Zum Künstler', () => show('artist', artistID(t))],
    fromPlayer && !!t.albumID && ['Zum Album', () => show('album', t.albumID)],
    null,
    ['Liedtext bearbeiten …', () => editLyrics(id)],
    ['Liedtext aus Textdatei …', () => importLyrics(id)],
    null,
    ['Details bearbeiten …', () => editTrack(id)],
    ['In Album verschieben …', () => albumPicker([id])],
    ['Cover festlegen …', () => chooseTrackCover(id)],
    !!t.coverKey && [t.ownCover ? 'Eigenes Cover entfernen' : 'Cover entfernen', () => clearTrackCover(id)],
    null,
    !fromPlayer && ['Aus Mediathek entfernen …', () => confirmRemove([id], t.title), { danger: true }],
  ]);
}

export function albumMenu(id) {
  const a = album(id);
  if (!a) return;
  const real = id !== NO_ALBUM;
  actionMenu(a.title, [
    ['Abspielen', () => playAlbum(id)],
    ['Zufällig abspielen', () => playAlbum(id, { shuffle: true })],
    null,
    real && ['Album bearbeiten …', () => editAlbum(id)],
    real && ['Cover festlegen …', () => chooseCover(id)],
    real && !!a.coverKey && ['Cover für alle Titel übernehmen', () => coverForAll(id)],
    real && !!a.coverKey && ['Cover entfernen', () => clearAlbumCover(id)],
    null,
    ['Aus Mediathek entfernen …', () => confirmRemove(albumTracks(id).map(t => t.id), a.title), { danger: true }],
  ]);
}

/** Öffnet die Bildauswahl; muss direkt aus einem Tipp heraus aufgerufen werden. */
function chooseImage(use) {
  pickFiles({ accept: 'image/*', multiple: false })
    .then(([file]) => file && use(file))
    .catch(e => alertDialog('Cover nicht übernommen', e.message));
}

export function chooseCover(id) {
  chooseImage(async file => {
    await setAlbumCover(id, file);
    const own = ownCovers(id);
    if (own && await confirmDialog({
      title: 'Für alle Titel übernehmen?',
      message: `${countTracks(own)} dieses Albums ${own === 1 ? 'hat' : 'haben'} ein eigenes Cover.`,
      ok: 'Für alle', cancel: 'Eigene behalten',
    })) applyAlbumCover(id);
  });
}

export const chooseTrackCover = id => chooseImage(file => setTrackCover(id, file));

function coverForAll(id) {
  const changed = applyAlbumCover(id);
  toast(changed ? `Album-Cover für ${countTracks(changed)} übernommen` : 'Alle Titel zeigen schon das Album-Cover');
}

export function albumPicker(ids, done) {
  const move = target => {
    moveTracks(ids, target);
    done?.();
  };
  actionMenu(ids.length === 1 ? 'In Album verschieben' : `${ids.length} Titel verschieben`, [
    ['Neues Album …', async () => {
      const name = await promptDialog({ title: 'Neues Album', placeholder: 'Name des Albums', ok: 'Verschieben' });
      if (name) move(albumNamed(name, ids));
    }],
    ['Ohne Album', () => move(null)],
    null,
    ...sortBy(state.lib.albums, 'title').map(a => [a.artist ? `${a.title} – ${a.artist}` : a.title, () => move(a)]),
  ]);
}

const field = (label, input) => h('label', { class: 'field' }, h('span', null, label), input);
const textInput = (value, list) => h('input', { type: 'text', value, list, autocomplete: 'off' });

/** save liefert bei einer unbrauchbaren Eingabe die Fehlermeldung, dann bleibt der Dialog offen. */
function formSheet(title, fields, save) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const close = sheet(h('form', {
    onsubmit: e => {
      e.preventDefault();
      const problem = save();
      if (problem) error.textContent = problem;
      else close();
    },
  },
  h('h2', null, title),
  fields,
  error,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', class: 'btn', onclick: () => close() }, 'Abbrechen'),
    h('button', { type: 'submit', class: 'btn primary' }, 'Sichern'))), { top: true });
}

const dateInput = date => h('input', { type: 'text', value: formatDate(date), placeholder: DATE_HINT, autocomplete: 'off' });

export function editTrack(id) {
  const t = track(id);
  if (!t) return;
  const title = textInput(t.title);
  const artist = textInput(t.artist);
  const albumTitle = textInput(album(t.albumID)?.title ?? '', 'album-names');
  const number = h('input', { type: 'number', inputMode: 'numeric', min: 0, value: t.trackNo || '' });
  const released = dateInput(releaseOf(t));
  formSheet('Details bearbeiten', [
    h('p', { class: 'dim small breakable' }, t.fileName),
    field('Titel', title),
    field('Künstler', artist),
    field('Album (leer = ohne Album)', albumTitle),
    field('Nummer im Album', number),
    field('Erscheinungsdatum', released),
    h('datalist', { id: 'album-names' }, state.lib.albums.map(a => h('option', { value: a.title }))),
  ], () => {
    const date = parseDate(released.value);
    if (date === null) return DATE_ERROR;
    updateTrack(id, { title: title.value, artist: artist.value, trackNo: number.value, albumTitle: albumTitle.value, released: date });
  });
}

export function editAlbum(id) {
  const a = album(id);
  if (!a) return;
  const title = textInput(a.title);
  const artist = textInput(a.artist);
  const released = dateInput(albumDate(id));
  const before = released.value;
  formSheet('Album bearbeiten', [
    field('Titel', title),
    field('Künstler', artist),
    field('Erscheinungsdatum (gilt für alle Titel)', released),
  ], () => {
    const date = parseDate(released.value);
    if (date === null) return DATE_ERROR;
    // Nur ein geändertes Datum wird auf die Titel übertragen, sonst bleiben ihre eigenen.
    const changes = { title: title.value, artist: artist.value, released: released.value === before ? null : date };
    updateAlbum(id, changes, target => {
      const top = nav.stack.at(-1);
      if (top?.id === id) top.id = target; // zusammengelegt
    });
    render();
  });
}

export async function importLyrics(id) {
  const [file] = await pickFiles({ accept: TEXT_TYPES, multiple: false });
  if (!file) return;
  const text = await readText(file);
  if (!text) return alertDialog('Kein Text gefunden', `„${file.name}“ ist leer.`);
  setLyrics(id, text);
  toast('Liedtext übernommen');
}

export function editLyrics(id) {
  const t = track(id);
  if (!t) return;
  const area = h('textarea', { class: 'lyrics-input', value: t.lyrics, placeholder: 'Liedtext eintippen oder einfügen' });
  const close = sheet([
    h('h2', null, 'Liedtext'),
    h('p', { class: 'dim small' }, t.title),
    area,
    h('button', {
      class: 'btn wide', onclick: async () => {
        const [file] = await pickFiles({ accept: TEXT_TYPES, multiple: false });
        if (file) area.value = await readText(file);
      },
    }, 'Textdatei laden …'),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn', onclick: () => close() }, 'Abbrechen'),
      h('button', {
        class: 'btn primary', onclick: () => {
          close();
          setLyrics(id, area.value);
        },
      }, 'Sichern')),
  ], { top: true, dismissable: false });
}

export async function confirmRemove(ids, what) {
  const ok = await confirmDialog({
    title: `„${what}“ entfernen?`,
    message: ids.length === 1
      ? 'Die Kopie in der App und der Liedtext werden gelöscht. Die Originaldatei bleibt unverändert.'
      : `${ids.length} Titel werden samt Liedtexten aus der App gelöscht. Die Originaldateien bleiben unverändert.`,
    ok: 'Entfernen', danger: true,
  });
  if (!ok) return false;
  player.forget(ids);
  await removeTracks(ids);
  return true;
}
