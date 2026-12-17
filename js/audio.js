// Playback mixer and microphone capture
export const ctx = () => (ctx.c ??= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive', sampleRate: 44100 }));
export class Player {
  constructor() { this.t = new Map(); this.playing = false; this.at = 0; this.dur = 0; this.on = () => {}; }
  bus() { if (!this.out) { const c = ctx(); this.out = c.createGain(); const l = c.createDynamicsCompressor(); l.threshold.value = -4; l.knee.value = 4; l.ratio.value = 16; l.attack.value = 0.002; l.release.value = 0.12; this.out.connect(l).connect(c.destination); } return this.out; }
  set(name, audio, gain) {
    const c = ctx(), b = c.createBuffer(audio.length, audio[0].length, 44100); audio.forEach((x, i) => b.copyToChannel(x, i)); let k = this.t.get(name);
    if (!k) { const g = c.createGain(); g.gain.value = gain ?? 1; g.connect(this.bus()); this.t.set(name, (k = { g, v: gain ?? 1 })); } else if (gain !== undefined) this.gain(name, gain);
    const old = k.src; k.buf = b; if (this.playing) { this.start(name, this.now(), 0.03); if (old) { old.f.gain.setTargetAtTime(0, c.currentTime, 0.012); old.s.stop(c.currentTime + 0.1); } }
  }
  remove(name) { const k = this.t.get(name); if (k) { k.src?.s.stop(); k.g.disconnect(); this.t.delete(name); } }
  clear() { this.pause(); for (const n of [...this.t.keys()]) this.remove(n); this.at = 0; }
  gain(name, v) { const k = this.t.get(name); if (k) { k.v = v; k.g.gain.setTargetAtTime(v, ctx().currentTime, 0.015); } }
  start(name, pos, fade = 0.006) { const c = ctx(), k = this.t.get(name); if (!k.buf || pos >= k.buf.duration) { k.src = null; return; } const s = c.createBufferSource(), f = c.createGain(), when = Math.max(c.currentTime, this.t0 + pos); s.buffer = k.buf; f.gain.setValueAtTime(0, when); f.gain.linearRampToValueAtTime(1, when + fade); s.connect(f).connect(k.g); s.start(when, Math.max(0, when - this.t0)); k.src = { s, f }; }
  now() { return this.playing ? Math.max(0, Math.min(this.dur, ctx().currentTime - this.t0)) : this.at; }
  async play() { const c = ctx(); if (c.state !== 'running') await c.resume(); if (this.at >= this.dur - 0.05) this.at = 0; this.t0 = c.currentTime + 0.03 - this.at; const p = this.at; this.playing = true; for (const n of this.t.keys()) this.start(n, p); this.on(true); this.tick(); }
  tick() { clearInterval(this.iv); this.iv = setInterval(() => { if (this.playing && ctx().currentTime - this.t0 >= this.dur) { this.pause(); this.at = 0; } }, 60); }
  pause() { if (!this.playing) return; this.at = this.now(); this.playing = false; clearInterval(this.iv); for (const k of this.t.values()) { if (k.src) { k.src.f.gain.setTargetAtTime(0, ctx().currentTime, 0.008); k.src.s.stop(ctx().currentTime + 0.06); k.src = null; } } this.on(false); }
  seek(p) { const was = this.playing; if (was) this.pause(); this.at = Math.max(0, Math.min(this.dur, p)); if (was) this.play(); }
}
const WORKLET = `registerProcessor('tap', class extends AudioWorkletProcessor{constructor(){super();this.b=[];this.n=0;this.port.onmessage=()=>{this.flush();this.port.postMessage('end')}}flush(){if(!this.n)return;const o=new Float32Array(this.n);let p=0;for(const x of this.b){o.set(x,p);p+=x.length}this.b=[];this.n=0;this.port.postMessage(o,[o.buffer])}process(i){const c=i[0];if(c&&c[0]){const o=new Float32Array(c[0].length);for(const x of c)for(let j=0;j<o.length;j++)o[j]+=x[j]/c.length;this.b.push(o);this.n+=o.length;if(this.n>=4096)this.flush()}return true}})`;
export class Recorder {
  async start(deviceId, onEnd) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'Unsupported' });
    const c = (this.c ??= new (window.AudioContext || window.webkitAudioContext)()); await c.resume(); this.st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (!this.ready) { const u = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })); await c.audioWorklet.addModule(u); URL.revokeObjectURL(u); this.ready = true; }
    this.chunks = []; this.len = 0; this.peak = 0; this.src = c.createMediaStreamSource(this.st); this.node = new AudioWorkletNode(c, 'tap', { numberOfOutputs: 1 }); this.an = c.createAnalyser(); this.an.fftSize = 8192; this.an.smoothingTimeConstant = 0.55; const z = c.createGain(); z.gain.value = 0; this.src.connect(this.node); this.src.connect(this.an); this.node.connect(z).connect(c.destination);
    this.node.port.onmessage = ({ data }) => { if (data === 'end') return this.done?.(); this.chunks.push(data); this.len += data.length; for (const v of data) { const a = Math.abs(v); if (a > this.peak) this.peak = a; } };
    this.st.getAudioTracks()[0].onended = () => onEnd?.(); this.bins = new Uint8Array(this.an.frequencyBinCount); this.max = 60;
  }
  levels() { this.an.getByteFrequencyData(this.bins); const hz = this.c.sampleRate / 8192, o = []; let m = 0; for (let i = 0; i < 15; i++) { const f = 82 * 2 ** ((i * 3) / 12), a = Math.floor((f * 0.92) / hz), b = Math.ceil((f * 1.09) / hz); let v = 0; for (let k = a; k <= b; k++) v = Math.max(v, this.bins[k]); o.push(v); m = Math.max(m, v); } this.max = Math.max(90, this.max * 0.995, m); return o.map((v) => Math.max(0, (v / this.max - 0.45) / 0.55) ** 2); }
  async stop() { await new Promise((ok) => { this.done = ok; this.node.port.postMessage(0); setTimeout(ok, 400); }); this.src.disconnect(); this.node.disconnect(); this.st.getTracks().forEach((t) => { t.onended = null; t.stop(); }); const o = new Float32Array(this.len); let p = 0; for (const c of this.chunks) { o.set(c, p); p += c.length; } this.chunks = []; this.c.suspend(); return { audio: o, rate: this.c.sampleRate, peak: this.peak }; }
}
/** plucked-string voice for the idle stage: raga Bageshri-ish scale over the esraj's range */
const SC = [0, 2, 3, 5, 7, 9, 10], cache = new Map();
export function pluck(i, v) {
  const c = ctx(); if (c.state !== 'running') c.resume(); const d = 14 - i, m = 50 + 12 * Math.floor(d / 7) + SC[d % 7];
  if (!cache.has(m)) { const f = 440 * 2 ** ((m - 69) / 12), n = 44100 * 2.6 | 0, b = c.createBuffer(1, n, 44100), x = b.getChannelData(0), P = 44100 / f - 0.5, q = Math.floor(P), fr = P - q, l = new Float32Array(q + 1); let s = 0; for (let k = 0; k <= q; k++) { s = s * 0.55 + (Math.random() * 2 - 1) * 0.45; l[k] = s; } let p = 0, z = 0; for (let k = 0; k < n; k++) { const r = (p + 1) % (q + 1), y = l[p] * fr + l[r] * (1 - fr); x[k] = y * Math.min(1, (n - k) / 9000); l[p] = (y * 0.52 + z * 0.48) * 0.9985; z = y; p = r; } cache.set(m, b); }
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = cache.get(m); g.gain.value = 0.34 * v; s.connect(g).connect(c.destination); s.start();
}
