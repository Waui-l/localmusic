// Liest Titel, Album, Interpret, Cover, Liedtext und Dauer direkt aus der Datei
// (ID3 in MP3, Atome in M4A, FLAC, WAV und AIFF). Es wird nur gelesen, was dafür nötig ist.

import { parseDate } from './library.js';

const latin1 = new TextDecoder('windows-1252');
const utf8 = new TextDecoder('utf-8');
const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const utf16le = new TextDecoder('utf-16le');
const utf16be = new TextDecoder('utf-16be');

const read = async (file, start, length) => new Uint8Array(await file.slice(start, start + length).arrayBuffer());
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));
const be = (b, o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return v; };
const le = (b, o, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + b[o + i]; return v; };
const syncsafe = (b, o) => ((b[o] & 127) << 21) | ((b[o + 1] & 127) << 14) | ((b[o + 2] & 127) << 7) | (b[o + 3] & 127);
const clean = s => (s ?? '').replace(/\0+$/, '').replace(/\uFEFF/g, '').trim();
const image = (bytes, type) => new Blob([bytes.slice()], { type: type?.includes('/') ? type : 'image/jpeg' });

/** Viele Dateien tragen UTF-8 in Feldern, die als Latin-1 gekennzeichnet sind. */
function decodeLatin(bytes) {
  try { return utf8Strict.decode(bytes); } catch { return latin1.decode(bytes); }
}

// ---- ID3 (MP3, auch eingebettet in WAV und AIFF) ----

function decodeID3(bytes, encoding) {
  if (encoding === 0) return decodeLatin(bytes);
  if (encoding === 3) return utf8.decode(bytes);
  if (encoding === 2) return utf16be.decode(bytes);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return utf16be.decode(bytes.subarray(2));
  return utf16le.decode(bytes[0] === 0xFF && bytes[1] === 0xFE ? bytes.subarray(2) : bytes);
}

/** Position hinter dem Null-Abschluss eines Textes. */
function skipText(b, from, encoding) {
  const wide = encoding === 1 || encoding === 2;
  for (let i = from; i < b.length; i += wide ? 2 : 1) {
    if (!b[i] && (!wide || !b[i + 1])) return i + (wide ? 2 : 1);
  }
  return b.length;
}

function desync(b) {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xFF && b[i + 1] === 0) i++;
  }
  return out.subarray(0, n);
}

const ID3_TEXT = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TPE2: 'albumArtist', TP2: 'albumArtist',
  TALB: 'album', TAL: 'album', TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc',
  TDRC: 'year', TYER: 'year', TYE: 'year', TDRL: 'releaseDate', TDAT: 'dayMonth', TDA: 'dayMonth',
  TCMP: 'compilation', TCP: 'compilation',
};

function id3Frame(id, data, tags) {
  if (!data.length) return;
  const encoding = data[0];
  if (ID3_TEXT[id]) {
    tags[ID3_TEXT[id]] ||= decodeID3(data.subarray(1), encoding).split('\0').map(clean).filter(Boolean).join(', ');
  } else if (id === 'APIC' || id === 'PIC') {
    let pos;
    let type;
    if (id === 'PIC') {
      type = ascii(data, 1, 3) === 'PNG' ? 'image/png' : 'image/jpeg';
      pos = 4;
    } else {
      pos = skipText(data, 1, 0);
      type = latin1.decode(data.subarray(1, pos - 1));
    }
    const kind = data[pos];
    pos = skipText(data, pos + 1, encoding);
    if (!tags.picture || kind === 3) tags.picture = image(data.subarray(pos), type); // 3 = Vorderseite
  } else if (id === 'USLT' || id === 'ULT') {
    const pos = skipText(data, 4, encoding);
    tags.lyrics ||= clean(decodeID3(data.subarray(pos), encoding));
  }
}

const frameStarts = (b, p) => p === b.length || (p + 4 <= b.length && (b[p] === 0 || /^[A-Z0-9]{4}$/.test(ascii(b, p, 4))));

/** Liest einen ID3v2-Block ab `start` und liefert die Position dahinter. */
async function id3(file, start, tags) {
  const head = await read(file, start, 10);
  if (ascii(head, 0, 3) !== 'ID3') return start;
  const version = head[3];
  const flags = head[5];
  const size = syncsafe(head, 6);
  const end = start + 10 + size + (version === 4 && flags & 0x10 ? 10 : 0);
  if (version < 2 || version > 4) return end;
  let body = await read(file, start + 10, size);
  if (version < 4 && flags & 0x80) body = desync(body);
  let pos = 0;
  if (flags & 0x40 && version === 3) pos = 4 + be(body, 0, 4);
  if (flags & 0x40 && version === 4) pos = syncsafe(body, 0);
  const idLength = version === 2 ? 3 : 4;
  const headLength = version === 2 ? 6 : 10;
  while (pos + headLength <= body.length) {
    const id = ascii(body, pos, idLength);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let length = version === 2 ? be(body, pos + 3, 3) : version === 3 ? be(body, pos + 4, 4) : syncsafe(body, pos + 4);
    if (version === 4) { // manche Programme schreiben die Größe nicht „syncsafe“
      const plain = be(body, pos + 4, 4);
      if (plain !== length && !frameStarts(body, pos + 10 + length) && frameStarts(body, pos + 10 + plain)) length = plain;
    }
    const format = version === 2 ? 0 : body[pos + 9];
    let data = body.subarray(pos + headLength, pos + headLength + length);
    pos += headLength + length;
    if (version === 3) {
      if (format & 0xC0) continue; // komprimiert oder verschlüsselt
      if (format & 0x20) data = data.subarray(1);
    } else if (version === 4) {
      if (format & 0x0C) continue;
      if (format & 0x40) data = data.subarray(1);
      if (format & 0x01) data = data.subarray(4);
      if (format & 0x02 || flags & 0x80) data = desync(data);
    }
    id3Frame(id, data, tags);
  }
  return end;
}

async function id3v1(file, tags) {
  if (file.size < 128) return;
  const b = await read(file, file.size - 128, 128);
  if (ascii(b, 0, 3) !== 'TAG') return;
  const text = (o, n) => clean(decodeLatin(b.subarray(o, o + n)).split('\0')[0]);
  tags.title ||= text(3, 30);
  tags.artist ||= text(33, 30);
  tags.album ||= text(63, 30);
  tags.year ||= text(93, 4);
  if (!b[125] && b[126]) tags.track ||= String(b[126]);
}

/** Dauer einer MP3 aus dem ersten Frame (Xing/VBRI) bzw. aus der Bitrate geschätzt. */
async function mpegDuration(file, start) {
  const b = await read(file, start, 65536);
  const rates1 = [[32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]];
  const rates2 = [[32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]];
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) continue;
    const version = (b[i + 1] >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
    const layer = 4 - ((b[i + 1] >> 1) & 3);
    const bitrateIndex = b[i + 2] >> 4;
    const rateIndex = (b[i + 2] >> 2) & 3;
    if (version === 1 || layer === 4 || !bitrateIndex || bitrateIndex === 15 || rateIndex === 3) continue;
    const mpeg1 = version === 3;
    const rate = [44100, 48000, 32000][rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
    const bitrate = (mpeg1 ? rates1 : rates2)[layer - 1][bitrateIndex - 1] * 1000;
    const samples = layer === 1 ? 384 : layer === 3 && !mpeg1 ? 576 : 1152;
    const padding = (b[i + 2] >> 1) & 1;
    const length = layer === 1 ? (Math.floor(12 * bitrate / rate) + padding) * 4 : Math.floor(samples / 8 * bitrate / rate) + padding;
    const next = i + length;
    if (next + 1 < b.length && (b[next] !== 0xFF || (b[next + 1] & 0xE0) !== 0xE0)) continue; // Fehltreffer
    const mono = b[i + 3] >> 6 === 3;
    const xing = i + 4 + (mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17));
    const marker = ascii(b, xing, 4);
    if ((marker === 'Xing' || marker === 'Info') && b[xing + 7] & 1) return be(b, xing + 8, 4) * samples / rate;
    if (ascii(b, i + 36, 4) === 'VBRI') return be(b, i + 50, 4) * samples / rate;
    return (file.size - start - i) * 8 / bitrate;
  }
  return 0;
}

// ---- MP4 / M4A ----

function* atoms(b, from = 0, to = b.length) {
  while (from + 8 <= to) {
    let size = be(b, from, 4);
    let skip = 8;
    if (size === 1) {
      size = be(b, from + 8, 8);
      skip = 16;
    } else if (size === 0) size = to - from;
    if (size < skip || from + size > to) return;
    yield { type: ascii(b, from + 4, 4), start: from + skip, end: from + size };
    from += size;
  }
}

function mp4Item(name, kind, value, tags) {
  const text = () => clean(utf8.decode(value));
  const key = { '©nam': 'title', '©ART': 'artist', aART: 'albumArtist', '©alb': 'album', '©day': 'year', '©lyr': 'lyrics' }[name];
  if (key) tags[key] ||= text();
  else if (name === 'trkn') tags.track ||= String(be(value, 2, 2));
  else if (name === 'disk') tags.disc ||= String(be(value, 2, 2));
  else if (name === 'cpil') tags.compilation ||= value[0] ? '1' : '';
  else if (name === 'covr') tags.picture ||= image(value, kind === 14 ? 'image/png' : 'image/jpeg');
}

function moov(b, tags) {
  for (const a of atoms(b)) {
    if (a.type === 'mvhd') {
      const v1 = b[a.start] === 1;
      const scale = be(b, a.start + (v1 ? 20 : 12), 4);
      if (scale) tags.duration = be(b, a.start + (v1 ? 24 : 16), v1 ? 8 : 4) / scale;
    }
    if (a.type !== 'udta') continue;
    for (const meta of atoms(b, a.start, a.end)) {
      if (meta.type !== 'meta') continue;
      // „meta“ hat in MP4 vier zusätzliche Bytes, in QuickTime nicht.
      const from = ascii(b, meta.start + 4, 4) === 'hdlr' ? meta.start : meta.start + 4;
      for (const list of atoms(b, from, meta.end)) {
        if (list.type !== 'ilst') continue;
        for (const item of atoms(b, list.start, list.end)) {
          for (const data of atoms(b, item.start, item.end)) {
            if (data.type === 'data') mp4Item(item.type, be(b, data.start, 4), b.subarray(data.start + 8, data.end), tags);
          }
        }
      }
    }
  }
}

async function mp4(file, tags) {
  let pos = 0;
  while (pos + 8 <= file.size) {
    const head = await read(file, pos, 16);
    let size = be(head, 0, 4);
    let skip = 8;
    if (size === 1) {
      size = be(head, 8, 8);
      skip = 16;
    } else if (size === 0) size = file.size - pos;
    if (size < skip) return;
    if (ascii(head, 4, 4) === 'moov') return moov(await read(file, pos + skip, Math.min(size - skip, 64e6)), tags);
    pos += size;
  }
}

// ---- FLAC ----

function vorbisComments(b, tags) {
  let pos = 4 + le(b, 0, 4); // Name des Programms
  const count = le(b, pos, 4);
  pos += 4;
  const map = new Map();
  for (let i = 0; i < count && pos + 4 <= b.length; i++) {
    const length = le(b, pos, 4);
    const entry = utf8.decode(b.subarray(pos + 4, pos + 4 + length));
    pos += 4 + length;
    const eq = entry.indexOf('=');
    if (eq < 1) continue;
    const key = entry.slice(0, eq).toUpperCase();
    map.set(key, [...(map.get(key) ?? []), entry.slice(eq + 1)]);
  }
  const get = (...keys) => keys.map(k => map.get(k)).find(Boolean)?.join(', ');
  tags.title ||= get('TITLE');
  tags.artist ||= get('ARTIST');
  tags.albumArtist ||= get('ALBUMARTIST', 'ALBUM ARTIST');
  tags.album ||= get('ALBUM');
  tags.track ||= get('TRACKNUMBER');
  tags.disc ||= get('DISCNUMBER');
  tags.releaseDate ||= get('RELEASEDATE');
  tags.year ||= get('DATE', 'YEAR');
  tags.compilation ||= get('COMPILATION');
  tags.lyrics ||= get('LYRICS', 'UNSYNCEDLYRICS');
}

async function flac(file, start, tags) {
  let pos = start + 4;
  for (;;) {
    const head = await read(file, pos, 4);
    if (head.length < 4) return;
    const type = head[0] & 127;
    const length = be(head, 1, 3);
    if (type === 0) {
      const s = await read(file, pos + 4, length);
      const rate = (s[10] << 12) | (s[11] << 4) | (s[12] >> 4);
      if (rate) tags.duration = ((s[13] & 15) * 2 ** 32 + be(s, 14, 4)) / rate;
    } else if (type === 4) vorbisComments(await read(file, pos + 4, length), tags);
    else if (type === 6 && !tags.picture) {
      const p = await read(file, pos + 4, length);
      const typeLength = be(p, 4, 4);
      let o = 8 + typeLength;
      o += 4 + be(p, o, 4) + 16; // Beschreibung, Maße, Farbtiefe
      tags.picture = image(p.subarray(o + 4, o + 4 + be(p, o, 4)), ascii(p, 8, typeLength));
    }
    pos += 4 + length;
    if (head[0] & 128) return;
  }
}

// ---- WAV und AIFF ----

async function wav(file, tags) {
  let pos = 12;
  let byteRate = 0;
  while (pos + 8 <= file.size) {
    const head = await read(file, pos, 8);
    const id = ascii(head, 0, 4);
    const size = le(head, 4, 4);
    if (id === 'fmt ') byteRate = le(await read(file, pos + 16, 4), 0, 4);
    else if (id === 'data' && byteRate) tags.duration = Math.min(size, file.size - pos - 8) / byteRate;
    else if (id.toLowerCase() === 'id3 ') await id3(file, pos + 8, tags);
    else if (id === 'LIST') {
      const b = await read(file, pos + 8, Math.min(size, 1e6));
      if (ascii(b, 0, 4) === 'INFO') {
        for (let o = 4; o + 8 <= b.length;) {
          const length = le(b, o + 4, 4);
          const key = { INAM: 'title', IART: 'artist', IPRD: 'album', ITRK: 'track', IPRT: 'track', ICRD: 'year' }[ascii(b, o, 4)];
          if (key) tags[key] ||= clean(decodeLatin(b.subarray(o + 8, o + 8 + length)).split('\0')[0]);
          o += 8 + length + (length & 1);
        }
      }
    }
    pos += 8 + size + (size & 1);
  }
}

async function aiff(file, tags) {
  let pos = 12;
  while (pos + 8 <= file.size) {
    const head = await read(file, pos, 8);
    const id = ascii(head, 0, 4);
    const size = be(head, 4, 4);
    if (id === 'COMM') {
      const c = await read(file, pos + 8, 18);
      const rate = be(c, 10, 4) * 2 ** ((be(c, 8, 2) & 0x7FFF) - 16383 - 31);
      if (rate) tags.duration = be(c, 2, 4) / rate;
    } else if (id === 'ID3 ') await id3(file, pos + 8, tags);
    else if (id === 'NAME') tags.title ||= clean(decodeLatin(await read(file, pos + 8, size)));
    else if (id === 'AUTH') tags.artist ||= clean(decodeLatin(await read(file, pos + 8, size)));
    pos += 8 + size + (size & 1);
  }
}

// ---- Einstieg ----

const number = value => Number.parseInt(value, 10) || 0;

/** Erscheinungsdatum so genau, wie die Datei es kennt: „2021-03-14“ oder „2021“. */
function releaseDate(tags) {
  let date = clean(tags.releaseDate) || clean(tags.year);
  // ID3v2.3 trennt Jahr und Tag; TDAT ist „TTMM“.
  const day = tags.dayMonth ?? '';
  if (/^\d{4}$/.test(date) && /^\d{4}$/.test(day)) date = `${date}-${day.slice(2)}-${day.slice(0, 2)}`;
  return parseDate(date) || date.match(/[12]\d{3}/)?.[0] || '';
}

export async function readTags(file) {
  const tags = {};
  try {
    const head = await read(file, 0, 12);
    const mp3 = /\.mp3$/i.test(file.name);
    if (ascii(head, 0, 3) === 'ID3') {
      const end = await id3(file, 0, tags);
      if (ascii(await read(file, end, 4), 0, 4) === 'fLaC') await flac(file, end, tags);
      else if (mp3) tags.duration = await mpegDuration(file, end);
    } else if (ascii(head, 0, 4) === 'fLaC') await flac(file, 0, tags);
    else if (ascii(head, 4, 4) === 'ftyp') await mp4(file, tags);
    else if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') await wav(file, tags);
    else if (ascii(head, 0, 4) === 'FORM' && /^AIF[FC]$/.test(ascii(head, 8, 4))) await aiff(file, tags);
    else if (mp3) tags.duration = await mpegDuration(file, 0);
    if (mp3 && !tags.title) await id3v1(file, tags);
  } catch (e) {
    console.warn(`Angaben in ${file.name} nicht lesbar`, e); // dann zählt der Dateiname
  }
  const released = releaseDate(tags);
  return {
    title: clean(tags.title),
    artist: clean(tags.artist),
    albumArtist: clean(tags.albumArtist),
    album: clean(tags.album),
    trackNo: number(tags.track),
    discNo: number(tags.disc),
    year: released.slice(0, 4),
    released,
    compilation: /^(1|true|yes)$/i.test(tags.compilation ?? ''),
    duration: Number.isFinite(tags.duration) && tags.duration > 0 ? tags.duration : 0,
    picture: tags.picture ?? null,
    lyrics: clean(tags.lyrics).replace(/\r\n?/g, '\n'),
  };
}
