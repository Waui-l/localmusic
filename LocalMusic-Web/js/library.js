// Reine Logik: Namen vergleichen, Alben bilden, sortieren, suchen und Zahlen formatieren.

export const VARIOUS = 'Verschiedene Interpreten';
export const UNKNOWN_ARTIST = 'Unbekannter Künstler';
export const newID = () => crypto.randomUUID();

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
export const compare = (a, b) => collator.compare(a, b);
export const norm = s => (s ?? '').normalize('NFKC').toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();
const fold = s => norm(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

/** Erster Interpret ohne „feat.“ und Ähnliches, nur zum Gruppieren. */
export const primaryArtist = artist => (artist ?? '').split(/\s*(?:[;,&]|\(?\bfeat\b\.?|\(?\bft\b\.?|\(?\bfeaturing\b)\s*/i)[0].trim();

/** Name für die Künstler-Ansicht: ohne Gäste („feat.“). „&“ und Kommas bleiben, sie gehören oft zum Bandnamen. */
export function mainArtist(artist) {
  const full = (artist ?? '').trim();
  return full.split(/\s*(?:;|[([]?\b(?:feat|ft|featuring)\b\.?(?=\s*\S))\s*/i)[0].trim() || full;
}

export function commonArtist(artists) {
  const list = artists.filter(Boolean);
  if (!list.length) return '';
  if (new Set(list.map(norm)).size === 1) return list[0];
  if (new Set(list.map(a => norm(primaryArtist(a)))).size === 1) return primaryArtist(list[0]);
  return VARIOUS;
}

export const byNumber = (a, b) =>
  (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 9999) - (b.trackNo || 9999) || compare(a.title, b.title);

/** „03 - Titel.mp3“, „1-03 Titel.m4a“ oder „Interpret - Titel.mp3“, falls die Datei keine Angaben mitbringt. */
export function parseFileName(name) {
  let base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  let discNo = 0;
  let trackNo = 0;
  let artist = '';
  let m = base.match(/^(\d)-(\d{2}) (.+)$/);
  if (m) [discNo, trackNo, base] = [Number(m[1]), Number(m[2]), m[3]];
  else {
    m = base.match(/^(\d{1,3})\s*[.)]\s+(.+)$/) ?? base.match(/^(\d{1,3}) [-–] (.+)$/) ?? base.match(/^(0\d)[ .\-–]+(.+)$/);
    if (m) [trackNo, base] = [Number(m[1]), m[2]];
  }
  m = base.match(/^(.+?) [-–] (.+)$/);
  if (m) [artist, base] = [m[1], m[2]];
  return { title: base, artist, trackNo, discNo };
}

/** Teilt neu ausgewählte Titel in Alben ein. */
export function groupEntries(entries) {
  // Sampler ohne Kennzeichnung: gleicher Albumname im selben Ordner, verschiedene Interpreten, eindeutige Nummern.
  const buckets = new Map();
  for (const e of entries) {
    if (!e.album || e.albumArtist || e.compilation) continue;
    const key = `${norm(e.album)}|${e.folder}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(e);
  }
  const mixed = new Set();
  for (const list of buckets.values()) {
    const artists = new Set(list.map(e => norm(primaryArtist(e.artist))));
    const numbers = new Set(list.map(e => `${e.discNo || 1}-${e.trackNo}`));
    if (artists.size > 1 && list.length > 2 && list.every(e => e.trackNo) && numbers.size === list.length) list.forEach(e => mixed.add(e));
  }
  const groups = new Map();
  for (const e of entries) {
    const albumArtist = e.albumArtist || (e.compilation || mixed.has(e) ? VARIOUS : '');
    const key = e.album ? `${norm(e.album)}|${norm(albumArtist || primaryArtist(e.artist))}` : '';
    if (!groups.has(key)) groups.set(key, { album: e.album, artist: albumArtist, entries: [] });
    groups.get(key).entries.push(e);
  }
  for (const group of groups.values()) {
    if (group.album) group.artist ||= commonArtist(group.entries.map(e => e.artist));
    group.entries.sort(byNumber);
  }
  return [...groups.values()].sort((a, b) => !a.album - !b.album || compare(a.album, b.album));
}

/** Vorhandenes Album zu Titel und Interpret. */
export function findAlbum(albums, title, artist) {
  const same = albums.filter(a => norm(a.title) === norm(title));
  if (!artist) return same.length === 1 ? same[0] : same.find(a => !a.artist);
  return same.find(a => norm(a.artist) === norm(artist))
    ?? same.find(a => artist !== VARIOUS && norm(primaryArtist(a.artist)) === norm(primaryArtist(artist)))
    ?? same.find(a => !a.artist);
}

// ---- Erscheinungsdatum ----

const two = n => String(n).padStart(2, '0');

/**
 * „14.03.2021“, „3.2021“, „2021“ oder „2021-03-14T…“ → „2021-03-14“, „2021-03“ bzw. „2021“.
 * Leer ergibt '', Unverständliches null.
 */
export function parseDate(text) {
  const s = String(text ?? '').trim();
  if (!s) return '';
  let y;
  let m;
  let d;
  let hit = s.match(/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2})(?:[T ].*)?)?)?$/);
  if (hit) [y, m, d] = [hit[1], hit[2], hit[3]].map(v => Number(v ?? 0));
  else {
    hit = s.match(/^(?:(\d{1,2})\s*[.,/-]\s*)?(\d{1,2})\s*[.,/-]\s*(\d{4})$/);
    if (!hit) return null;
    [d, m, y] = [hit[1], hit[2], hit[3]].map(v => Number(v ?? 0));
  }
  if (y < 1000 || m > 12 || d > (m ? new Date(y, m, 0).getDate() : 0)) return null;
  if (!m) return String(y);
  return d ? `${y}-${two(m)}-${two(d)}` : `${y}-${two(m)}`;
}

export const formatDate = iso => (iso ? iso.split('-').reverse().join('.') : '');

/** Häufigstes Datum, bei Gleichstand das jüngste: gilt als Datum eines Albums. */
export function commonDate(dates) {
  const count = new Map();
  for (const d of dates) if (d) count.set(d, (count.get(d) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || (b[0] > a[0] ? 1 : -1))[0]?.[0] ?? '';
}

// ---- Sortieren ----

export const ALBUM_SORTS = [
  ['title', 'Alphabetisch'], ['artist', 'Nach Künstler'], ['released', 'Nach Erscheinungsdatum'],
  ['added', 'Zuletzt hinzugefügt'], ['played', 'Zuletzt gehört'],
];
export const SONG_SORTS = [
  ['title', 'Alphabetisch'], ['artist', 'Nach Künstler'], ['album', 'Nach Album (A–Z)'],
  ['albumDate', 'Nach Album (Erscheinungsdatum)'], ['released', 'Nach Erscheinungsdatum'],
  ['added', 'Zuletzt hinzugefügt'], ['played', 'Zuletzt gehört'],
];

export const byTitle = (a, b) => compare(a.title, b.title);
/** Neueste zuerst, ohne Datum ans Ende. */
export const byDate = (a, b) => !a - !b || (a === b ? 0 : a > b ? -1 : 1);

export function sortBy(list, mode, dateOf) {
  const order = {
    released: (a, b) => byDate(dateOf(a), dateOf(b)) || byTitle(a, b),
    added: (a, b) => b.dateAdded - a.dateAdded || byTitle(a, b),
    played: (a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0) || byTitle(a, b),
  }[mode] ?? byTitle;
  return [...list].sort(order);
}

/** Fasst Einträge zu Gruppen zusammen; headOf liefert { key, … } zu jedem Eintrag. */
export function groupBy(list, headOf) {
  const groups = new Map();
  for (const item of list) {
    const head = headOf(item);
    if (!groups.has(head.key)) groups.set(head.key, { ...head, items: [] });
    groups.get(head.key).items.push(item);
  }
  return [...groups.values()];
}

// ---- Suche ----

export function matcher(query) {
  const words = fold(query).split(' ').filter(Boolean);
  return (...fields) => {
    const text = fold(fields.filter(Boolean).join(' '));
    return words.length > 0 && words.every(w => text.includes(w));
  };
}

// ---- Anzeige ----

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const pad = n => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function formatTotal(seconds) {
  const min = Math.max(1, Math.round(seconds / 60));
  return min >= 60 ? `${Math.floor(min / 60)} Std. ${min % 60} Min.` : `${min} Min.`;
}

export const formatBytes = n => (n >= 1e9
  ? `${(n / 1e9).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`
  : `${Math.max(1, Math.round(n / 1e6))} MB`);

export const countTracks = n => `${n} Titel`;
export const countAlbums = n => (n === 1 ? '1 Album' : `${n} Alben`);
