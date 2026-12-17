// The last raw take is kept on this device, so a closed tab never costs you a good performance.
const open = () => new Promise((ok, no) => { const r = indexedDB.open('taraf', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const tx = async (mode, f) => { const d = await open(); return new Promise((ok, no) => { const t = d.transaction('takes', mode), q = f(t.objectStore('takes')); t.oncomplete = () => ok(q?.result); t.onerror = () => no(t.error); }); };
export const saveTake = (t) => tx('readwrite', (s) => s.put(t, 'last')).catch(() => {});
export const lastTake = () => tx('readonly', (s) => s.get('last')).catch(() => null);
export const dropTake = () => tx('readwrite', (s) => s.delete('last')).catch(() => {});
