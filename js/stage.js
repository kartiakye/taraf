// The stage: a set of strings. Idle they can be plucked; while recording they answer the microphone;
// afterwards each string is one pitch and every note is drawn as that string vibrating.
const TAU = Math.PI * 2, BRASS = [217, 164, 65], still = matchMedia('(prefers-reduced-motion: reduce)');
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
export const COLORS = { guitar0: BRASS, guitar: [240, 196, 112], piano: [242, 236, 217], strings: [236, 146, 163], flute: [140, 205, 226], esraj: [240, 120, 84], cello: [190, 164, 236], harp: [158, 222, 178], pizz: [216, 214, 112] };
export class Stage {
  constructor(canvas, pluck) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.pluckSound = pluck; this.mode = 'idle'; this.n = 15; this.s = Array.from({ length: 15 }, () => ({ a: 0, t: 0, x: 0.4 })); this.tracks = []; this.time = () => 0; this.dirty = true;
    new ResizeObserver(() => this.size()).observe(canvas); this.size(); let last = null;
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const cross = (e, loud) => { if (this.mode !== 'idle') return; const [x, y] = at(e); if (last) for (let i = 0; i < this.n; i++) { const a = this.yAt(i, last[0]), b = this.yAt(i, x); if ((last[1] - a) * (y - b) < 0 && x > this.x0(y)) this.pluck(i, (x - this.x0(y)) / (this.w - this.x0(y)), Math.min(1, 0.35 + Math.abs(y - last[1]) / 60), loud); } last = [x, y]; };
    canvas.addEventListener('pointermove', (e) => cross(e, e.buttons > 0)); canvas.addEventListener('pointerleave', () => (last = null));
    canvas.addEventListener('pointerdown', (e) => { if (this.mode !== 'idle') return; const [x, y] = at(e); last = [x, y]; let b = 0, d = 1e9; for (let i = 0; i < this.n; i++) { const q = Math.abs(this.yAt(i, x) - y); if (q < d) { d = q; b = i; } } if (d < 26 && x > this.x0(y)) this.pluck(b, (x - this.x0(y)) / (this.w - this.x0(y)), 0.8, true); });
    const loop = (t) => { this.draw(t / 1000); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
    document.addEventListener('visibilitychange', () => (this.dirty = true)); still.addEventListener?.('change', () => (this.dirty = true));
  }
  size() { const r = this.c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); this.w = r.width; this.h = r.height; this.c.width = Math.round(r.width * d); this.c.height = Math.round(r.height * d); this.g.setTransform(d, 0, 0, d, 0, 0); this.narrow = innerWidth <= 860; this.dirty = true; }
  // the strings leave a slanted bridge, like the neck of an esraj laid on its side
  band() { return this.narrow ? [this.h - 225, this.h - 26] : [this.h * 0.1, this.h * 0.92]; }
  x0(y) { if (this.narrow) return 18; const [a, b] = this.band(); return this.w * 0.535 - ((y - a) / (b - a)) * this.w * 0.045; }
  yAt(i, x) { const [a, b] = this.band(); return a + ((b - a) * (i + 0.5)) / this.n; }
  pluck(i, x, v, loud) { const s = this.s[i]; s.a = Math.min(1.3, s.a * 0.4 + v); s.t = performance.now() / 1000; s.x = Math.min(0.92, Math.max(0.08, x)); for (const [d, k] of [[5, 0.28], [7, 0.2], [2, 0.1], [4, 0.14]]) for (const q of [i - d, i + d]) if (this.s[q] && this.s[q].a < 0.15) { this.s[q].a = v * k; this.s[q].t = s.t + 0.05; this.s[q].x = 0.5; } this.dirty = true; if (loud) this.pluckSound?.(i, v); }
  greet() { if (still.matches) return; this.s.forEach((_, i) => setTimeout(() => this.mode === 'idle' && this.pluck(i, 0.3 + 0.3 * Math.sin(i), 0.55, false), 350 + i * 75)); }
  setMode(m) { this.mode = m; this.s.forEach((s) => (s.a = 0)); this.dirty = true; }
  setTracks(list) { const all = list.flatMap((t) => t.notes.map((n) => n.midi)); if (all.length) { this.lo = Math.min(...all) - 1.5; this.hi = Math.max(...all) + 1.5; if (this.hi - this.lo < 16) { const m = (this.hi + this.lo) / 2; this.lo = m - 8; this.hi = m + 8; } } this.tracks = list; this.used = [...new Set(all)]; this.dirty = true; }
  string(y, x0, x1, amp, px, t, f, col, lw, al) {
    const g = this.g, L = x1 - x0; g.strokeStyle = rgba(col, al); g.lineWidth = lw; g.beginPath();
    if (amp < 0.25) { g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); return; }
    const N = Math.max(12, Math.min(90, L / 9)), m1 = Math.sin(Math.PI * px), m2 = Math.sin(TAU * px) / 2, m3 = Math.sin(3 * Math.PI * px) / 3;
    const c1 = Math.cos(TAU * f * t) * m1, c2 = Math.cos(TAU * f * 2 * t) * m2, c3 = Math.cos(TAU * f * 3 * t) * m3;
    for (let i = 0; i <= N; i++) { const u = i / N, v = Math.sin(Math.PI * u) * c1 + Math.sin(TAU * u) * c2 + Math.sin(3 * Math.PI * u) * c3; g[i ? 'lineTo' : 'moveTo'](x0 + u * L, y + amp * v); } g.stroke();
    // the blur your eye sees around a moving string
    g.fillStyle = rgba(col, al * 0.13); g.beginPath(); for (let i = 0; i <= N; i++) { const u = i / N; g[i ? 'lineTo' : 'moveTo'](x0 + u * L, y - amp * Math.sin(Math.PI * u)); } for (let i = N; i >= 0; i--) { const u = i / N; g.lineTo(x0 + u * L, y + amp * Math.sin(Math.PI * u)); } g.fill();
  }
  draw(t) {
    const g = this.g, { w, h } = this; if (!w) return; let alive = this.mode !== 'idle' || this.s.some((s) => s.a > 0.004);
    if (this.mode === 'roll') { const p = this.time(); alive = p !== this.lastP; this.lastP = p; } if (!alive && !this.dirty) return; this.dirty = false; g.clearRect(0, 0, w, h);
    this.mode === 'roll' ? this.roll(t) : this.idle(t);
  }
  idle(t) {
    const g = this.g, [a, b] = this.band(); const dt = Math.min(0.05, t - (this.pt || t)); this.pt = t;
    if (this.mode === 'live' && this.levels) { const L = this.levels(); this.s.forEach((s, i) => { const v = L[this.n - 1 - i]; s.a = Math.max(s.a * Math.exp(-dt * 5), v); s.x = 0.35; }); } else this.s.forEach((s, i) => (s.a *= Math.exp(-dt * (0.75 + (this.n - i) * 0.05))));
    this.s.forEach((s, i) => { const y = this.yAt(i), x0 = this.x0(y), gap = (b - a) / this.n; this.string(y, x0, w0(this), still.matches ? 0 : Math.min(gap * 0.95, s.a * gap * 0.9), s.x, t - s.t, 2.1 + (this.n - i) * 0.13, BRASS, 1 + (i / this.n) * 1.5, 0.42 + Math.min(0.58, s.a)); });
    g.strokeStyle = 'rgba(242,236,217,.9)'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(this.x0(a - 6), a - 6); g.lineTo(this.x0(b + 6), b + 6); g.stroke(); g.lineCap = 'butt';
  }
  roll(t) {
    const g = this.g, { w, h } = this, p = this.time(), sec = this.narrow ? 4.5 : 9, ph = w * (this.narrow ? 0.3 : 0.34), k = w / sec, pad = 16, gap = (h - pad * 2) / (this.hi - this.lo), Y = (m) => h - pad - (m - this.lo) * gap;
    g.lineWidth = 1; for (const m of this.used || []) { g.strokeStyle = rgba(BRASS, 0.16); g.beginPath(); g.moveTo(0, Y(m)); g.lineTo(w, Y(m)); g.stroke(); }
    if (!this.tracks.length) { for (let i = 0; i < 15; i++) { const y = (h * (i + 0.5)) / 15; this.string(y, -20, w + 20, 0, 0.5, 0, 1, BRASS, 1, 0.3); } }
    for (const tr of this.tracks) { const col = tr.color, dim = tr.dim ? 0.45 : 1;
      for (const n of tr.notes) { const x0 = ph + (n.start - p) * k, x1 = ph + (n.end - p) * k; if (x1 < -10 || x0 > w + 10) continue; const y = Y(n.midi), on = p >= n.start && p < n.end + 0.15, lw = 1.6 + n.vel * 2.4;
        if (on && !still.matches) { const age = p - n.start, amp = Math.min(30, gap * 2.2) * (0.35 + n.vel * 0.65) * Math.exp(-age * 1.3) * Math.min(1, (n.end + 0.15 - p) / 0.15); this.string(y, x0, Math.max(x1, ph + 4), amp, 0.3, age, 4 + (n.midi - 36) * 0.07, col, lw, dim); }
        else { g.strokeStyle = rgba(col, (p >= n.end ? 0.3 : 0.62) * dim); g.lineWidth = on ? lw + 1.5 : lw; g.beginPath(); g.moveTo(x0, y); g.lineTo(Math.max(x1 - 2, x0 + 2), y); g.stroke(); } } }
    g.strokeStyle = 'rgba(242,236,217,.75)'; g.lineWidth = 2; g.beginPath(); g.moveTo(ph, 0); g.lineTo(ph, h); g.stroke();
  }
}
const w0 = (s) => (s.narrow ? s.w - 18 : s.w + 30);
