// Gentle static removal. Only takes out what is there all the time (hiss, buzz, fan, electrical static),
// measured from the quietest moments, and never by more than `depth` dB, so the room, the string noise
// and the guitar's own timbre are left as they were.
import { STFT, lin, percentile } from './dsp.js';
export function destatic(x, { depth = 16, over = 1.3 } = {}) {
  const st = new STFT(2048, 512), B = 1025, rows = []; st.forward(x, (t, re, im) => { const p = new Float32Array(B); for (let k = 0; k < B; k++) p[k] = re[k] * re[k] + im[k] * im[k]; rows.push(p); });
  if (rows.length < 20) return { x: Float32Array.from(x), reduced: 0 };
  const N = new Float32Array(B), col = new Float32Array(rows.length);
  for (let k = 0; k < B; k++) { for (let t = 0; t < rows.length; t++) col[t] = rows[t][k]; N[k] = percentile(col, 0.1) / 0.105; }   // the floor that is always there (a noisy bin dips below its mean: 10th percentile = 0.105 x mean)
  const Ns = N.map((_, k) => { let s = 0, c = 0; for (let j = Math.max(0, k - 3); j <= Math.min(B - 1, k + 3); j++) { s += N[j]; c++; } return s / c; });
  const floor = lin(-depth), prev = new Float32Array(B).fill(1); let e0 = 0, e1 = 0;
  const y = st.process(x, (t, re, im) => {
    const P = rows[t], g = new Float32Array(B);
    for (let k = 0; k < B; k++) { const snr = P[k] / (Ns[k] * over + 1e-20); g[k] = Math.max(floor, Math.min(1, 1 - 1 / Math.max(snr, 1e-6))); }
    for (let k = 0; k < B; k++) { let s = g[k] * 2, c = 2; if (k) { s += g[k - 1]; c++; } if (k < B - 1) { s += g[k + 1]; c++; } let v = s / c; v = Math.max(v, prev[k] * 0.82); prev[k] = v;   // smooth across pitch, slow to close: no warbling
      e0 += P[k]; e1 += P[k] * v * v; re[k] *= v; im[k] *= v; }
  });
  return { x: y, reduced: 10 * Math.log10(e0 / (e1 + 1e-20)) };
}
