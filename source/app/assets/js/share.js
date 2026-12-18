/* Share (Sounds → Share): swap sounds with your phone over Wi-Fi. The R1 shows an address and a 4-digit code;
   open the address in the phone's browser (same Wi-Fi), type the code, then download clips and Saved sounds, or
   send files from the phone (they land in Clips). Sharing switches off when you leave or after 15 idle minutes. */
(() => {
  const {$, h, store} = App;
  const N = App.native;
  const pane = h('div', {id: 'snShare', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'share'}, 'Share'));
  let info = null, busy = false, msg = '';

  function wav(pcm, rate) {                                     // Int16 mono → WAV bytes
    const n = pcm.length, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    new Int16Array(b, 44).set(pcm); return new Uint8Array(b);
  }
  async function put(path, bytes) {
    const tok = N.vaultBegin(path); if (!tok) throw new Error('Couldn\'t write ' + path);
    for (let i = 0; i < bytes.length; i += 144 * 1024) {
      const part = bytes.subarray(i, i + 144 * 1024); let s = '';
      for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192));
      if (!N.saveChunk(tok, btoa(s))) throw new Error('Writing failed');
      await new Promise(r => setTimeout(r));
    }
    if (!N.saveEnd(tok)) throw new Error('Closing failed');
  }
  async function exportSaved() {
    N.vaultDelete?.('share');
    const all = App.Lib.list().slice(0, 80), used = new Set();   // newest 80
    let i = 0;
    for (const s of all) {
      const full = await App.Lib.get(s.id); if (!full?.pcm?.length) continue;
      let name = (s.name || 'sound').replace(/[^A-Za-z0-9 ._-]+/g, ' ').trim().slice(0, 40) || 'sound', k = name, n = 2;
      while (used.has(k.toLowerCase())) k = name + ' ' + n++;
      used.add(k.toLowerCase());
      await put('share/' + k + '.wav', wav(full.pcm, App.Lib.RATE));
      if (++i % 5 === 0) { msg = 'Getting Saved sounds ready… ' + i + '/' + all.length; draw() }
    }
  }
  async function start() {
    if (!N?.shareStart) return App.toast('Sharing works in the R1 app');
    busy = true; msg = 'Getting Saved sounds ready…'; draw();
    try { await exportSaved() } catch (e) { msg = 'Saved sounds couldn\'t be prepared: ' + (e.message || e) }
    info = JSON.parse(N.shareStart() || '{}'); busy = false;
    msg = info.error || ''; draw();
  }
  function stop() { N?.shareStop?.(); info = null; msg = ''; draw() }
  function draw() {
    const on = info && info.on;
    pane.replaceChildren(
      on ? h('div', {class: 'sharebox'},
        h('div', {class: 'lbl'}, 'On your phone (same Wi-Fi), open:'),
        h('div', {class: 'shareurl'}, info.url.replace('http://', '')),
        h('div', {class: 'lbl'}, 'Code'), h('div', {class: 'sharepin'}, info.pin),
        h('p', {class: 'lbl'}, 'Download clips and Saved sounds there, or send files to the R1: they land in Sounds → Clips.'))
        : h('p', {class: 'lbl'}, 'Swap sounds with your phone over Wi-Fi: no cables, no app on the phone, just its browser.'),
      busy ? h('p', {class: 'lbl'}, h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z')), ' ', msg) : msg ? h('p', {class: 'lbl bad'}, msg) : '',
      h('button', {class: 'loopbig' + (on ? ' on' : ''), disabled: busy, onclick: () => on ? stop() : start()}, on ? '■ STOP SHARING' : '📡 SHARE WITH PHONE'),
      h('p', {class: 'lbl'}, 'Only devices on the same Wi-Fi can reach it, they need the code, and sharing switches off when you open another Sounds view, tap Stop, or after 15 idle minutes.'));
  }
  setInterval(() => {                                         // the R1 can switch sharing off by itself (idle, or too many wrong codes)
    if (!info?.on || pane.hidden || !N?.shareInfo) return;
    let i = {}; try { i = JSON.parse(N.shareInfo() || '{}') } catch {}
    if (!i.on) { info = null; msg = 'Sharing switched itself off (15 idle minutes, or too many wrong codes). Tap to share again.'; draw() }
  }, 4000);
  App.Share = {show: () => { if (info) info = JSON.parse(N?.shareInfo?.() || '{}'); draw() }, stop};
  draw();
})();
