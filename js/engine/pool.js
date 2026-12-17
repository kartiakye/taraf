/** tiny pool of model workers with a shared queue */
export class Pool {
  constructor(size) { this.q = []; this.free = []; this.size = size; this.all = 0; this.wait = new Map(); this.id = 0; }
  spawn() {
    const w = new Worker(new URL('./net-worker.js', import.meta.url), { type: 'module' }); this.all++;
    w.onmessage = ({ data }) => { const p = this.wait.get(data.id); this.wait.delete(data.id); this.free.push(w); data.error ? p.no(new Error(data.error)) : p.ok(data.out); this.pump(); };
    w.onerror = (e) => { for (const [k, p] of this.wait) if (p.w === w) { this.wait.delete(k); p.no(new Error(e.message || 'A processing worker failed to start.')); } this.all--; };
    return w;
  }
  run(model, x, dims) { return new Promise((ok, no) => { this.q.push({ model, x, dims, ok, no }); this.pump(); }); }
  pump() { while (this.q.length) { const w = this.free.pop() || (this.all < this.size ? this.spawn() : null); if (!w) return; const j = this.q.shift(), id = ++this.id; this.wait.set(id, { ...j, w }); w.postMessage({ id, model: j.model, x: j.x, dims: j.dims }, j.x ? [j.x.buffer] : []); } }
}
