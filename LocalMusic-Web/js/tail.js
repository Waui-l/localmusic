// Störgeräusche am Titelende: Findet heraus, wo ein Titel aufhören soll, damit nach dem Ausfaden nichts mehr knackt.
import { markStop, refreshFile, state, subscribe, track } from './state.js';

const RATE = 16000; // reicht zum Messen und spart Speicher
const WINDOW = 0.01; // Sekunden je Messwert
const REACH = 6; // so weit vor dem Ende wird gesucht
const EDGE = 0.2; // so viel fällt am Ende weg, wenn ein Titel leise endet: Dort sitzt der Knacks vieler Aufnahmen
const MAX_SECONDS = 20 * 60;
const MAX_BYTES = 150e6;
const TRYING_KEY = 'localmusic:checking';

const frames = seconds => Math.round(seconds / WINDOW);
const highest = (levels, from, to) => {
  let max = -120;
  for (let i = Math.max(0, from); i < Math.min(levels.length, to); i++) if (levels[i] > max) max = levels[i];
  return max;
};

/** Spitzenpegel in dBFS je Zeitfenster, über alle Kanäle. */
function measure(channels, rate, seconds) {
  const size = Math.round(rate * WINDOW);
  const total = channels[0].length;
  const count = Math.min(Math.floor(total / size), frames(seconds));
  const levels = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const from = total - (count - i) * size;
    let max = 0;
    for (const data of channels) for (let k = from; k < from + size; k++) max = Math.max(max, Math.abs(data[k]));
    levels[i] = max > 1e-6 ? 20 * Math.log10(max) : -120;
  }
  return levels;
}

/** Kurze Töne, die nach einer Stille noch kommen. Liefert, wie viele Messwerte vor dem Ende Schluss sein soll. */
function afterSilence(levels, quiet, strict) {
  const parts = []; // zusammenhängende Stellen über der Stille
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] <= quiet) continue;
    const last = parts.at(-1);
    if (last && i - last.to < frames(0.1)) last.to = i + 1;
    else parts.push({ from: i, to: i + 1 });
  }
  let cut = 0;
  let sounding = 0;
  for (let n = parts.length - 1; n > 0; n--) {
    const { from, to } = parts[n];
    sounding += to - from;
    // Ein echter Schluss klingt aus und ist länger.
    if (to - from > frames(0.6) || sounding > frames(1.5) || from < levels.length - frames(REACH)) break;
    const before = parts[n - 1];
    const gap = from - before.to;
    const peak = highest(levels, from, to);
    // Lauter als die letzten Schläge davor: gehört nicht zum Ausfaden.
    const louder = peak > highest(levels, before.to - frames(1.5), before.to) + 3;
    const click = to - from <= frames(0.15) && peak > quiet + 10;
    const odd = strict
      ? gap >= frames(0.25) && louder
      : gap >= frames(0.5) || (click && gap >= frames(0.3)) || (louder && gap >= frames(0.12)); // je länger die Stille, desto eher ein Fehler
    if (peak > quiet + 6 && odd) cut = levels.length - Math.max(before.to + Math.min(frames(0.1), gap >> 1), from - frames(0.3));
  }
  return cut;
}

/** Sekunde, bei der Schluss sein soll. */
export function findStop(channels, rate) {
  const seconds = channels[0].length / rate;
  const full = seconds - 0.04; // bis zum Ende, aber ohne dass der Anfang noch einmal anspielt
  if (seconds < 10) return full;
  const levels = measure(channels, rate, 60);
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)];
  const tail = levels.subarray(-frames(REACH + 2));
  const cut = Math.max(afterSilence(tail, Math.min(-45, loud - 40), false), afterSilence(tail, Math.min(-35, loud - 30), true));
  if (cut) return seconds - Math.max(cut * WINDOW, EDGE);
  const endsQuiet = highest(tail, tail.length - frames(0.5), tail.length - frames(EDGE - 0.05)) <= Math.min(-12, loud - 12);
  return endsQuiet ? seconds - EDGE : full;
}

/** Stelle zum Aufhören; 0, wenn sich ein Titel nicht prüfen lässt. */
async function check(t) {
  const file = state.files.get(t.id);
  if (!file || file.size > MAX_BYTES || t.duration > MAX_SECONDS) return 0;
  const data = await file.arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(data).catch(() => null);
  if (!audio) return 0;
  return findStop(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), audio.sampleRate);
}

/** Zweimal beim selben Titel abgebrochen (etwa wegen Speichermangel)? Dann diesen Titel auslassen. */
function attempt(id) {
  try {
    const last = JSON.parse(localStorage.getItem(TRYING_KEY));
    const count = last?.id === id ? last.count + 1 : 1;
    localStorage.setItem(TRYING_KEY, JSON.stringify({ id, count }));
    return count;
  } catch {
    return 1;
  }
}

let running = false;
let upcoming = () => [];
const unreadable = new Set(); // beim nächsten Start noch einmal versuchen

/** Prüft nach und nach alle Titel, zuerst die nächsten in der Warteschlange. Nur solange die App zu sehen ist. */
export async function checkTails() {
  if (running || !window.OfflineAudioContext) return;
  running = true;
  try {
    while (!document.hidden) {
      const open = t => t && t.stop == null && !unreadable.has(t.id);
      const t = upcoming().map(track).find(open) ?? state.lib.tracks.find(open);
      if (!t) break;
      try {
        markStop(t.id, attempt(t.id) > 2 ? 0 : await check(t));
      } catch { // Safari kommt gerade nicht an die Datei
        unreadable.add(t.id);
        await refreshFile(t.id);
      }
      try { localStorage.removeItem(TRYING_KEY); } catch { /* unkritisch */ }
      await new Promise(r => setTimeout(r, 100));
    }
  } finally {
    running = false;
  }
}

export function initTails(queue) {
  upcoming = queue;
  document.addEventListener('visibilitychange', checkTails);
  subscribe(checkTails); // neu hinzugefügte Titel
  checkTails();
}
