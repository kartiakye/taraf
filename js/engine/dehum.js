// Mains hum: a fixed stack of tones at 50 or 60 Hz and its multiples. Because it never changes, it can be measured
// very precisely over several seconds and subtracted, which leaves nearby guitar notes alone (a notch would not).
import { SR, STFT, percentile, filter, biquad } from './dsp.js';
export function dehum(x) {
  if (x.length < SR * 3) return { x, hum: 0, lines: 0 };
  const n = 32768, st = new STFT(n, n / 2), hz = SR / n, top = Math.ceil(2100 / hz), rows = []; st.forward(x, (t, re, im) => { const s = t * (n / 2) - n / 2; if (s < 0 || s + n > x.length) return; const m = new Float32Array(top + 4); for (let k = 0; k < m.length; k++) m[k] = Math.hypot(re[k], im[k]); rows.push(m); });
  if (rows.length < 3) return { x, hum: 0, lines: 0 };
  const low = new Float32Array(top + 4); for (let k = 0; k < low.length; k++) low[k] = percentile(rows.map((r) => r[k]), 0.25);          // what is there even when the guitar is quiet
  const line = (f) => { const k = Math.round(f / hz), p = Math.max(low[k - 1], low[k], low[k + 1]); const s = []; for (let d = 6; d <= 16; d++) s.push(low[k - d] || 0, low[k + d] || 0); return p / (percentile(s, 0.6) + 1e-9); };
  let best = { c: 0 }; for (const base of [50, 60]) for (let f = base - 0.4; f <= base + 0.401; f += 0.02) { let c = 0, s = 0; for (let h = 1; h <= 20 && f * h < 2000; h++) { const r = line(f * h); if (r > 3) { c++; s += Math.min(4, Math.log(r)); } } if (s > (best.s || 0)) best = { c, s, f }; }
  if (best.c < 5) return { x, hum: 0, lines: 0 };
  const B = Math.round(0.4 * SR), nb = Math.floor(x.length / B); let f0 = best.f;
  const demod = (f) => { const re = new Float64Array(nb), im = new Float64Array(nb), w = (2 * Math.PI * f) / SR, cr = Math.cos(w), ci = -Math.sin(w); for (let b = 0; b < nb; b++) { const s = b * B; let r = Math.cos(w * s), i = -Math.sin(w * s), a = 0, c = 0; for (let j = 0; j < B; j++) { const v = x[s + j] * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / B)); a += v * r; c += v * i; const t = r * cr - i * ci; i = r * ci + i * cr; r = t; } re[b] = (4 * a) / B; im[b] = (4 * c) / B; } return [re, im]; };
  // refine the frequency: the right one is where every harmonic holds its phase from start to end
  const C = []; for (let h = 1; h <= 20 && h * f0 < 2000; h++) { const [re, im] = demod(f0 * h), mag = Array.from(re, (v, i) => Math.hypot(v, im[i])), md = percentile(mag, 0.4) + 1e-12; for (let b = 0; b < nb; b++) { const g = Math.min(1, md / (mag[b] + 1e-12)) / md; re[b] *= g; im[b] *= g; } C.push({ h, re, im }); }
  const L = Math.min(nb, 24), coh = ({ h, re, im }, d) => { let s = 0, c = 0; for (let a = 0; a < nb; a += L) { let r = 0, i = 0, e = Math.min(nb, a + L); for (let b = a; b < e; b++) { const p = -2 * Math.PI * d * h * b * 0.4, u = Math.cos(p), v = Math.sin(p); r += re[b] * u - im[b] * v; i += re[b] * v + im[b] * u; } s += Math.hypot(r, i); c += e - a; } return s / c; };
  let bd = 0, bs = -1; for (let d = -0.3; d <= 0.3; d += 0.004) { let s = 0; for (const c of C) s += coh(c, d) ** 2; if (s > bs) { bs = s; bd = d; } } f0 += bd;
  const good = C.filter((c) => coh(c, bd) > 0.55).map((c) => c.h); if (good.length < 6) return { x, hum: 0, lines: 0 };
  const H = []; for (let h = 1; h * f0 < 2000; h++) if (h <= 20 ? good.includes(h) : line(f0 * h) > 3) H.push(h);
  const y = Float32Array.from(x); let e = 0;
  for (const h of H) {
    const f = f0 * h, [re, im] = demod(f), R = new Float64Array(nb), I = new Float64Array(nb), W = 6; for (let b = 0; b < nb; b++) { const a = [], c = []; for (let q = Math.max(0, b - W); q <= Math.min(nb - 1, b + W); q++) { a.push(re[q]); c.push(im[q]); } R[b] = percentile(a, 0.5); I[b] = percentile(c, 0.5); }
    const w = (2 * Math.PI * f) / SR; for (let i = 0; i < x.length; i++) { const p = i / B - 0.5, b = Math.max(0, Math.min(nb - 2, Math.floor(p))), u = Math.max(0, Math.min(1, p - b)), v = (R[b] + (R[b + 1] - R[b]) * u) * Math.cos(w * i) - (I[b] + (I[b + 1] - I[b]) * u) * Math.sin(w * i); y[i] -= v; e += v * v; }
  }
  return { x: y, hum: Math.round(f0 * 100) / 100, lines: H.length, level: 10 * Math.log10(e / x.length + 1e-12) };
}
