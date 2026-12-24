/* Sound library kept on the R1 (IndexedDB). Every sound is stored the way the EP wants it:
   mono, 16-bit, 46,875 Hz, so it can go straight into a KO II slot. */
(() => {
  const {emit} = App;
  const RATE = 46875, MAX_SEC = 60;
  let db = null, items = [], lastId = 0;
  const ready = new Promise(res => {
    let req;
    try { req = indexedDB.open('eppocket', 1) } catch { return res(false) }
    req.onupgradeneeded = () => { const d = req.result; d.createObjectStore('meta', {keyPath: 'id'}); d.createObjectStore('pcm') };
    req.onsuccess = () => {
      db = req.result;
      const all = db.transaction('meta').objectStore('meta').getAll();
      all.onsuccess = () => {
        items = all.result || [];
        // one-time tidy-up: older chops / Kit Forge sounds had no folder: file chops under their clip name, kits by when they were made
        const moved = [];
        for (const m of items) {
          if (m.folder) continue;
          if (m.src === 'chop') { m.folder = m.name.replace(/ (\d{1,3}|splice)$/, '') || 'chop'; moved.push(m) }
          else if (m.src === 'forge') { const d = new Date(m.created); m.folder = 'Kit ' + d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' ' + d.toTimeString().slice(0, 5); moved.push(m) }
        }
        if (moved.length) try { const t = db.transaction('meta', 'readwrite'); for (const m of moved) t.objectStore('meta').put(m) } catch {}
        res(true); emit('libchange');
      };
      all.onerror = () => res(false);
    };
    req.onerror = () => res(false);
  });
  const tx = (stores, mode, fn) => new Promise((res, rej) => {
    if (!db) return rej(new Error('Storage is not available'));
    const t = db.transaction(stores, mode); let out;
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Storage full?'));
    out = fn(t);
  });
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) });

  const cache = new Map();
  function toBuffer(pcm) {
    const ctx = App.ac(), b = ctx.createBuffer(1, Math.max(1, pcm.length), RATE), d = b.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768;
    return b;
  }
  async function get(id) {
    await ready;
    const meta = items.find(x => x.id === id);
    const buf = await tx('pcm', 'readonly', t => reqP(t.objectStore('pcm').get(id)));
    return meta ? Object.assign({}, meta, {pcm: new Int16Array(buf || new ArrayBuffer(0))}) : null;
  }
  async function add({name, pcm, src, folder}) {
    await ready;
    // unique even when many sounds are saved in the same millisecond (chops, kit forging): the old random digit could collide and overwrite
    if (!lastId) for (const x of items) if (x.id > lastId) lastId = x.id;
    const id = lastId = Math.max(Date.now() * 10 + Math.floor(Math.random() * 10), lastId + 1);
    const meta = {id, name: (name || 'Sound').slice(0, 40), created: Date.now(), dur: pcm.length / RATE, src: src || ''};
    if (folder) meta.folder = String(folder).slice(0, 40);              // chops / kit sounds live in a folder named after where they came from
    await tx(['meta', 'pcm'], 'readwrite', t => { t.objectStore('meta').put(meta); t.objectStore('pcm').put(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength), id) });
    items.push(meta); emit('libchange'); return id;
  }
  async function update(id, patch) {
    await ready;
    const meta = items.find(x => x.id === id); if (!meta) return;
    if (patch.name != null) meta.name = patch.name.slice(0, 40);
    if (patch.fav != null) meta.fav = !!patch.fav;
    if (patch.folder !== undefined) { if (patch.folder) meta.folder = String(patch.folder).slice(0, 40); else delete meta.folder }
    if (patch.pcm) { meta.dur = patch.pcm.length / RATE; cache.delete(id) }
    await tx(['meta', 'pcm'], 'readwrite', t => {
      t.objectStore('meta').put(meta);
      if (patch.pcm) t.objectStore('pcm').put(patch.pcm.buffer.slice(patch.pcm.byteOffset, patch.pcm.byteOffset + patch.pcm.byteLength), id);
    });
    emit('libchange');
  }
  async function remove(id) {
    await ready;
    await tx(['meta', 'pcm'], 'readwrite', t => { t.objectStore('meta').delete(id); t.objectStore('pcm').delete(id) });
    items = items.filter(x => x.id !== id); cache.delete(id); emit('libchange');
  }
  async function buffer(id) {
    if (cache.has(id)) return cache.get(id);
    const s = await get(id); if (!s) return null;
    const b = toBuffer(s.pcm); cache.set(id, b);
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return b;
  }
  /** Play a saved sound now (or after delay ms). gain 0-1. */
  async function play(id, gain = 1, delay = 0, from = 0, to = null, rate = 1) {
    App.pulse?.('audio', 'sounds'); App.pulse?.('audio');
    const b = await buffer(id); if (!b) return null;
    const ctx = App.ac(), src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = b; g.gain.value = gain; if (rate !== 1) src.playbackRate.value = rate; src.connect(g).connect(App.bus());
    const s0 = from / RATE, dur = to != null ? (to - from) / RATE : undefined;
    src.start(ctx.currentTime + Math.max(0, delay) / 1000, s0, dur);
    return src;
  }

  /** Any decoded audio -> mono 46,875 Hz Int16 (capped at MAX_SEC). */
  async function fromAudioBuffer(ab, maxSec = MAX_SEC) {
    const len = Math.min(Math.ceil(ab.duration * RATE), maxSec * RATE);
    const off = new OfflineAudioContext(1, Math.max(1, len), RATE);
    const s = off.createBufferSource(); s.buffer = ab; s.connect(off.destination); s.start();
    const r = await off.startRendering();
    return floatToPcm(r.getChannelData(0));
  }
  function floatToPcm(f) {
    const p = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); p[i] = v < 0 ? v * 32768 : v * 32767 }
    return p;
  }
  async function fromBytes(arrayBuf) {
    const ab = await App.ac().decodeAudioData(arrayBuf.slice(0));
    return fromAudioBuffer(ab);
  }
  async function fromFloat(f, rate) {
    const ctx = App.ac(), b = ctx.createBuffer(1, Math.max(1, f.length), rate);
    b.getChannelData(0).set(f);
    return fromAudioBuffer(b);
  }
  function toWav(pcm, rate = RATE) {
    const n = pcm.length * 2, b = new ArrayBuffer(44 + n), v = new DataView(b);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n, true);
    new Int16Array(b, 44).set(pcm);
    return new Uint8Array(b);
  }
  /** Save bytes as a file in Downloads/Eepy Pal (on the R1), or as a browser download elsewhere. */
  async function saveFile(name, bytes, mime) {
    const N = App.native;
    if (N?.saveBegin) {
      const tok = N.saveBegin(name, mime); if (!tok) throw new Error('Could not create the file');
      const CH = 48 * 1024 * 3;
      for (let i = 0; i < bytes.length; i += CH) {
        let s = ''; const part = bytes.subarray(i, i + CH);
        for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192));
        if (!N.saveChunk(tok, btoa(s))) throw new Error('Writing the file failed');
        await new Promise(r => setTimeout(r));
      }
      if (!N.saveEnd(tok)) throw new Error('Closing the file failed');
      return 'Downloads/Eepy Pal/' + name;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], {type: mime})); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return name;
  }

  App.Lib = {
    RATE, ready, add, get, update, remove, play, buffer, fromBytes, fromFloat, fromAudioBuffer, floatToPcm, toWav, saveFile,
    list: () => items.slice().sort((a, b) => b.created - a.created),
    name: id => items.find(x => x.id === id)?.name || null,
    has: id => items.some(x => x.id === id)
  };
})();
