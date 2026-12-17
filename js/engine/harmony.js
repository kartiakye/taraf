// Notes -> beat grid, key, chords, melody and bass line
import { SR, STFT, clamp } from './dsp.js';
export const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export const noteName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);

export function beats(notes, dur, x) {
  const R = 100, n = Math.ceil(dur * R) + 1, o = new Float32Array(n);
  for (const q of notes) { const i = Math.round(q.start * R), w = (0.4 + q.vel) * (q.midi < 52 ? 1.5 : 1); for (let k = -2; k <= 2; k++) if (o[i + k] !== undefined) o[i + k] += w * Math.exp(-(k * k) / 1.5); }
  for (let i = 0; i < n; i++) o[i] = Math.sqrt(o[i]);
  let best = 0, per = 60; const score = [];
  for (let L = 28; L <= 150; L++) { let s = 0; for (const [m, w] of [[1, 1], [2, 0.6], [4, 0.35]]) { let c = 0; for (let i = L * m; i < n; i++) c += o[i] * o[i - L * m]; s += (w * c) / Math.max(1, n - L * m); } const bpm = 6000 / L; s *= Math.exp(-0.5 * (Math.log2(bpm / 105) / 0.75) ** 2); score[L] = s; if (s > best) { best = s; per = L; } }
  const a = score[per - 1] || 0, c = score[per + 1] || 0, fine = per + clamp((0.5 * (a - c)) / (a - 2 * best + c || 1), -0.5, 0.5);
  const D = new Float32Array(n), B = new Int32Array(n).fill(-1);                       // Ellis 2007 dynamic programming
  for (let i = 0; i < n; i++) { let m = 0, b = -1; for (let j = Math.max(0, Math.round(i - 2 * fine)); j <= i - fine / 2; j++) { const s = D[j] - 6 * Math.log2((i - j) / fine) ** 2; if (s > m) { m = s; b = j; } } D[i] = o[i] + m; B[i] = b; }
  let e = n - 1, m = -1; for (let i = Math.max(0, n - Math.ceil(fine * 1.2)); i < n; i++) if (D[i] > m) { m = D[i]; e = i; }
  const t = []; for (let i = e; i >= 0; i = B[i]) { t.unshift(i / R); if (B[i] < 0) break; }
  while (t.length && t[0] > fine / R * 0.9) t.unshift(t[0] - fine / R); while (t.length && t[t.length - 1] < dur - fine / R) t.push(t[t.length - 1] + fine / R);
  // bar position: chords tend to change, and bass notes tend to land, on beat one
  let off = 0, bs = -1; for (let k = 0; k < 4; k++) { let s = 0; for (let i = k; i < t.length; i += 4) for (const q of notes) if (Math.abs(q.start - t[i]) < 0.07) s += q.vel * (q.midi < 52 ? 2 : 0.6); if (s > bs) { bs = s; off = k; } }
  const iv = t.slice(1).map((v, i) => v - t[i]).sort((p, q) => p - q), med = iv[iv.length >> 1] || fine / R;
  return { times: t, bpm: Math.round(600 / med) / 10, downbeat: off };
}

const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function key(notes) {
  const c = new Float64Array(12); for (const n of notes) c[n.midi % 12] += Math.min(1.5, n.end - n.start) * n.vel;
  const corr = (p, r) => { const mc = c.reduce((a, b) => a + b, 0) / 12, mp = p.reduce((a, b) => a + b, 0) / 12; let s = 0, x = 0, y = 0; for (let i = 0; i < 12; i++) { const u = c[(i + r) % 12] - mc, v = p[i] - mp; s += u * v; x += u * u; y += v * v; } return s / Math.sqrt(x * y + 1e-9); };
  let b = { score: -2 }; for (let r = 0; r < 12; r++) for (const [mode, p] of [['major', MAJ], ['minor', MIN]]) { const s = corr(p, r); if (s > b.score) b = { root: r, mode, score: s }; }
  b.name = `${NAMES[b.root]} ${b.mode}`; b.scale = (b.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map((i) => (i + b.root) % 12); return b;
}

const Q = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], 5: [0, 7], dim: [0, 3, 6] };
const BIAS = { '': 0.06, m: 0.06, 7: -0.03, maj7: -0.03, m7: -0.02, sus2: -0.04, sus4: -0.04, 5: -0.06, dim: -0.08 };
export const CW = [0.6, 1.4, 2.2]; const b0 = (a, L) => a + L * 0.5; export const BW = [0.34, 0.05, 0.12];
export function chords(notes, grid, K, dur) {
  const t = grid.times.length > 1 ? grid.times : [0, dur], S = []; for (let r = 0; r < 12; r++) for (const q in Q) S.push({ root: r, q, tones: Q[q].map((i) => (i + r) % 12), name: NAMES[r] + q });
  const seg = []; for (let i = 0; i < t.length; i++) seg.push([i === 0 ? 0 : t[i], i + 1 < t.length ? t[i + 1] : dur + 0.01]);
  const em = seg.map(([a, b]) => {
    const c = new Float64Array(12); let tot = 0, bass = null, fresh = false; const L = b - a;
    for (const n of notes) { const o = Math.min(b, n.end) - Math.max(a, n.start); if (o <= 0.02) continue; if (n.start >= a - 0.1) fresh = true; const w = (Math.min(o / L, 1) ** 0.7) * n.vel * (n.start >= a - 0.08 ? 1.25 : 0.8); c[n.midi % 12] += w; tot += w; if (o > 0.08 && n.midi < 62 && (!bass || n.midi < bass.midi)) bass = n; }
    if (!bass || bass.start < a - 2.2 * L) { const b = [...notes].reverse().find((n) => n.midi < 53 && n.start < b0(a, L) && n.start > a - 3.2 * L); if (b && (!bass || b.midi < bass.midi)) bass = b; }
    if (tot < 0.05 || !fresh) return null;   // no new note, no new chord
    return S.map((s) => { let i = 0; for (const p of s.tones) i += c[p]; const miss = s.tones.filter((p) => c[p] < tot * 0.04).length; return i / tot - 0.17 * miss + BIAS[s.q] + (bass ? (bass.midi % 12 === s.root ? BW[0] : s.tones.includes(bass.midi % 12) ? BW[1] : -BW[2]) : 0) + 0.035 * (3 - s.tones.slice(0, 3).filter((p) => !K.scale.includes(p)).length); });
  });
  const A = 2.6, M = S.length; let v = new Float64Array(M); const back = [];              // Viterbi: changing chord costs something, less on a bar line
  em.forEach((e, i) => { let mx = -1e9, mi = 0; for (let s = 0; s < M; s++) if (v[s] > mx) { mx = v[s]; mi = s; } const cost = (i - grid.downbeat) % 4 === 0 ? CW[0] : (i - grid.downbeat) % 2 === 0 ? CW[1] : CW[2], nv = new Float64Array(M), bk = new Int32Array(M); for (let s = 0; s < M; s++) { const stay = v[s], go = mx - cost; if (stay >= go) { nv[s] = stay; bk[s] = s; } else { nv[s] = go; bk[s] = mi; } nv[s] += e ? A * e[s] : 0; } v = nv; back.push(bk); });
  let s = v.indexOf(Math.max(...v)); const path = []; for (let i = em.length - 1; i >= 0; i--) { path.unshift(s); s = back[i][s]; }
  const out = []; path.forEach((p, i) => { const c = em[i] ? S[p] : null, l = out[out.length - 1]; if (l && (c === null || l.name === c.name)) { l.end = seg[i][1]; return; } if (c) out.push({ start: seg[i][0], end: seg[i][1], ...c }); });
  if (out.length) { out[0].start = Math.min(out[0].start, Math.max(0, (notes[0]?.start ?? 0) - 0.02)); } return out;
}

/** the line you would hum. A frame-by-frame Viterbi path through the notes that are sounding: it prefers loud, high,
 * held notes, may only move to a note at that note's own pick, and pays to change, so a tune held over an arpeggio stays put. */
export const MW = { vel: 1.6, high: 0.55, top: 0.79, hold: 0.35, change: 0.9, rest: 0.9, jump: 0.05 };
export function melody(notes, grid) {
  if (!notes.length) return []; const W = MW, dt = 0.025, end = Math.max(...notes.map((n) => n.end)), F = Math.ceil(end / dt) + 1;
  const ps = notes.map((n) => n.midi).sort((a, b) => a - b), med = ps[ps.length >> 1], vs = notes.map((n) => n.vel).sort((a, b) => a - b), vmed = vs[vs.length >> 1], floor = Math.max(48, med - 7);
  const C = notes.filter((n) => n.midi >= floor).map((n) => ({ n, a: Math.floor(n.start / dt), b: Math.ceil(n.end / dt) }));
  const act = Array.from({ length: F }, () => []); C.forEach((c, i) => { for (let f = c.a; f < Math.min(F, c.b); f++) act[f].push(i); });
  const em = (i, f) => { const { n, a } = C[i], top = act[f].every((j) => C[j].n.midi <= n.midi), age = (f - a) * dt; return W.vel * (n.vel - vmed) + W.high * (n.midi - med) / 12 + (top ? W.top : 0) + W.hold * Math.min(1, (n.end - n.start) / 1.2) - 0.25 * Math.max(0, age - 1.5); };
  let V = new Map([[-1, 0]]); const back = [];
  for (let f = 0; f < F; f++) {
    const nv = new Map(), bk = new Map(); let best = -1e9, bi = -1; for (const [k, v] of V) if (v > best) { best = v; bi = k; }
    const rest = Math.max(V.get(-1) ?? -1e9, best - W.rest); nv.set(-1, rest); bk.set(-1, rest === V.get(-1) ? -1 : bi);
    for (const i of act[f]) {
      const stay = V.has(i) ? V.get(i) : -1e9; let go = -1e9, gi = -1;
      if (C[i].a === f || C[i].a === f - 1) for (const [k, v] of V) { if (k === i) continue; const j = k < 0 ? 0 : Math.abs(C[k].n.midi - C[i].n.midi); const s = v - (k < 0 ? 0.2 : W.change) - W.jump * Math.max(0, j - 2) - (j > 12 ? 1 : 0); if (s > go) { go = s; gi = k; } }
      const e = em(i, f) * dt * 10; if (stay >= go) { nv.set(i, stay + e); bk.set(i, i); } else if (go > -1e9) { nv.set(i, go + e); bk.set(i, gi); }
    }
    V = nv; back.push(bk);
  }
  let k = -1, b = -1e9; for (const [i, v] of V) if (v > b) { b = v; k = i; } const path = new Array(F); for (let f = F - 1; f >= 0; f--) { path[f] = k; k = back[f].get(k); }
  const out = []; for (let f = 0; f < F; f++) { const i = path[f]; if (i < 0) continue; const l = out[out.length - 1]; if (l && l.i === i) l.f1 = f; else out.push({ i, f0: f, f1: f }); }
  const bt = 60 / (grid?.bpm || 100);
  return out.filter((s) => (s.f1 - s.f0 + 1) * dt > 0.06).map((s, k, L) => { const n = C[s.i].n, nx = L[k + 1], stop = (s.f1 + 1) * dt; let e = Math.max(stop, n.start + 0.08); if (nx && C[nx.i].n.start - e < bt * 0.6) e = C[nx.i].n.start; return { ...n, end: e }; });
}
export function bassline(notes, chs) {
  return chs.map((c) => { const inC = notes.filter((n) => n.midi < 57 && n.start < c.end - 0.05 && n.end > c.start + 0.05).sort((a, b) => a.midi - b.midi)[0]; let m = 36 + c.root; if (inC && c.tones.includes(inC.midi % 12)) m = inC.midi; while (m > 50) m -= 12; while (m < 36) m += 12; return { start: c.start, end: c.end, midi: m, vel: 0.55 }; });
}
