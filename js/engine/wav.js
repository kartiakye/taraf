export function encodeWav(chs, sr = 44100, bits = 24) {
  const n = chs[0].length, C = chs.length, B = bits / 8, buf = new ArrayBuffer(44 + n * C * B), v = new DataView(buf), u = new Uint8Array(buf);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * C * B, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, C, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * C * B, true); v.setUint16(32, C * B, true); v.setUint16(34, bits, true); s(36, 'data'); v.setUint32(40, n * C * B, true);
  const m = 2 ** (bits - 1) - 1; let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) {
    let x = Math.max(-1, Math.min(1, chs[c][i])) * m; if (bits === 16) x += Math.random() - Math.random();   // TPDF dither
    x = Math.max(-m - 1, Math.min(m, Math.round(x)));
    for (let b = 0; b < B; b++) u[o++] = (x >> (8 * b)) & 255;
  }
  return buf;
}
/** reads PCM 16/24/32 and float WAV; used by the command line tool and tests (the browser decodes everything else) */
export function decodeWav(buf) {
  const v = new DataView(buf); let o = 12, f = null;
  while (o + 8 <= v.byteLength) {
    const id = String.fromCharCode(...new Uint8Array(buf, o, 4)), len = v.getUint32(o + 4, true); o += 8;
    if (id === 'fmt ') { f = { t: v.getUint16(o, true), C: v.getUint16(o + 2, true), sr: v.getUint32(o + 4, true), b: v.getUint16(o + 14, true) }; if (f.t === 65534) f.t = v.getUint16(o + 24, true); }
    if (id === 'data') {
      const B = f.b / 8, n = Math.floor(Math.min(len, v.byteLength - o) / (B * f.C)), ch = Array.from({ length: f.C }, () => new Float32Array(n));
      for (let i = 0; i < n; i++) for (let c = 0; c < f.C; c++) {
        const p = o + (i * f.C + c) * B;
        ch[c][i] = f.t === 3 ? v.getFloat32(p, true) : B === 2 ? v.getInt16(p, true) / 32768 : B === 3 ? ((v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)) / 8388608) : v.getInt32(p, true) / 2147483648;
      }
      return { sampleRate: f.sr, channels: ch };
    }
    o += len + (len & 1);
  }
  throw new Error('This WAV file has no audio data in it.');
}
