// Real FFT built on an in-place radix-2 complex FFT. Plans are cached per size.
const plans = new Map();
export function plan(n) {
  let p = plans.get(n);
  if (p) return p;
  const h = n >> 1, bits = Math.log2(h) | 0;
  const rev = new Uint32Array(h), cos = new Float64Array(h), sin = new Float64Array(h);
  for (let i = 0; i < h; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  p = { n, h, rev, cos, sin, a: new Float64Array(h), b: new Float64Array(h) };
  plans.set(n, p);
  return p;
}
function cfft(p, re, im) {
  const { h, rev, cos, sin } = p;
  for (let i = 0; i < h; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let s = 2; s <= h; s <<= 1) {
    const m = s >> 1, step = (h / s) * 2;
    for (let k = 0; k < h; k += s) {
      for (let j = 0, w = 0; j < m; j++, w += step) {
        const c = cos[w], d = -sin[w], u = k + j, v = u + m;
        const xr = re[v] * c - im[v] * d, xi = re[v] * d + im[v] * c;
        re[v] = re[u] - xr; im[v] = im[u] - xi; re[u] += xr; im[u] += xi;
      }
    }
  }
}
/** x: length-n real -> re, im: length n/2+1 */
export function rfft(x, re, im) {
  const p = plan(x.length), { h, a, b, cos, sin } = p;
  for (let i = 0; i < h; i++) { a[i] = x[2 * i]; b[i] = x[2 * i + 1]; }
  cfft(p, a, b);
  re[0] = a[0] + b[0]; im[0] = 0; re[h] = a[0] - b[0]; im[h] = 0;
  for (let k = 1; k < h; k++) {
    const j = h - k, er = (a[k] + a[j]) / 2, ei = (b[k] - b[j]) / 2, or = (b[k] + b[j]) / 2, oi = (a[j] - a[k]) / 2;
    const c = cos[k], s = -sin[k];
    re[k] = er + or * c - oi * s; im[k] = ei + or * s + oi * c;
  }
}
/** inverse of rfft, writes x (length n) */
export function irfft(re, im, x) {
  const p = plan(x.length), { h, a, b, cos, sin } = p;
  for (let k = 0; k < h; k++) {
    const j = h - k, er = (re[k] + re[j]) / 2, ei = (im[k] - im[j]) / 2, tr = (re[k] - re[j]) / 2, ti = (im[k] + im[j]) / 2;
    const c = cos[k], s = sin[k], or = tr * c - ti * s, oi = tr * s + ti * c;
    a[k] = er - oi; b[k] = -(ei + or);          // conjugate: inverse through forward FFT
  }
  cfft(p, a, b);
  for (let i = 0; i < h; i++) { x[2 * i] = a[i] / h; x[2 * i + 1] = -b[i] / h; }
}
export function hann(n) { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); return w; }
export function convolve(x, h, outLen = x.length) {      // overlap-add
  let n = 1024; while (n < h.length * 2) n <<= 1;
  const L = n - h.length + 1, H = n / 2 + 1, hr = new Float64Array(H), hi = new Float64Array(H), r = new Float64Array(H), m = new Float64Array(H);
  const b = new Float64Array(n), out = new Float32Array(outLen);
  b.set(h); rfft(b, hr, hi);
  for (let p = 0; p < x.length && p < outLen; p += L) {
    b.fill(0); b.set(x.subarray(p, Math.min(x.length, p + L))); rfft(b, r, m);
    for (let k = 0; k < H; k++) { const a = r[k] * hr[k] - m[k] * hi[k]; m[k] = r[k] * hi[k] + m[k] * hr[k]; r[k] = a; }
    irfft(r, m, b);
    for (let i = 0, e = Math.min(n, outLen - p); i < e; i++) out[p + i] += b[i];
  }
  return out;
}
