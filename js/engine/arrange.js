// Decides what each instrument plays. Every part is a list of {start,end,midi,vel} (lines also carry pitch bends).
import { clamp } from './dsp.js';
const fold = (m, lo, hi) => { while (m < lo) m += 12; while (m > hi) m -= 12; return m; };
/** move a whole line by octaves so it sits in an instrument's sweet spot without breaking its shape */
function place(line, lo, hi, centre) {
  if (!line.length) return []; const s = [...line].map((n) => n.midi).sort((a, b) => a - b), med = s[s.length >> 1]; let best = 0, bc = 1e9;
  for (const o of [-24, -12, 0, 12, 24, 36]) { const out = line.reduce((c, n) => c + (n.midi + o < lo || n.midi + o > hi ? 1 : 0), 0), c = out * 4 + Math.abs(med + o - centre); if (c < bc) { bc = c; best = o; } }
  const L = line.map((n) => ({ ...n, midi: fold(n.midi + best, lo, hi) }));
  // a re-plucked note becomes a fresh bow stroke or tongued note, not one endless tone
  L.forEach((n, i) => { const x = L[i + 1]; if (x && x.midi === n.midi && x.start - n.end < 0.06) n.end = Math.max(n.start + 0.06, x.start - Math.min(0.09, (x.start - n.start) * 0.2)); });
  return L;
}
const chordAt = (ch, t) => ch.find((c) => t >= c.start - 0.03 && t < c.end - 0.03);

/** keep the guitar's notes and let them ring through the chord, as a pianist would with the pedal */
export function piano(a, exact) {
  const out = a.notes.map((n) => { const c = chordAt(a.chords, n.start); let end = n.end; if (c) end = Math.max(end, Math.min(c.end, n.start + (n.midi < 52 ? 4 : 2.6))); return { ...n, end, bend: null }; });
  if (exact) return out;
  for (const b of a.bass) if (!a.notes.some((n) => n.midi <= b.midi && Math.abs(n.start - b.start) < 0.12)) { const f = a.notes.find((n) => n.start >= b.start - 0.08); if (f && f.start < b.end - 0.2) out.push({ start: f.start, end: b.end, midi: b.midi, vel: f.vel * 0.62 }); }
  return out.sort((x, y) => x.start - y.start);
}
export const harp = (a) => a.notes.map((n) => ({ ...n, midi: fold(n.midi, 40, 96), end: n.end + 1.4, bend: null }));
export function guitar(a) {
  const N = a.notes.map((n) => ({ ...n, midi: fold(n.midi, 37, 86), bend: null }));
  return N.map((n, i) => {
    let end = n.start + Math.max(n.end - n.start, n.midi < 52 ? 3.2 : 2.2);                       // let it ring
    for (let j = i + 1; j < N.length && N[j].start < end; j++) if (Math.abs(N[j].midi - n.midi) <= 4 && N[j].start > n.start + 0.03) { end = N[j].start; break; }   // same string picked again
    const c = chordAt(a.chords, n.start), nc = c && a.chords.find((q) => q.start >= c.end - 0.03); if (nc && nc.start < end && !nc.tones.includes(n.midi % 12)) end = Math.max(n.end, nc.start + 0.04);  // fretting hand moves on
    return { ...n, end };
  });
}

/** voice leading: each desk moves to the nearest chord tone, nobody crosses, bass takes the root */
export function strings(a, exact) {
  if (exact) return { poly: a.notes.map((n, i) => { const nx = a.notes.slice(i + 1).find((m) => m.start > n.start + 0.12 && Math.abs(m.midi - n.midi) < 5); return { ...n, end: Math.max(n.end, Math.min(n.start + 1.6, nx ? nx.start + 0.05 : n.end)), bend: null }; }) };
  const V = [[58, 72, 65], [52, 64, 58], [48, 60, 53]], prev = V.map((v) => v[2]), L = [[], [], []], bass = [], mel = place(a.melody, 64, 90, 76);
  const loud = (c) => { const s = a.notes.filter((n) => n.start >= c.start - 0.05 && n.start < c.end); return s.length ? s.reduce((u, n) => u + n.vel, 0) / s.length : 0.35; };
  for (const c of a.chords) {
    const used = new Set(), v = clamp(0.3 + 0.55 * loud(c), 0.25, 0.85);
    V.forEach(([lo, hi], i) => { let b = null, bc = 1e9; for (let m = lo; m <= hi; m++) { if (!c.tones.includes(m % 12)) continue; const cost = Math.abs(m - prev[i]) + (used.has(m % 12) && used.size < c.tones.length ? 3.5 : 0) + (i && m >= prev[i - 1] ? 6 : 0) + (m % 12 === c.root && i === 0 ? 0.8 : 0); if (cost < bc) { bc = cost; b = m; } } if (b === null) return; prev[i] = b; used.add(b % 12); push(L[i], { start: c.start, end: c.end, midi: b, vel: v }); });
  }
  for (const b of a.bass) push(bass, { ...b, vel: clamp(0.3 + 0.5 * loud(b), 0.25, 0.8) });
  return { melody: mel, upper: L[0], middle: L[1], lower: L[2], bass };
}
function push(L, n) { const p = L[L.length - 1]; if (p && p.midi === n.midi && n.start - p.end < 0.05 && n.end - p.start < 7) { p.end = n.end; p.vel = (p.vel + n.vel) / 2; } else L.push(n); }

/** a wind player has to breathe: shorten the note before the most natural gap at least every few seconds */
export function flute(a) {
  const L = place(a.melody, 60, 93, 76).map((n) => ({ ...n })); let last = L[0]?.start ?? 0;
  L.forEach((n, i) => { const x = L[i + 1]; if (!x) return; if (x.start - n.end > 0.18) { last = x.start; return; } if (x.start - last > 4.5 && n.end - n.start > 0.5) { n.end = x.start - 0.2; last = x.start; } }); return L;
}
export const cello = (a) => place(a.melody, 43, 72, 57).map((n) => ({ ...n }));
/** esraj: same tune, but notes are reached by sliding (meend), with a touch of the note above before long tones (kan) */
export function esraj(a) {
  const L = place(a.melody, 61, 84, 71), sc = a.key.scale, up = (m) => { for (let i = 1; i < 4; i++) if (sc.includes((m + i) % 12)) return m + i; return m + 2; };
  return L.map((n, i) => { const p = L[i - 1], len = n.end - n.start, joined = p && n.start - p.end < 0.12, jump = p ? Math.abs(n.midi - p.midi) : 0;
    return { ...n, glide: joined && jump ? clamp(0.05 + jump * 0.016, 0.06, Math.min(0.26, len * 0.45)) : 0, kan: !joined && len > 0.7 && i % 2 === 0 ? up(n.midi) : null, andolan: len > 1.1 }; });
}
/** plucked strings answer on the guitar's own rhythm */
export function pizz(a) {
  const out = []; for (const n of a.notes) out.push({ ...n, midi: fold(n.midi, 40, 86), bend: null, end: n.start + 1 }); return out;
}
