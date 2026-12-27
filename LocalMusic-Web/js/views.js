// Startseite, Künstler, Alben, Titelliste, Unterseiten und Suche.
import { h, icon, pressable } from './dom.js';
import {
  ALBUM_SORTS, byDate, byNumber, byTitle, compare, countAlbums, countTracks, formatDate, formatTime, formatTotal,
  groupBy, mainArtist, matcher, norm, SONG_SORTS, sortBy, UNKNOWN_ARTIST,
} from './library.js';
import {
  album, albumCoverURL, albumDate, albumTracks, allAlbums, allArtists, artistID, artistName, coverURL,
  NO_ALBUM, releaseOf, setPref, state,
} from './state.js';
import { back, go, nav, push, render } from './router.js';
import * as player from './player.js';
import { albumMenu, albumPicker, confirmRemove, playAlbum, trackMenu } from './actions.js';
import { pendingCount } from './add.js';

function art(url, iconSize, title, symbol = 'note') {
  return h('div', { class: 'art' },
    url ? h('img', { src: url, alt: '', draggable: false, loading: 'lazy' })
      : h('div', { class: 'ph' }, title ? h('span', null, title) : icon(symbol, iconSize)));
}

export function albumTile(a, sub) {
  const el = h('div', { class: 'tile', role: 'button', tabIndex: 0 },
    art(albumCoverURL(a), 40, a.title),
    h('div', { class: 'name' }, a.title),
    h('div', { class: 'sub' }, sub ?? (a.artist || countTracks(albumTracks(a.id).length))));
  return pressable(el, () => push({ type: 'album', id: a.id }), () => albumMenu(a.id));
}

const albumGrid = (albums, sub) => h('div', { class: 'grid' }, albums.map(a => albumTile(a, sub?.(a))));

const artistCover = a => a.tracks.map(coverURL).find(Boolean) ?? null;

function artistRow(a) {
  const albums = new Set(a.tracks.map(t => t.albumID).filter(Boolean)).size;
  const el = h('div', { class: 'trow arow', role: 'button', tabIndex: 0 },
    h('span', { class: 'lead cover' }, art(artistCover(a), 20, null, 'person')),
    h('div', { class: 'ttext' },
      h('div', { class: 'name' }, a.name),
      h('div', { class: 'sub' }, [albums > 0 && countAlbums(albums), countTracks(a.tracks.length)].filter(Boolean).join(' · '))),
    h('span', { class: 'dim' }, icon('forward', 16)));
  return pressable(el, () => push({ type: 'artist', id: a.id }));
}

/** Eine Zeile pro Titel. context = Reihenfolge, die beim Antippen abgespielt wird. */
function trackRow(t, { context, number, sub, selecting = false }) {
  const selected = selecting && nav.selection.has(t.id);
  const el = h('div', { class: `trow${selected ? ' selected' : ''}`, role: 'button', tabIndex: 0, 'data-track': t.id },
    selecting && h('span', { class: 'mark' }, icon(selected ? 'check' : 'circle', 22)),
    h('span', { class: number == null ? 'lead cover' : 'lead' },
      number == null ? art(coverURL(t), 18) : h('span', { class: 'number' }, number),
      h('span', { class: 'bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'))),
    h('div', { class: 'ttext' }, h('div', { class: 'name' }, t.title), sub && h('div', { class: 'sub' }, sub)),
    t.lyrics && h('span', { class: 'dim', title: 'Mit Liedtext' }, icon('lyrics', 14)),
    h('span', { class: 'time dim' }, t.duration ? formatTime(t.duration) : ''),
    !selecting && h('button', {
      class: 'plain', 'aria-label': 'Weitere Aktionen',
      onclick: e => { e.stopPropagation(); trackMenu(t.id, { context }); },
      onpointerdown: e => e.stopPropagation(),
    }, icon('more')));
  const tap = () => {
    if (!selecting) return player.play(context, t.id);
    selected ? nav.selection.delete(t.id) : nav.selection.add(t.id);
    render();
  };
  return pressable(el, tap, selecting ? null : () => trackMenu(t.id, { context }));
}

/** Markiert in allen Listen den laufenden Titel. */
export function markPlaying(root = document) {
  const id = player.currentID();
  for (const row of root.querySelectorAll('[data-track]')) {
    row.classList.toggle('now', row.dataset.track === id);
    row.classList.toggle('paused', !player.isPlaying());
  }
}

export function header(title, { top = true } = {}) {
  return h('header', { class: 'page-head' },
    h('div', { class: 'head-row' },
      h('h1', null, title),
      h('div', { class: 'head-actions' },
        top && h('button', { class: 'round only-narrow', 'aria-label': 'Suchen', onclick: () => go('search') }, icon('search')),
        top && h('button', { class: 'round only-narrow', 'aria-label': 'Einstellungen', onclick: () => go('settings') }, icon('settings')))));
}

const backHeader = () => h('header', { class: 'page-head' }, h('button', { class: 'back', onclick: back }, icon('back', 22), 'Zurück'));

export function installHint() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const appleTouch = navigator.maxTouchPoints > 1 && /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  if (standalone || !appleTouch) return null;
  return h('div', { class: 'hint' },
    h('strong', null, 'Erst installieren'),
    h('p', null, 'Tippe auf Teilen und dann auf „Zum Home-Bildschirm“. Füge Musik erst in der installierten App hinzu: Safari und die App haben getrennte Speicher.'));
}

function emptyLibrary() {
  return h('div', { class: 'empty' },
    icon('note', 56),
    h('h2', null, 'Noch keine Musik'),
    h('p', { class: 'dim' }, pendingCount() ? 'Unter „Hinzufügen“ warten Titel auf dich.' : 'Füge Musik aus der Dateien-App oder von einem USB-Stick hinzu.'),
    h('button', { class: 'btn primary', onclick: () => go('add') }, 'Musik hinzufügen'));
}

function row(title, albums) {
  if (!albums.length) return null;
  return h('section', { class: 'row' },
    h('h2', null, title),
    h('div', { class: 'row-scroll', 'data-scroll': title }, albums.map(a => albumTile(a))));
}

const shuffleAll = ids => h('button', { class: 'btn primary', onclick: () => player.play(ids, null, { shuffle: true }) },
  icon('shuffle', 18), 'Zufällig abspielen');

export function homePage() {
  const albums = allAlbums();
  const tracks = state.lib.tracks;
  return [
    header('Startseite'),
    installHint(),
    !tracks.length && emptyLibrary(),
    tracks.length > 0 && h('div', { class: 'toolbar' }, shuffleAll(tracks.map(t => t.id))),
    row('Zuletzt gehört', sortBy(albums.filter(a => a.lastPlayedAt), 'played').slice(0, 20)),
    row('Neu hinzugefügt', sortBy(albums, 'added').slice(0, 30)),
  ];
}

// ---- Künstler, Alben, Titel ----

const sortSelect = (modes, key) => h('select', { class: 'sort', 'aria-label': 'Sortierung', onchange: e => setPref(key, e.target.value) },
  modes.map(([value, label]) => h('option', { value, selected: state.prefs[key] === value }, label)));

/** Dezente Trennung vor jedem neuen Künstler bzw. Album; Antippen führt dorthin. */
function groupHead({ title, sub, cover, page }, tappable = true) {
  const link = tappable && page;
  return h(link ? 'button' : 'div', { class: 'group-head', onclick: link ? () => push(page) : null },
    cover !== undefined && art(cover, 16),
    h('span', { class: 'gtext' }, h('b', null, title), sub && h('small', null, sub)),
    link && icon('forward', 14));
}

const byArtistName = (a, b) => !a.name - !b.name || compare(a.name, b.name); // ohne Angabe ans Ende
const albumTitle = t => album(t.albumID)?.title ?? '';
const songSub = t => [t.artist, albumTitle(t)].filter(Boolean).join(' · ');

/** Titel in der gewählten Sortierung, als Gruppen { head, items, row }. */
function arrangeSongs(tracks, mode) {
  if (mode === 'artist') {
    return groupBy(tracks, t => ({ key: artistID(t), name: artistName(t) })).sort(byArtistName).map(g => ({
      head: { title: g.name || UNKNOWN_ARTIST, page: { type: 'artist', id: g.key } },
      items: g.items.sort((a, b) => compare(albumTitle(a), albumTitle(b)) || byNumber(a, b)),
      row: t => ({ sub: albumTitle(t) }),
    }));
  }
  if (mode === 'album' || mode === 'albumDate') {
    const groups = groupBy(tracks, t => ({ key: t.albumID || NO_ALBUM }))
      .map(g => ({ ...g, album: album(g.key), date: g.key === NO_ALBUM ? '' : albumDate(g.key) }));
    groups.sort((a, b) => (a.key === NO_ALBUM) - (b.key === NO_ALBUM)
      || (mode === 'albumDate' ? byDate(a.date, b.date) : 0)
      || byTitle(a.album, b.album));
    return groups.map(g => {
      const loose = g.key === NO_ALBUM;
      const date = mode === 'albumDate' ? formatDate(g.date) : g.date.slice(0, 4);
      return {
        head: {
          title: g.album.title, sub: [g.album.artist, date].filter(Boolean).join(' · '),
          cover: albumCoverURL(g.album), page: { type: 'album', id: g.key },
        },
        items: g.items.sort(loose ? byTitle : byNumber),
        row: t => (loose ? { sub: t.artist } : { number: t.trackNo || '–', sub: t.artist === g.album.artist ? '' : t.artist }),
      };
    });
  }
  const line = mode === 'released'
    ? t => ({ sub: [t.artist, formatDate(releaseOf(t)) || 'ohne Datum'].filter(Boolean).join(' · ') })
    : t => ({ sub: songSub(t) });
  return [{ head: null, items: sortBy(tracks, mode, releaseOf), row: line }];
}

export function artistsPage() {
  const artists = allArtists();
  return [
    header('Künstler'),
    artists.length ? h('div', { class: 'tlist' }, artists.map(artistRow)) : emptyLibrary(),
  ];
}

export function albumsPage() {
  const mode = state.prefs.sortAlbums;
  const albums = allAlbums();
  const real = albums.filter(a => a.id !== NO_ALBUM);
  const loose = albums.filter(a => a.id === NO_ALBUM);
  const dates = new Map(real.map(a => [a.id, albumDate(a.id)]));
  const dateOf = a => dates.get(a.id) ?? '';

  let body;
  if (mode === 'artist') {
    const known = new Set(allArtists().map(a => a.id));
    const groups = groupBy(real, a => ({ key: norm(mainArtist(a.artist)), name: mainArtist(a.artist) })).sort(byArtistName);
    body = [
      groups.map(g => [
        groupHead({ title: g.name || UNKNOWN_ARTIST, page: known.has(g.key) ? { type: 'artist', id: g.key } : null }),
        albumGrid(g.items.sort((a, b) => byDate(dateOf(a), dateOf(b)) || byTitle(a, b)),
          a => dateOf(a).slice(0, 4) || countTracks(albumTracks(a.id).length)),
      ]),
      loose.length > 0 && [groupHead({ title: 'Ohne Album' }), albumGrid(loose)],
    ];
  } else {
    const sub = a => (a.id === NO_ALBUM ? undefined : [a.artist, formatDate(dateOf(a)) || 'ohne Datum'].filter(Boolean).join(' · '));
    body = albumGrid([...sortBy(real, mode, dateOf), ...loose], mode === 'released' ? sub : null);
  }
  return [
    header('Alben'),
    albums.length ? [h('div', { class: 'toolbar' }, sortSelect(ALBUM_SORTS, 'sortAlbums')), body] : emptyLibrary(),
  ];
}

export function songsPage() {
  const groups = arrangeSongs(state.lib.tracks, state.prefs.sortSongs);
  const ids = groups.flatMap(g => g.items.map(t => t.id));
  const selecting = nav.selection != null;
  const chosen = () => [...nav.selection];
  const done = () => { nav.selection = null; render(); };
  return [
    header('Titel'),
    ids.length > 0 && h('div', { class: 'toolbar' },
      shuffleAll(ids),
      h('button', { class: 'btn small', onclick: () => { nav.selection = selecting ? null : new Set(); render(); } }, selecting ? 'Fertig' : 'Auswählen'),
      sortSelect(SONG_SORTS, 'sortSongs')),
    selecting && h('div', { class: 'selection-bar' },
      h('span', null, nav.selection.size ? `${nav.selection.size} ausgewählt` : 'Titel antippen'),
      h('div', { class: 'selection-actions' },
        h('button', { class: 'btn primary small', disabled: !nav.selection.size, onclick: () => albumPicker(chosen(), done) }, 'In Album …'),
        h('button', {
          class: 'btn danger small', disabled: !nav.selection.size,
          onclick: async () => { if (await confirmRemove(chosen(), countTracks(nav.selection.size))) done(); },
        }, 'Entfernen'))),
    ids.length
      ? h('div', { class: 'tlist' }, groups.map(g => [
        g.head && groupHead(g.head, !selecting),
        g.items.map(t => trackRow(t, { context: ids, selecting, ...g.row(t) })),
      ]))
      : emptyLibrary(),
  ];
}

// ---- Unterseiten ----

export function albumPage(id) {
  const a = album(id);
  const tracks = a ? albumTracks(id) : [];
  if (!tracks.length) return null;
  const ids = tracks.map(t => t.id);
  const loose = id === NO_ALBUM;
  const total = tracks.reduce((sum, t) => sum + t.duration, 0);
  const manyDiscs = !loose && new Set(tracks.map(t => t.discNo || 1)).size > 1;
  const owner = a.artist && allArtists().find(x => x.id === norm(mainArtist(a.artist)));
  return [
    backHeader(),
    h('div', { class: 'detail' },
      h('div', { class: 'detail-art' }, art(albumCoverURL(a), 64, a.title)),
      h('div', { class: 'detail-info' },
        h('h1', null, a.title),
        a.artist && (owner
          ? h('button', { class: 'artist', onclick: () => push({ type: 'artist', id: owner.id }) }, a.artist)
          : h('p', { class: 'artist' }, a.artist)),
        h('p', { class: 'dim small' }, [!loose && albumDate(id).slice(0, 4), countTracks(tracks.length), total > 0 && formatTotal(total)].filter(Boolean).join(' · ')),
        h('div', { class: 'buttons left' },
          h('button', { class: 'btn primary', onclick: () => playAlbum(id) }, icon('play', 16), 'Abspielen'),
          h('button', { class: 'btn', onclick: () => playAlbum(id, { shuffle: true }) }, icon('shuffle', 16), 'Zufällig'),
          h('button', { class: 'round', 'aria-label': 'Weitere Aktionen', onclick: () => albumMenu(id) }, icon('more'))))),
    h('div', { class: 'tlist' }, tracks.map((t, i) => [
      manyDiscs && (i === 0 || (tracks[i - 1].discNo || 1) !== (t.discNo || 1)) && h('h3', { class: 'disc' }, `CD ${t.discNo || 1}`),
      trackRow(t, { context: ids, number: loose ? i + 1 : t.trackNo || i + 1, sub: t.artist !== a.artist ? t.artist : '' }),
    ])),
  ];
}

export function artistPage(id) {
  const a = allArtists().find(x => x.id === id);
  if (!a) return null;
  const albums = [...new Set(a.tracks.map(t => t.albumID).filter(Boolean))].map(album);
  const dates = new Map(albums.map(x => [x.id, albumDate(x.id)]));
  albums.sort((x, y) => byDate(dates.get(x.id), dates.get(y.id)) || byTitle(x, y));
  const rank = new Map(albums.map((x, i) => [x.id, i]));
  const place = t => rank.get(t.albumID) ?? albums.length; // ohne Album ans Ende
  const tracks = [...a.tracks].sort((x, y) => place(x) - place(y) || byNumber(x, y));
  const ids = tracks.map(t => t.id);
  const total = tracks.reduce((sum, t) => sum + t.duration, 0);
  return [
    backHeader(),
    h('div', { class: 'detail artist-detail' },
      h('div', { class: 'detail-art' }, art(artistCover(a), 64, null, 'person')),
      h('div', { class: 'detail-info' },
        h('h1', null, a.name),
        h('p', { class: 'dim small' }, [albums.length > 0 && countAlbums(albums.length), countTracks(tracks.length), total > 0 && formatTotal(total)].filter(Boolean).join(' · ')),
        h('div', { class: 'buttons left' },
          h('button', { class: 'btn primary', onclick: () => player.play(ids, null, { shuffle: false }) }, icon('play', 16), 'Abspielen'),
          h('button', { class: 'btn', onclick: () => player.play(ids, null, { shuffle: true }) }, icon('shuffle', 16), 'Zufällig')))),
    albums.length > 0 && [h('h2', { class: 'section-title' }, 'Alben'), albumGrid(albums, x => dates.get(x.id).slice(0, 4) || x.artist)],
    h('h2', { class: 'section-title' }, 'Titel'),
    h('div', { class: 'tlist' }, tracks.map(t => trackRow(t, { context: ids, sub: albumTitle(t) }))),
  ];
}

// ---- Suche ----

const FILTERS = [['all', 'Alle'], ['songs', 'Titel'], ['albums', 'Alben'], ['artists', 'Künstler']];

const notice = text => h('div', { class: 'empty' }, h('p', { class: 'dim' }, text));

export function searchResults() {
  const query = nav.query.trim();
  const match = matcher(query);
  const found = {
    artists: allArtists().filter(a => match(a.name)),
    albums: sortBy(state.lib.albums.filter(a => match(a.title, a.artist)), 'title'),
    songs: sortBy(state.lib.tracks.filter(t => match(t.title, t.artist, albumTitle(t), t.fileName)), 'title'),
  };
  const ids = found.songs.map(t => t.id);
  const counts = { artists: found.artists.length, albums: found.albums.length, songs: found.songs.length };
  counts.all = counts.artists + counts.albums + counts.songs;
  const section = (key, title, content) => (nav.filter === 'all' || nav.filter === key) && counts[key] > 0
    && h('section', null, h('h2', null, title), content());
  const results = h('div', { class: 'results' },
    h('div', { class: 'segmented filter' }, FILTERS.map(([key, label]) => h('button', {
      class: nav.filter === key ? 'on' : '',
      'aria-pressed': String(nav.filter === key),
      onclick: e => { nav.filter = key; e.currentTarget.closest('.results').replaceWith(searchResults()); },
    }, query ? `${label} (${counts[key]})` : label))),
    !query && notice('Suche nach Titel, Album, Künstler oder Dateiname.'),
    query && counts[nav.filter] === 0 && notice(`Keine Treffer für „${query}“.`),
    section('artists', 'Künstler', () => h('div', { class: 'tlist' }, found.artists.map(artistRow))),
    section('albums', 'Alben', () => albumGrid(found.albums)),
    section('songs', 'Titel', () => h('div', { class: 'tlist' }, found.songs.map(t => trackRow(t, { context: ids, sub: songSub(t) })))));
  markPlaying(results);
  return results;
}

export function searchPage(isNarrow) {
  const input = isNarrow && h('input', {
    type: 'search', class: 'search-input', placeholder: 'Suchen', value: nav.query, autocomplete: 'off', enterKeyHint: 'search',
    oninput: e => {
      nav.query = e.target.value;
      e.target.closest('.content').querySelector('.results').replaceWith(searchResults());
    },
  });
  return [header('Suche', { top: false }), input, searchResults()];
}
