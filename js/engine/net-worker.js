// One denoiser instance. Several of these run side by side so long takes finish quickly.
import * as ort from '../../vendor/ort.wasm.min.mjs';
ort.env.wasm.numThreads = 1; // The 15 MB runtime is fetched from a CDN when it is not shipped beside the page (GitHub's web uploader cannot take it).
const localWasm = new URL('../../vendor/ort-wasm-simd-threaded.wasm', import.meta.url).href;
const wasmReady = fetch(localWasm, { method: 'HEAD' }).then((r) => r.ok, () => false).then((ok) => { ort.env.wasm.wasmPaths = { mjs: new URL('../../vendor/ort-wasm-simd-threaded.mjs', import.meta.url).href, wasm: ok ? localWasm : 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm' }; }); ort.env.logLevel = 'error';
const S = new Map();
// Normally a plain .onnx file. Some hosts refuse that type, so a script module holding the same bytes is the fallback.
async function bytes(model) { await wasmReady; const r = await fetch(new URL('../../models/' + model, import.meta.url)).catch(() => null); if (r?.ok) return new Uint8Array(await r.arrayBuffer());
  const parts = []; for (let i = 0; ; i++) { const q = await fetch(new URL(`../../models/${model}.${i}.txt`, import.meta.url)).catch(() => null); if (!q?.ok) break; parts.push(new Uint8Array(await q.arrayBuffer())); }
  if (parts.length) { const u = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { u.set(p, o); o += p.length; } return u; } const b = atob((await import(`../../models/${model}.js`)).default), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
self.onmessage = async ({ data: { id, model, x, dims } }) => {
  try {
    if (!S.has(model)) S.set(model, bytes(model).then((b) => ort.InferenceSession.create(b, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })));
    const n = await S.get(model); if (!x) return self.postMessage({ id });
    const r = await n.run({ [n.inputNames[0]]: new ort.Tensor('float32', x, dims) }), out = {}; const tr = [];
    for (const k of n.outputNames) { const d = Float32Array.from(r[k].data); out[k] = d; tr.push(d.buffer); r[k].dispose?.(); } self.postMessage({ id, out }, tr);
  } catch (e) { S.delete(model); self.postMessage({ id, error: String(e?.message || e) }); }
};
