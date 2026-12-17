// The whole journey, independent of browser or command line.
import { SR, rms, peak, db, percentile, scale } from './dsp.js';
import { declip, declick } from './repair.js'; import { dehum } from './dehum.js';
import { master, LOOKS, setReference, bandwidth } from './master.js';
import { denoise } from './denoise.js';
import { GUITAR_CURVE } from './reference.js';
import * as T from './transcribe.js'; import * as H from './harmony.js'; import * as G from './guitarnotes.js';
setReference(GUITAR_CURVE);

/** many "stereo" phone and laptop recordings are the same signal twice, or one side out of phase */
export function toMono(chs) {
  if (chs.length === 1) return Float32Array.from(chs[0]); const [a, b] = chs; let ab = 0, aa = 1e-12, bb = 1e-12; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  if (aa > 60 * bb) return Float32Array.from(a); if (bb > 60 * aa) return Float32Array.from(b); const s = ab / Math.sqrt(aa * bb) < -0.4 ? -1 : 1, o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = (a[i] + s * b[i]) / 2; return o;
}
export function levels(x) { const B = 2048, e = []; for (let i = 0; i + B <= x.length; i += B) e.push(db(rms(x.subarray(i, i + B)))); if (!e.length) e.push(-90); return { floor: percentile(e, 0.015), loud: percentile(e, 0.9) }; }

/** stage 1: repair + denoise. Returns dry mono and a report of what was wrong. */
export async function cleanStage(chs, { runNet, amount = 1, progress = () => {} } = {}) {
  let x = toMono(chs); const report = { seconds: x.length / SR }; let m = 0; for (const v of x) m += v; m /= x.length || 1; for (let i = 0; i < x.length; i++) x[i] -= m;
  report.before = levels(x); report.peak = peak(x); if (report.peak < 1e-4) { const e = new Error('This recording is silent. Check the microphone is selected and try again.'); e.code = 'silent'; throw e; }
  progress('repair', 0); const c = declip(x); x = c.x; report.clipped = c.repaired; const u = dehum(x); x = u.x; report.hum = u.hum; const k = declick(x); x = k.x; report.clicks = k.count; progress('repair', 1);
  // a direct or studio recording with almost no noise needs only a light touch
  const quiet = []; for (let i = 0; i + 2048 <= x.length; i += 2048) { const v = db(rms(x.subarray(i, i + 2048))); if (v > -125) quiet.push(v); } const range = quiet.length ? percentile(quiet, 0.9) - percentile(quiet, 0.015) : 40, care = range > 62 ? Math.max(0.3, 1 - (range - 62) / 20) : 1; report.light = care < 1;
  const d = await denoise(x, runNet, { amount: amount * care, progress: (p) => progress('denoise', p) }); report.after = levels(d.x); report.removed = d.removed; report.bandwidth = bandwidth(d.x); report.hits = d.hits;
  return { dry: d.x, repaired: x, report };
}
export function masterStage(dry, look) { const log = {}; const out = master(dry, typeof look === 'string' ? LOOKS[look] : look, log); return { audio: out, log }; }

/** stage 2: understand the music */
export async function analyseStage(dry, { runNotes, runGuitar, progress = () => {}, options = {} } = {}) {
  let P = await T.posteriors(dry, runNotes, (p) => progress(runGuitar ? p * 0.5 : p)), raw; if (runGuitar) { P = G.merge(await G.guitarPosteriors(dry, runGuitar, (p) => progress(0.5 + p * 0.5)), P, options.wOn, options.wFr); raw = G.decodeGuitar(P, options); } else raw = T.decode(P, options);
  const notes = T.bends(T.refine(raw, dry, P), P), duration = dry.length / SR;
  if (!notes.length) { const e = new Error('No notes were found in this recording.'); e.code = 'nonotes'; throw e; }
  const grid = H.beats(notes, duration), key = H.key(notes), chords = H.chords(notes, grid, key, duration), melody = H.melody(notes, grid), bass = H.bassline(notes, chords), cents = T.tuning(dry, notes);
  return { notes, grid, key, chords, melody, bass, cents, duration };
}
