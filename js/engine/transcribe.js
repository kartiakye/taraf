// Audio -> notes. Runs Spotify's Basic Pitch network, then applies guitar-specific knowledge.
import { SR, STFT, resample, clamp, percentile, db } from './dsp.js';
export const BP = { sr: 22050, win: 43844, hop: 43844 - 30 * 256, lead: 15 * 256, frames: 172 };

/** run(Float32Array window) -> {note, onset, contour} Float32Arrays of 172 x (88|88|264) */
export async function posteriors(x44, run, progress = () => {}) {
  const x = resample(x44, SR, BP.sr); let m = 1e-6; for (const v of x) m = Math.max(m, Math.abs(v)); for (let i = 0; i < x.length; i++) x[i] *= 0.9 / m;
  const W = Math.ceil((x.length + BP.lead) / BP.hop), keep = BP.frames - 30, time = [], N = [], O = [], C = [];
  for (let w = 0; w < W; w++) {
    const s = w * BP.hop - BP.lead, b = new Float32Array(BP.win); for (let i = Math.max(0, -s); i < BP.win && s + i < x.length; i++) b[i] = x[s + i];
    const r = await run(b);
    for (let f = 15; f < 15 + keep; f++) {
      const t = (s + f * 256) / BP.sr; if (time.length && t <= time[time.length - 1] + 0.004) continue; if (t > x.length / BP.sr + 0.05) break;
      time.push(t); N.push(r.note.slice(f * 88, f * 88 + 88)); O.push(r.onset.slice(f * 88, f * 88 + 88)); C.push(r.contour.slice(f * 264, f * 264 + 264));
    }
    progress((w + 1) / W);
  }
  return { time, note: N, onset: O, contour: C };
}

export function decode(P, { onsetTh = 0.5, frameTh = 0.3, minLen = 8, lo = 38, hi = 90, tol = 11 } = {}) {
  const T = P.time.length, N = P.note.map((r) => Float32Array.from(r)), O = P.onset.map((r) => Float32Array.from(r)), notes = [], a0 = lo - 21, a1 = Math.min(87, hi - 21);
  // onsets can also be inferred from a sudden rise in the note activations
  let mo = 0, md = 0; const D = N.map((r, t) => { const d = new Float32Array(88); for (let p = 0; p < 88; p++) { let m = Infinity; for (const k of [1, 2]) m = Math.min(m, r[p] - (t >= k ? N[t - k][p] : 0)); d[p] = t < 2 ? 0 : Math.max(0, m); md = Math.max(md, d[p]); mo = Math.max(mo, O[t][p]); } return d; });
  for (let t = 0; t < T; t++) for (let p = 0; p < 88; p++) O[t][p] = Math.max(O[t][p], (D[t][p] * mo) / (md || 1));
  const E = N.map((r) => Float32Array.from(r)), peaks = [];
  for (let t = 1; t < T - 1; t++) for (let p = a0; p <= a1; p++) if (O[t][p] >= onsetTh && O[t][p] > O[t - 1][p] && O[t][p] >= O[t + 1][p]) peaks.push([t, p]);
  const clear = (t, p) => { E[t][p] = 0; if (p) E[t][p - 1] = 0; if (p < 87) E[t][p + 1] = 0; };
  const emit = (s, e, p) => { let a = 0, c = 0, o = 0; for (let t = s; t < e; t++) { a += N[t][p]; c++; } for (let t = Math.max(0, s - 2); t < Math.min(T, s + 4); t++) o = Math.max(o, O[t][p]); notes.push({ f0: s, f1: e, midi: p + 21, amp: a / c, on: o }); };
  for (let q = peaks.length - 1; q >= 0; q--) {
    const [s, p] = peaks[q]; let i = s + 1, k = 0; while (i < T - 1 && k < tol) { if (E[i][p] < frameTh) k++; else k = 0; i++; } i -= k; if (i - s <= minLen) continue;
    for (let t = s; t < i; t++) clear(t, p); emit(s, i, p);
  }
  for (let guard = 0; guard < 4000; guard++) {                                         // leftover sustained energy without a clear pick
    let m = 0, mt = 0, mp = 0; for (let t = 0; t < T; t++) for (let p = a0; p <= a1; p++) if (E[t][p] > m) { m = E[t][p]; mt = t; mp = p; }
    if (m <= Math.max(frameTh, 0.36)) break; E[mt][mp] = 0;
    let i = mt + 1, k = 0; while (i < T - 1 && k < tol) { if (E[i][mp] < frameTh) k++; else k = 0; clear(i, mp); i++; } const e = i - 1 - k;
    i = mt - 1; k = 0; while (i > 0 && k < tol) { if (E[i][mp] < frameTh) k++; else k = 0; clear(i, mp); i--; } const s = i + 1 + k;
    if (e - s > minLen * 1.6) emit(s, e, mp);
  }
  return notes.map((n) => ({ start: P.time[n.f0], end: P.time[Math.min(T - 1, n.f1)], midi: n.midi, amp: n.amp, on: n.on, f0: n.f0, f1: n.f1 })).sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** everything a guitarist would tell you about the raw network output */
export function refine(notes, x, P) {
  const st = new STFT(2048, 256), T = st.frames(x.length), flux = new Float32Array(T), mags = []; let prev = null;
  st.forward(x, (t, re, im) => { const m = new Float32Array(300); let f = 0; for (let k = 2; k < 1025; k++) { const a = Math.log1p(60 * Math.hypot(re[k], im[k]) / 64); if (k < 300) m[k] = a; if (prev) f += Math.max(0, a - prev[k]); else prev = new Float32Array(1025); prev[k] = a; } flux[t] = f; mags.push(m); });
  const fr = (s) => Math.round((s * SR) / 256), hz = SR / 2048;
  for (const n of notes) {                                                              // snap starts to the actual pick attack
    const c = fr(n.start); let best = -1, bt = c; for (let t = Math.max(1, c - 7); t <= Math.min(T - 1, c + 7); t++) { const v = flux[t] * (1 - Math.abs(t - c) / 12); if (v > best) { best = v; bt = t; } }
    n.start = Math.max(0, (n.start * 0.35 + ((bt * 256) / SR) * 0.65)); n.end = Math.max(n.end, n.start + 0.06);
    const f = 440 * 2 ** ((n.midi - 69) / 12); let e = 0; for (let h = 1; h <= 4; h++) { const k = Math.round((f * h) / hz); if (k > 297) break; let m = 0; for (let t = bt + 2; t < Math.min(T, bt + 14); t++) for (let q = -1; q <= 1; q++) m = Math.max(m, mags[t][k + q]); e += Math.expm1(m) / h; }
    n.level = db(e + 1e-6);
  }
  const lv = notes.map((n) => n.level), hi = percentile(lv.length ? lv : [0], 0.95), lo = Math.min(hi - 12, percentile(lv.length ? lv : [0], 0.05));
  for (const n of notes) n.vel = clamp(0.28 + 0.62 * ((n.level - lo) / (hi - lo)) * 0.7 + 0.62 * 0.3 * clamp(n.amp * 1.5, 0, 1), 0.12, 1), n.vel = n.nv === undefined ? n.vel : 0.45 * n.vel + 0.55 * clamp(n.nv, 0.12, 1);
  // overtones of a loud low note are sometimes heard as separate quiet high notes
  const keep = notes.filter((n) => !notes.some((m) => m !== n && [12, 19, 24, 28, 31, 36].includes(n.midi - m.midi) && Math.abs(m.start - n.start) < 0.06 && n.amp < m.amp * 0.62 && n.on < 0.62 && n.level < m.level - 5));
  keep.sort((a, b) => a.midi - b.midi || a.start - b.start); const out = [];
  for (const n of keep) { const p = out[out.length - 1]; if (p && p.midi === n.midi) { if (n.start - p.start < 0.05) { p.end = Math.max(p.end, n.end); continue; } if (n.start - p.end < 0.05 && n.on < 0.35) { p.end = n.end; continue; } if (p.end > n.start) p.end = Math.max(p.start + 0.04, n.start - 0.005); } out.push(n); }
  out.sort((a, b) => a.start - b.start || a.midi - b.midi);
  // six strings: never more than six notes at once
  for (let i = 0; i < out.length; i++) { const live = out.filter((m, j) => j !== i && m.start <= out[i].start + 0.03 && m.end > out[i].start + 0.03 && !m.drop); if (live.length >= 6) { const w = [...live, out[i]].sort((a, b) => a.amp - b.amp)[0]; if (Math.abs(w.start - out[i].start) < 0.06) w.drop = true; else w.end = out[i].start; } }
  return out.filter((n) => !n.drop && n.end - n.start > 0.05);
}

/** pitch movement inside each note, in semitones, sampled every frame: lets flute and esraj follow bends and vibrato */
export function bends(notes, P) {
  for (const n of notes) {
    const c = (n.midi - 21) * 3 + 1, b = []; 
    for (let f = n.f0; f < n.f1 && f < P.time.length; f++) { const r = P.contour[f]; let m = 0, k = 0; for (let q = -5; q <= 5; q++) { const v = (r[c + q] || 0) * Math.exp(-(q * q) / 12); if (v > m) { m = v; k = q; } }
      const a = r[c + k - 1] || 0, z = r[c + k + 1] || 0, d = a - 2 * m + z; b.push(m < 0.12 ? (b.length ? b[b.length - 1] : 0) : (k + (d < -1e-6 ? clamp((0.5 * (a - z)) / d, -0.5, 0.5) : 0)) / 3); }
    n.bend = b.map((_, i) => { let s = 0, w = 0; for (let j = -2; j <= 2; j++) if (b[i + j] !== undefined) { s += b[i + j]; w++; } return s / w; });
  }
  return notes;
}
/** how far the whole guitar sits from A=440, in cents */
export function tuning(x, notes) {
  const n = 16384, st = new STFT(n, n), hz = SR / n, v = [];
  const strong = [...notes].filter((q) => q.end - q.start > 0.3).sort((a, b) => b.amp - a.amp).slice(0, 60);
  for (const q of strong) {
    const s = Math.round((q.start + 0.06) * SR), seg = x.subarray(s, Math.min(x.length, s + n)); if (seg.length < n / 2) continue; const b = new Float32Array(n); b.set(seg);
    st.forward(b, (t, re, im) => { if (t !== 0 && t !== 1) return; const f = 440 * 2 ** ((q.midi - 69) / 12);
      for (const h of [1, 2]) { const k0 = Math.round((f * h) / hz), r = Math.max(2, Math.round(k0 * 0.03)); let m = 0, k = 0; for (let i = k0 - r; i <= k0 + r; i++) { const a = Math.hypot(re[i], im[i]); if (a > m) { m = a; k = i; } }
        const A = Math.log(Math.hypot(re[k - 1], im[k - 1]) + 1e-9), B = Math.log(m + 1e-9), C = Math.log(Math.hypot(re[k + 1], im[k + 1]) + 1e-9), c = 1200 * Math.log2(((k + (0.5 * (A - C)) / (A - 2 * B + C)) * hz) / (f * h)); if (Math.abs(c) < 50) v.push(c); } });
  }
  return v.length < 6 ? 0 : Math.round(percentile(v, 0.5) * 10) / 10;
}
