export function encodeMidi(tracks, bpm = 120) {
  const T = 480, sec = (s) => Math.max(0, Math.round((s * bpm * T) / 60)), vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; }, str = (s) => [...new TextEncoder().encode(s)], u32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const chunk = (d) => [0x4d, 0x54, 0x72, 0x6b, ...u32(d.length)].concat(d), us = Math.round(6e7 / bpm);
  const out = [[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length + 1, T >> 8, T & 255], chunk([0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x2f, 0])];
  tracks.forEach((t, i) => {
    const ch = i % 16 >= 9 ? (i + 1) % 16 : i % 16, ev = []; for (const n of t.notes) { const m = Math.max(0, Math.min(127, Math.round(n.midi))); ev.push([sec(n.start), 1, m, Math.max(1, Math.min(127, Math.round(n.vel * 127)))], [Math.max(sec(n.start) + 1, sec(n.end)), 0, m, 0]); }
    ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const nm = str(t.name), d = [0, 0xff, 3, ...vlq(nm.length), ...nm, 0, 0xc0 | ch, t.program || 0]; let p = 0; for (const [at, on, m, v] of ev) { d.push(...vlq(at - p), (on ? 0x90 : 0x80) | ch, m, v); p = at; } d.push(0, 0xff, 0x2f, 0); out.push(chunk(d));
  });
  return Uint8Array.from(out.flat());
}
export const PROGRAM = { guitar: 25, piano: 0, strings: 48, flute: 73, esraj: 110, cello: 42, harp: 46, pizz: 45 };
