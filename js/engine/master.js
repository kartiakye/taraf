// "Mix engineer" stage: turns a clean but plain mono guitar into something that sounds like a record.
import { SR, db, lin, clamp, biquad, filter, filtfilt, STFT, normalise, rng, percentile, rms } from './dsp.js';
import { convolve } from './fft.js';

const CENTRES = []; for (let f = 63; f < 17000; f *= 2 ** (1 / 3)) CENTRES.push(f);
export const BAND_CENTRES = CENTRES;
/** average spectrum in third-octave bands over the frames where the guitar is actually sounding */
export function bandSpectrum(x) {
  const st = new STFT(4096, 2048), hz = SR / 4096, rows = [], tot = [];
  st.forward(x, (t, re, im) => {
    const r = new Float64Array(CENTRES.length); let s = 0;
    CENTRES.forEach((f, b) => { const a = Math.max(1, Math.round((f * 0.891) / hz)), z = Math.max(a, Math.min(2048, Math.round((f * 1.122) / hz))); let e = 0; for (let k = a; k <= z; k++) e += re[k] * re[k] + im[k] * im[k]; r[b] = e; s += e; });
    rows.push(r); tot.push(s);
  });
  const th = percentile(tot, 0.97) * 1e-3, m = new Float64Array(CENTRES.length); let c = 0;
  rows.forEach((r, i) => { if (tot[i] > th) { c++; for (let b = 0; b < m.length; b++) m[b] += r[b] / (tot[i] + 1e-12); } });
  return Array.from(m, (v) => 10 * Math.log10(v / Math.max(1, c) + 1e-9));
}
// Long-term third-octave balance of cleanly recorded steel and nylon guitars (dB, measured by tools/reference_curve.py)
export const REFERENCE = { curve: null };
export function setReference(c) { REFERENCE.curve = c; }

const smooth = (a, w) => a.map((_, i) => { let s = 0, n = 0; for (let j = -w; j <= w; j++) if (a[i + j] !== undefined) { const k = 1 - Math.abs(j) / (w + 1); s += a[i + j] * k; n += k; } return s / n; });
export function matchCurve(x, strength = 0.6, extra = {}) {
  const me = bandSpectrum(x), ref = REFERENCE.curve || me;
  const lo = CENTRES.findIndex((f) => f > 180), hi = CENTRES.findIndex((f) => f > 1600), mean = (a) => a.slice(lo, hi).reduce((u, v) => u + v, 0) / (hi - lo);
  let d = ref.map((v, i) => v - mean(ref) - (me[i] - mean(me))); d = smooth(d, 3);
  return d.map((v, i) => {
    const f = CENTRES[i];
    let g = v * strength; const up = f < 110 ? 1.5 : f < 400 ? 4 : f < 2500 ? 7 : f < 9000 ? 13 : 9; g = clamp(g, f < 110 ? -8 : -11, up);
    g += (extra.warmth || 0) * 4 * Math.exp(-(Math.log2(f / 190) ** 2) / 1.2) + (extra.air || 0) * 5 / (1 + (4200 / f) ** 3) - (extra.mud || 0) * 5 * Math.exp(-(Math.log2(f / 300) ** 2) / 0.6);
    return g;
  });
}
export function applyCurve(x, curve) {                     // linear-phase, so plucks stay crisp
  const n = 4096, st = new STFT(n, 1024), g = new Float64Array(n / 2 + 1);
  for (let k = 0; k <= n / 2; k++) {
    const f = Math.max(20, (k * SR) / n), p = Math.log2(f / CENTRES[0]) * 3, i = clamp(Math.floor(p), 0, CENTRES.length - 2), u = clamp(p - i, 0, 1);
    g[k] = lin(curve[i] + (curve[i + 1] - curve[i]) * u);
  }
  return st.process(x, (t, re, im) => { for (let k = 0; k < re.length; k++) { re[k] *= g[k]; im[k] *= g[k]; } });
}
/** frequency below which 99.5% of the (pre-emphasised) energy sits: tells us how muffled the mic was */
export function bandwidth(x) {
  const b = bandSpectrum(x), top = Math.max(...b.slice(6)); let f = CENTRES[CENTRES.length - 1];
  for (let i = b.length - 1; i >= 0; i--) if (b[i] > top - 52) { f = CENTRES[i]; break; }
  return f;
}
/** rebuild missing sparkle: distort the upper mids gently, keep only the new harmonics above them */
export function excite(x, from, amount) {
  if (amount <= 0) return x;
  const src = filter(filter(x, biquad('hp', from * 0.45, 0, 0.7)), biquad('lp', from, 0, 0.7)), r = new Float32Array(x.length); let e = 1e-4; const a = Math.exp(-1 / (0.02 * SR));
  for (let i = 0; i < x.length; i++) { const v = Math.abs(src[i]); e = v > e ? v * 0.2 + e * 0.8 : e * a + v * (1 - a); const u = src[i] / (e + 1e-5); r[i] = e * (Math.tanh(1.6 * u + 0.35) - 0.336); }
  const h = filter(filter(filter(r, biquad('hp', from * 0.9, 0, 0.7)), biquad('hp', from * 0.9, 0, 0.7)), biquad('lp', 13000)), o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) o[i] = x[i] + h[i] * amount; return o;
}
/** level-riding compressor: program-dependent threshold, soft knee, RMS detector, small look-ahead */
export function compress(x, { ratio = 2.2, above = -2, attack = 0.012, release = 0.16, knee = 8 } = {}) {
  const n = x.length, B = 441, f = []; for (let i = 0; i + B < n; i += B) f.push(rms(x.subarray(i, i + B)));
  const act = percentile(f.filter((v) => v > percentile(f, 0.98) * 0.03), 0.6), th = db(act) + above, o = new Float32Array(n), side = filter(x, biquad('hp', 120));
  const a = Math.exp(-1 / (attack * SR)), r = Math.exp(-1 / (release * SR)), L = 180; let e = 0, g = 0;
  for (let i = 0; i < n; i++) {
    const s = side[Math.min(n - 1, i + L)]; e = e * 0.9975 + s * s * 0.0025;
    const l = 10 * Math.log10(e + 1e-10) - th; const t = l < -knee / 2 ? 0 : l > knee / 2 ? (1 / ratio - 1) * l : ((1 / ratio - 1) * (l + knee / 2) ** 2) / (2 * knee);
    g = t < g ? t + (g - t) * a : t + (g - t) * r; o[i] = x[i] * Math.exp(g * 0.11512925);
  }
  return o;
}
/** close the space between phrases without chopping note tails */
export function tidyGaps(x, depth = 18) {
  const B = 512, n = Math.ceil(x.length / B), e = new Float32Array(n); for (let b = 0; b < n; b++) e[b] = db(rms(x.subarray(b * B, (b + 1) * B)));
  const top = percentile(e, 0.95), floor = percentile(e, 0.05), open = clamp(floor + 8, top - 62, top - 42), g = new Float32Array(n);
  for (let b = 0; b < n; b++) g[b] = clamp((e[b] - open) * 1.2, -depth, 0);
  for (let b = 1; b < n; b++) g[b] = Math.max(g[b], g[b - 1] - 0.5); for (let b = n - 2; b >= 0; b--) g[b] = Math.max(g[b], g[b + 1] - 5);
  const o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { const p = i / B - 0.5, b = clamp(Math.floor(p), 0, n - 2), u = clamp(p - b, 0, 1); o[i] = x[i] * lin(g[b] + (g[Math.min(n - 1, b + 1)] - g[b]) * u); }
  return o;
}

/** a small wooden live room: sparse early reflections, then a dense tail whose highs die first */
const irs = new Map();
export function roomIR(t60 = 0.9, bright = 5200, seed = 7) {
  const key = t60 + '|' + bright + '|' + seed; if (irs.has(key)) return irs.get(key);
  const n = Math.round(Math.min(3.2, t60 * 1.15) * SR), out = [0, 1].map((c) => {
    const R = rng(seed * 100 + c), x = new Float32Array(n), bands = [[180, 700, 1.1], [700, 2600, 1], [2600, bright * 1.6, 0.55]];
    for (const [lo, hi, k] of bands) {
      const w = new Float32Array(n), q = -6.91 / (t60 * k * SR); for (let i = 0; i < n; i++) w[i] = (Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(6.2832 * R())) * Math.exp(q * i) * Math.min(1, i / (0.018 * SR));
      const y = filter(filter(w, biquad('hp', lo)), biquad('lp', hi)); for (let i = 0; i < n; i++) x[i] += y[i];
    }
    let e = 0; for (const v of x) e += v * v; e = 1 / Math.sqrt(e); for (let i = 0; i < n; i++) x[i] *= e * 0.8;
    for (let k = 0; k < 9; k++) { const t = 0.006 + 0.052 * ((k + R() * 0.8) / 9) ** 1.2, i = Math.round(t * SR); x[i] += (R() < 0.5 ? -1 : 1) * 0.17 * Math.exp(-t * 18); x[i + 1] += 0.05; }
    return x;
  });
  irs.set(key, out); return out;
}
export function reverb(chs, { t60 = 0.9, wet = 0.16, bright = 5200, seed = 7, tail = 0 } = {}) {
  const ir = roomIR(t60, bright, seed), n = chs[0].length + tail;
  return chs.map((x, c) => { const w = convolve(filter(x, biquad('hp', 160)), ir[c], n), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = (i < x.length ? x[i] : 0) + w[i] * wet; return o; });
}
/** stereo from mono that folds back to exactly the original mono */
export function widen(x, amount) {
  let s = filter(x, biquad('hp', 260)); const ap = (y, d, g) => { const b = new Float32Array(d), o = new Float32Array(y.length); let p = 0; for (let i = 0; i < y.length; i++) { const v = b[p], u = y[i] + v * g; o[i] = v - u * g; b[p] = u; p = (p + 1) % d; } return o; };
  for (const [d, g] of [[211, 0.55], [467, 0.5], [743, 0.45]]) s = ap(s, d, g);
  const L = new Float32Array(x.length), R = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { L[i] = x[i] + s[i] * amount; R[i] = x[i] - s[i] * amount; }
  return [L, R];
}

export const LOOKS = {
  raw:      { label: 'Raw',        note: 'Your mic and room as they were, static removed', raw: true, tone: 0, warmth: 0, air: 0, mud: 0, ratio: 1, room: 0, t60: 0.5, bright: 5000, width: 0 },
  natural:  { label: 'Natural',    note: 'Close, honest, small room',       tone: 0.78, warmth: 0.1, air: 0.1, mud: 0.3, ratio: 1.8, room: 0.12, t60: 0.7, bright: 5200, width: 0.22 },
  warm:     { label: 'Warm',       note: 'Fingerpicked, intimate, darker',  tone: 0.68, warmth: 0.7, air: -0.25, mud: 0.15, ratio: 2.2, room: 0.16, t60: 1.1, bright: 3800, width: 0.26 },
  bright:   { label: 'Bright',     note: 'Strummed, forward, cuts through', tone: 0.9, warmth: -0.2, air: 0.7, mud: 0.6, ratio: 2.8, room: 0.1, t60: 0.6, bright: 7500, width: 0.34 },
  hall:     { label: 'Spacious',   note: 'Wide and slow, long tail',        tone: 0.75, warmth: 0.2, air: 0.2, mud: 0.45, ratio: 2, room: 0.34, t60: 2.3, bright: 4600, width: 0.4 },
  dry:      { label: 'Dry',        note: 'No room, ready for your DAW',     tone: 0.65, warmth: 0, air: 0, mud: 0.3, ratio: 1.5, room: 0, t60: 0.5, bright: 5000, width: 0 },
};
/** clean mono in -> finished stereo out */
export function master(x, look = LOOKS.natural, log = {}) {
  if (look.raw) { let y = filtfilt(x, biquad('hp', 35, 0, 0.6)); const n = y.length, fi = Math.min(200, n); for (let i = 0; i < fi; i++) { y[i] *= i / fi; y[n - 1 - i] *= i / fi; } return normalise([y, Float32Array.from(y)], look.lufs ?? -16, -1); }
  let y = filtfilt(x, biquad('hp', 62, 0, 0.6)); y = tidyGaps(y);
  const bw = bandwidth(y); log.bandwidth = bw;
  const curve = matchCurve(y, look.tone, look); log.curve = curve; y = applyCurve(y, curve);
  if (bw < 7000) y = excite(y, clamp(bw, 1800, 5500), clamp((7000 - bw) / 5000, 0, 1) * 0.5);
  y = compress(y, { ratio: look.ratio });
  let st = widen(y, look.width); const tail = look.room ? Math.round(Math.min(2.5, look.t60) * SR) : 0;
  if (look.room) st = reverb(st, { t60: look.t60, wet: look.room, bright: look.bright, tail });
  const n = st[0].length, fi = Math.min(400, n), fo = Math.min(Math.round(0.25 * SR), n);
  for (const c of st) { for (let i = 0; i < fi; i++) c[i] *= i / fi; for (let i = 0; i < fo; i++) c[n - 1 - i] *= i / fo; }
  return normalise(st, look.lufs ?? -15, -1);
}
