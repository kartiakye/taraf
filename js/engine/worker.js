// Runs the engine off the main thread. Keeps the current take in memory so that changing a setting only redoes what it must.
import { cleanStage, masterStage, analyseStage, levels } from './pipeline.js'; import { destatic } from './destatic.js';
import { makePack, renderInstrument, INSTRUMENTS } from './synth.js';
import { CHUNK, BINS } from './denoise.js'; import { Pool } from './pool.js';
const pool = new Pool(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))); const packs = new Map(); let take = null;
const decoders = new Map(); let did = 0;                                  // mp3 decoding lives on the main thread (AudioContext)
const decode = (name) => new Promise((ok, no) => { const id = ++did; decoders.set(id, { ok, no }); self.postMessage({ type: 'decode', id, name }); });
const runNet = (b) => pool.run('denoise.onnx', b, [1, CHUNK, BINS, 2]).then((o) => Object.values(o)[0]);
const runNotes = (b) => pool.run('notes.onnx', b, [1, 43844, 1]).then((o) => ({ contour: o['StatefulPartitionedCall:0'], note: o['StatefulPartitionedCall:1'], onset: o['StatefulPartitionedCall:2'] }));
const runGuitar = (b) => pool.run('guitar-notes.onnx', b, [1, 2, 689, 288]).then((o) => Object.values(o)[0]);
const getPack = (n) => { if (!packs.has(n)) { const p = (async () => { const r = await fetch(new URL(`../../samples/${n}.json`, import.meta.url)); if (!r.ok) throw new Error(`Could not load the ${n} sounds.`); return makePack(await r.json(), await decode(n)); })(); p.catch(() => packs.delete(n)); packs.set(n, p); } return packs.get(n); };
const jobs = {
  async load({ channels }, say) { const r = await cleanStage(channels, { runNet, amount: 1, progress: say }); const g = destatic(r.repaired); take = { full: r.dry, repaired: g.x, analysis: null }; r.report.after = levels(g.x); r.report.static = g.reduced; return { report: r.report }; },
  async master({ look, amount = 1 }) { let d = take.full; if (amount < 1) { d = new Float32Array(d.length); for (let i = 0; i < d.length; i++) d[i] = take.full[i] * amount + take.repaired[i] * (1 - amount); } const r = masterStage(d, look); return [{ audio: r.audio, curve: r.log.curve }, r.audio.map((c) => c.buffer)]; },
  async analyse(_, say) { take.analysis ??= await analyseStage(take.full, { runNotes, runGuitar, progress: (p) => say('notes', p) }); return { analysis: take.analysis }; },
  async render({ name, options }) { const P = {}; await Promise.all(INSTRUMENTS[name].packs.map(async (p) => { P[p] = await getPack(p); })); const r = renderInstrument(name, take.analysis, P, options); return [{ audio: r.audio, notes: r.notes.map(({ start, end, midi, vel }) => ({ start, end, midi, vel })) }, r.audio.map((c) => c.buffer)]; },
};
self.onmessage = async ({ data }) => {
  if (data.type === 'decoded') { const d = decoders.get(data.id); decoders.delete(data.id); data.error ? d.no(new Error(data.error)) : d.ok(data.pcm); return; }
  try { const r = await jobs[data.job](data.args, (stage, p) => self.postMessage({ type: 'progress', id: data.id, stage, p })); const [out, tr] = Array.isArray(r) ? r : [r, []]; self.postMessage({ type: 'done', id: data.id, out }, tr); }
  catch (e) { self.postMessage({ type: 'fail', id: data.id, message: e.message, code: e.code }); }
};
