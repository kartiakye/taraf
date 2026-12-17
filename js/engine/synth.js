// Offline sampler. Two players: one for struck and plucked notes, one that bows or blows connected lines.
import { SR, clamp, lin, biquad, filter, limit, lufs, rng } from './dsp.js';
import { reverb } from './master.js';

/** pcm: [L,R] decoded sprite; meta: samples/<name>.json */
export function makePack(meta, pcm) {
  let m = 0, at = 0; for (let i = 0; i < 9000; i++) { const a = Math.abs(pcm[0][i] || 0); if (a > m) { m = a; at = i; } }      // the marker click reveals the decoder's own delay
  const shift = m > 0.2 ? at - meta.marker : 0; const layers = [...new Set(meta.zones.map((z) => z.layer))].sort();
  return { ...meta, L: pcm[0], R: pcm[1] || pcm[0], byLayer: layers.map((l) => meta.zones.filter((z) => z.layer === l).map((z) => ({ ...z, at: z.at + shift }))) };
}
const near = (Z, m) => { let b = Z[0], d = 1e9; for (const z of Z) { const q = Math.abs(z.root - m); if (q < d) { d = q; b = z; } } return b; };

/* plucked / struck */
export function playNotes(pack, notes, out, { gain = 1, cents = 0, release = 0.25, curve = 1.6, pan = 0, spread = 0, soft = true, attack = 0, layers = null, human = 0.004, seed = 3, vary = 0 } = {}) {
  const R = rng(seed), N = out[0].length;
  for (const n of notes) {
    const m = n.midi + (cents + (vary ? (R() - 0.5) * 2 * vary : 0)) / 100, v = clamp(n.vel * (vary ? 0.92 + R() * 0.16 : 1), 0, 1), Ls = layers === null ? pack.byLayer : [pack.byLayer[layers(n)]], p = v * (Ls.length - 1), a = Math.min(Ls.length - 1, Math.floor(p)), u = p - a;
    const parts = u > 0.02 && a + 1 < Ls.length ? [[Ls[a], Math.sqrt(1 - u)], [Ls[a + 1], Math.sqrt(u)]] : [[Ls[a], 1]];
    const s0 = Math.max(0, Math.round((n.start + (R() - 0.5) * human) * SR)), stop = Math.round((n.end - n.start) * SR), g0 = gain * (0.12 + 0.88 * v ** curve), rel = Math.exp(-1 / (release * 0.35 * SR)), at = Math.max(1, attack * SR);
    const pos = clamp(pan + ((m - 62) / 40) * spread, -0.9, 0.9), gl = Math.cos(((pos + 1) * Math.PI) / 4) * 1.414, gr = Math.sin(((pos + 1) * Math.PI) / 4) * 1.414;
    const fc = soft ? clamp(900 * 2 ** (v * 4.6 + (m - 60) / 24), 1200, 20000) : 20000, k = 1 - Math.exp((-2 * Math.PI * fc) / SR);
    for (const [Z, w] of parts) {
      const z = near(Z, m), rate = 2 ** ((m - z.root) / 12), end = z.at + z.len - 3, L = pack.L, Q = pack.R; let x = z.at, g = g0 * w, l1 = 0, r1 = 0;
      for (let i = s0, t = 0; i < N; i++, t++) {
        if (x >= end) { if (z.loop) x -= z.loop[1] - z.loop[0]; else break; } else if (z.loop && x >= z.at + z.loop[1]) x -= z.loop[1] - z.loop[0];
        const j = x | 0, f = x - j, e = t < at ? t / at : 1;
        const c0 = L[j - 1], c1 = L[j], c2 = L[j + 1], c3 = L[j + 2], d0 = Q[j - 1], d1 = Q[j], d2 = Q[j + 1], d3 = Q[j + 2];
        let a1 = c1 + 0.5 * f * (c2 - c0 + f * (2 * c0 - 5 * c1 + 4 * c2 - c3 + f * (3 * (c1 - c2) + c3 - c0))), b1 = d1 + 0.5 * f * (d2 - d0 + f * (2 * d0 - 5 * d1 + 4 * d2 - d3 + f * (3 * (d1 - d2) + d3 - d0)));
        l1 += k * (a1 - l1); r1 += k * (b1 - r1); if (t > stop) { g *= rel; if (g < 2e-5) break; }
        out[0][i] += l1 * g * gl * e; out[1][i] += r1 * g * gr * e; x += rate;
      }
    }
  }
}

/* bowed / blown line. One continuous pitch curve drives everything, so slides and vibrato are real pitch movement. */
export function playLine(pack, notes, out, { gain = 1, cents = 0, glide = 0.045, xfade = 0.07, attack = 0.05, release = 0.14, follow = 0.5, vib = 0, vibRate = 5.4, pan = 0, swell = 0.22, skip = 0.28, curve = 1, lo = 0 } = {}) {
  if (!notes.length) return; const N = out[0].length, H = 64, K = Math.ceil(N / H) + 2, P = new Float32Array(K).fill(NaN), gl = Math.cos(((pan + 1) * Math.PI) / 4) * 1.414, gr = Math.sin(((pan + 1) * Math.PI) / 4) * 1.414;
  const kt = (s) => clamp(Math.round((s * SR) / H), 0, K - 1), join = notes.map((n, i) => i > 0 && n.start - notes[i - 1].end < 0.06 && n.start > notes[i - 1].start);
  notes.forEach((n, i) => {
    const a = kt(n.start), b = kt(n.end + release + xfade), g = Math.max(1, kt(n.glide || glide)), p = notes[i - 1], R = vibRate * (1 + 0.05 * Math.sin(i * 2.4));
    for (let k = a; k <= b; k++) {
      const t = (k - a) * H / SR; let m = n.midi;
      if (n.bend && follow) { const f = (t / (n.f1 - n.f0 || 1)) * 86.13, j = Math.min(n.bend.length - 1, Math.round(t * 86.13)); if (j >= 0) m += clamp(n.bend[j], -2, 2) * follow * Math.min(1, t / 0.08); }
      if (n.kan && t < 0.13) m = n.kan + (m - n.kan) * smooth(clamp((t - 0.045) / 0.075, 0, 1));
      if (n.andolan && t > 0.45) m += 0.16 * Math.sin(2 * Math.PI * 1.7 * (t - 0.45)) * Math.min(1, (t - 0.45) / 0.5);
      if (vib) m += vib * Math.sin(2 * Math.PI * R * t) * clamp((t - 0.22) / 0.4, 0, 1);
      if (join[i] && k - a < g) { const from = p.midi; m = from + (m - from) * smooth((k - a + 1) / g); }
      P[k] = m + cents / 100;
    }
  });
  for (let k = 1; k < K; k++) if (Number.isNaN(P[k])) P[k] = P[k - 1]; for (let k = K - 2; k >= 0; k--) if (Number.isNaN(P[k])) P[k] = P[k + 1];
  const Z = pack.byLayer[0], L = pack.L, Q = pack.R;
  notes.forEach((n, i) => {
    const leg = join[i], nextLeg = join[i + 1], z = near(Z, n.midi + cents / 100), s0 = Math.max(0, Math.round((n.start - (leg ? xfade * 0.3 : 0)) * SR)), e0 = Math.round((n.end + (nextLeg ? xfade * 0.3 : 0)) * SR), at = (leg ? xfade : attack * (1.6 - n.vel)) * SR, rl = (nextLeg ? xfade : release) * SR;
    const len = e0 - s0, lv = gain * (lo + (1 - lo) * (0.18 + 0.82 * n.vel ** curve)), nv = notes[i + 1] && nextLeg ? gain * (lo + (1 - lo) * (0.18 + 0.82 * notes[i + 1].vel ** curve)) : lv; let x = z.at + (leg ? Math.min(skip * SR, z.loop ? z.loop[0] * 0.6 : 0) : 0);
    for (let o = s0, t = 0; o < N && t < len + rl; o++, t++) {
      if (z.loop && x >= z.at + z.loop[1]) x -= z.loop[1] - z.loop[0]; if (x >= z.at + z.len - 3) break;
      const q = o / H, kk = q | 0, m = P[kk] + (P[kk + 1] - P[kk]) * (q - kk), j = x | 0, f = x - j;
      let e = t < at ? Math.sin((t / at) * 1.5708) : 1; if (t > len) e *= Math.cos(((t - len) / rl) * 1.5708); const u = t / Math.max(1, len), body = 1 + swell * Math.sin(Math.PI * Math.min(1, u)) - swell * 0.4;
      const g = (lv + (nv - lv) * u * u * 0.6) * e * body;
      const c0 = L[j - 1] || 0, c1 = L[j], c2 = L[j + 1], c3 = L[j + 2], d0 = Q[j - 1] || 0, d1 = Q[j], d2 = Q[j + 1], d3 = Q[j + 2];
      out[0][o] += (c1 + 0.5 * f * (c2 - c0 + f * (2 * c0 - 5 * c1 + 4 * c2 - c3 + f * (3 * (c1 - c2) + c3 - c0)))) * g * gl; out[1][o] += (d1 + 0.5 * f * (d2 - d0 + f * (2 * d0 - 5 * d1 + 4 * d2 - d3 + f * (3 * (d1 - d2) + d3 - d0)))) * g * gr;
      x += 2 ** ((m - z.root) / 12);
    }
  });
}
const smooth = (u) => u * u * (3 - 2 * u);

/** fifteen steel taraf strings under the main string, tuned to the song's own scale, ringing in sympathy */
export function taraf(x, key, cents, { t60 = 3.2, jawari = 0.35 } = {}) {
  const n = x.length, L = new Float32Array(n), R = new Float32Array(n), drive = filter(filter(x, biquad('hp', 220)), biquad('lp', 6500)); let m = 48 + key.root; while (m > 57) m -= 12; const S = [];
  for (let k = m; S.length < 15; k++) if (key.scale.includes(k % 12)) S.push(k);
  S.forEach((k, i) => {
    const f = 440 * 2 ** ((k - 69 + cents / 100 + Math.sin(i * 7.3) * 0.015) / 12), D = SR / f - 0.5, d = Math.floor(D), fr = D - d, b = new Float32Array(d + 2), g = 10 ** (-3 / (t60 * f) ) ; let p = 0, lp = 0, z = 0, dc = 0; const pl = 0.5 + 0.42 * Math.sin(i * 1.9), gl = Math.sqrt(1 - pl), gr = Math.sqrt(pl), lv = 0.045 / Math.sqrt(1 + i * 0.12);
    for (let j = 0; j < n; j++) {
      const q = p + 1 >= b.length ? 0 : p + 1, v = b[p] * fr + b[q] * (1 - fr); lp = v * 0.5 + z * 0.5; z = v;
      let y = lp * g; if (y > 0) y -= jawari * 0.22 * y * y / (0.25 + Math.abs(y));                    // the flat jawari bridge grazes the string on one side: buzz
      dc = dc * 0.999 + y * 0.001; b[p] = drive[j] * 0.055 + y - dc; p = q; const o = v * lv; L[j] += o * gl; R[j] += o * gr;
    }
  });
  return [L, R];
}

export const INSTRUMENTS = {
  guitar:  { label: 'Studio guitar', packs: ['guitar'], note: 'Your performance, replayed on a close-miked acoustic' },
  piano:   { label: 'Piano',   packs: ['piano'], note: 'Concert grand with pedal' },
  strings: { label: 'Strings', packs: ['violins', 'violas', 'celli'], note: 'Violins, violas and cellos, voice-led from your chords' },
  flute:   { label: 'Flute',   packs: ['flute'], note: 'Takes the melody, breathes between phrases' },
  esraj:   { label: 'Esraj',   packs: ['erhu'], note: 'Bowed melody with slides, 15 sympathetic strings' },
  cello:   { label: 'Cello',   packs: ['cello'], note: 'Solo cello on the melody, an octave down' },
  harp:    { label: 'Harp',    packs: ['harp'], note: 'Every note you picked, left to ring' },
  pizz:    { label: 'Pizzicato', packs: ['pizz'], note: 'Plucked violins and cellos on your rhythm' },
};
import * as A from './arrange.js';
/** analysis + packs -> finished stereo stem */
export function renderInstrument(name, a, packs, { exact = false, room = 1, target = -18 } = {}) {
  const tail = 3, N = Math.round((a.duration + tail) * SR), c = a.cents || 0; let o = [new Float32Array(N), new Float32Array(N)], rv = { t60: 1.5, wet: 0.2, bright: 5200 }, parts = null;
  if (name === 'piano') { parts = A.piano(a, exact); playNotes(packs.piano, parts, o, { cents: c, release: 0.32, curve: 1.5, soft: false, gain: 1 }); o = o.map((x) => filter(x, biquad('hs', 2600, 5))); rv = { t60: 1.4, wet: 0.13, bright: 5000 }; }
  if (name === 'guitar') { parts = A.guitar(a); playNotes(packs.guitar, parts, o, { cents: c, release: 0.28, curve: 1.35, spread: 0.3, gain: 1, soft: false, vary: 4, human: 0.006 }); o = o.map((x) => [['hp', 70], ['peak', 110, 2.5, 1.1], ['peak', 230, -2, 1], ['peak', 3200, 1.5, 0.8], ['hs', 9000, 2]].reduce((y, [t, f, g = 0, q = 0.707]) => filter(y, biquad(t, f, g, q)), x)); rv = { t60: 1.1, wet: 0.17, bright: 6500 }; }
  if (name === 'harp') { parts = A.harp(a); playNotes(packs.harp, parts, o, { cents: c, release: 0.9, curve: 1.4 }); rv = { t60: 2, wet: 0.2, bright: 6500 }; }
  if (name === 'pizz') { parts = A.pizz(a); playNotes(packs.pizz, parts, o, { cents: c, release: 0.4, curve: 1.3, layers: (n) => (n.midi >= 57 ? 0 : 1) }); rv = { t60: 1.6, wet: 0.24, bright: 5200 }; }
  if (name === 'flute') { parts = A.flute(a); playLine(packs.flute, parts, o, { cents: c, glide: 0.035, xfade: 0.05, attack: 0.06, release: 0.13, follow: 0.25, pan: 0.12, curve: 0.8, lo: 0.4, vib: 0.13, vibRate: 5.3, swell: 0.18 }); breath(o, parts, 0.03); rv = { t60: 2.1, wet: 0.24, bright: 6000 }; }
  if (name === 'cello') { parts = A.cello(a); playLine(packs.cello, parts, o, { cents: c, glide: 0.07, xfade: 0.08, attack: 0.07, release: 0.2, follow: 0.5, pan: 0.1, vib: 0.06, lo: 0.3 }); rv = { t60: 1.8, wet: 0.22, bright: 4600 }; }
  if (name === 'strings') {
    const s = A.strings(a, exact), pk = { violins: packs.violins, violas: packs.violas, celli: packs.celli }, pad = { cents: c, glide: 0.06, xfade: 0.16, attack: 0.16, release: 0.4, follow: 0, swell: 0.25, lo: 0.25, skip: 0.6 };
    if (exact) { parts = s.poly; for (const [p, lo, hi, pan] of [['celli', 0, 54, 0.3], ['violas', 55, 63, 0.05], ['violins', 64, 127, -0.3]]) playNotes(pk[p], s.poly.filter((n) => n.midi >= lo && n.midi <= hi), o, { cents: c, attack: 0.06, release: 0.5, pan, curve: 1.1, soft: false }); }
    else { playLine(pk.violins, s.melody, o, { ...pad, xfade: 0.09, attack: 0.08, release: 0.25, pan: -0.35, gain: 0.95, follow: 0.3, lo: 0.3 }); playLine(pk.violins, s.upper, o, { ...pad, pan: -0.15, gain: 0.5 }); playLine(pk.violas, s.middle, o, { ...pad, pan: 0.1, gain: 0.62 }); playLine(pk.violas, s.lower, o, { ...pad, pan: 0.25, gain: 0.55 }); playLine(pk.celli, s.bass, o, { ...pad, pan: 0.38, gain: 0.85 }); parts = [...s.melody, ...s.upper, ...s.middle, ...s.lower, ...s.bass]; }
    rv = { t60: 2.2, wet: 0.26, bright: 4800 };
  }
  if (name === 'esraj') {
    parts = A.esraj(a); const d = [new Float32Array(N), new Float32Array(N)]; playLine(packs.erhu, parts, d, { cents: c, glide: 0.09, xfade: 0.06, attack: 0.07, release: 0.17, follow: 0.85, vib: 0.07, vibRate: 5, skip: 0.45, curve: 0.8, lo: 0.35 });
    // goat-skin soundboard and hollow body: strong low-mid bark, nasal peak, dark top
    const body = (x) => [['hp', 150], ['peak', 330, 4.5, 1.6], ['peak', 620, -2.5, 1.4], ['peak', 1150, 5, 1.8], ['peak', 2350, 4, 2], ['peak', 3600, -4, 1.5], ['hs', 5200, -7]].reduce((y, [t, f, g = 0, q = 0.707]) => filter(y, biquad(t, f, g, q)), x);
    const L = body(d[0]), R = body(d[1]), mono = new Float32Array(N); for (let i = 0; i < N; i++) mono[i] = (L[i] + R[i]) * 0.5; const T = taraf(mono, a.key, c); const k = balance(mono, T, -13);
    for (let i = 0; i < N; i++) { o[0][i] = mono[i] * 0.75 + L[i] * 0.25 + T[0][i] * k; o[1][i] = mono[i] * 0.75 + R[i] * 0.25 + T[1][i] * k; } rv = { t60: 1.9, wet: 0.2, bright: 4400 };
  }
  if (room) o = reverb(o, { ...rv, wet: rv.wet * room, seed: 11 });
  const l = lufs(o); if (l > -69) { const g = lin(clamp(target - l, -30, 40)); for (const x of o) for (let i = 0; i < x.length; i++) x[i] *= g; limit(o, -1.5); }
  return { audio: o, notes: parts };
}
/** air: a soft breathy layer that follows the flute's own loudness, and a short chiff on each tongued note */
function breath(o, notes, level) {
  const N = o[0].length, R = rng(9), bp = biquad('bp', 3200, 0, 0.6), hp = biquad('hp', 1800), n = new Float32Array(N); for (let i = 0; i < N; i++) n[i] = R() * 2 - 1; let b = filter(filter(n, bp), hp);
  let e = 0, pk = 1e-6; const env = new Float32Array(N), a = Math.exp(-1 / (0.02 * SR)); for (let i = 0; i < N; i++) { const v = Math.abs(o[0][i]) + Math.abs(o[1][i]); e = v > e ? v : e * a + v * (1 - a); env[i] = e; if (e > pk) pk = e; }
  const ch = new Float32Array(N); notes.forEach((q, i) => { const p = notes[i - 1]; if (p && q.start - p.end < 0.06) return; const s = Math.round(q.start * SR), L = Math.round(0.045 * SR); for (let j = 0; j < L && s + j < N; j++) ch[s + j] += (1 - j / L) ** 2 * q.vel; });
  const v = new Float32Array(N); let tv = 0, bv = 0; for (let i = 0; i < N; i++) { v[i] = b[i] * (env[i] + ch[i] * pk * 0.6); bv += v[i] * v[i]; tv += o[0][i] * o[0][i]; }
  const k = Math.sqrt(tv / (bv + 1e-12)) * level; for (let i = 0; i < N; i++) { o[0][i] += v[i] * k; o[1][i] += v[i] * k * 0.9; }   // level: breath relative to tone, as amplitude
}
function balance(dry, w, dbRel) { let a = 1e-9, b = 1e-9; for (let i = 0; i < dry.length; i++) { a += dry[i] * dry[i]; b += (w[0][i] * w[0][i] + w[1][i] * w[1][i]) / 2; } return Math.sqrt(a / b) * lin(dbRel); }
