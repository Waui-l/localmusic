// Zustand und alle Änderungen an der Mediathek.
import { dbDel, dbGet, dbKeys, dbSet } from './db.js';
import { copyIn, extOf, listStored, removeStored, scaleImage, getStored } from './files.js';
import { byNumber, commonArtist, commonDate, compare, findAlbum, mainArtist, newID, norm, UNKNOWN_ARTIST, VARIOUS } from './library.js';

export const DEFAULT_PREFS = Object.freeze({ keepRepeat: true, resume: 'position', sortAlbums: 'title', sortSongs: 'title' });
export const NO_ALBUM = 'none'; // Sammelplatz für Titel ohne Album

export const state = {
  lib: { tracks: [], albums: [] },
  prefs: { ...DEFAULT_PREFS },
  files: new Map(), // Titel-ID -> Datei im App-Speicher
  images: new Map(), // Schlüssel -> Objekt-URL
  onError: e => console.error(e),
};

const listeners = new Set();
export const subscribe = fn => listeners.add(fn);
const notify = () => listeners.forEach(fn => fn());

let index = null;
function lookup() {
  return (index ??= {
    tracks: new Map(state.lib.tracks.map(t => [t.id, t])),
    albums: new Map(state.lib.albums.map(a => [a.id, a])),
  });
}

export const track = id => lookup().tracks.get(id) ?? null;
export const album = id => (id === NO_ALBUM ? looseAlbum() : lookup().albums.get(id) ?? null);

export function albumTracks(id) {
  const loose = id === NO_ALBUM;
  const list = state.lib.tracks.filter(t => (loose ? !t.albumID : t.albumID === id));
  return list.sort(loose ? (a, b) => compare(a.title, b.title) : byNumber);
}

function looseAlbum() {
  const list = state.lib.tracks.filter(t => !t.albumID);
  if (!list.length) return null;
  return {
    id: NO_ALBUM, title: 'Ohne Album', artist: '', year: '', coverKey: null,
    dateAdded: Math.max(...list.map(t => t.dateAdded)),
    lastPlayedAt: Math.max(0, ...list.map(t => t.lastPlayedAt ?? 0)) || null,
  };
}

/** Alle Alben, mit „Ohne Album“, falls es lose Titel gibt. */
export const allAlbums = () => [...state.lib.albums, looseAlbum()].filter(Boolean);

// ---- Künstler und Erscheinungsdatum ----

/** Künstler eines Titels; ohne Angabe zählt der des Albums. */
export function artistName(t) {
  const owner = t.albumID && lookup().albums.get(t.albumID);
  return mainArtist(t.artist) || (owner && owner.artist !== VARIOUS ? mainArtist(owner.artist) : '');
}

const UNKNOWN_ID = ' '; // liefert norm() nie
export const artistID = t => norm(artistName(t)) || UNKNOWN_ID;

/** Alle Künstler mit ihren Titeln, alphabetisch; „Unbekannt“ zuletzt. */
export function allArtists() {
  const map = new Map();
  const add = (id, name, t) => {
    if (!map.has(id)) map.set(id, { id, name, tracks: [] });
    map.get(id).tracks.push(t);
  };
  for (const t of state.lib.tracks) {
    const id = artistID(t);
    add(id, artistName(t) || UNKNOWN_ARTIST, t);
    // Der Künstler eines Albums zeigt auch dessen Titel, bei denen ein anderer Interpret steht.
    const owner = t.albumID && lookup().albums.get(t.albumID);
    const main = owner && owner.artist !== VARIOUS ? mainArtist(owner.artist) : '';
    if (main && norm(main) !== id) add(norm(main), main, t);
  }
  return [...map.values()].sort((a, b) => (a.id === UNKNOWN_ID) - (b.id === UNKNOWN_ID) || compare(a.name, b.name));
}

/** „2021“ oder „2021-03-14“. Version 1.0 kannte nur das Jahr. */
export const releaseOf = t => t.released ?? (t.year || '');
export const albumDate = id => commonDate(albumTracks(id).map(releaseOf));

function setRelease(t, released) {
  t.released = released;
  t.year = released.slice(0, 4);
}

function save() {
  index = null;
  return dbSet('kv', 'library', state.lib).catch(state.onError);
}
function commit() {
  save();
  notify();
}

export const storedName = t => `${t.id}.${extOf(t.fileName) || 'mp3'}`;

export async function load() {
  const [lib, prefs] = await Promise.all([dbGet('kv', 'library'), dbGet('kv', 'prefs')]);
  if (lib) state.lib = { tracks: [], albums: [], ...lib };
  else await dbSet('kv', 'library', state.lib);
  state.prefs = { ...DEFAULT_PREFS, ...(prefs ?? {}) };
  index = null;
  for (const key of await dbKeys('blobs')) {
    const blob = await dbGet('blobs', key);
    if (blob) state.images.set(key, URL.createObjectURL(blob));
  }
  try {
    const known = new Map(state.lib.tracks.map(t => [storedName(t), t.id]));
    for (const [name, file] of await listStored()) {
      if (known.has(name)) state.files.set(known.get(name), file);
      else if (lib) removeStored(name); // Rest eines abgebrochenen Imports
    }
  } catch (e) {
    state.onError(e);
  }
}

/** Holt eine Datei neu aus dem Speicher, falls Safari die alte nicht mehr lesen kann. */
export async function refreshFile(id) {
  const t = track(id);
  if (!t) return;
  try { state.files.set(id, await getStored(storedName(t))); } catch (e) { state.onError(e); }
}

export function setPref(key, value) {
  state.prefs[key] = value;
  dbSet('kv', 'prefs', state.prefs).catch(state.onError);
  notify();
}

export const savePlayback = data => dbSet('kv', 'playback', data).catch(state.onError);
export const loadPlayback = () => dbGet('kv', 'playback');

// ---- Cover ----

export const imageURL = key => (key ? state.images.get(key) ?? null : null);
/** Ein eigenes Cover des Titels geht vor dem Cover des Albums. */
export const coverURL = t => imageURL(t.coverKey ?? album(t.albumID)?.coverKey);
/** Hat ein Album selbst kein Cover, zeigt es das erste seiner Titel. */
export const albumCoverURL = a => imageURL(a.coverKey ?? (a.id === NO_ALBUM ? null : albumTracks(a.id).find(t => t.coverKey)?.coverKey));
export const ownCovers = id => albumTracks(id).filter(t => t.coverKey).length;

async function putImage(blob) {
  const key = `cover:${newID()}`;
  await dbSet('blobs', key, blob);
  state.images.set(key, URL.createObjectURL(blob));
  return key;
}

function dropImage(key) {
  if (!key) return;
  const url = state.images.get(key);
  if (url) URL.revokeObjectURL(url);
  state.images.delete(key);
  dbDel('blobs', key).catch(state.onError);
}

/** Speichert ein gewähltes Bild als Cover an einem Album oder Titel. */
async function setCover(find, file) {
  const blob = await scaleImage(file);
  if (!blob) throw new Error('Das Bild konnte nicht gelesen werden.');
  const key = await putImage(blob);
  const owner = find();
  if (!owner) return dropImage(key);
  dropImage(owner.coverKey);
  owner.coverKey = key;
  return owner;
}

export async function setAlbumCover(id, file) {
  if (await setCover(() => lookup().albums.get(id), file)) commit();
}

export async function setTrackCover(id, file) {
  const t = await setCover(() => track(id), file);
  if (!t) return;
  t.ownCover = true; // selbst gewählt: bleibt auch beim Verschieben
  commit();
}

export function clearAlbumCover(id) {
  const owner = lookup().albums.get(id);
  if (!owner) return;
  dropImage(owner.coverKey);
  owner.coverKey = null;
  commit();
}

function removeCover(t) {
  dropImage(t.coverKey);
  t.coverKey = null;
  delete t.ownCover;
}

export function clearTrackCover(id) {
  const t = track(id);
  if (!t) return;
  removeCover(t);
  commit();
}

/** Alle Titel zeigen wieder das Cover des Albums. Liefert, wie viele ein eigenes hatten. */
export function applyAlbumCover(id) {
  if (!lookup().albums.get(id)?.coverKey) return 0;
  const own = albumTracks(id).filter(t => t.coverKey);
  own.forEach(removeCover);
  if (own.length) commit();
  return own.length;
}

// ---- Hinzufügen ----

export const isKnown = file => state.lib.tracks.some(t => t.fileName === file.name && t.size === file.size);

export async function importEntries(entries, onProgress, signal) {
  const now = Date.now();
  const total = entries.reduce((sum, e) => sum + e.file.size, 0);
  let done = 0;
  let count = 0;
  try {
    for (const [n, e] of entries.entries()) {
      if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');
      const released = e.released || e.year || '';
      const t = {
        id: newID(), albumID: null, coverKey: null,
        title: e.title.trim() || e.file.name.replace(/\.[^.]+$/, ''), artist: e.artist.trim(),
        trackNo: e.trackNo || 0, discNo: e.discNo || 0, year: released.slice(0, 4), released, duration: e.duration || 0,
        fileName: e.file.name, size: e.file.size, dateAdded: now, lastPlayedAt: null, lyrics: e.lyrics || '',
      };
      const report = bytes => onProgress?.({ index: n, count: entries.length, name: e.file.name, fraction: total ? (done + bytes) / total : 0 });
      report(0);
      state.files.set(t.id, await copyIn(e.file, storedName(t), report, signal));
      const title = e.albumTitle.trim();
      let owner = null;
      if (title) {
        owner = findAlbum(state.lib.albums, title, e.albumArtist.trim());
        if (!owner) {
          owner = { id: newID(), title, artist: e.albumArtist.trim(), year: t.year, coverKey: null, dateAdded: now, lastPlayedAt: null };
          state.lib.albums.push(owner);
        }
        owner.dateAdded = now;
        owner.year ||= t.year;
        t.albumID = owner.id;
      }
      if (e.cover && !owner?.coverKey) {
        const blob = await scaleImage(e.cover);
        if (blob) (owner ?? t).coverKey = await putImage(blob);
      }
      state.lib.tracks.push(t);
      await save(); // nach jedem Titel: ein Abbruch verliert nichts Fertiges
      done += e.file.size;
      count++;
    }
  } finally {
    index = null;
    notify();
  }
  return count;
}

// ---- Bearbeiten ----

function pruneAlbums() {
  const used = new Set(state.lib.tracks.map(t => t.albumID));
  state.lib.albums = state.lib.albums.filter(a => used.has(a.id) || (dropImage(a.coverKey), false));
  index = null;
}

export async function removeTracks(ids) {
  const set = new Set(ids);
  const gone = state.lib.tracks.filter(t => set.has(t.id));
  state.lib.tracks = state.lib.tracks.filter(t => !set.has(t.id));
  for (const t of gone) {
    dropImage(t.coverKey);
    state.files.delete(t.id);
  }
  pruneAlbums();
  commit();
  for (const t of gone) await removeStored(storedName(t));
}

/** Verschiebt Titel in ein Album (null = ohne Album). Ein Cover ohne neues Zuhause zieht mit um. */
export function moveTracks(ids, target) {
  const set = new Set(ids);
  const moving = state.lib.tracks.filter(t => set.has(t.id));
  for (const t of moving) {
    const old = t.albumID ? lookup().albums.get(t.albumID) : null;
    if (old === target) continue;
    // „Zuletzt gehört“ zieht mit um.
    if (target && (t.lastPlayedAt ?? 0) > (target.lastPlayedAt ?? 0)) target.lastPlayedAt = t.lastPlayedAt;
    if (target && !target.coverKey) {
      const emptied = old && state.lib.tracks.every(x => x.albumID !== old.id || set.has(x.id));
      if (t.coverKey && !t.ownCover) [target.coverKey, t.coverKey] = [t.coverKey, null];
      else if (emptied && old.coverKey) [target.coverKey, old.coverKey] = [old.coverKey, null];
    }
    // Cover aus der Datei weichen dem Album-Cover, selbst gewählte bleiben.
    if (target && t.coverKey && !t.ownCover) removeCover(t);
    t.albumID = target?.id ?? null;
  }
  pruneAlbums();
  commit();
}

/** Album nach Namen; gibt es keins, wird es angelegt. Leerer Name = ohne Album. */
export function albumNamed(title, ids) {
  if (!title.trim()) return null;
  const artist = commonArtist(ids.map(id => track(id)?.artist ?? ''));
  const same = state.lib.albums.filter(a => norm(a.title) === norm(title));
  const hit = findAlbum(same, title, artist) ?? same[0];
  if (hit) return hit;
  const created = { id: newID(), title: title.trim(), artist, year: '', coverKey: null, dateAdded: Date.now(), lastPlayedAt: null };
  state.lib.albums.push(created);
  index = null;
  return created;
}

export function updateTrack(id, { title, artist, trackNo, albumTitle, released }) {
  const t = track(id);
  if (!t) return;
  if (released != null) setRelease(t, released);
  t.title = title.trim() || t.title;
  t.artist = artist.trim();
  t.trackNo = Math.max(0, Number.parseInt(trackNo, 10) || 0);
  const current = t.albumID ? lookup().albums.get(t.albumID) : null;
  if (norm(albumTitle) !== norm(current?.title ?? '')) moveTracks([id], albumNamed(albumTitle, [id]));
  else commit();
}

/** Umbenennen; gibt es Titel und Interpret schon, werden beide Alben zusammengelegt. */
/** released = Datum für alle Titel des Albums, null lässt die Daten, wie sie sind. */
export function updateAlbum(id, { title, artist, released }, onMerge) {
  const a = lookup().albums.get(id);
  if (!a) return id;
  if (released != null) {
    albumTracks(id).forEach(t => setRelease(t, released));
    a.year = released.slice(0, 4);
  }
  const name = title.trim() || a.title;
  const other = state.lib.albums.find(x => x.id !== id && norm(x.title) === norm(name) && norm(x.artist) === norm(artist));
  if (other) {
    onMerge?.(other.id); // vor dem Neuzeichnen, sonst verschwindet die offene Albumseite
    moveTracks(albumTracks(id).map(t => t.id), other);
    return other.id;
  }
  a.title = name;
  a.artist = artist.trim();
  commit();
  return id;
}

export function setLyrics(id, text) {
  const t = track(id);
  if (!t) return;
  t.lyrics = text.trim();
  commit();
}

export function markPlayed(id) {
  const t = track(id);
  if (!t) return;
  const now = Date.now();
  t.lastPlayedAt = now;
  const owner = t.albumID && lookup().albums.get(t.albumID);
  if (owner) owner.lastPlayedAt = now;
  save(); // ohne Neuzeichnen, das übernimmt die nächste Navigation
}

/** Stelle, an der ein Titel aufhört (siehe tail.js). Ohne Neuzeichnen. */
export function markStop(id, stop) {
  const t = track(id);
  if (!t) return;
  t.stop = stop;
  save();
}

export function resetHistory() {
  for (const x of [...state.lib.tracks, ...state.lib.albums]) x.lastPlayedAt = null;
  commit();
}

export async function storageInfo() {
  const [estimate, persisted] = await Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]);
  return { usage: estimate?.usage ?? 0, quota: estimate?.quota ?? 0, persisted: !!persisted };
}
