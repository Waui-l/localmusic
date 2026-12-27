// Dateien: Typen erkennen, App-Speicher (OPFS), Abspielbarkeit prüfen und Bilder verkleinern.

const MIME = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', aifc: 'audio/aiff', caf: 'audio/x-caf',
  ogg: 'audio/ogg', opus: 'audio/ogg',
};
export const AUDIO_TYPES = 'audio/*,.mp3,.m4a,.m4b,.mp4,.aac,.flac,.wav,.aif,.aiff,.caf,.ogg,.opus';

export const extOf = name => (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();
const visible = f => !f.name.startsWith('.');
export const isAudio = f => visible(f) && (extOf(f.name) in MIME || (f.type.startsWith('audio/') && !/\.(m3u8?|pls)$/i.test(f.name)));
export const isImage = f => visible(f) && /\.(jpe?g|png|webp|heic|gif)$/i.test(f.name);
export const isText = f => visible(f) && /\.(txt|lrc)$/i.test(f.name);
export const mimeOf = file => MIME[extOf(file.name)] ?? file.type;

/** Gleiche Datei, aber mit eindeutigem Typ – sonst spielt Safari sie teils nicht ab. */
export const typed = (file, name) => file.slice(0, file.size, MIME[extOf(name)] || file.type || 'audio/mpeg');

// ---- App-Speicher ----

async function musicDir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('music', { create: true });
}

export async function listStored() {
  const out = new Map();
  const dir = await musicDir();
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === 'file') out.set(name, await handle.getFile());
  }
  return out;
}

export const getStored = async name => (await (await musicDir()).getFileHandle(name)).getFile();

export async function removeStored(name) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await (await musicDir()).removeEntry(name); return; } catch (e) {
      if (e.name === 'NotFoundError') return;
      await new Promise(r => setTimeout(r, 200));
    }
  }
}

export function copyIn(file, name, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./copy-worker.js', import.meta.url));
    const stop = async error => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      await removeStored(name);
      reject(error);
    };
    const abort = () => stop(new DOMException('Abgebrochen', 'AbortError'));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    worker.onerror = e => stop(new Error(e.message || 'Kopieren fehlgeschlagen.'));
    worker.onmessage = async ({ data }) => {
      if (data.progress != null) return onProgress?.(data.progress);
      if (data.error) return stop(new Error(data.error));
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      try { resolve(await getStored(name)); } catch (e) { reject(e); }
    };
    worker.postMessage({ file, name });
  });
}

// ---- Prüfen ----

export const canPlay = file => {
  const type = mimeOf(file);
  return !type || new Audio().canPlayType(type) !== '';
};

/** Fragt Safari nach der Dauer. ok = false nur, wenn die Datei sicher nicht abspielbar ist. */
export function probe(file, timeout = 4000) {
  return new Promise(resolve => {
    const audio = new Audio();
    const url = URL.createObjectURL(typed(file, file.name));
    const done = result => {
      clearTimeout(timer);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(result);
    };
    const timer = setTimeout(() => done({ ok: true, duration: 0, timedOut: true }), timeout);
    audio.muted = true;
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => done({ ok: true, duration: Number.isFinite(audio.duration) ? audio.duration : 0 });
    audio.onerror = () => done({ ok: false, duration: 0 });
    audio.src = url;
    audio.load();
  });
}

// ---- Bilder ----

/** Verkleinert ein Cover auf höchstens `max` Pixel und speichert es als JPEG. */
export async function scaleImage(blob, max = 1000) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.86));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Liest eine Textdatei; Umlaute aus alten Windows-Dateien bleiben erhalten. */
export async function readText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text;
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xFE && bytes[1] === 0xFF) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
  }
  text = text.replace(/\r\n?/g, '\n');
  // Zeitmarken und Kopfzeilen aus .lrc-Dateien entfernen.
  if (/\.lrc$/i.test(file.name)) {
    text = text.replace(/^\[(ar|ti|al|by|offset|length|re|ve):[^\]]*\]\n?/gim, '').replace(/[[<]\d{1,3}:\d{2}([.:]\d{1,3})?[\]>]/g, '')
      .split('\n').map(line => line.trim()).join('\n');
  }
  return text.trim();
}
