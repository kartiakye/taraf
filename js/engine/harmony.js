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

/** the line you would hum: high, loud and smooth */
export function melody(notes, grid) {
  const G = []; for (const n of notes) { const g = G[G.length - 1]; if (g && n.start - g.t < 0.045) g.n.push(n); else G.push({ t: n.start, n: [n] }); }
  if (!G.length) return []; const med = [...notes].map((n) => n.midi).sort((a, b) => a - b)[notes.length >> 1], floor = Math.max(50, med - 5);
  const st = []; G.forEach((g, i) => { const mv = Math.max(...g.n.map((n) => n.vel)), top = Math.max(...g.n.map((n) => n.midi)); for (const n of g.n) if (n.midi >= floor) st.push({ i, n, s: 1.2 * (n.vel / mv) + (n.midi === top ? 0.9 : 0) + clamp((n.midi - med) / 12, -0.6, 0.9) + Math.min(0.5, n.end - n.start) }); });
  const D = st.map((s) => s.s), B = st.map(() => -1);
  for (let a = 0; a < st.length; a++) { let m = 0, b = -1; for (let c = a - 1; c >= 0 && a - c < 40; c--) { if (st[c].i >= st[a].i) continue; const gap = st[a].n.start - st[c].n.start, j = Math.abs(st[a].n.midi - st[c].n.midi); let v = D[c] - 0.075 * Math.max(0, j - 2) - (j > 12 ? 0.8 : 0); if (gap < 0.09) v -= 1; v -= 0.28 * Math.max(0, st[a].i - st[c].i - 1) * (gap < 0.5 ? 0.35 : 1); if (v > m) { m = v; b = c; } } D[a] += m; B[a] = b; }
  let e = D.indexOf(Math.max(...D)); const path = []; while (e >= 0) { path.unshift(st[e].n); e = B[e]; }
  // drop accompaniment notes that dip far under the line for a moment
  const line = path.filter((n, i) => { const a = path[i - 1], b = path[i + 1]; return !(a && b && a.midi - n.midi > 8 && b.midi - n.midi > 8 && n.vel < Math.max(a.vel, b.vel)); });
  const bt = 60 / grid.bpm; return line.map((n, i) => { const nx = line[i + 1]; let end = n.end; if (nx) end = nx.start - n.start < bt * 2.2 ? nx.start : Math.min(nx.start, Math.max(n.end, n.start + bt * 0.9)); else end = Math.max(n.end, n.start + bt); return { ...n, end }; });
}
export function bassline(notes, chs) {
  return chs.map((c) => { const inC = notes.filter((n) => n.midi < 57 && n.start < c.end - 0.05 && n.end > c.start + 0.05).sort((a, b) => a.midi - b.midi)[0]; let m = 36 + c.root; if (inC && c.tones.includes(inC.midi % 12)) m = inC.midi; while (m > 50) m -= 12; while (m < 36) m += 12; return { start: c.start, end: c.end, midi: m, vel: 0.55 }; });
}
