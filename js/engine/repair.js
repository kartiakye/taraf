// Sample-level repair: clipped peaks and clicks are treated as *missing* audio and re-drawn with
// autoregressive interpolation (Janssen et al. 1986), so the waveform continues naturally through the gap.
import { SR, peak, clamp } from './dsp.js';

function lpc(x, p) {
  const n = x.length, r = new Float64Array(p + 1);
  for (let k = 0; k <= p; k++) { let s = 0; for (let i = k; i < n; i++) s += x[i] * x[i - k]; r[k] = s; }
  r[0] = r[0] * 1.000001 + 1e-9;
  const a = new Float64Array(p + 1), t = new Float64Array(p + 1); a[0] = 1; let e = r[0];
  for (let i = 1; i <= p; i++) {
    let s = r[i]; for (let j = 1; j < i; j++) s += a[j] * r[i - j];
    const k = -s / e; t.set(a); for (let j = 1; j < i; j++) a[j] = t[j] + k * t[i - j]; a[i] = k; e *= 1 - k * k; if (e <= 0) break;
  }
  return a;
}
/** fill samples listed in idx (sorted, relative to seg) so the AR residual is minimal */
function arFill(seg, idx, p, iters) {
  const M = idx.length, n = seg.length, L = new Float64Array(M * M), y = new Float64Array(M), miss = new Uint8Array(n);
  for (const i of idx) miss[i] = 1;
  for (let it = 0; it < iters; it++) {
    const a = lpc(seg, p), b = new Float64Array(p + 1);
    for (let l = 0; l <= p; l++) { let s = 0; for (let k = 0; k + l <= p; k++) s += a[k] * a[k + l]; b[l] = s; }
    for (let i = 0; i < M; i++) {
      for (let j = 0; j <= i; j++) { const d = idx[i] - idx[j]; L[i * M + j] = d <= p ? b[d] : 0; }
      L[i * M + i] += b[0] * 1e-7;
      let s = 0; for (let d = -p; d <= p; d++) { const q = idx[i] + d; if (q >= 0 && q < n && !miss[q]) s -= b[Math.abs(d)] * seg[q]; } y[i] = s;
    }
    for (let i = 0; i < M; i++) {                                   // banded Cholesky
      let lo = i; while (lo > 0 && idx[i] - idx[lo - 1] <= p) lo--;
      for (let j = lo; j <= i; j++) { let s = L[i * M + j]; for (let k = lo; k < j; k++) s -= L[i * M + k] * L[j * M + k]; if (i === j) { if (s <= 1e-12) return false; L[i * M + i] = Math.sqrt(s); } else L[i * M + j] = s / L[j * M + j]; }
    }
    for (let i = 0; i < M; i++) { let s = y[i]; for (let k = Math.max(0, i - p); k < i; k++) s -= L[i * M + k] * y[k]; y[i] = s / L[i * M + i]; }
    for (let i = M - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < Math.min(M, i + p + 1); k++) s -= L[k * M + i] * y[k]; y[i] = s / L[i * M + i]; }
    for (let i = 0; i < M; i++) seg[idx[i]] = y[i];
  }
  return true;
}

/** Is this recording clipped? Real clipping makes many separate peaks stop at exactly the same height. */
export function findClipping(x) {
  const pk = peak(x); if (pk < 0.02) return null;
  const tryLevel = (sgn) => {
    let mx = 0; for (let i = 0; i < x.length; i++) if (x[i] * sgn > mx) mx = x[i] * sgn;
    let near = 0, below = 0, flat = 0; const W = Math.round(0.003 * SR);
    for (let i = 1; i < x.length - 1; i++) {
      const v = x[i] * sgn; if (v < mx * 0.9 || v < x[i - 1] * sgn || v < x[i + 1] * sgn) continue;
      if (v > mx * 0.994) { near++; let k = i, r = 0; while (k < x.length && x[k] * sgn > mx * 0.985) { k++; r++; } if (r >= 3) flat++; i = Math.max(k, i + W); } else { below++; i += W; }
    }
    return near >= 6 && flat >= 5 && near > below * 0.35 ? mx : null;
  };
  const hi = tryLevel(1), lo = tryLevel(-1);
  return hi || lo ? { hi: hi ?? Infinity, lo: lo ?? Infinity } : null;
}
export function declip(x) {
  const c = findClipping(x); if (!c) return { x, repaired: 0 };
  const out = Float32Array.from(x), n = x.length, bad = new Uint8Array(n); let cnt = 0;
  const th = { hi: c.hi * 0.985, lo: c.lo * 0.985 };
  for (let i = 0; i < n; i++) if (x[i] >= th.hi || -x[i] >= th.lo) { bad[i] = 1; cnt++; }
  const F = 1536, H = 1024;
  for (let s = 0; s < n; s += H) {
    const a = Math.max(0, s - (F - H) / 2), b = Math.min(n, a + F), idx = [];
    for (let i = s; i < Math.min(n, s + H); i++) if (bad[i]) idx.push(i - a);
    if (!idx.length || idx.length > 900) continue;
    const seg = Float64Array.from(out.subarray(a, b)), was = Float64Array.from(seg);
    if (!arFill(seg, idx, 80, 2)) continue;
    for (const i of idx) {                                          // the true peak must lie beyond the clip level, but not absurdly
      const sg = Math.sign(was[i]), lv = Math.abs(was[i]); out[a + i] = sg * clamp(seg[i] * sg, lv, lv * 2.6);
    }
  }
  return { x: out, repaired: cnt };
}

/** Short isolated ticks. A plucked string also starts abruptly, but it keeps ringing; a click is gone within a millisecond or two. */
export function declick(x) {
  const n = x.length, d = new Float32Array(n); for (let i = 2; i < n - 1; i++) d[i] = Math.abs(x[i + 1] - 3 * x[i] + 3 * x[i - 1] - x[i - 2]);
  const B = 64, nb = Math.floor(n / B), mx = new Float32Array(nb), av = new Float32Array(nb);
  for (let b = 0; b < nb; b++) { let m = 0, s = 0; for (let i = b * B; i < (b + 1) * B; i++) { s += d[i]; if (d[i] > m) m = d[i]; } mx[b] = m; av[b] = s / B; }
  const out = Float32Array.from(x); let count = 0;
  for (let b = 8; b < nb - 10; b++) {
    const before = (av[b - 2] + av[b - 3] + av[b - 4] + av[b - 5]) / 4, after = (av[b + 3] + av[b + 4] + av[b + 5] + av[b + 6]) / 4, ref = Math.max(before, after) + 1e-6;
    if (mx[b] < 18 * ref || mx[b] < mx[b - 1] || mx[b] < mx[b + 1] || mx[b] < 0.002) continue;
    let a = -1, z = -1; for (let i = (b - 1) * B; i < (b + 2) * B; i++) if (d[i] > 4 * ref) { if (a < 0) a = i; z = i; }
    if (a < 0 || z - a > 90) continue;
    const s = Math.max(0, a - 700), e = Math.min(n, z + 700), idx = []; for (let i = a - 3; i <= z + 3; i++) idx.push(i - s);
    const seg = Float64Array.from(out.subarray(s, e)); for (const i of idx) seg[i] = 0;
    if (arFill(seg, idx, 32, 2)) { for (const i of idx) out[s + i] = seg[i]; count++; b += 2; }
  }
  return { x: out, count };
}
