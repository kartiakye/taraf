import { rfft, irfft, hann } from './fft.js';
export const SR = 44100;
export const db = (g) => 20 * Math.log10(Math.max(1e-9, g)), lin = (d) => 10 ** (d / 20);
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); }
export function peak(x) { let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a; } return m; }
export function percentile(a, p) { const s = Float64Array.from(a).sort(); return s[clamp(Math.round((s.length - 1) * p), 0, s.length - 1)]; }
export function scale(x, g) { const o = new Float32Array(x.length); for (let i = 0; i < x.length; i++) o[i] = x[i] * g; return o; }

/* ---------- biquads (RBJ) ---------- */
export function biquad(type, f, gain = 0, q = Math.SQRT1_2, sr = SR) {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = 10 ** (gain / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'hp') { b1 = -1 - c; b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'notch') { b0 = 1; b1 = -2 * c; b2 = 1; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else { const e = type === 'ls' ? 1 : -1, r = 2 * Math.sqrt(A) * al;
    b0 = A * (A + 1 - e * (A - 1) * c + r); b1 = e * 2 * A * (A - 1 - e * (A + 1) * c); b2 = A * (A + 1 - e * (A - 1) * c - r);
    a0 = A + 1 + e * (A - 1) * c + r; a1 = -e * 2 * (A - 1 + e * (A + 1) * c); a2 = A + 1 + e * (A - 1) * c - r; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
export function filter(x, k, out = new Float32Array(x.length)) {
  const [b0, b1, b2, a1, a2] = k; let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + z1; z1 = b1 * v - a1 * y + z2; z2 = b2 * v - a2 * y; out[i] = y; }
  return out;
}
/** forward-backward: no phase shift, so transients stay where they were */
export function filtfilt(x, k) { const y = filter(x, k); y.reverse(); const z = filter(y, k); z.reverse(); return z; }

/* ---------- STFT ---------- */
export class STFT {
  constructor(n = 2048, hop = n / 4) { this.n = n; this.hop = hop; this.w = hann(n); this.bins = n / 2 + 1; }
  frames(len) { return Math.ceil(len / this.hop) + 1; }
  /** centred frames, same layout as torch.stft(center=True) but zero-padded */
  forward(x, cb) {
    const { n, hop, w, bins } = this, T = this.frames(x.length), b = new Float64Array(n), re = new Float64Array(bins), im = new Float64Array(bins), h = n / 2;
    for (let t = 0; t < T; t++) {
      const s = t * hop - h;
      for (let i = 0; i < n; i++) { const j = s + i; b[i] = j >= 0 && j < x.length ? x[j] * w[i] : 0; }
      rfft(b, re, im); cb(t, re, im);
    }
    return T;
  }
  /** run cb on each frame (editing re/im in place) and resynthesise */
  process(x, cb) {
    const { n, hop, w, bins } = this, out = new Float32Array(x.length), nrm = new Float32Array(x.length), y = new Float64Array(n), h = n / 2;
    this.forward(x, (t, re, im) => {
      cb(t, re, im); irfft(re, im, y);
      const s = t * hop - h;
      for (let i = Math.max(0, -s), e = Math.min(n, x.length - s); i < e; i++) { out[s + i] += y[i] * w[i]; nrm[s + i] += w[i] * w[i]; }
    });
    for (let i = 0; i < out.length; i++) out[i] /= Math.max(1e-3, nrm[i]);
    return out;
  }
}

/* ---------- resampling: windowed-sinc, polyphase on the fly ---------- */
export function resample(x, from, to) {
  if (from === to) return Float32Array.from(x);
  const ratio = to / from, N = Math.floor(x.length * ratio), fc = Math.min(1, ratio) * 0.94, half = Math.ceil(24 / Math.min(1, ratio));
  const R = 512, tab = new Float32Array(half * R + 2);
  for (let i = 0; i < tab.length; i++) {
    const t = i / R, a = Math.PI * t * fc, u = t / half;
    const k = u >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
    tab[i] = fc * (t === 0 ? 1 : Math.sin(a) / a) * k;
  }
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const p = i / ratio, c = Math.floor(p); let s = 0;
    for (let j = Math.max(0, c - half + 1), e = Math.min(x.length - 1, c + half); j <= e; j++) {
      const d = Math.abs(p - j) * R, q = d | 0; if (q >= half * R) continue;
      s += x[j] * (tab[q] + (tab[q + 1] - tab[q]) * (d - q));
    }
    out[i] = s;
  }
  return out;
}

/* ---------- loudness (ITU-R BS.1770-4, gated) ---------- */
export function lufs(chs, sr = SR) {
  const k1 = biquad('hs', 1681.97, 3.9998, 0.7071752, sr), k2 = biquad('hp', 38.1355, 0, 0.5003270, sr);
  const y = chs.map((c) => filter(filter(c, k1), k2)), bl = Math.round(0.4 * sr), st = Math.round(0.1 * sr), p = [];
  for (let i = 0; i + bl <= chs[0].length; i += st) { let s = 0; for (const c of y) { let e = 0; for (let j = i; j < i + bl; j++) e += c[j] * c[j]; s += e / bl; } p.push(s); }
  if (!p.length) return -70;
  const L = (z) => -0.43 + 10 * Math.log10(z + 1e-12), mean = (a) => a.reduce((u, v) => u + v, 0) / Math.max(1, a.length);
  const g1 = p.filter((z) => L(z) > -70); if (!g1.length) return -70;
  const th = L(mean(g1)) - 10; return L(mean(g1.filter((z) => L(z) > th)));
}

/** look-ahead peak limiter with 4x oversampled detection. Edits channels in place. */
export function limit(chs, ceilDb = -1, sr = SR, look = 0.004, rel = 0.12) {
  const c = lin(ceilDb), n = chs[0].length, L = Math.round(look * sr), need = new Float32Array(n).fill(1);
  for (const x of chs) for (let i = 0; i < n; i++) {
    let m = Math.abs(x[i]);
    if (m > c * 0.7 && i > 0 && i < n - 2) for (let q = 1; q < 4; q++) {           // cubic inter-sample estimate
      const f = q / 4, a = x[i - 1], b = x[i], d = x[i + 1], e = x[i + 2];
      m = Math.max(m, Math.abs(b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)))));
    }
    if (m > c) need[i] = Math.min(need[i], c / m);
  }
  // sliding minimum over the look-ahead, then smooth
  const dq = new Int32Array(n + 1); let hd = 0, tl = 0; const mn = new Float32Array(n);
  for (let i = n - 1; i >= 0; i--) { while (tl > hd && need[dq[tl - 1]] >= need[i]) tl--; dq[tl++] = i; while (dq[hd] > i + L) hd++; mn[i] = need[dq[hd]]; }
  const a = Math.exp(-1 / (rel * sr)); let g = 1, box = L + 1, sum = box; const env = new Float32Array(n);
  for (let i = 0; i < n; i++) { g = mn[i] < g ? mn[i] : 1 - (1 - g) * a; if (g > mn[i]) g = mn[i]; env[i] = g; }
  for (let i = 0; i < n; i++) { sum += env[i] - (i >= box ? env[i - box] : 1); const v = Math.min(sum / box, need[i]); for (const x of chs) x[i] *= v; }
  return chs;
}
export function normalise(chs, target = -16, ceil = -1, maxGain = 40) {
  let l = lufs(chs); if (l <= -69) return chs;
  for (let k = 0; k < 2; k++) {
    const g = lin(Math.min(maxGain, target - l)); for (const x of chs) for (let i = 0; i < x.length; i++) x[i] *= g;
    limit(chs, ceil); l = lufs(chs); if (Math.abs(target - l) < 0.4) break;
  }
  return chs;
}

/* ---------- small seeded random, so renders are repeatable ---------- */
export function rng(s = 1) { return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
