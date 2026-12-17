// Guitar note detector trained for this project. Two spectrograms (one sharp in pitch, one sharp in time),
// three bins per semitone, feed a small network that outputs onset / sounding / velocity for frets D2 to E6.
import { SR, resample } from './dsp.js'; import { rfft, hann } from './fft.js';
export const GN = { sr: 22050, hop: 256, bins: 288, base: 28, lo: 38, n: 51, T: 689, step: 601 };
const banks = new Map();
function bank(n) { if (banks.has(n)) return banks.get(n); const B = []; for (let b = 0; b < GN.bins; b++) { const c = 440 * 2 ** ((GN.base + b / 3 - 69) / 12), hz = GN.sr / n, bw = Math.max(c * (2 ** (1 / 36) - 2 ** (-1 / 36)), hz), k0 = Math.max(0, Math.ceil((c - bw) / hz)), k1 = Math.min(n / 2, Math.floor((c + bw) / hz)), w = []; let s = 0; for (let k = k0; k <= k1; k++) { const v = Math.max(0, 1 - Math.abs(k * hz - c) / bw); w.push(v); s += v; } B.push({ k0, w: w.map((v) => v / Math.max(s, 1e-6)) }); } banks.set(n, B); return B; }
export function features(x) {               // x at 22.05 kHz -> Float32Array [2][T][288]
  let e = 0; for (const v of x) e += v * v; const g = 1 / (Math.sqrt(e / x.length) * 4 + 1e-5), T = Math.floor(x.length / GN.hop) + 1, out = new Float32Array(2 * T * GN.bins);
  [8192, 2048].forEach((n, ch) => { const w = hann(n), B = bank(n), b = new Float64Array(n), re = new Float64Array(n / 2 + 1), im = new Float64Array(n / 2 + 1), k = (g * 8) / n;
    for (let t = 0; t < T; t++) { const s = t * GN.hop - n / 2; for (let i = 0; i < n; i++) { const j = s + i; b[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0; } rfft(b, re, im); const o = (ch * T + t) * GN.bins; for (let q = 0; q < GN.bins; q++) { const { k0, w: W } = B[q]; let a = 0; for (let i = 0; i < W.length; i++) a += Math.hypot(re[k0 + i], im[k0 + i]) * W[i]; out[o + q] = Math.log(1e-4 + a * k) * 0.2 + 1; } } });
  return { out, T };
}
/** run(Float32Array[2*689*288]) -> Float32Array[3*689*51] probabilities */
export async function guitarPosteriors(x44, run, progress = () => {}) {
  const { out, T } = features(resample(x44, SR, GN.sr)), R = new Float32Array(3 * T * GN.n), W = new Float32Array(T), st = []; for (let s = 0; s < T; s += GN.step) { st.push(s); if (s + GN.T >= T) break; } let d = 0;
  await Promise.all(st.map(async (s) => {
    const b = new Float32Array(2 * GN.T * GN.bins).fill(1 + Math.log(1e-4) * 0.2), L = Math.min(GN.T, T - s); for (let c = 0; c < 2; c++) b.set(out.subarray((c * T + s) * GN.bins, (c * T + s + L) * GN.bins), c * GN.T * GN.bins); const r = await run(b), ov = GN.T - GN.step;
    for (let f = 0; f < L; f++) { const w = Math.min(1, s === 0 ? 1 : (f + 1) / ov, s + GN.T >= T ? 1 : (GN.T - f) / ov); W[s + f] += w; for (let c = 0; c < 3; c++) for (let p = 0; p < GN.n; p++) R[(c * T + s + f) * GN.n + p] += r[(c * GN.T + f) * GN.n + p] * w; } progress(++d / st.length);
  }));
  for (let t = 0; t < T; t++) for (let c = 0; c < 3; c++) for (let p = 0; p < GN.n; p++) R[(c * T + t) * GN.n + p] /= W[t]; return { T, data: R, on: (t, m) => R[t * GN.n + m - GN.lo] || 0, fr: (t, m) => R[(T + t) * GN.n + m - GN.lo] || 0, vel: (t, m) => R[(2 * T + t) * GN.n + m - GN.lo] || 0 };
}
/** combine with Basic Pitch (which also supplies the fine pitch contour) on one uniform time grid */
export function merge(G, P, wOn = 0.6, wFr = 0.6) {
  const time = [], note = [], onset = [], contour = [], vel = []; let j = 0;
  for (let t = 0; t < G.T; t++) {
    const s = (t * GN.hop) / GN.sr; while (j < P.time.length - 1 && Math.abs(P.time[j + 1] - s) <= Math.abs(P.time[j] - s)) j++; const N = Float32Array.from(P.note[j], (v) => v * (1 - wFr)), O = Float32Array.from(P.onset[j], (v) => v * (1 - wOn)), V = new Float32Array(88);
    for (let m = GN.lo; m < GN.lo + GN.n; m++) { N[m - 21] += G.fr(t, m) * wFr; O[m - 21] += G.on(t, m) * wOn; V[m - 21] = G.vel(t, m); } time.push(s); note.push(N); onset.push(O); contour.push(P.contour[j]); vel.push(V);
  }
  return { time, note, onset, contour, vel };
}
/** every confident pick becomes a note that lasts until the string is re-picked or fades */
export function decodeGuitar(P, { onTh = 0.45, frTh = 0.35, solo = 0.62 } = {}) {
  const T = P.time.length, out = [];
  for (let p = 17; p <= 67; p++) {
    const pk = []; let last = -9; for (let t = 0; t < T; t++) { const o = P.onset[t][p]; if (o < onTh || (t && o <= P.onset[t - 1][p]) || (t < T - 1 && o < P.onset[t + 1][p]) || t - last < 5) continue; let f = 0; for (let k = 1; k < 8 && t + k < T; k++) f = Math.max(f, P.note[t + k][p]); if (f < frTh * 0.8 && o < solo) continue; pk.push(t); last = t; }
    pk.forEach((s, i) => { const lim = pk[i + 1] ?? T; let e = s + 4, gap = 0; for (; e < lim; e++) { if (P.note[e][p] < frTh) { if (++gap > 6) break; } else gap = 0; } e -= gap; e = Math.max(s + 4, Math.min(e, lim)); let a = 0, v = 0, c = 0; for (let t = s; t < Math.min(T, e); t++) a += P.note[t][p]; for (let t = s + 1; t < Math.min(T, s + 8); t++) { v += P.vel[t][p]; c++; } out.push({ start: P.time[s], end: P.time[Math.min(T - 1, e)], midi: p + 21, amp: a / (e - s), on: P.onset[s][p], nv: v / Math.max(1, c), f0: s, f1: e }); });
  }
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}
