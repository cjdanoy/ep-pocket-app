/* Clips: grab audio the app is playing (tap to record / stop), import files, trim with the wheel,
   send to the KO II, pack 4 clips into an SP-1 stem file, and receive iPad audio over Ableton Link Audio. */
(() => {
  const {$, h, store, clamp, on} = App;
  const Lib = App.Lib, N = App.native;
  const RATE = 48000;
  const root = $('t-sounds');
  const box = h('div', {id: 'snClips', hidden: true});
  root.append(box);

  const stTxt = h('div', {class: 'msg', role: 'status'}, '');
  const armBtn = h('button', {class: 'recbtn'}, '● Arm clip grab');
  const list = h('div', {});
  const pick = h('input', {type: 'file', accept: 'audio/*,video/*', multiple: true, hidden: true});
  const sp = Object.assign({slots: [null, null, null, null], name: 'stems', bpm: ''}, store.get('sp1', {}));
  const spBox = h('div', {});
  const linkBox = h('div', {});
  const stemBox = h('div', {});
  const monBox = h('div', {});

  box.append(
    h('div', {class: 'row'}, armBtn),
    stTxt,
    h('div', {class: 'row'}, N ? h('button', {onclick: () => N.youtube('https://m.youtube.com/')}, 'Browse YouTube') : '', h('button', {onclick: () => pick.click()}, 'Import files'), pick),
    h('details', {}, h('summary', {}, 'How grabbing works'),
      h('ol', {}, h('li', {}, 'Arm it once. Android asks to let Eepy Pal record; only Eepy Pal\'s own sound is captured.'),
        h('li', {}, 'Play something here: the YouTube browser, the Find player, a Link Audio stream.'),
        h('li', {}, 'Tap ● Record now to start, and tap the red REC badge (or ■ Stop recording) to stop. The badge shows the time.'),
        h('li', {}, 'In the YouTube browser the ● Clip button does the same. Clips are 48 kHz stereo WAVs, up to 5 minutes.'))),
    h('h3', {}, 'Monitor the K.O. II'), monBox,
    h('h3', {}, 'Clips'), list,
    h('h3', {}, 'Stem splitter'), stemBox,
    h('h3', {}, 'SP-1 stem pack'), spBox,
    h('p', {class: 'lbl'}, 'Ableton Link Audio lives in the LINK tab now.')
  );

  /* ---------- state from native ---------- */
  let state = N?.clipState ? N.clipState() : 'off';
  const say = (t, bad) => { stTxt.textContent = t; stTxt.classList.toggle('bad', !!bad) };
  function drawArm() {
    armBtn.classList.toggle('on', state === 'rec');
    armBtn.classList.toggle('arm', state === 'armed');
    armBtn.textContent = state === 'rec' ? '■ Stop recording' : state === 'armed' ? '● Record now' : '● Arm clip grab';
  }
  armBtn.onclick = () => {
    if (!N?.clipArm) return App.toast('Clip grab works in the R1 app');
    if (state === 'rec' || state === 'armed') N.clipToggle(); else N.clipArm(true);
  };
  window.__clip = (ev, a, b) => {
    if (ev === 'ready') { state = 'armed'; say('Ready. Tap ● Record now to start; tap REC to stop.') }
    else if (ev === 'disarmed') { state = 'ready'; say('Clip grab is off.') }
    else if (ev === 'off') { state = 'off'; say('Capture was switched off.') }
    else if (ev === 'error') { state = N.clipState(); say(a || 'Something went wrong', 1) }
    else if (ev === 'rec') { state = 'rec'; say('Recording…') }
    else if (ev === 'done') {
      state = N.clipState();
      if (a) { say('Saved ' + a + (b ? ' (' + b + ')' : '')); drawList(); if (store.get('clips.autoEdit', true) && !App.Resample?.running && !App.Dig?.busy) { App.show('sounds'); App.Sounds?.setView('clips'); edit(a) } } else say(b || 'Nothing was recorded', 1);
    }
    drawArm();
  };

  /* ---------- list ---------- */
  let clips = [];
  const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function load() { try { clips = JSON.parse(N?.clipList?.() || '[]') } catch { clips = [] } return clips }
  function drawList() {
    load();
    list.replaceChildren(...(clips.length ? clips.map(c => h('button', {class: 'hit', onclick: () => edit(c.name)}, c.name.replace(/\.wav$/i, ''),
      h('small', {}, (c.sec != null ? fmt(c.sec) : '?') + ' · ' + (c.ch === 2 ? 'stereo' : c.ch === 1 ? 'mono' : '') + (c.rate ? ' ' + c.rate / 1000 + ' kHz' : '')))) : [h('p', {class: 'lbl'}, 'No clips yet. Arm, play something, and tap Record now.')]));
    drawSp();
  }
  const url = n => '/clips/' + encodeURIComponent(n);
  async function decode(n) {
    const r = await fetch(url(n)); if (!r.ok) throw new Error('Clip not found');
    return App.ac().decodeAudioData(await r.arrayBuffer());
  }

  /* ---------- import ---------- */
  function wav16(ab) {               // AudioBuffer -> 16-bit stereo WAV bytes
    const n = ab.length, L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L;
    const b = new ArrayBuffer(44 + n * 4), v = new DataView(b);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
    v.setUint32(24, ab.sampleRate, true); v.setUint32(28, ab.sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
    const s = x => { x = Math.max(-1, Math.min(1, x)); return x < 0 ? x * 32768 : x * 32767 };
    for (let i = 0, o = 44; i < n; i++, o += 4) { v.setInt16(o, s(L[i]), true); v.setInt16(o + 2, s(R[i]), true) }
    return new Uint8Array(b);
  }
  async function to48(ab, from = 0, to = ab.length) {   // any AudioBuffer (range) -> 48 kHz stereo AudioBuffer
    const sec = (to - from) / ab.sampleRate, len = Math.max(1, Math.round(sec * RATE));
    const off = new OfflineAudioContext(2, len, RATE), s = off.createBufferSource();
    s.buffer = ab; s.connect(off.destination); s.start(0, from / ab.sampleRate, sec);
    return off.startRendering();
  }
  async function writeClip(name, bytes) {
    const tok = N.clipBegin(name); if (!tok) throw new Error('Could not create the clip');
    const CH = 48 * 1024 * 3;
    for (let i = 0; i < bytes.length; i += CH) {
      let s = ''; const part = bytes.subarray(i, i + CH);
      for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192));
      if (!N.saveChunk(tok, btoa(s))) throw new Error('Writing the clip failed');
      await new Promise(r => setTimeout(r));
    }
    const out = N.clipEnd(tok); if (!out) throw new Error('Closing the clip failed');
    return out;
  }
  async function importBytes(buf, name) {
    if (!N?.clipBegin) throw new Error('Importing clips works in the R1 app');
    const ab = await App.ac().decodeAudioData(buf);
    if (ab.duration > 300) throw new Error('Clips can be up to 5 minutes');
    return writeClip((name || 'import').replace(/\.[^.]+$/, ''), wav16(await to48(ab)));
  }
  pick.onchange = async () => {
    for (const f of [...pick.files]) {
      say('Importing ' + f.name + '…');
      try { say('Imported ' + await importBytes(await f.arrayBuffer(), f.name)) } catch (e) { say(f.name + ': ' + (e.message || 'not readable as audio'), 1) }
    }
    pick.value = ''; drawList();
  };
  window.__importUrl = async (u, name) => {
    const sharing = App.tab === 'sounds' && App.store.get('sounds.view') === 'share';     // leaving Share switches sharing off, and more files may be coming
    if (sharing) App.toast('Receiving ' + name + ' → Clips', 1500); else { App.show('sounds'); App.Sounds?.setView('clips') }
    say('Importing ' + name + '…');
    try { const r = await fetch(u); say('Imported ' + await importBytes(await r.arrayBuffer(), name)) } catch (e) { say('Import failed: ' + (e.message || e), 1) }
    N.importDone?.(u); drawList();
  };

  /** A chopped kit from Eepy Ears (or several shared sounds): a folder in Saved, ready for the pads or the EP. */
  window.__kit = async (list, folder) => {
    let ok = 0; App.toast('Bringing in ' + folder + '…', 2000);
    for (const {u, n} of list) {
      try { const pcm = await App.Lib.fromBytes(await (await fetch(u)).arrayBuffer()); await App.Lib.add({name: n.replace(/\.[^.]+$/, ''), pcm, src: 'chop', folder}); ok++ } catch {}
      N?.importDone?.(u);
    }
    App.show('sounds'); App.Sounds?.setView('saved'); App.toast(ok ? ok + ' chops are in Saved → ' + folder : 'Those sounds could not be opened', 3500);
  };

  /* ---------- editor ---------- */
  let E = null;
  async function edit(name) {
    let ab;
    try { App.toast('Opening…', 900); ab = await decode(name) } catch (e) { return App.toast(e.message || 'Couldn\'t open that clip') }
    E = {name, ab, a: 0, b: ab.length, h: 'b', src: null, peaks: null, match: {}, fx: Object.assign({norm: true, gain: 0, fin: 3, fout: 10, rev: false, semi: 0, trim: true, loop: false}, store.get('clips.prep', {}))};
    const cv = h('canvas', {class: 'wave', width: 640, height: 220}), info = h('div', {class: 'lbl'});
    const nm = h('input', {value: name.replace(/\.wav$/i, ''), maxLength: 50, 'aria-label': 'Name'});
    nm.onchange = () => { const r = N.clipRename(E.name, nm.value); if (r) { E.name = r; drawList() } else App.toast('Rename failed') };
    const hb = h('button', {}), conf = {};
    const btn = (t, f, k) => { const b = h('button', {onclick: f}, t); if (k) conf[k] = b; return b };
    const spRow = h('div', {class: 'row'}, ...[0, 1, 2, 3].map(i => btn('SP-1 ' + (i + 1), () => { sp.slots[i] = E.name; saveSp(); drawSp(); App.toast('Fader ' + (i + 1) + ': ' + E.name) })));
    App.sheet(b => b.append(
      h('div', {class: 'row'}, nm), cv, info,
      h('div', {class: 'row'}, btn('▶ Play', playSel), btn('■', stopSel), hb),
      h('div', {class: 'row'}, btn('Save the cut as a new clip', saveCut)),
      prepBox(),
      h('div', {class: 'row'}, btn('Split into stems', () => { const n = E.name; App.closeSheet(); splitClip(n) }), btn('Chop…', () => { const m = monoSel(); const nm = E.name.replace(/\.wav$/i, ''); const r = E.ab.sampleRate; App.closeSheet(); App.Chop.open(m, r, nm) }), btn('Auto 9', () => { const m = monoSel(); const nm = E.name.replace(/\.wav$/i, '').slice(0, 12); const r = E.ab.sampleRate; App.closeSheet(); App.Chop.auto9(m, r, nm) })),
      h('h3', {}, 'Use the selection'),
      h('div', {class: 'row'}, btn('Send to a KO II slot', () => toLib(true)), btn('Add to Saved sounds', () => toLib(false))),
      h('p', {class: 'lbl'}, 'Both use the selection with the prep settings above, converted for the EP (mono, 46.9 kHz).'),
      h('div', {class: 'lbl'}, 'Put the whole clip on an SP-1 fader:'), spRow,
      h('div', {class: 'row'}, btn('Save .wav to Downloads', () => { const w = N.clipExport(E.name); App.toast(w ? 'Saved to ' + w : 'Couldn\'t save', 3000) })),
      h('div', {class: 'row'}, btn('Delete', () => {
        if (!conf.del.dataset.armed) { conf.del.dataset.armed = 1; conf.del.textContent = 'Tap again to delete'; return }
        N.clipDelete(E.name); sp.slots = sp.slots.map(s => s === E.name ? null : s); saveSp(); App.closeSheet(); drawList();
      }, 'del'))
    ), () => { stopSel(); E = null; App.wheels.sheet = null });
    const setH = () => { hb.textContent = E.h === 'a' ? 'Wheel: start' : 'Wheel: end'; draw() };
    hb.onclick = () => { E.h = E.h === 'a' ? 'b' : 'a'; setH() };
    E.cv = cv; E.info = info; peaks(); setH();
    const pos = ev => clamp(Math.round(App.localPt(ev, cv).x * E.ab.length), 0, E.ab.length);
    cv.onpointerdown = ev => { try { cv.setPointerCapture(ev.pointerId) } catch {} const p = pos(ev); E.h = Math.abs(p - E.a) < Math.abs(p - E.b) ? 'a' : 'b'; move(p); setH() };
    cv.onpointermove = ev => { if (ev.buttons) move(pos(ev)) };
    // Wheel: 10 ms per tick, faster when spun quickly.
    let last = 0, speed = 1;
    App.wheels.sheet = d => {
      if (!E) return; const t = performance.now(); speed = t - last < 90 ? Math.min(speed * 1.35, 40) : 1; last = t;
      move((E.h === 'a' ? E.a : E.b) + d * Math.round(RATE * 0.01 * speed) * (E.ab.sampleRate / RATE));
    };
  }
  function monoSel() {
    const L = E.ab.getChannelData(0), R = E.ab.numberOfChannels > 1 ? E.ab.getChannelData(1) : L, out = new Float32Array(E.b - E.a);
    for (let i = 0; i < out.length; i++) out[i] = (L[E.a + i] + R[E.a + i]) / 2;
    return out;
  }
  function peaks() {
    const W = E.cv.width, L = E.ab.getChannelData(0), R = E.ab.numberOfChannels > 1 ? E.ab.getChannelData(1) : L;
    const per = Math.max(1, Math.floor(L.length / W)), p = new Float32Array(W * 2);
    for (let x = 0; x < W; x++) {
      let mn = 0, mx = 0; const o = x * per, st = Math.max(1, per >> 6);
      for (let i = 0; i < per && o + i < L.length; i += st) { const l = L[o + i], r = R[o + i]; if (l < mn) mn = l; if (r < mn) mn = r; if (l > mx) mx = l; if (r > mx) mx = r }
      p[2 * x] = mn; p[2 * x + 1] = mx;
    }
    E.peaks = p;
  }
  function move(p) {
    const n = E.ab.length;
    if (E.h === 'a') E.a = clamp(Math.round(p), 0, E.b - 1); else E.b = clamp(Math.round(p), E.a + 1, n);
    draw();
  }
  function draw() {
    const {cv, ab, a, b, peaks: pk} = E, g = cv.getContext('2d'), W = cv.width, H = cv.height, n = ab.length, sr = ab.sampleRate;
    g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3a2016'; g.fillRect(a / n * W, 0, (b - a) / n * W, H);
    g.strokeStyle = '#e8e4d8'; g.beginPath();
    for (let x = 0; x < W; x++) { g.moveTo(x + .5, H / 2 - pk[2 * x + 1] * H / 2); g.lineTo(x + .5, H / 2 - pk[2 * x] * H / 2 + 1) }
    g.stroke();
    g.fillStyle = '#ff5a1f'; for (const [p, k] of [[a, 'a'], [b, 'b']]) g.fillRect(p / n * W - (E.h === k ? 2 : 1), 0, E.h === k ? 4 : 2, H);
    E.info.textContent = `Start ${(a / sr).toFixed(2)} s · end ${(b / sr).toFixed(2)} s · ${((b - a) / sr).toFixed(2)} s selected` + ((b - a) / sr > 40 ? ' (KO II slots hold 40 s)' : '');
  }
  function playSel() {
    stopSel(); const ctx = App.ac(), f = prepped(), s = ctx.createBufferSource();
    const b = ctx.createBuffer(1, Math.max(1, f.length), E.ab.sampleRate); b.getChannelData(0).set(f);
    s.buffer = b; s.loop = E.fx.loop; s.connect(ctx.destination); s.start(); E.src = s;
    App.NowPlaying?.set('clip', '🎬 ' + (E.name || 'clip').replace(/\.wav$/i, ''), () => stopSel()); s.addEventListener('ended', () => { if (E.src === s) App.NowPlaying?.clear('clip') });
    { const n = E.ab.length || 1, sr = E.ab.sampleRate; App.Playhead.follow(E.cv || document.querySelector('#snClips canvas.wave'), s, {x0: E.a / n, x1: E.b / n, dur: f.length / sr, loop: E.fx.loop}) }
  }
  /* ---------- prep for the EP: everything here is applied on the way out; the clip itself isn't changed ---------- */
  function prepped() {
    const F = E.fx, sr = E.ab.sampleRate;
    let x = monoSel();
    if (F.trim) {                                     // cut silence off both ends (below -48 dB)
      const th = 0.004; let i = 0, j = x.length - 1;
      while (i < j && Math.abs(x[i]) < th) i++; while (j > i && Math.abs(x[j]) < th) j--;
      x = x.subarray(Math.max(0, i - Math.round(sr * 0.002)), Math.min(x.length, j + Math.round(sr * 0.02)));
    }
    if (F.semi) {                                     // varispeed: pitch and length change together, like the EP
      const r = Math.pow(2, F.semi / 12), n = Math.max(1, Math.floor(x.length / r)), y = new Float32Array(n);
      for (let k = 0; k < n; k++) { const p = k * r, i = p | 0, f = p - i; y[k] = x[i] * (1 - f) + (x[i + 1] ?? x[i]) * f }
      x = y;
    } else x = x.slice();
    if (E.match.match && E.match.bpm) x = App.Match.toTempo(x, sr, E.match.bpm * Math.pow(2, F.semi / 12), App.Clock.bpm);   // keep the groove at the project tempo
    if (F.rev) x.reverse();
    let g = Math.pow(10, F.gain / 20);
    if (F.norm) { let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v)); if (pk > 1e-5) g *= 0.966 / pk }
    const fi = Math.min(x.length >> 1, Math.round(F.fin / 1000 * sr)), fo = Math.min(x.length >> 1, Math.round(F.fout / 1000 * sr));
    for (let k = 0; k < x.length; k++) {
      let e = g; if (k < fi) e *= k / fi; const kk = x.length - 1 - k; if (kk < fo) e *= kk / fo;
      x[k] = Math.max(-1, Math.min(1, x[k] * e));
    }
    return x;
  }
  function prepBox() {
    const F = E.fx, sv = () => store.set('clips.prep', Object.assign({}, F, {semi: 0, rev: false, gain: 0}));
    const ck = (t, k) => { const c = h('input', {type: 'checkbox'}); c.checked = F[k]; c.onchange = () => { F[k] = c.checked; sv() }; return h('label', {class: 'chk'}, c, ' ' + t) };
    const sl = (t, k, min, max, step, unit) => { const o = h('output', {}, F[k] + unit), r = h('input', {type: 'range', min, max, step, value: F[k]}); r.oninput = () => { F[k] = +r.value; o.textContent = F[k] + unit; sv() }; return h('label', {}, t, ' ', o, r) };
    const beats = n => {                                // set the end so the selection is exactly n beats at the current tempo
      const len = Math.round(n * 60 / App.Clock.bpm * E.ab.sampleRate * Math.pow(2, E.fx.semi / 12));
      E.b = clamp(E.a + len, E.a + 1, E.ab.length); draw(); App.toast(n + ' beat' + (n > 1 ? 's' : '') + ' at ' + App.Clock.bpm + ' BPM', 900);
    };
    const zero = () => {                                // nudge start and end onto zero crossings (no clicks)
      const L = E.ab.getChannelData(0), z = p => { for (let d = 0; d < 2000; d++) for (const q of [p + d, p - d]) if (q > 0 && q < L.length && (L[q - 1] <= 0) !== (L[q] <= 0)) return q; return p };
      E.a = z(E.a); E.b = Math.max(E.a + 1, z(E.b)); draw();
    };
    return h('details', {class: 'prep', open: true}, h('summary', {}, 'Prep for the EP'),
      App.Match.panel(() => ({x: monoSel(), rate: E.ab.sampleRate}), E.match),
      h('div', {class: 'row'}, ck('Normalize', 'norm'), ck('Trim silence', 'trim')), h('div', {class: 'row'}, ck('Reverse', 'rev'), ck('Loop preview', 'loop')),
      sl('Gain', 'gain', -12, 12, 1, ' dB'), sl('Pitch (varispeed)', 'semi', -12, 12, 1, ' st'),
      sl('Fade in', 'fin', 0, 200, 1, ' ms'), sl('Fade out', 'fout', 0, 500, 5, ' ms'),
      h('div', {class: 'lbl'}, 'Make the selection a loop at the current tempo:'),
      h('div', {class: 'row'}, ...[1, 2, 4, 8, 16].map(n => h('button', {onclick: () => beats(n)}, n + (n === 1 ? ' beat' : ''))), h('button', {onclick: zero}, '0-cross')));
  }
  function stopSel() { App.NowPlaying?.clear('clip'); try { E?.src?.stop() } catch {} }
  function saveCut() {
    const f = r => Math.round(r * RATE / E.ab.sampleRate);
    const out = N.clipTrim(E.name, f(E.a), f(E.b), '');
    if (out) { App.toast('Saved ' + out); drawList() } else App.toast('Couldn\'t save the cut');
  }
  async function toLib(ko) {
    try {
      const sr = E.ab.sampleRate, f = prepped();
      if (f.length / sr > 60) App.toast('Only the first 60 s go into the library');
      const pcm = await Lib.fromFloat(f, sr);
      const id = await Lib.add({name: E.name.replace(/\.wav$/i, ''), pcm, src: 'clip'});
      App.closeSheet();
      if (ko) App.KO.uploadFromLib(id); else App.toast('In Sounds → Saved');
    } catch (e) { App.toast('Couldn\'t convert: ' + (e.message || e)) }
  }

  /* ---------- monitor mode ---------- */
  const M = {on: false, rec: false, mute: false, poll: 0, devs: {inputs: [], outputs: []}, inId: store.get('mon.in', 0), outId: store.get('mon.out', 0)};
  const monSt = () => { try { return JSON.parse(N.monState()) } catch { return {} } };
  function drawMon() {
    if (!N?.monAvailable) return monBox.replaceChildren(h('p', {class: 'lbl'}, 'Monitor mode works in the R1 app.'));
    if (!N.monAvailable()) return monBox.replaceChildren(h('p', {class: 'lbl'}, 'This build has no monitor mode.'));
    try { M.devs = JSON.parse(N.monDevices()) } catch {}
    const opt = d => h('option', {value: d.id}, d.type + ' · ' + d.name);
    const inS = h('select', {'aria-label': 'Input'}, h('option', {value: 0}, 'Default input'), ...M.devs.inputs.map(opt));
    const outS = h('select', {'aria-label': 'Output'}, h('option', {value: 0}, 'Default output'), ...M.devs.outputs.map(opt));
    const usb = M.devs.inputs.find(d => d.type === 'USB'), bt = M.devs.outputs.find(d => d.type === 'Bluetooth');
    inS.value = M.devs.inputs.some(d => d.id == M.inId) ? M.inId : (usb ? usb.id : 0);
    outS.value = M.devs.outputs.some(d => d.id == M.outId) ? M.outId : (bt ? bt.id : 0);
    inS.onchange = () => { M.inId = +inS.value; store.set('mon.in', M.inId); if (M.on) restartMon() };
    outS.onchange = () => { M.outId = +outS.value; store.set('mon.out', M.outId); if (M.on) restartMon(); drawMon() };
    M.inId = +inS.value; M.outId = +outS.value;
    const outDev = M.devs.outputs.find(d => d.id == M.outId);
    const isBt = outDev ? outDev.type === 'Bluetooth' : !!bt;
    const mute = h('input', {type: 'checkbox', checked: M.mute}); mute.onchange = () => { M.mute = mute.checked; N.monMute(M.mute) };
    monBox.replaceChildren(
      h('label', {}, 'From', inS), h('label', {}, 'To', outS),
      !usb ? h('p', {class: 'lbl bad'}, 'No USB audio input found. Plug in the K.O. II (it needs OS 2.5 or newer for USB audio).') : '',
      isBt ? h('p', {class: 'lbl bad'}, 'Heads up: Bluetooth headphones add a delay you\'ll hear, on top of what\'s shown below. Fine for listening and recording; playing along to it feels late.') : '',
      h('div', {class: 'row'}, h('button', {class: M.on ? 'on' : '', onclick: () => M.on ? stopMon() : startMon()}, M.on ? 'Monitoring · tap to stop' : 'Start monitoring'),
        h('button', {class: M.rec ? 'on' : '', disabled: !M.on, onclick: recMon}, M.rec ? '■ Stop REC' : '● REC')),
      h('div', {class: 'meter'}, h('i', {id: 'monM'})),
      h('div', {class: 'lbl', id: 'monT', role: 'status'}, M.on ? '' : 'Off'),
      h('label', {class: 'row'}, h('span', {}, 'Silent (record without listening)'), h('span', {class: 'nf'}, mute)),
      h('div', {class: 'row'}, h('button', {onclick: drawMon}, 'Refresh devices')));
  }
  function startMon() {
    const e = N.monStart(M.inId, M.outId);
    if (e) { App.toast(e, 4000); return }
    M.on = true; N.monMute(M.mute); drawMon();
    clearInterval(M.poll); M.poll = setInterval(pollMon, 250);
  }
  function restartMon() { if (M.rec) recMon(); N.monStop(); M.on = false; startMon() }
  function stopMon() { if (M.rec) recMon(); N.monStop(); M.on = false; clearInterval(M.poll); drawMon() }
  function recMon() {
    if (!M.rec) { if (N.monRecStart()) M.rec = true; else App.toast('Couldn\'t start recording') }
    else { M.rec = false; const n = N.monRecStop(); if (n) { say('Saved ' + n + ' from the K.O. II'); drawList(); if (store.get('clips.autoEdit', true)) edit(n) } else App.toast('Nothing was recorded') }
    drawMon();
  }
  function pollMon() {
    const x = monSt();
    if (x.disc) { stopMon(); App.toast('The audio device went away; monitor stopped', 3500); return }
    const m = $('monM'); if (m) m.style.width = Math.min(100, Math.sqrt((x.peak || 0) / 32767) * 100) + '%';
    const t = $('monT');
    if (t) t.textContent = '≈' + Math.round(x.latencyMs || 0) + ' ms in the R1 · ' + (x.inRate / 1000) + ' kHz ' + (x.inCh === 1 ? 'mono' : 'stereo')
      + (x.under ? ' · ' + x.under + ' dropouts' : '') + (x.rec ? ' · REC ' + fmt(x.recSec || 0) : '');
  }

  /* ---------- stem splitter ---------- */
  const ST = {threads: store.get('stems.threads', 0), poll: 0, last: null};
  const sst = () => { try { return JSON.parse(N?.stemState?.() || '{}') } catch { return {} } };
  function drawStems() {
    const s = sst();
    if (!N?.stemState || !s.lib) return stemBox.replaceChildren(h('p', {class: 'lbl'}, N?.stemState ? 'This build has no stem splitter.' : 'Stem splitting works in the R1 app.'));
    const cores = s.cores || 4, def = Math.min(4, Math.max(1, cores >> 1));
    const th = h('select', {'aria-label': 'Threads'}, ...[1, 2, 3, 4, 6, 8].filter(n => n <= cores).map(n => h('option', {value: n}, n + (n === def ? ' (default)' : ''))));
    th.value = ST.threads || def; th.onchange = () => { ST.threads = +th.value; store.set('stems.threads', ST.threads) };
    const bar = h('div', {class: 'prog'}, h('i', {id: 'stDl', style: 'width:' + ((s.progress || 0) * 100) + '%'}));
    stemBox.replaceChildren(
      s.phase === 'download' ? h('div', {}, h('div', {class: 'lbl'}, 'Downloading the stem model…'), bar, h('div', {class: 'row'}, h('button', {onclick: () => N.stemCancel()}, 'Cancel download')))
        : s.model ? h('div', {class: 'row'}, h('span', {class: 'lbl'}, 'Model ready (' + s.modelMB + ' MB). Open a clip and tap "Split into stems".'),
            h('button', {class: 'nf', onclick: ev => { const b = ev.currentTarget; if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = 'Tap again'; return } N.stemDeleteModel(); drawStems() }}, 'Delete model'))
        : h('div', {}, h('p', {class: 'lbl'}, 'Splits a clip into drums, bass, vocals and other, right on the R1 with no internet. First it needs the model: an 81 MB download, once.'),
            h('div', {class: 'row'}, h('button', {onclick: () => { if (N.stemDownload()) drawStems() }}, 'Download stem model (81 MB)'))),
      h('label', {class: 'row'}, h('span', {}, 'Worker threads (more is faster but uses more memory and battery)'), h('span', {class: 'nf'}, th)),
      h('details', {}, h('summary', {}, 'About the splitter'),
        h('ul', {}, h('li', {}, 'It runs Meta\'s Demucs v4 (Hybrid Transformer) model through the open-source demucs.cpp engine. Both are MIT-licensed.'),
          h('li', {}, 'The R1\'s chip is slow for this. Trim the clip first: shorter clips finish much sooner. The progress screen shows a time estimate.'),
          h('li', {}, 'Keep Eepy Pal open while it works. The screen stays on until it finishes.'))));
  }
  function splitClip(name) {
    const s = sst();
    if (!s.lib) return App.toast('This build has no stem splitter');
    if (!s.model) { App.toast('Download the stem model first (Sounds → Clips → Stem splitter)', 3500); drawStems(); return }
    const def = Math.min(4, Math.max(1, (s.cores || 4) >> 1));
    const err = N.stemSplit(name, ST.threads || def);
    if (err) { App.toast(err); return false }
    ST.last = name;
    const bar = h('div', {class: 'prog'}, h('i', {})), st = h('div', {class: 'lbl', role: 'status'}, 'Starting…'), eta = h('div', {class: 'big'}, '0%');
    App.sheet(b => b.append(h('h3', {}, 'Splitting ' + name.replace(/\.wav$/i, '')), eta, bar, st,
      h('div', {class: 'row'}, h('button', {onclick: () => { N.stemCancel(); st.textContent = 'Cancelling…' }}, 'Cancel'))), () => {});
    clearInterval(ST.poll);
    ST.poll = setInterval(() => {
      const x = sst(); if (x.phase !== 'split') return;
      const p = x.progress || 0, el = x.elapsed || 0;
      bar.firstChild.style.width = (p * 100).toFixed(1) + '%';
      eta.textContent = Math.floor(p * 100) + '%';
      st.textContent = (x.status || '') + ' · ' + fmt(el) + ' so far' + (p > 0.03 ? ' · about ' + fmt(Math.max(0, el / p - el)) + ' left' : '');
    }, 1000);
  }
  const ORDER = ['drums', 'bass', 'vocals', 'other'];
  window.__stem = e => {
    if (e.ev === 'dl') { const i = $('stDl'); if (i) i.style.width = (e.progress * 100).toFixed(1) + '%' }
    else if (e.ev === 'dlDone') { App.toast(e.error ? (e.error === 'cancelled' ? 'Download cancelled' : 'Download failed: ' + e.error) : 'Stem model ready'); drawStems() }
    else if (e.ev === 'done') {
      clearInterval(ST.poll); App.closeSheet(); drawList();
      if (ST.cb) { const cb = ST.cb; ST.cb = null; return cb(e) }      // someone else (Kit Forge) asked for these stems
      if (!e.ok) return App.toast(e.error === 'cancelled' ? 'Split cancelled' : e.error, 4000);
      const names = e.files.map(f => f.split('/').pop());
      say('Split in ' + fmt(e.seconds) + ': ' + names.map(n => n.replace(/\.wav$/i, '')).join(', '));
      App.sheet(b => b.append(h('h3', {}, 'Stems ready'), h('p', {class: 'lbl'}, names.join(', ')),
        h('div', {class: 'row'}, h('button', {onclick: () => {
          sp.slots = ORDER.map(k => names.find(n => n.endsWith('-' + k + '.wav')) || null);
          sp.name = (ST.last || 'stems').replace(/\.wav$/i, ''); saveSp(); drawSp(); App.closeSheet(); App.toast('Faders: drums, bass, vocals, other');
        }}, 'Put them on SP-1 faders 1–4')),
        h('p', {class: 'lbl'}, 'Cut up a stem: Chop finds the hits, Auto 9 picks nine one-bar sections.'),
        ...ORDER.map(k => { const f = names.find(n => n.endsWith('-' + k + '.wav')); if (!f) return '';
          const go = async auto => { const ab = await decode(f), L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L, m = new Float32Array(ab.length);
            for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
            const nm = f.replace(/-[a-z]+\.wav$/i, '').slice(0, 9) + ' ' + k.slice(0, 3);
            App.closeSheet(); auto ? App.Chop.auto9(m, ab.sampleRate, nm) : App.Chop.open(m, ab.sampleRate, nm) };
          return h('div', {class: 'row'}, h('span', {class: 'lbl', style: 'flex:1;text-transform:capitalize'}, k), h('button', {onclick: () => go(false)}, 'Chop'), h('button', {onclick: () => go(true)}, 'Auto 9')) }),
        h('div', {class: 'row'}, h('button', {onclick: () => App.closeSheet()}, 'Done'))), () => {});
    }
  };

  /* ---------- SP-1 pack ---------- */
  function saveSp() { store.set('sp1', sp) }
  function drawSp() {
    const names = new Set(clips.map(c => c.name));
    sp.slots = sp.slots.map(s => names.has(s) ? s : '');
    const sel = i => {
      const s = h('select', {'aria-label': 'Fader ' + (i + 1)}, h('option', {value: ''}, '— empty —'), ...clips.map(c => h('option', {value: c.name}, c.name.replace(/\.wav$/i, ''))));
      s.value = sp.slots[i] || ''; s.onchange = () => { sp.slots[i] = s.value || null; saveSp() };
      return h('label', {}, 'Fader ' + (i + 1) + (i === 0 ? ' (left)' : i === 3 ? ' (right)' : ''), s);
    };
    const nm = h('input', {value: sp.name, maxLength: 40, 'aria-label': 'Pack name'}); nm.onchange = () => { sp.name = nm.value; saveSp() };
    const bpm = h('input', {value: sp.bpm, inputmode: 'decimal', placeholder: 'BPM (optional)', 'aria-label': 'BPM'}); bpm.onchange = () => { sp.bpm = bpm.value; saveSp() };
    const prog = h('div', {class: 'prog'}, h('i', {}));
    spBox.replaceChildren(
      ...[0, 1, 2, 3].map(sel),
      h('div', {class: 'row'}, nm, bpm),
      h('div', {class: 'row'}, h('button', {onclick: () => buildSp(prog)}, 'Build SP-1 pack')), prog,
      h('details', {}, h('summary', {}, 'Loading it onto the SP-1'),
        h('ul', {}, h('li', {}, 'This makes one 8-channel WAV (24-bit, 48 kHz): fader 1 is channels 1–2, fader 2 is 3–4, and so on. It lands in Downloads/Eepy Pal.'),
          h('li', {}, 'Load it with the stem loader at solderless.engineering in Chrome or Edge on a computer. Uploading replaces what\'s already in that SP-1 slot, so back it up first if you care about it.'),
          h('li', {}, 'Faders that are empty stay silent. Shorter clips are padded with silence; everything starts together at 0:00.'),
          h('li', {}, 'Packer format follows dombeef\'s open-source SP-1 stem packer (Apache-2.0).'))));
  }
  function wav24x8(chs, len) {
    const data = len * 24, b = new Uint8Array(68 + data), v = new DataView(b.buffer);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) };
    w(0, 'RIFF'); v.setUint32(4, 60 + data, true); w(8, 'WAVEfmt '); v.setUint32(16, 40, true);
    v.setUint16(20, 0xFFFE, true); v.setUint16(22, 8, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 24, true);
    v.setUint16(32, 24, true); v.setUint16(34, 24, true); v.setUint16(36, 22, true); v.setUint16(38, 24, true); v.setUint32(40, 0x63F, true);
    [1, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xAA, 0, 0x38, 0x9B, 0x71].forEach((x, i) => v.setUint8(44 + i, x));
    w(60, 'data'); v.setUint32(64, data, true);
    let o = 68;
    for (let i = 0; i < len; i++) for (let c = 0; c < 8; c++) {
      const ch = chs[c], x = ch && i < ch.length ? Math.max(-1, Math.min(1, ch[i])) : 0;
      const s = Math.round(x < 0 ? x * 8388608 : x * 8388607);
      b[o++] = s & 255; b[o++] = (s >> 8) & 255; b[o++] = (s >> 16) & 255;
    }
    return b;
  }
  async function buildSp(prog) {
    const used = sp.slots.filter(Boolean); if (!used.length) return App.toast('Pick at least one clip');
    const bar = prog.firstChild, chs = new Array(8).fill(null); let len = 0;
    try {
      for (let i = 0; i < 4; i++) {
        if (!sp.slots[i]) continue;
        bar.style.width = (i * 20) + '%';
        const ab = await to48(await decode(sp.slots[i]));
        chs[2 * i] = ab.getChannelData(0); chs[2 * i + 1] = ab.getChannelData(1); len = Math.max(len, ab.length);
      }
      bar.style.width = '85%'; await new Promise(r => setTimeout(r, 30));
      const name = (sp.name || 'stems').replace(/[^\w .-]/g, '_') + (sp.bpm ? '_' + String(sp.bpm).replace(/[^\d.]/g, '') + 'bpm' : '') + '.wav';
      const where = await Lib.saveFile(name, wav24x8(chs, len), 'audio/wav');
      bar.style.width = '100%'; App.toast('SP-1 pack saved to ' + where, 3500);
    } catch (e) { App.toast('Pack failed: ' + (e.message || e)) }
    setTimeout(() => bar.style.width = '0', 1500);
  }
  App.SP1 = {wav24x8};

  /* ---------- Ableton Link Audio ---------- */
  const L = {on: false, ch: null, mon: store.get('link.mon', true), out: store.get('link.out', 'auto'), rec: false, timer: 0};
  function drawLink() {
    if (!N?.linkAvailable) return linkBox.replaceChildren(h('p', {class: 'lbl'}, 'Link Audio works in the R1 app.'));
    if (!N.linkAvailable()) return linkBox.replaceChildren(h('p', {class: 'lbl'}, 'This download doesn\'t include Link Audio. Install EP-Pocket-Link.apk to get it (same app, adds the Link library).'));
    const meter = h('div', {class: 'meter'}, h('i', {id: 'lkM'}));
    const chans = h('div', {id: 'lkCh'});
    const monBtn = h('button', {class: 'big' + (L.mon ? ' on' : ''), onclick: () => { L.mon = !L.mon; store.set('link.mon', L.mon); N.linkMonitor(L.mon); drawLink() }}, L.mon ? '🎧 Monitor ON' : '🎧 Monitor OFF');
    const outSel = h('select', {'aria-label': 'Hear Link Audio on'}, ...[['auto', 'Hear it: wherever sound goes'], ['speaker', 'Hear it: R1 speaker'], ['usb', 'Hear it: K.O. II (USB)']].map(([v, t]) => h('option', {value: v, selected: L.out === v}, t)));
    outSel.onchange = () => { L.out = outSel.value; store.set('link.out', L.out); N.linkMonitorOut?.(L.out) };
    linkBox.replaceChildren(
      h('div', {class: 'row'}, h('button', {class: L.on ? 'on' : '', onclick: () => { L.on ? stopLink() : startLink() }}, L.on ? 'Link Audio on' : 'Turn on Link Audio'),
        h('button', {disabled: !L.ch, class: L.rec ? 'on' : '', onclick: recLink}, L.rec ? '■ Stop rec' : '● Record to clip')),
      h('div', {class: 'lbl', id: 'lkSt'}, L.on ? 'Looking for Link Audio on this Wi-Fi…' : 'Off'),
      chans, meter,
      h('div', {class: 'row'}, monBtn, outSel),
      h('p', {class: 'lbl'}, L.mon ? 'You hear the channel live as soon as you pick it. Recording is optional.' : 'Monitoring is off: the channel only goes into recordings.'),
      h('details', {}, h('summary', {}, 'Sending audio from the iPad'),
        h('ul', {}, h('li', {}, 'The R1 and the iPad need to be on the same Wi-Fi.'),
          h('li', {}, 'On the iPad, send audio with Link Audio: Ableton\'s LinkEffekt plug-in (an AUv3 for AUM and similar hosts) or Live 12.4 on a computer.'),
          h('li', {}, 'Turn Link Audio on here, then tap the channel to listen. It plays through the R1, so with the EP plugged in it goes into the EP, ready to sample.'))));
    drawCh();
  }
  function drawCh() {
    const el = $('lkCh'); if (!el || !L.on) return;
    let cs = []; try { cs = JSON.parse(N.linkChannels()) } catch {}
    const peers = N.linkPeers();
    $('lkSt').textContent = (peers > 0 ? peers + ' Link peer' + (peers > 1 ? 's' : '') : 'No Link peers yet') + (cs.length ? '' : ' · no audio channels shared');
    const key = JSON.stringify(cs.map(c => c.id + c.name)) + L.ch;
    if (el.dataset.k === key) return; el.dataset.k = key;
    const sel = h('select', {'aria-label': 'Link Audio input channel'},
      h('option', {value: ''}, cs.length ? '— pick an input channel —' : (peers > 0 ? 'No channels shared yet' : 'Waiting for Link peers…')),
      ...cs.map(c => h('option', {value: c.id, selected: L.ch === c.id}, (c.peer ? c.peer + ' · ' : '') + (c.name || 'Channel'))));
    sel.onchange = () => { const c = cs.find(x => x.id === sel.value); if (c) listen(c); else { N.linkListen(''); L.ch = null; drawLink() } };
    el.replaceChildren(h('label', {class: 'lbl'}, 'Input channel'), sel,
      !cs.length && peers > 0 ? h('p', {class: 'lbl'}, 'Peers are here but nothing is shared yet. In Live: Settings → Link → turn Link Audio on (Live 12.4+). Every track and the Main output then show up here. On iPad, add the LinkEffekt plug-in to a track in AUM.') : '');
  }
  function startLink() {
    if (!App.linkUse('audio', true)) return App.toast('Link Audio couldn\'t start');
    L.on = true; N.linkMonitor(L.mon); N.linkMonitorOut?.(L.out);
    if (App.Clock.src !== 'link' && store.get('link.follow', true)) {          // Link Audio on = follow Live's tempo and play/stop too, and pass them to the EP
      const b = document.querySelector('#t-more [data-s="link"]'); if (b) { b.click(); if (App.Clock.src === 'link') App.toast('Clock now follows Link: Live\'s play / stop starts the EP', 3000) }
    } clearInterval(L.timer); L.timer = setInterval(drawCh, 1000); drawLink();
  }
  function stopLink() { if (L.rec) recLink(); N.linkListen(''); App.linkUse('audio', false); L.on = false; L.ch = null; clearInterval(L.timer); drawLink() }
  function listen(c) { if (N.linkListen(c.id)) { L.ch = c.id; N.linkMonitor(L.mon); N.linkMonitorOut?.(L.out); App.toast((L.mon ? '🎧 Hearing ' : 'Connected to ') + (c.name || 'channel')); drawLink() } else App.toast('Couldn\'t subscribe to that channel') }
  function recLink() {
    if (!L.rec) { if (N.linkRecStart()) { L.rec = true; App.toast('Recording the Link stream') } }
    else { L.rec = false; const n = N.linkRecStop(); App.toast(n ? 'Saved ' + n : 'Nothing came in'); drawList() }
    drawLink();
  }
  App.LinkIn = {get listening() { return L.on && !!L.ch }};
  window.__link = (ev, a, b, c) => {
    if (ev === 'lvl') { const m = $('lkM'); if (m) m.style.width = Math.min(100, Math.sqrt(a / 32768) * 100) + '%'; const s = $('lkSt'); if (s && b) s.dataset.r = b }
    else if (ev === 'rec') { L.rec = false; App.toast(b || ('Saved ' + a)); drawList(); drawLink() }
  };

  App.Clips = {split: (n, cb) => { ST.cb = cb || null; const ok = splitClip(n) !== false && N.stemSplit; if (!ok || !sst().lib || !sst().model) { ST.cb = null; return false } return true }, list: () => load(), stemInfo: () => sst(), edit: n => edit(n), decode: n => decode(n), fromBuffer: async (ab, name) => { const n = await writeClip(name, wav16(await to48(ab))); drawList(); return n }, get monOn() { return M.on }, monRec() { if (!M.on) startMon(); else recMon() }, show() { drawList(); drawArm(); drawLink(); drawStems(); drawMon() }, list: () => load()};
  drawArm();
})();
