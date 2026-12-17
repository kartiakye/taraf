// Neural guitar denoiser: predicts a complex mask per STFT bin, run on overlapping chunks and cross-faded.
import { STFT, rms, db, percentile } from './dsp.js';
export const CHUNK = 345, HOP = 285, BINS = 1025;                     // frames: 4 s windows, 0.7 s overlap
/** runNet(Float32Array [CHUNK*BINS*2]) -> Float32Array same shape (complex mask) */
export async function denoise(x, runNet, { amount = 1, progress = () => {} } = {}) {
  if (!runNet || amount <= 0) return { x: Float32Array.from(x), removed: 0, hits: 0 };
  const st = new STFT(2048, 512), T = st.frames(x.length), X = new Float32Array(T * BINS * 2), B = 4096, e = []; for (let i = 0; i + B <= x.length; i += B) e.push(rms(x.subarray(i, i + B)));
  const hi = percentile(e.length ? e : [rms(x)], 0.95), act = e.filter((v) => v > hi * 0.05), g = Math.sqrt(act.reduce((a, v) => a + v * v, 0) / Math.max(1, act.length)) + 1e-5, k = 1 / (g * 16);
  st.forward(x, (t, re, im) => { let o = t * BINS * 2; for (let b = 0; b < BINS; b++) { X[o++] = re[b] * k; X[o++] = im[b] * k; } });
  const M = new Float32Array(X.length), W = new Float32Array(T), starts = []; for (let s = 0; s < T; s += HOP) { starts.push(s); if (s + CHUNK >= T) break; }
  let done = 0; const work = async (s) => {
    const b = new Float32Array(CHUNK * BINS * 2); b.set(X.subarray(s * BINS * 2, Math.min(T, s + CHUNK) * BINS * 2)); const m = await runNet(b);
    for (let f = 0; f < CHUNK && s + f < T; f++) { const ov = CHUNK - HOP, w = Math.min(s === 0 ? 1 : (f + 1) / ov, s + CHUNK >= T ? 1 : (CHUNK - f) / ov, 1); W[s + f] += w; const o = (s + f) * BINS * 2, p = f * BINS * 2; for (let i = 0; i < BINS * 2; i++) M[o + i] += m[p + i] * w; }
    progress(++done / starts.length);
  };
  await Promise.all(starts.map(work));
  const y = st.process(x, (t, re, im) => { const o = t * BINS * 2, w = 1 / W[t]; for (let b = 0; b < BINS; b++) { const mr = M[o + 2 * b] * w * amount + (1 - amount), mi = M[o + 2 * b + 1] * w * amount, r = re[b] * mr - im[b] * mi; im[b] = re[b] * mi + im[b] * mr; re[b] = r; } });
  // what came out: overall reduction, and how many separate bumps
  const fr = [], share = []; for (let i = 0; i + 1024 <= x.length; i += 1024) { let a = 0, r = 0; for (let j = i; j < i + 1024; j++) { a += x[j] * x[j]; r += (x[j] - y[j]) ** 2; } fr.push(Math.sqrt(r / 1024)); share.push(r / (a + 1e-12)); }
  const md = percentile(fr, 0.5) + 1e-6; let hits = 0, gap = 9; fr.forEach((v, i) => { if (v > md * 5 && v > 0.12 * g && share[i] > 0.3 && gap > 5) { hits++; gap = 0; } else if (v < md * 3) gap++; });
  return { x: y, removed: db(rms(fr)) - db(rms(x)), hits };
}
