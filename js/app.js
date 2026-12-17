import { Stage, COLORS } from './stage.js'; import { Player, Recorder, ctx, pluck } from './audio.js'; import { saveTake, lastTake, dropTake } from './takes.js';
import { LOOKS } from './engine/master.js'; import { INSTRUMENTS } from './engine/synth.js'; import { encodeWav } from './engine/wav.js'; import { encodeMidi, PROGRAM } from './engine/midi.js'; import { resample, limit, lufs, lin, clamp } from './engine/dsp.js';
const $ = (id) => document.getElementById(id), SR = 44100, MAX = 10 * 60, fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const stage = new Stage($('strings'), pluck), player = new Player(), recorder = new Recorder(); stage.greet();

/* ---------- engine worker ---------- */
let worker, jid = 0; const waiting = new Map();
function engine() {
  if (worker) return worker; worker = new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = async ({ data: d }) => {
    if (d.type === 'decode') { try { const r = await fetch(`samples/${d.name}.mp3`); if (!r.ok) throw new Error(`Could not load the ${d.name} sounds. Check your connection and try again.`); const b = await new OfflineAudioContext(2, 1, SR).decodeAudioData(await r.arrayBuffer()), pcm = [b.getChannelData(0).slice(), b.getChannelData(b.numberOfChannels > 1 ? 1 : 0).slice()]; worker.postMessage({ type: 'decoded', id: d.id, pcm }, pcm.map((x) => x.buffer)); } catch (e) { worker.postMessage({ type: 'decoded', id: d.id, error: e.message }); } return; }
    const w = waiting.get(d.id); if (!w) return; if (d.type === 'progress') return w.say?.(d.stage, d.p); waiting.delete(d.id); d.type === 'done' ? w.ok(d.out) : w.no(Object.assign(new Error(d.message), { code: d.code }));
  };
  worker.onerror = (e) => { for (const w of waiting.values()) w.no(new Error(e.message || 'The audio engine stopped.')); waiting.clear(); worker = null; }; return worker;
}
const ask = (job, args = {}, say, tr = []) => new Promise((ok, no) => { const id = ++jid; waiting.set(id, { ok, no, say }); engine().postMessage({ id, job, args }, tr); });

/* ---------- state ---------- */
const S = { raw: null, clean: null, look: 'raw', fine: {}, amount: 0, an: null, inst: {}, ab: 'clean', guitar: 1, name: 'take', gen: 0 };
const show = (id, on) => ($(id).hidden = !on);
function state(s) { document.body.dataset.state = s; for (const k of ['intro', 'live', 'work']) show(k, k === { empty: 'intro', live: 'live', work: 'work' }[s]); for (const k of ['transport', 'controls', 'again']) show(k, s === 'ready'); show('now', s === 'ready' && !!S.an); requestAnimationFrame(() => stage.size()); }
function fail(m) { $('error').textContent = m; show('error', !!m); if (m) $('error').scrollIntoView?.({ block: 'nearest' }); }

/* ---------- getting audio in ---------- */
let clockIv;
$('record').onclick = async () => {
  fail(''); try { await recorder.start($('mic').value, () => $('stop').click()); } catch (e) { return fail({ NotAllowedError: host ? 'The microphone is blocked inside this preview. Open a recording instead, or use the website version to record.' : 'Your browser blocked the microphone. Allow it from the icon next to the address, then press Record again.', NotFoundError: 'No microphone was found. Plug one in, or open a recording you already have.', NotReadableError: 'Another app is using the microphone. Close it and press Record again.', Unsupported: 'This browser cannot record here. Open a recording you already have instead.' }[e.name] || `The microphone did not start: ${e.message || e.name}`); }
  listMics(); state('live'); stage.levels = () => recorder.levels(); stage.setMode('live'); const t0 = performance.now(), hint = $('livehint').textContent;
  clockIv = setInterval(() => { const s = (performance.now() - t0) / 1000; $('clock').textContent = fmt(s); $('livehint').textContent = recorder.peak > 0.985 ? 'A little too loud, so peaks are clipping. Move back a bit. Taraf will rebuild what it can.' : s > 4 && recorder.peak < 0.02 ? 'Very quiet so far. Move closer to the mic.' : hint; if (s >= MAX) $('stop').click(); }, 250); $('stop').focus();
};
async function endRec() { clearInterval(clockIv); $('clock').textContent = '0:00'; const r = await recorder.stop(); stage.setMode('idle'); return r; }
$('stop').onclick = async () => { if (document.body.dataset.state !== 'live') return; state('work'); const r = await endRec(); if (r.audio.length < r.rate) { state('empty'); return fail('That take was under a second. Record a little more.'); } const x = resample(r.audio, r.rate, SR); saveTake({ audio: x, at: Date.now() }); process([x], 'guitar take'); };
$('discard').onclick = async () => { await endRec(); state('empty'); };
async function listMics() { try { const d = (await navigator.mediaDevices.enumerateDevices()).filter((m) => m.kind === 'audioinput' && m.label), v = $('mic').value; if (d.length > 1) { $('mic').replaceChildren(...d.map((m) => new Option(m.label, m.deviceId))); if (v) $('mic').value = v; show('microw', true); } } catch { /* list stays hidden */ } } listMics();
async function decodeFile(buf) { const b = await new OfflineAudioContext(1, 1, SR).decodeAudioData(buf); return Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice()); }
async function openFile(f) { fail(''); state('work'); $('worktext').textContent = 'Opening the file'; let c; try { c = await decodeFile(await f.arrayBuffer()); } catch { state('empty'); return fail(`Your browser could not read ${f.name}. Try a WAV, MP3, M4A or FLAC file.`); } if (c[0].length > MAX * SR) { c = c.map((x) => x.slice(0, MAX * SR)); fail('That file is longer than 10 minutes, so only the first 10 are used.'); } process(c, f.name.replace(/\.[^.]+$/, '')); }
$('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && document.body.dataset.state !== 'live') { player.clear(); openFile(f); } });
$('demo').onclick = async () => { fail(''); state('work'); $('worktext').textContent = 'Fetching the demo take'; try { process(await decodeFile(await (await fetch('demo/rough-take.mp3')).arrayBuffer()), 'demo'); } catch { state('empty'); fail('The demo take did not load. Check your connection and try again.'); } };
lastTake().then((t) => { if (!t?.audio) return; const b = document.createElement('button'); b.className = 'link'; b.textContent = 'Open it again'; b.onclick = () => { fail(''); state('work'); process([t.audio], 'guitar take'); }; $('resume').append(`Your last take (${fmt(t.audio.length / SR)}, ${new Date(t.at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}) is still on this device. `, b); show('resume', true); });

/* ---------- processing ---------- */
const SAY = { repair: 'Repairing clipped peaks, hum and clicks', denoise: 'Taking out noise and knocks' };
async function process(channels, name) {
  const gen = ++S.gen; Object.assign(S, { raw: channels, clean: null, an: null, inst: {}, name, ab: 'clean', guitar: 1 }); player.clear(); state('work'); $('workbar').value = 0; $('worktext').textContent = SAY.repair;
  try {
    const { report } = await ask('load', { channels }, (s, p) => { $('worktext').textContent = SAY[s]; $('workbar').value = s === 'repair' ? p * 0.06 : 0.06 + p * 0.82; }); $('worktext').textContent = 'Mixing'; $('workbar').value = 0.92; await remaster(true); if (gen !== S.gen) return; report && found(report);
  } catch (e) { if (gen !== S.gen) return; state('empty'); stage.setMode('idle'); return fail(e.code ? e.message : `Processing stopped: ${e.message}`); }
  drawWave(); stage.time = () => player.now(); stage.setTracks([]); stage.setMode('roll'); controls(); setAB('clean'); state('ready'); $('play').focus({ preventScroll: true }); scrollTo(0, 0); analyse(gen);
}
let busy = false, again = false;
async function remaster(first) {
  if (busy) { again = true; return; } busy = true; do { again = false; const L = { ...LOOKS[S.look], ...S.fine }, r = await ask('master', { look: L, amount: S.amount }); S.clean = r.audio; player.dur = S.raw[0].length / SR + 0.8; player.set('clean', r.audio, S.ab === 'clean' ? S.guitar : 0);
    if (first) { const g = lin(clamp(lufs(r.audio) - lufs(S.raw), -20, 40)), pk = S.raw[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0.01); S.rawGain = Math.min(g, 1.5 / pk); player.set('raw', S.raw.length > 1 ? S.raw : [S.raw[0], S.raw[0]], 0); } } while (again); busy = false; if (!first) drawWave();
}
function found(r) {
  const o = [], d = Math.round(r.before.floor - r.after.floor); if (r.clipped > 20) o.push(`Rebuilt clipped peaks (${r.clipped.toLocaleString()} damaged samples)`); if (r.hum) o.push(`Removed ${Math.round(r.hum / 10) * 10} Hz hum from the power supply`); if (r.clicks > 2) o.push(`Removed ${r.clicks} clicks`); if (d >= 3) o.push(`Static and hiss are ${d} dB quieter; the room and tone are left alone`); if (r.hits) o.push(`${r.hits === 1 ? 'One knock or bump is' : `${r.hits} knocks or bumps are`} still in. Turn up Deep clean under Adjust by hand to take them out`); if (r.bandwidth < 5200) o.push(`The mic lost most detail above ${(r.bandwidth / 1000).toFixed(1)} kHz, so the top end is partly rebuilt`); if (!o.length) o.push('This was already a clean recording, so the changes are gentle');
  $('found').replaceChildren(...o.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
}

/* ---------- guitar controls ---------- */
const FINE = [['amount', 'Deep clean', 0, 1], ['warmth', 'Warmth', -1, 1], ['air', 'Brightness', -1, 1], ['mud', 'Less boom', 0, 1], ['ratio', 'Evenness', 1, 4], ['room', 'Room', 0, 0.5], ['width', 'Width', 0, 0.6]];
function radios(box, sel) { box.onkeydown = (e) => { const k = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!k) return; e.preventDefault(); const b = [...box.querySelectorAll('[role=radio]')], n = b[(b.indexOf(document.activeElement) + k + b.length) % b.length]; n.focus(); n.click(); }; }
function controls() {
  $('looks').replaceChildren(...Object.entries(LOOKS).map(([k, l]) => { const b = document.createElement('button'); b.setAttribute('role', 'radio'); b.dataset.k = k; b.innerHTML = `<b>${l.label}</b><span>${l.note}</span>`; b.onclick = () => { S.look = k; S.fine = {}; marks(); remaster(); }; return b; })); radios($('looks'));
  $('sliders').replaceChildren(...FINE.map(([k, t, a, b]) => { const l = document.createElement('label'); l.innerHTML = `<span>${t}</span><input type="range" min="${a}" max="${b}" step="0.01" data-k="${k}"><output></output>`; const i = l.querySelector('input'); let h; i.oninput = () => { if (k === 'amount') S.amount = +i.value; else S.fine[k] = +i.value; fill(i); clearTimeout(h); h = setTimeout(() => remaster(), 220); }; return l; })); marks();
}
function fill(i) { const p = ((i.value - i.min) / (i.max - i.min)) * 100; i.style.setProperty('--v', p + '%'); const o = i.parentElement.querySelector('output'); if (o) o.textContent = i.min < 0 ? (i.value > 0 ? '+' : '') + Math.round(i.value * 100) : Math.round(p); }
function marks() { for (const b of $('looks').children) { const on = b.dataset.k === S.look; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } const L = { ...LOOKS[S.look], ...S.fine, amount: S.amount }; for (const i of $('sliders').querySelectorAll('input')) { i.value = L[i.dataset.k]; fill(i); } }
function setAB(m) { S.ab = m; player.gain('clean', m === 'clean' ? S.guitar : 0); player.gain('raw', m === 'raw' ? S.rawGain : 0); for (const k in S.inst) if (S.inst[k].on) player.gain(k, m === 'raw' ? 0 : S.inst[k].v); for (const b of document.querySelectorAll('[data-ab]')) { const on = b.dataset.ab === m; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } drawWave(); }
for (const b of document.querySelectorAll('[data-ab]')) b.onclick = () => setAB(b.dataset.ab); radios(document.querySelector('.ab'));

/* ---------- transport ---------- */
$('play').onclick = () => (player.playing ? player.pause() : player.play()); player.on = (p) => { $('play').classList.toggle('on', p); $('play').setAttribute('aria-label', p ? 'Pause' : 'Play'); };
addEventListener('keydown', (e) => { if (e.code === 'Space' && document.body.dataset.state === 'ready' && !/^(INPUT|BUTTON|SELECT|SUMMARY|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); $('play').click(); } });
const wave = $('wave'); let peaks = null;
function drawWave() { if (!S.clean) return; const n = 900, mk = (x, len) => { const o = new Float32Array(n), h = len / n; for (let i = 0; i < n; i++) { let m = 0; for (let j = Math.floor(i * h), e = Math.min(x.length, (i + 1) * h); j < e; j += 3) m = Math.max(m, Math.abs(x[j])); o[i] = m; } return o; }, L = player.dur * SR; peaks = { raw: mk(S.raw[0], L), clean: mk(S.clean[0], L) }; peaks.rk = 0.95 / Math.max(...peaks.raw, 0.01); peaks.ck = 0.95 / Math.max(...peaks.clean, 0.01); $('tend').textContent = fmt(player.dur); lastPx = -1; }
let lastPx = -1;
(function paint() {
  requestAnimationFrame(paint); if (!peaks || document.body.dataset.state !== 'ready') return; const p = player.now(), r = wave.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), px = Math.round((p / player.dur) * r.width * d); const sig = px + '|' + r.width + '|' + S.ab; if (sig === lastPx) return; lastPx = sig;
  wave.width = r.width * d; wave.height = r.height * d; const g = wave.getContext('2d'), w = wave.width, h = wave.height, A = S.ab === 'raw' ? peaks.raw : peaks.clean, k = S.ab === 'raw' ? peaks.rk : peaks.ck, st = 3 * d; for (let x = 0; x < w; x += st) { const a = A[Math.min(899, Math.floor((x / w) * 900))] * k, y = Math.max(d, a * h * 0.5); g.fillStyle = x < px ? (S.ab === 'raw' ? '#d97b92' : '#d9a441') : 'rgba(242,236,217,.34)'; g.fillRect(x, h / 2 - y, st - d, y * 2); } g.fillStyle = '#f2ecd9'; g.fillRect(px - d, 0, 2 * d, h);
  $('tnow').textContent = fmt(p); wave.setAttribute('aria-valuenow', Math.round(p)); wave.setAttribute('aria-valuemax', Math.round(player.dur)); wave.setAttribute('aria-valuetext', `${fmt(p)} of ${fmt(player.dur)}`);
  if (S.an) { const c = S.an.chords.find((c) => p >= c.start && p < c.end); if ($('nowchord').textContent !== (c?.name || '')) $('nowchord').textContent = c?.name || ''; }
})();
const seek = (e) => { const r = wave.getBoundingClientRect(); player.seek(((e.clientX - r.left) / r.width) * player.dur); }; wave.onpointerdown = (e) => { wave.setPointerCapture(e.pointerId); seek(e); wave.onpointermove = seek; }; wave.onpointerup = wave.onpointercancel = () => (wave.onpointermove = null);
wave.onkeydown = (e) => { const k = { ArrowLeft: -2, ArrowRight: 2, Home: -1e9, End: 1e9 }[e.key]; if (k) { e.preventDefault(); player.seek(player.now() + k); } };

/* ---------- other instruments ---------- */
const SETS = [['Solo piano', { piano: 0.9 }, 0], ['Esraj over guitar', { esraj: 0.85 }, 0.8], ['Strings under guitar', { strings: 0.7 }, 0.9], ['Flute and harp', { flute: 0.8, harp: 0.75 }, 0], ['Chamber', { piano: 0.75, strings: 0.6, cello: 0.7 }, 0], ['Everyone', { piano: 0.55, strings: 0.5, flute: 0.5, esraj: 0.5 }, 0.6]];
async function analyse(gen) {
  show('bandwait', true); show('bandbody', false); $('bandtext').textContent = 'Working out the notes and chords'; $('bandbar').hidden = false; $('bandbar').value = 0;
  let r; try { r = await ask('analyse', {}, (_, p) => ($('bandbar').value = p)); } catch (e) { if (gen !== S.gen) return; $('bandbar').hidden = true; $('bandtext').textContent = e.code === 'nonotes' ? 'No clear notes in this take, so there is nothing for other instruments to play. Try a take with more picking and less talking.' : `Could not read the notes: ${e.message}`; return; }
  if (gen !== S.gen) return; S.an = r.analysis; const a = S.an, seq = []; for (const c of a.chords) if (seq[seq.length - 1] !== c.name) seq.push(c.name); const uniq = [...new Set(seq)], t = Math.abs(a.cents) < 6 ? 'in tune' : `${Math.abs(Math.round(a.cents))} cents ${a.cents > 0 ? 'sharp' : 'flat'}, and the other instruments tune to you`;
  $('facts').innerHTML = `You played <b>${a.notes.length} notes</b> in <b>${a.key.name}</b> at about <b>${Math.round(a.grid.bpm)} beats a minute</b>. Your guitar is ${t}. Chords: <b>${uniq.slice(0, 8).join(', ')}</b>${uniq.length > 8 ? ' and more' : ''}.`;
  $('sets').replaceChildren(...SETS.map(([t, m, g]) => { const b = document.createElement('button'); b.textContent = t; b.setAttribute('aria-pressed', false); b.onclick = () => applySet(m, g, b); return b; }));
  const row = (k, label, note, col) => { const li = document.createElement('li'); li.dataset.k = k; li.style.setProperty('--c', `rgb(${col.join()})`); li.innerHTML = `<input type="checkbox" class="tog" id="t-${k}"><label for="t-${k}"><b>${label}</b><span>${note}</span></label><input type="range" min="0" max="1.2" step="0.01" value="0.8" aria-label="${label} volume" style="--v:66%;--c:var(--ink)"><button class="dl" title="Download ${label.toLowerCase()}" aria-label="Download ${label.toLowerCase()} on its own"><svg viewBox="0 0 24 24"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/></svg></button>`;
    const [tg, , vol, dl] = li.children; tg.onchange = () => { free(); k === 'own' ? own(tg.checked ? vol.value * 1.25 : 0) : toggle(k, tg.checked, +vol.value); }; vol.oninput = () => { free(); fill(vol); if (k === 'own') own(vol.value * 1.25); else if (S.inst[k]) { S.inst[k].v = +vol.value; player.gain(k, S.ab === 'raw' ? 0 : +vol.value); } }; dl.onclick = () => save(k === 'own' ? S.clean : S.inst[k].audio, `${S.name} - ${k === 'own' ? 'guitar' : label.toLowerCase()}`); return li; };
  $('mixer').replaceChildren(row('own', 'Your guitar', 'The finished recording', COLORS.guitar0), ...Object.entries(INSTRUMENTS).map(([k, i]) => row(k, i.label, i.note, COLORS[k]))); own(1); show('bandwait', false); show('bandbody', true); show('now', true); tracks(); stage.size();
}
const rowOf = (k) => $('mixer').querySelector(`[data-k=${k}]`), free = () => { for (const b of $('sets').children) b.setAttribute('aria-pressed', false); };
function own(v) { S.guitar = v; const r = rowOf('own'), t = r.children[0], s = r.children[2]; t.checked = v > 0; r.classList.toggle('on', v > 0); if (v > 0) { s.value = v / 1.25; fill(s); } if (S.ab === 'clean') player.gain('clean', v); tracks(); }
function tracks() { if (!S.an) return; const L = [], on = Object.entries(S.inst).filter(([, i]) => i.on && i.notes); L.push({ notes: S.an.notes, color: COLORS.guitar0, dim: S.guitar === 0 || on.length > 0 }); if (S.guitar === 0 && on.length) L.pop(); for (const [k, i] of on) L.push({ notes: i.notes, color: COLORS[k] }); stage.setTracks(L); }
async function toggle(k, on, v) {
  const r = rowOf(k), gen = S.gen, i = (S.inst[k] ??= {}); i.on = on; i.v = v; r.children[0].checked = on; r.children[2].value = v; fill(r.children[2]); if (S.ab === 'raw' && on) setAB('clean'); if (!on) { r.classList.remove('on', 'busy'); player.gain(k, 0); return tracks(); }
  if (!i.audio) { r.classList.add('busy'); try { const o = await (i.job ??= ask('render', { name: k, options: { exact: $('exact').checked } })); if (gen !== S.gen || S.inst[k] !== i) return; if (!i.audio) { i.audio = o.audio; i.notes = o.notes; player.set(k, o.audio, 0); } } catch (e) { i.on = false; r.children[0].checked = false; fail(e.message); } i.job = null; r.classList.remove('busy'); }
  if (i.on && i.audio) { r.classList.add('on'); player.gain(k, S.ab === 'raw' ? 0 : i.v); } tracks();
}
async function applySet(m, g, b) { setAB('clean'); own(g); for (const x of $('sets').children) x.setAttribute('aria-pressed', x === b); await Promise.all(Object.keys(INSTRUMENTS).map((k) => (m[k] ? toggle(k, true, m[k]) : S.inst[k]?.on ? toggle(k, false, S.inst[k].v) : 0))); if (!player.playing && b.getAttribute('aria-pressed') === 'true') player.play(); }
$('exact').onchange = () => { for (const k of ['piano', 'strings']) { const i = S.inst[k]; if (!i) continue; const { on, v } = i; delete S.inst[k]; if (on) toggle(k, true, v); } };

/* ---------- saving ---------- */
const host = window.claude?.use; // set when the page is viewed as a Claude artifact, where the browser's own downloads are blocked
async function give(blob, name) { if (host) { try { const d = await window.claude.use('downloads'); if (!d) return fail('This preview cannot save files. Use the website version to download.'); await d.save({ filename: name, data: blob }); } catch { /* the viewer said no */ } return; } const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
function save(chs, name) { give(new Blob([encodeWav(chs, SR, 24)], { type: 'audio/wav' }), name + '.wav'); }
$('saveclean').onclick = () => S.clean && save(S.clean, `${S.name} - finished`);
$('savemix').onclick = () => { const on = Object.values(S.inst).filter((i) => i.on && i.audio).map((i) => [i.audio, i.v]); if (S.guitar > 0) on.push([S.clean, S.guitar]); if (!on.length) return fail('Nothing is switched on. Turn on at least one instrument first.'); fail(''); const n = Math.max(...on.map(([a]) => a[0].length)), o = [new Float32Array(n), new Float32Array(n)]; for (const [a, v] of on) for (let c = 0; c < 2; c++) for (let i = 0; i < a[c].length; i++) o[c][i] += a[c][i] * v; limit(o, -1); save(o, `${S.name} - mix`); };
$('savemidi').onclick = () => { const t = [{ name: 'Guitar (as played)', notes: S.an.notes, program: PROGRAM.guitar }, { name: 'Melody', notes: S.an.melody, program: PROGRAM.flute }, { name: 'Bass', notes: S.an.bass, program: PROGRAM.cello }]; for (const [k, i] of Object.entries(S.inst)) if (i.on && i.notes) t.push({ name: INSTRUMENTS[k].label, notes: i.notes, program: PROGRAM[k] }); give(new Blob([encodeMidi(t, S.an.grid.bpm)], { type: 'audio/midi' }), `${S.name}.mid`); };
$('restart').onclick = () => { S.gen++; player.clear(); peaks = null; S.an = null; fail(''); stage.setTracks([]); stage.setMode('idle'); state('empty'); scrollTo(0, 0); stage.greet(); };
window.__taraf = { S, player, stage, process, ctx };
