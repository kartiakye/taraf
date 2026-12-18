#!/usr/bin/env node
// Command line version. Same engine as the website.
//   node tools/taraf.js take.m4a --out finished --look warm --with piano,esraj --midi
import fs from 'node:fs'; import path from 'node:path'; import { parseArgs } from 'node:util'; import { readAudio, noteRunner, netRunner, guitarRunner } from './lib.js';
import { cleanStage, masterStage, analyseStage } from '../js/engine/pipeline.js'; import { LOOKS } from '../js/engine/master.js'; import { INSTRUMENTS, makePack, renderInstrument } from '../js/engine/synth.js'; import { encodeWav } from '../js/engine/wav.js'; import { encodeMidi, PROGRAM } from '../js/engine/midi.js';
const { values: o, positionals: [file] } = parseArgs({ allowPositionals: true, options: { out: { type: 'string', default: 'finished' }, look: { type: 'string', default: 'raw' }, deep: { type: 'string', default: '0' }, with: { type: 'string', default: '' }, midi: { type: 'boolean' }, exact: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
if (!file || o.help) { console.log(`Usage: node tools/taraf.js <recording> [--out folder] [--look ${Object.keys(LOOKS).join('|')}]\n       [--with ${Object.keys(INSTRUMENTS).join(',')} | all] [--exact] [--midi]\nNeeds ffmpeg to read audio files.`); process.exit(file ? 0 : 1); }
if (!LOOKS[o.look]) { console.error(`Unknown look "${o.look}". Choose one of: ${Object.keys(LOOKS).join(', ')}`); process.exit(1); }
const want = o.with === 'all' ? Object.keys(INSTRUMENTS) : o.with.split(',').filter(Boolean), bad = want.filter((w) => !INSTRUMENTS[w]); if (bad.length) { console.error(`Unknown instrument: ${bad.join(', ')}`); process.exit(1); }
fs.mkdirSync(o.out, { recursive: true }); const base = path.join(o.out, path.basename(file).replace(/\.[^.]+$/, '')), put = (n, a) => { fs.writeFileSync(`${base} - ${n}.wav`, Buffer.from(encodeWav(a))); console.log(`wrote ${base} - ${n}.wav`); };
const { dry, report: r } = await cleanStage(readAudio(file), { runNet: await netRunner() }); console.log(`${r.hum ? `hum at ${r.hum} Hz removed, ` : ""}${r.seconds.toFixed(1)} s, noise floor ${r.before.floor.toFixed(0)} -> ${r.after.floor.toFixed(0)} dB, ${r.clipped} clipped samples rebuilt, ${r.clicks} clicks and ${r.hits} bumps removed`);
const { destatic } = await import('../js/engine/destatic.js'); const { repaired } = await cleanStage(readAudio(file), {}); const g = destatic(repaired).x, k = +o.deep; put('guitar', masterStage(k > 0 ? g.map((v, i) => v * (1 - k) + dry[i] * k) : g, o.look).audio);
if (want.length || o.midi) {
  const a = await analyseStage(dry, { runNotes: await noteRunner(), runGuitar: await guitarRunner() }); console.log(`${a.notes.length} notes, ${a.key.name}, ${a.grid.bpm} bpm, ${a.cents} cents, chords: ${a.chords.map((c) => c.name).join(' ')}`);
  const tr = [{ name: 'Guitar (as played)', notes: a.notes, program: PROGRAM.guitar }, { name: 'Melody', notes: a.melody, program: PROGRAM.flute }, { name: 'Bass', notes: a.bass, program: PROGRAM.cello }], at = (p) => new URL(`../samples/${p}`, import.meta.url).pathname;
  for (const k of want) { const P = {}; for (const p of INSTRUMENTS[k].packs) P[p] = makePack(JSON.parse(fs.readFileSync(at(p + '.json'))), readAudio(at(p + '.mp3'))); const s = renderInstrument(k, a, P, { exact: o.exact }); put(k === 'guitar' ? 'studio guitar' : k, s.audio); tr.push({ name: INSTRUMENTS[k].label, notes: s.notes, program: PROGRAM[k] }); }
  if (o.midi) { fs.writeFileSync(`${base}.mid`, encodeMidi(tr, a.grid.bpm)); console.log(`wrote ${base}.mid`); }
}
