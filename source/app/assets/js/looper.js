/* Looper (Sounds → Loop) and "EP is the master".
   Looper: records the K.O. II (over USB, when it's plugged in Android uses it as the input) or the R1's mic, in time with
   the beat. The first pass sets the loop (1/2/4/8 bars); every next pass overdubs a layer. Undo drops the last layer.
   Bounce mixes the layers into one sound for Saved, the KO II or the chopper.
   EP master: Eepy Pal follows the EP's MIDI clock and start/stop, and passes its tempo and start/stop on to Ableton
   Link, so the iPad follows the EP too. */
(() => {
  const {$, h, store, clamp, on} = App;
  const N = App.native;
  const L = Object.assign({bars: 2, lat: -1, dev: ''}, store.get('looper', {}));
  const save = () => store.set('looper', {bars: L.bars, lat: L.lat, dev: L.dev});

  const pane = h('div', {id: 'snLoop', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'loop'}, 'Loop'));

  /* ---------- input: a rolling recording with each sample's exact AudioContext time ---------- */
  let stream = null, srcNode = null, proc = null, sink = null, rollL = null, rollR = null, rollEnd = 0, sr = 48000, meter = 0;
  const ROLL_S = 70;
  async function openInput() {
    if (proc) return true;
    const ctx = App.ac(); sr = ctx.sampleRate;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {deviceId: L.dev ? {exact: L.dev} : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2}});
    } catch (e) { App.toast('No input: ' + (e.message || e), 2500); return false }
    srcNode = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(2048, 2, 2);
    rollL = new Float32Array(sr * ROLL_S); rollR = new Float32Array(sr * ROLL_S);
    proc.onaudioprocess = e => {
      const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
      const start = Math.round(e.playbackTime * sr);              // absolute sample index of this block
      let pk = 0;
      for (let i = 0; i < a.length; i++) { const k = (start + i) % rollL.length; rollL[k] = a[i]; rollR[k] = b[i]; pk = Math.max(pk, Math.abs(a[i])) }
      rollEnd = start + a.length; meter = Math.max(pk, meter * 0.9);
    };
    sink = ctx.createGain(); sink.gain.value = 0;
    srcNode.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
    return true;
  }
  function closeInput() { try { stream?.getTracks().forEach(t => t.stop()) } catch {} try { proc?.disconnect(); srcNode?.disconnect() } catch {} stream = proc = srcNode = null }
  function grab(fromTime, len) {                                  // stereo slice from the rolling recording
    const a = Math.round(fromTime * sr), l = new Float32Array(len), r = new Float32Array(len);
    for (let i = 0; i < len; i++) { const k = ((a + i) % rollL.length + rollL.length) % rollL.length; l[i] = rollL[k]; r[i] = rollR[k] }
    return [l, r];
  }
  const latency = () => L.lat >= 0 ? L.lat / 1000 : (App.ac().baseLatency || 0.01) + (App.ac().outputLatency || 0.03) + 0.02;

  /* ---------- the loop ---------- */
  const S = {layers: [], len: 0, t0: 0, node: null, state: 'idle', recAt: 0, armT: 0};
  const barSec = () => 4 * 60 / App.Clock.bpm;
  function mix() {
    const ctx = App.ac(), b = ctx.createBuffer(2, Math.max(1, S.len), sr);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (const ly of S.layers) { const s = ly[c]; for (let i = 0; i < S.len; i++) d[i] += s[i] } }
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); if (pk > 0.98) for (let i = 0; i < d.length; i++) d[i] *= 0.98 / pk }
    return b;
  }
  function restartPlayback(at) {
    try { S.node?.stop(at) } catch {}
    if (!S.layers.length) { S.node = null; return }
    const ctx = App.ac(), n = ctx.createBufferSource(); n.buffer = mix(); n.loop = true; n.connect(App.bus());
    const off = ((at - S.t0) % (S.len / sr) + S.len / sr) % (S.len / sr);
    n.start(at, off); S.node = n;
  }
  // The next bar line in AudioContext time: from the sequencer when it's running, else "now".
  let nextBar = null;
  App.onFirst('tick', t => { if (!App.Seq.playing) return; const rel = t.n - App.Seq.startN; if (rel >= 0 && rel % 96 === 0) nextBar = performance.now() + t.delay + 96 * t.ms });      // no audio clock here: starting the audio engine on the first beat stalls the arp
  function nextBoundary() {
    const now = App.ac().currentTime;
    if (S.len) { const per = S.len / sr; return S.t0 + Math.ceil((now + 0.05 - S.t0) / per) * per }
    const nb = nextBar && now + (nextBar - performance.now()) / 1000; if (App.Seq.playing && nb && nb > now + 0.03) return nb;
    return now + 0.15;
  }
  async function rec() {
    if (S.state === 'rec' || S.state === 'armed') return stopRec();
    if (!(await openInput())) return;
    const at = nextBoundary(), len = S.len || Math.round(L.bars * barSec() * sr);
    S.state = 'armed'; S.recAt = at; S.recLen = len; draw();
    const wait = Math.max(0, (at - App.ac().currentTime) * 1000);
    clearTimeout(S.armT);
    S.armT = setTimeout(() => { S.state = 'rec'; draw(); S.armT = setTimeout(finishPass, len / sr * 1000 + latency() * 1000 + 150) }, wait);
  }
  function finishPass() {
    const lat = latency(), ly = grab(S.recAt + lat, S.recLen);
    if (!S.len) { S.len = S.recLen; S.t0 = S.recAt }
    S.layers.push(ly); S.state = 'idle';
    restartPlayback(App.ac().currentTime + 0.02);
    App.toast('Layer ' + S.layers.length + ' added', 900); draw();
  }
  function stopRec() { clearTimeout(S.armT); S.state = 'idle'; draw() }
  function undo() { if (!S.layers.length) return; S.layers.pop(); if (!S.layers.length) { S.len = 0; try { S.node?.stop() } catch {} S.node = null } else restartPlayback(App.ac().currentTime + 0.02); draw() }
  function clear() { clearTimeout(S.armT); S.layers = []; S.len = 0; S.state = 'idle'; try { S.node?.stop() } catch {} S.node = null; draw() }
  async function bounce(to) {
    if (!S.layers.length) return App.toast('Record something first');
    const b = mix(), L0 = b.getChannelData(0), R0 = b.getChannelData(1), m = new Float32Array(b.length);
    for (let i = 0; i < m.length; i++) m[i] = (L0[i] + R0[i]) / 2;
    const name = 'loop ' + new Date().toTimeString().slice(0, 5);
    if (to === 'chop') return App.Chop.open(m, sr, name);
    const id = await App.Lib.add({name, pcm: await App.Lib.fromFloat(m, sr), src: 'loop'});
    if (to === 'ko') App.KO.uploadMany([id], 'Yours'); else App.toast('Loop saved to Sounds → Saved');
  }

  /* ---------- EP as the master clock (also drives Ableton Link) ---------- */
  const M = {on: store.get('epMaster', false)};
  let relaying = false, lastT = 0;
  function setMaster(onOff) {
    M.on = onOff; store.set('epMaster', onOff);
    const C = App.Clock;
    if (onOff) {
      // Same hand-over as picking "Follow the EP" in CONF: the Link loop or the R1's own clock must stop ticking,
      // or the sequencers would hear two clocks at once.
      if (C.src === 'link') C.linkOff(); else if (C.src === 'int' && C.run) C.halt();
      C.src = 'ext'; store.set('clockSrc', 'ext');
      if (!relaying) relaying = !!(N?.linkStart && App.linkUse('epmaster', true));
    } else { if (relaying) App.linkUse('epmaster', false); relaying = false; if (C.src === 'ext') { C.run = false; C.src = 'int'; store.set('clockSrc', 'int'); if (C.users.size && !C.run) C.start(); C.keep() } }
    App.emit?.('clocksrc'); drawMaster();
  }
  on('tick', t => {
    if (!M.on || !relaying || t.n % 24) return;
    const bpm = App.Clock.extBpm; if (!bpm) return;
    const r = Math.round(bpm * 10) / 10; if (Math.abs(r - lastT) >= 0.3) { lastT = r; N.linkTempo?.(r) }
  });
  on('extstart', () => { if (M.on && relaying) N.linkPlay?.(true) });
  on('extstop', () => { if (M.on && relaying) N.linkPlay?.(false) });
  if (M.on) setTimeout(() => setMaster(true), 800);
  on('clocksrc', () => {                                         // picked another clock in CONF: the EP is no longer the master
    if (!M.on || App.Clock.src === 'ext') return;
    M.on = false; store.set('epMaster', false); if (relaying) App.linkUse('epmaster', false); relaying = false; drawMaster();
  });
  function drawMaster() {
    const b = $('epMasterBox'); if (!b) return;
    const bpm = App.Clock.extBpm;
    b.replaceChildren(
      h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = M.on; c.onchange = () => setMaster(c.checked); return c })(), ' The K.O. II is the master'),
      h('p', {class: 'lbl'}, M.on ? (bpm ? 'Following the EP at ' + bpm.toFixed(1) + ' BPM' + (relaying ? ', and passing it on to Ableton Link (the iPad follows).' : '.') : 'Waiting for the EP\'s clock. On the EP, turn on MIDI clock out: system settings, code 102.')
        : 'Tick this and the EP\'s tempo, play and stop run everything: Eepy Pal\'s sequencers, the looper, and (over Link) the iPad. On the EP, set MIDI clock out: system settings, code 102.'));
  }
  setInterval(() => { if (M.on && App.tab === 'more') drawMaster() }, 1500);

  /* ---------- UI ---------- */
  async function devices() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput') } catch { return [] }
  }
  async function draw() {
    const devs = await devices();
    const devSel = h('select', {'aria-label': 'Input'}, h('option', {value: ''}, 'Default input (the EP if plugged in)'), ...devs.filter(d => d.deviceId && d.deviceId !== 'default').map(d => h('option', {value: d.deviceId}, d.label || 'Input ' + d.deviceId.slice(0, 4))));
    devSel.value = L.dev; devSel.onchange = () => { L.dev = devSel.value; save(); closeInput() };
    const barSel = h('div', {class: 'seg'}, ...[1, 2, 4, 8].map(b => h('button', {'aria-pressed': L.bars === b, disabled: !!S.len, onclick: () => { L.bars = b; save(); draw() }}, b + (b > 1 ? ' bars' : ' bar'))));
    const lat = h('input', {type: 'range', min: 0, max: 300, value: Math.round(latency() * 1000), 'aria-label': 'Latency'}); lat.onchange = () => { L.lat = +lat.value; save(); draw() };
    const st = S.state === 'rec' ? '● Recording layer ' + (S.layers.length + 1) : S.state === 'armed' ? '… starts on the next ' + (S.len ? 'loop' : 'bar') : S.layers.length ? '↻ ' + S.layers.length + ' layer' + (S.layers.length > 1 ? 's' : '') + ' · ' + (S.len / sr).toFixed(1) + ' s' : 'Empty';
    pane.replaceChildren(
      h('div', {class: 'loopstate' + (S.state === 'rec' ? ' rec' : '')}, st),
      h('button', {class: 'loopbig' + (S.state !== 'idle' ? ' on' : ''), onclick: rec}, S.state === 'rec' || S.state === 'armed' ? '■ STOP' : S.layers.length ? '⏺ OVERDUB' : '⏺ RECORD'),
      barSel,
      h('div', {class: 'row'}, h('button', {onclick: undo, disabled: !S.layers.length}, '↶ Undo layer'), h('button', {onclick: clear, disabled: !S.layers.length && S.state === 'idle'}, 'Clear')),
      h('div', {class: 'row'}, h('button', {onclick: () => bounce('saved')}, '→ Saved'), h('button', {onclick: () => bounce('ko')}, '→ KO II'), h('button', {onclick: () => bounce('chop')}, 'Chop')),
      h('label', {}, 'Input', devSel),
      h('label', {}, 'Timing fix ' + Math.round(latency() * 1000) + ' ms', lat),
      h('p', {class: 'lbl'}, 'Recording starts on the next bar (or the next loop when overdubbing), so it stays on the grid. Turn up the timing fix if layers land late.'));
  }
  App.Looper = {rec, undo, clear, draw, show: draw};
  App.EPMaster = {set: setMaster, get on() { return M.on }, draw: drawMaster};
})();
