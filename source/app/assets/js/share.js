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
    info = JSON.parse(N.shareStart() || '{}'); busy = false; if (info.on) App.Remote?.start();
    msg = info.error || ''; draw();
  }
  function stop() { N?.shareStop?.(); App.Remote?.stop(); info = null; msg = ''; draw() }
  function draw() {
    const on = info && info.on;
    pane.replaceChildren(
      on ? h('div', {class: 'sharebox'},
        h('div', {class: 'lbl'}, 'On your phone (same Wi-Fi), open:'),
        h('div', {class: 'shareurl'}, info.url.replace('http://', '')),
        h('div', {class: 'lbl'}, 'Code'), h('div', {class: 'sharepin'}, info.pin),
        h('p', {class: 'lbl'}, 'The page has a Remote (play/stop, tempo, scenes, chords, pads and EP Pocket\'s settings) and Files (download clips and Saved sounds, or send files to the R1: they land in Sounds → Clips).'))
        : h('p', {class: 'lbl'}, 'Swap sounds with your phone over Wi-Fi: no cables, no app on the phone, just its browser.'),
      busy ? h('p', {class: 'lbl'}, h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z')), ' ', msg) : msg ? h('p', {class: 'lbl bad'}, msg) : '',
      h('button', {class: 'loopbig' + (on ? ' on' : ''), disabled: busy, onclick: () => on ? stop() : start()}, on ? '■ STOP SHARING' : '📡 SHARE WITH PHONE'),
      linkBox(),
      h('p', {class: 'lbl'}, 'Only devices on the same Wi-Fi can reach it, they need the code, and sharing switches off when you open another Sounds view, tap Stop, or after 15 idle minutes.'));
  }
  setInterval(() => {                                         // the R1 can switch sharing off by itself (idle, or too many wrong codes)
    if (!info?.on || pane.hidden || !N?.shareInfo) return;
    let i = {}; try { i = JSON.parse(N.shareInfo() || '{}') } catch {}
    if (!i.on) { info = null; msg = 'Sharing switched itself off (15 idle minutes, or too many wrong codes). Tap to share again.'; draw() }
  }, 4000);
  /* ---------- this device → an R1: send MIDI and sound (use it on the phone) ---------- */
  const L = Object.assign({host: '', midi: true, audio: 'off'}, store.get('r1link', {}));
  let linkSt = '', linkMsg = '';
  const saveL = () => store.set('r1link', {host: L.host, midi: L.midi, audio: L.audio});
  window.__r1Link = (st, why) => {
    linkSt = st; linkMsg = st === 'error' ? why : st === 'connected' ? 'Linked to the R1.' : 'Link closed.';
    App.setR1Link(st === 'connected' && L.midi);
    if (st === 'connected' && L.audio !== 'off') audio(L.audio);
    if (st !== 'connected') App.setR1Link(false);
    draw();
  };
  function audio(src) { L.audio = src; saveL(); const r = N?.r1Audio?.(src); if (r === 'asking') linkMsg = src === 'phone' ? 'Allow capture, then pick "Phone sound" again.' : 'Allow the microphone, then pick "Mic" again.'; else if (r && r !== 'ok' && r !== 'off') linkMsg = r; draw() }
  function linkBox() {
    if (!N?.r1Connect) return '';
    const on = linkSt === 'connected';
    const host = h('input', {placeholder: 'R1 address, e.g. 192.168.1.23', value: L.host, inputmode: 'decimal'}), pin = h('input', {placeholder: 'Code', inputmode: 'numeric', maxLength: 4, style: 'width:5em'});
    const seg = (opts, cur, f) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': cur === v, onclick: () => f(v)}, t)));
    return h('details', {class: 'prep', open: on}, h('summary', {}, 'Send to an R1 (use this on the phone)'),
      on ? h('div', {},
          h('p', {class: 'lbl'}, '✓ Linked to ' + L.host + '. ' + (L.midi ? 'Everything EP Pocket plays here, plus controllers plugged into this phone, goes to the R1 and on to its K.O. II.' : 'MIDI isn\'t being sent.')),
          h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = L.midi; c.onchange = () => { L.midi = c.checked; saveL(); App.setR1Link(L.midi); draw() }; return c })(), ' Send MIDI'),
          h('div', {class: 'lbl'}, 'Send sound'), seg([['off', 'Off'], ['mic', 'Mic'], ['phone', 'Phone sound']], L.audio, v => audio(v)),
          h('p', {class: 'lbl'}, '"Phone sound" sends what other apps play (apps that allow it). The R1 plays it, so the K.O. II can sample it.'),
          h('button', {onclick: () => { N.r1Audio('off'); N.r1Close(); App.setR1Link(false); linkSt = ''; draw() }}, 'Disconnect'))
        : h('div', {}, h('div', {class: 'row'}, host, pin),
          h('button', {onclick: () => { L.host = host.value.trim().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''); saveL(); linkMsg = 'Connecting…'; draw(); N.r1Connect(L.host, pin.value.trim()) }}, 'Connect'),
          h('p', {class: 'lbl'}, 'On the R1, open Sounds → Share and use the address and code it shows.')),
      linkMsg ? h('p', {class: 'lbl'}, linkMsg) : '');
  }
  App.Share = {show: () => { if (info) info = JSON.parse(N?.shareInfo?.() || '{}'); draw() }, stop};
  draw();
})();
