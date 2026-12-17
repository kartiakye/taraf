import fs from 'node:fs'; import { execFileSync } from 'node:child_process'; import * as ort from 'onnxruntime-web/wasm'; import { decodeWav } from '../js/engine/wav.js';
export const modelBytes = (n) => { const f = new URL('../models/' + n, import.meta.url); if (fs.existsSync(f)) return fs.readFileSync(f); const p = []; for (let i = 0; fs.existsSync(new URL(`../models/${n}.${i}.txt`, import.meta.url)); i++) p.push(fs.readFileSync(new URL(`../models/${n}.${i}.txt`, import.meta.url))); return Buffer.concat(p); };
ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
const here = (p) => new URL('../' + p, import.meta.url);
export function readAudio(f) { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ar', '44100', '-c:a', 'pcm_f32le', '-f', 'wav', '-'], { maxBuffer: 2 ** 31 - 1 }); return decodeWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)).channels; }
export async function noteRunner() { const s = await ort.InferenceSession.create(modelBytes('notes.onnx')); const I = s.inputNames[0];
  return async (w) => { const r = await s.run({ [I]: new ort.Tensor('float32', w, [1, 43844, 1]) }); return { contour: r['StatefulPartitionedCall:0'].data, note: r['StatefulPartitionedCall:1'].data, onset: r['StatefulPartitionedCall:2'].data }; }; }
export async function netRunner() { const s = await ort.InferenceSession.create(modelBytes('denoise.onnx')); let q = Promise.resolve(); return (b) => (q = q.then(async () => (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', b, [1, 345, 1025, 2]) }))[s.outputNames[0]].data)); }
export async function guitarRunner() { const s = await ort.InferenceSession.create(modelBytes('guitar-notes.onnx')); let q = Promise.resolve(); return (b) => (q = q.then(async () => (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', b, [1, 2, 689, 288]) }))[s.outputNames[0]].data)); }
export { ort, here };
