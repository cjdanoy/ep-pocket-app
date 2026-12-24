/* Master bus + Glitch: pick any mix of effects, set how much of each, then hold the big pad
   (or the side button) and ride the wheel. Works on two levels at once:
   - audio: everything Eepy Pal plays itself (synth, R1 pads) runs through the master bus
   - MIDI: the sequencers' clock is remapped (repeat, freeze, half-time) and notes to the EP get echoes / gating
*/
(() => {
  const {$, h, store, clamp, on, emit} = App;

  /* ================= master bus ================= */
  const M = {};
  function curveDrive(amt) { const n = 1024, c = new Float32Array(n), k = 1 + amt * 40; for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k) } return c }
  function curveCrush(amt) { const n = 4096, c = new Float32Array(n), st = Math.round(2 ** (16 - amt * 13)); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * st) / st } return c }
  App.Master = {
    build(ctx, input) {
      M.ctx = ctx;
      M.filter = ctx.createBiquadFilter(); M.filter.type = 'lowpass'; M.filter.frequency.value = 20000; M.filter.Q.value = 0.7;
      M.hp = ctx.createBiquadFilter(); M.hp.type = 'highpass'; M.hp.frequency.value = 10;
      M.shaper = ctx.createWaveShaper();
      M.pre = ctx.createGain();
      M.dry = ctx.createGain();
      // freeze / repeat: a delay line that records a slice, then loops it with feedback 1
      M.recG = ctx.createGain(); M.recG.gain.value = 0;
      M.loop = ctx.createDelay(4); M.loop.delayTime.value = 0.125;
      M.loopFb = ctx.createGain(); M.loopFb.gain.value = 0;
      M.loopOut = ctx.createGain(); M.loopOut.gain.value = 0;
      // tape stop / pitch dive: a delay whose time ramps (Doppler)
      M.tape = ctx.createDelay(6); M.tape.delayTime.value = 0;
      M.tapeG = ctx.createGain(); M.tapeG.gain.value = 0;
      // echo throw
      M.echo = ctx.createDelay(2); M.echo.delayTime.value = 0.25;
      M.echoFb = ctx.createGain(); M.echoFb.gain.value = 0.5;
      M.echoSend = ctx.createGain(); M.echoSend.gain.value = 0;
      M.echoTone = ctx.createBiquadFilter(); M.echoTone.frequency.value = 3500;
      M.gate = ctx.createGain();
      M.pan = ctx.createStereoPanner();
      M.vol = ctx.createGain();
      input.connect(M.filter).connect(M.hp).connect(M.shaper).connect(M.pre);
      M.pre.connect(M.dry).connect(M.gate);
      M.pre.connect(M.recG).connect(M.loop); M.loop.connect(M.loopFb).connect(M.loop); M.loop.connect(M.loopOut).connect(M.gate);
      M.pre.connect(M.tape).connect(M.tapeG).connect(M.gate);
      M.pre.connect(M.echoSend).connect(M.echo); M.echo.connect(M.echoTone).connect(M.echoFb).connect(M.echo); M.echoTone.connect(M.gate);
      M.gate.connect(M.pan).connect(M.vol).connect(ctx.destination);
      return true;
    },
    /** Mod-matrix friendly setters (values 0..1 unless noted). */
    set(name, v) {
      if (!M.ctx) App.bus();
      const t = M.ctx.currentTime;
      if (name === 'cutoff') M.filter.frequency.setTargetAtTime(30 * Math.pow(20000 / 30, clamp(v, 0, 1)), t, 0.02);
      else if (name === 'res') M.filter.Q.setTargetAtTime(0.7 + clamp(v, 0, 1) * 18, t, 0.02);
      else if (name === 'hp') M.hp.frequency.setTargetAtTime(10 * Math.pow(400, clamp(v, 0, 1)), t, 0.02);
      else if (name === 'vol') M.vol.gain.setTargetAtTime(clamp(v, 0, 1.5), t, 0.02);
      else if (name === 'pan') M.pan.pan.setTargetAtTime(clamp(v * 2 - 1, -1, 1), t, 0.02);
      else if (name === 'drive') M.shaper.curve = v > 0.02 ? curveDrive(v) : null;
    }
  };

  /* ================= glitch engine ================= */
  const FX = [
    ['repeat', 'Beat repeat', 'Loops the last slice: amount picks the slice (1/4 → 1/32). Hits the sequencers and the synth.'],
    ['freeze', 'Freeze', 'Holds a tiny slice and smears it.'],
    ['half', 'Half-time', 'Sequencers play at half speed.'],
    ['tape', 'Tape stop', 'Pitch dives like a deck powering down (audio).'],
    ['filter', 'Filter sweep', 'Low-pass closes with the amount; also moves the EP\'s FX knob.'],
    ['crush', 'Crush', 'Bit-crush the audio.'],
    ['echo', 'Echo throw', 'Echoes on audio and repeats on the EP\'s notes.'],
    ['gate', 'Stutter gate', 'Chops the sound on and off in 1/16s; drops some EP notes.']
  ];
  const G = Object.assign({on: {repeat: true, filter: true}, amt: {repeat: .5, freeze: .5, half: 1, tape: .6, filter: .6, crush: .5, echo: .5, gate: .5}, intensity: 1, latch: false},
    store.get('glitch', {}));
  const save = () => store.set('glitch', G);
  let active = false, anchor = 0, anchorSet = false, gateT = 0;
  const level = k => G.on[k] ? G.amt[k] * G.intensity : 0;
  const repeatLen = () => { const a = level('repeat'); return a <= 0 ? 0 : [24, 12, 6, 3][Math.min(3, Math.floor(a * 4))] };   // ticks

  // Clock remap: called for every tick before anyone hears it.
  function tickMap(t) {
    if (!active) { anchorSet = false; return t }
    if (!anchorSet) { anchorSet = true; anchor = t.n; const L = level('freeze') > 0 ? 3 : repeatLen(); if (L) anchor = t.n - (t.n % L) }
    let n = t.n, ms = t.ms;
    if (level('half') > 0) { const d = n - anchor; if (d % 2) return null; n = anchor + d / 2; ms *= 2 }
    const L = level('freeze') > 0 ? 3 : repeatLen();
    if (L) n = anchor + ((n - anchor) % L + L) % L;
    return {n, delay: t.delay, ms, glitch: true};
  }
  // Note-level: echoes and gating on hits going to the EP
  const rawHit = App.hit;
  App.hit = (n, vel, ch, delay = 0, len) => {
    if (active && level('gate') > 0) {
      const step = App.Clock.tickMs() * 6, when = performance.now() + delay;
      if (Math.floor(when / step) % 2 && Math.random() < level('gate') + 0.2) return;
    }
    rawHit(n, vel, ch, delay, len);
    if (active && level('echo') > 0) {
      const gap = App.Clock.tickMs() * 6 * (level('echo') > 0.5 ? 1 : 2);
      for (let k = 1; k <= 3; k++) { const v = Math.round(vel * Math.pow(0.55, k)); if (v > 4) rawHit(n, v, ch, delay + gap * k, len) }
    }
  };

  function engage(on) {
    if (on === active) return;
    active = on; anchorSet = false; App.bus();
    const t = M.ctx.currentTime, tick = App.Clock.tickMs() / 1000;
    for (const n of [M.recG, M.loopFb, M.loopOut, M.dry, M.tapeG]) n.gain.cancelScheduledValues(t);     // a quick tap: drop what the press had queued up
    // audio: repeat / freeze
    const slice = level('freeze') > 0 ? 0.03 + (1 - level('freeze')) * 0.04 : repeatLen() * tick;
    if (on && slice) {
      M.loop.delayTime.setValueAtTime(clamp(slice, 0.01, 3.9), t);
      M.recG.gain.setValueAtTime(1, t); M.recG.gain.setValueAtTime(0, t + slice);
      M.loopFb.gain.setValueAtTime(0, t); M.loopFb.gain.setValueAtTime(0.98, t + slice);
      M.loopOut.gain.setValueAtTime(0, t); M.loopOut.gain.setValueAtTime(1, t + slice);
      M.dry.gain.setValueAtTime(1, t); M.dry.gain.setValueAtTime(level('freeze') > 0 ? 0.15 : 0, t + slice);
    } else {
      M.recG.gain.setValueAtTime(0, t); M.loopFb.gain.setTargetAtTime(0, t, 0.01); M.loopOut.gain.setTargetAtTime(0, t, 0.01); M.dry.gain.setTargetAtTime(1, t, 0.01);
    }
    // tape stop
    if (on && level('tape') > 0) {
      const dur = 0.3 + level('tape') * 1.5;
      M.dry.gain.setValueAtTime(0, t); M.tapeG.gain.setValueAtTime(1, t);
      M.tape.delayTime.cancelScheduledValues(t); M.tape.delayTime.setValueAtTime(0, t);
      M.tape.delayTime.setValueCurveAtTime(new Float32Array(32).map((_, i) => Math.pow(i / 31, 2) * dur * 0.5), t, dur);
      M.tapeG.gain.setValueAtTime(1, t + dur * 0.95); M.tapeG.gain.linearRampToValueAtTime(0, t + dur);
    } else if (!on) { M.tapeG.gain.setTargetAtTime(0, t, 0.01); M.tape.delayTime.cancelScheduledValues(t); M.tape.delayTime.setValueAtTime(0, t) }
    // filter sweep + EP FX knob
    if (G.on.filter) {
      App.Master.set('cutoff', on ? 1 - level('filter') * 0.85 : 1);
      M.filter.Q.setTargetAtTime(on ? 0.7 + level('filter') * 6 : 0.7, t, 0.03);
      if (App.out) App.cc(12, on ? Math.round(64 + level('filter') * 63) : 64, App.Pads.settings.ch);
    }
    // crush
    M.shaper.curve = on && level('crush') > 0 ? curveCrush(level('crush')) : null;
    // echo throw
    M.echoSend.gain.setTargetAtTime(on ? level('echo') : 0, t, 0.02);
    M.echo.delayTime.setValueAtTime(App.Clock.tickMs() * 6 / 1000 * (level('echo') > 0.5 ? 1 : 2), t);
    M.echoFb.gain.setValueAtTime(0.35 + level('echo') * 0.5, t);
    // gate
    clearInterval(gateT);
    if (on && level('gate') > 0) {
      let k = 0; const step = App.Clock.tickMs() * 6;
      gateT = setInterval(() => { M.gate.gain.setTargetAtTime(k++ % 2 ? 1 - level('gate') : 1, M.ctx.currentTime, 0.002) }, step / 2);
    } else M.gate.gain.setTargetAtTime(1, t, 0.005);
    emit('glitch', active); draw();
  }

  /* ================= UI (Pads → Glitch) ================= */
  const root = $('t-pads');
  const box = h('div', {id: 'pGlitch', hidden: true});
  root.append(box);
  function draw() {
    if (box.hidden) return;
    const pad = h('button', {class: 'glpad' + (active ? ' on' : '')}, active ? 'GLITCHING' : 'HOLD TO GLITCH');
    pad.addEventListener('pointerdown', e => { e.preventDefault(); try { pad.setPointerCapture(e.pointerId) } catch {} if (G.latch) engage(!active); else engage(true) });
    const up = () => { if (!G.latch) engage(false) };
    pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
    box.replaceChildren(
      pad,
      h('div', {class: 'row'},
        h('div', {class: 'lbl'}, 'Wheel: intensity ' + Math.round(G.intensity * 100) + '%'),
        h('label', {class: 'row nf'}, h('span', {}, 'Latch'), h('span', {class: 'nf'}, h('input', {type: 'checkbox', checked: G.latch, onchange: e => { G.latch = e.target.checked; save(); if (!G.latch) engage(false) }})))),
      ...FX.map(([k, name, tip]) => {
        const r = h('input', {type: 'range', min: 0, max: 100, value: G.amt[k] * 100, 'aria-label': name + ' amount'});
        r.oninput = () => { G.amt[k] = r.value / 100; save(); if (active) { engage(false); engage(true) } };
        const t = h('input', {type: 'checkbox', checked: !!G.on[k], 'aria-label': name, onchange: e => { G.on[k] = e.target.checked; save() }});
        return h('div', {class: 'glrow', title: tip}, t, h('span', {class: 'gln'}, name), r);
      }),
      h('p', {class: 'lbl'}, 'Pick effects and how much of each. Hold the pad (or set the side button to Glitch in More) and they all hit at once. Audio effects work on Eepy Pal\'s own sound; repeat, freeze, half-time, echo and gate also hit the beats it sends to the EP.'));
  }
  App.Glitch = {
    get tickMap() { return active ? tickMap : null },
    engage, get active() { return active }, draw,
    wheel(d) { G.intensity = clamp(G.intensity + d * 0.05, 0, 1); save(); if (active) { engage(false); engage(true) } draw(); App.toast('Intensity ' + Math.round(G.intensity * 100) + '%', 600) },
    setIntensity(v) { G.intensity = clamp(v, 0, 1) },
    G
  };
  on('glitch', () => {});
})();
