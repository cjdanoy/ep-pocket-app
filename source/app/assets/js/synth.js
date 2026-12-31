/* Built-in sound engine: a deep subtractive/FM synth and a layered drum synth, both in Web Audio.
   Plays live from its keyboard, the chord pad and Euclid lanes, and renders sounds into samples
   for the KO II or the R1 pads. */
(() => {
  const {$, h, store, clamp, on} = App;

  /* ================= patches ================= */
  const SYN = () => ({
    kind: 'synth', name: 'Init',
    osc: [{on: 1, wave: 'sawtooth', oct: 0, semi: 0, fine: 0, level: 0.7}, {on: 1, wave: 'square', oct: 0, semi: 0, fine: 7, level: 0.4}, {on: 0, wave: 'sine', oct: -1, semi: 0, fine: 0, level: 0.5}],
    noise: 0, fm: {amt: 0, ratio: 2}, ring: 0,
    uni: {voices: 1, detune: 15, spread: 0.6},
    filt: {type: 'lowpass', cut: 2400, res: 3, env: 2500, key: 0.4, drive: 0},
    aenv: {a: 0.005, d: 0.3, s: 0.7, r: 0.35}, fenv: {a: 0.005, d: 0.3, s: 0.25, r: 0.35}, penv: {amt: 0, d: 0.08},
    lfo: [{wave: 'sine', rate: 4, dest: 'off', amt: 0}, {wave: 'triangle', rate: 0.3, dest: 'off', amt: 0}],
    fx: {drive: 0, crush: 0, chorus: 0, delay: 0, time: 0.3, fb: 0.35, rev: 0.12, size: 2.2, width: 0.5},
    vol: 0.8, vel: 0.6, glide: 0, mono: 0
  });
  const DRUM = () => ({
    kind: 'drum', name: 'Init drum', tune: 0, decay: 1, drive: 0, tone: 12000, vol: 0.9,
    body: {on: 1, wave: 'sine', f: 55, pamt: 30, pdec: 0.05, dec: 0.45, level: 1},
    noise: {on: 0, type: 'bandpass', f: 3500, q: 0.8, dec: 0.15, level: 0.6},
    click: {on: 1, dec: 0.004, level: 0.5},
    metal: {on: 0, f: 400, dec: 0.08, hp: 7000, level: 0.5},
    fx: {drive: 0, crush: 0, chorus: 0, delay: 0, time: 0.3, fb: 0.3, rev: 0.05, size: 1.2, width: 0.3}
  });
  const merge = (base, p) => { const o = base(); for (const k in p) o[k] = (p[k] && typeof p[k] === 'object' && !Array.isArray(p[k])) ? Object.assign(o[k] || {}, p[k]) : p[k]; return o };
  const S_ = (name, p) => merge(SYN, Object.assign({name}, p));
  const D_ = (name, p) => merge(DRUM, Object.assign({name}, p));
  const osc = (wave, oct, semi, fine, level, on = 1) => ({on, wave, oct, semi, fine, level});
  const PRESETS = [
    S_('Warm pad', {osc: [osc('sawtooth', 0, 0, -6, .6), osc('sawtooth', 0, 0, 6, .6), osc('triangle', -1, 0, 0, .4)], uni: {voices: 3, detune: 18, spread: .8}, filt: {cut: 1200, res: 1, env: 900, key: .3}, aenv: {a: .6, d: 1, s: .8, r: 1.6}, fenv: {a: .8, d: 1.2, s: .4, r: 1.5}, lfo: [{wave: 'sine', rate: .25, dest: 'cut', amt: .25}, {wave: 'triangle', rate: 5, dest: 'pitch', amt: .04}], fx: {chorus: .5, rev: .45, size: 3.5, delay: .15}}),
    S_('Supersaw lead', {osc: [osc('sawtooth', 0, 0, 0, .7), osc('sawtooth', 1, 0, 3, .3), osc('square', -1, 0, 0, .2)], uni: {voices: 5, detune: 25, spread: .9}, filt: {cut: 4500, res: 2, env: 3000}, aenv: {a: .01, d: .3, s: .8, r: .3}, glide: .04, fx: {delay: .25, time: .375, rev: .2}}),
    S_('Sub bass', {osc: [osc('sine', -1, 0, 0, 1), osc('triangle', -1, 0, 0, .3), osc('square', 0, 0, 0, 0, 0)], filt: {cut: 700, res: .5, env: 200}, aenv: {a: .005, d: .2, s: .9, r: .15}, fx: {rev: 0, drive: .15}}),
    S_('Acid', {osc: [osc('sawtooth', -1, 0, 0, .8), osc('square', -1, 0, 0, 0, 0), osc('sine', 0, 0, 0, 0, 0)], filt: {cut: 350, res: 16, env: 4200, key: .2, drive: .4}, fenv: {a: .001, d: .18, s: 0, r: .1}, aenv: {a: .002, d: .25, s: .6, r: .08}, fx: {drive: .3, delay: .2, time: .1875, fb: .45, rev: .05}, mono: 1, glide: .06}),
    S_('Reese', {osc: [osc('sawtooth', -1, 0, -12, .6), osc('sawtooth', -1, 0, 12, .6), osc('sine', -2, 0, 0, .5)], filt: {cut: 900, res: 3, env: 300}, lfo: [{wave: 'sine', rate: .4, dest: 'cut', amt: .35}, {wave: 'sine', rate: 0.2, dest: 'off', amt: 0}], aenv: {a: .01, d: .2, s: 1, r: .2}, fx: {drive: .25, chorus: .3}}),
    S_('FM bell', {osc: [osc('sine', 1, 0, 0, .8), osc('sine', 0, 0, 0, 0, 0), osc('sine', 0, 0, 0, 0, 0)], fm: {amt: 3.5, ratio: 3.5}, filt: {type: 'lowpass', cut: 12000, res: .5, env: 0}, aenv: {a: .001, d: 1.2, s: 0, r: 1.2}, lfo: [{wave: 'sine', rate: .3, dest: 'fm', amt: .3}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], fx: {rev: .4, size: 3, delay: .2}}),
    S_('FM e-piano', {osc: [osc('sine', 0, 0, 0, .8), osc('sine', 1, 0, 3, .15), osc('sine', 0, 0, 0, 0, 0)], fm: {amt: 1.4, ratio: 1}, filt: {cut: 6000, env: 0, res: .5}, aenv: {a: .002, d: 1.5, s: .2, r: .5}, lfo: [{wave: 'sine', rate: 4.5, dest: 'amp', amt: .15}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], fx: {chorus: .35, rev: .25}}),
    S_('Pluck', {osc: [osc('sawtooth', 0, 0, 0, .6), osc('square', 0, 0, 5, .4), osc('sine', 1, 0, 0, .2)], filt: {cut: 500, res: 5, env: 6000}, fenv: {a: .001, d: .15, s: 0, r: .2}, aenv: {a: .001, d: .35, s: 0, r: .3}, fx: {delay: .3, time: .25, fb: .4, rev: .25}}),
    S_('Hoover', {osc: [osc('sawtooth', 0, 0, 0, .6), osc('sawtooth', -1, 0, 0, .5), osc('square', 0, 7, 0, .2)], uni: {voices: 5, detune: 45, spread: 1}, penv: {amt: -7, d: .25}, filt: {cut: 3000, res: 2, env: 1500}, lfo: [{wave: 'sine', rate: 6, dest: 'pitch', amt: .15}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], fx: {chorus: .6, rev: .3}}),
    S_('Chip square', {osc: [osc('square', 0, 0, 0, .6), osc('square', 1, 0, 0, .15), osc('sine', 0, 0, 0, 0, 0)], filt: {cut: 14000, res: .3, env: 0}, aenv: {a: .001, d: .1, s: .6, r: .05}, lfo: [{wave: 'square', rate: 12, dest: 'pitch', amt: .12}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], fx: {crush: .5, rev: .1}}),
    S_('Brass stab', {osc: [osc('sawtooth', 0, 0, -4, .6), osc('sawtooth', 0, 0, 4, .6), osc('square', -1, 0, 0, .3)], filt: {cut: 600, res: 2, env: 3500}, fenv: {a: .04, d: .3, s: .5, r: .2}, aenv: {a: .03, d: .2, s: .8, r: .2}, fx: {rev: .3, chorus: .2}}),
    S_('Glass choir', {osc: [osc('triangle', 0, 0, 0, .5), osc('sine', 1, 7, 0, .3), osc('sawtooth', 0, 0, 9, .2)], noise: .05, uni: {voices: 3, detune: 10, spread: .7}, filt: {type: 'bandpass', cut: 1600, res: 2, env: 600}, aenv: {a: .8, d: 1, s: .7, r: 2}, lfo: [{wave: 'sine', rate: .15, dest: 'cut', amt: .3}, {wave: 'sine', rate: 5, dest: 'pitch', amt: .03}], fx: {rev: .6, size: 4.5, chorus: .4}}),
    S_('Wobble bass', {osc: [osc('sawtooth', -1, 0, 0, .7), osc('square', -1, 0, 0, .5), osc('sine', -2, 0, 0, .6)], filt: {cut: 300, res: 9, env: 0, drive: .5}, lfo: [{wave: 'sine', rate: 3, dest: 'cut', amt: .8}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], aenv: {a: .005, d: .2, s: 1, r: .1}, fx: {drive: .35}}),
    S_('Noise riser', {osc: [osc('sawtooth', 0, 0, 0, .2), osc('sine', 0, 0, 0, 0, 0), osc('sine', 0, 0, 0, 0, 0)], noise: .8, filt: {type: 'bandpass', cut: 300, res: 4, env: 8000}, fenv: {a: 3, d: .5, s: 1, r: .5}, aenv: {a: 2.5, d: .1, s: 1, r: .8}, fx: {rev: .5, size: 4, delay: .3}}),
    S_('Ring metal', {osc: [osc('square', 0, 0, 0, .6), osc('sine', 1, 4, 0, .6), osc('sine', 0, 0, 0, 0, 0)], ring: 1, filt: {cut: 5000, res: 3, env: 0}, aenv: {a: .001, d: .5, s: .2, r: .6}, fx: {rev: .35, delay: .2}}),
    S_('Lo-fi keys', {osc: [osc('triangle', 0, 0, 0, .7), osc('sine', 1, 0, 0, .2), osc('sine', 0, 0, 0, 0, 0)], fm: {amt: .6, ratio: 2}, filt: {cut: 2200, res: .8, env: 400}, aenv: {a: .003, d: .8, s: .3, r: .4}, lfo: [{wave: 'sine', rate: .6, dest: 'pitch', amt: .06}, {wave: 'sine', rate: 0, dest: 'off', amt: 0}], fx: {crush: .25, chorus: .3, rev: .2}}),
    D_('808 kick', {body: {f: 48, pamt: 24, pdec: .07, dec: .9}, click: {level: .25}}),
    D_('Punch kick', {body: {f: 58, pamt: 36, pdec: .035, dec: .35}, click: {level: .8, dec: .003}, drive: .4}),
    D_('Techno kick', {body: {f: 50, pamt: 40, pdec: .03, dec: .6}, click: {level: .6}, drive: .6, fx: {rev: .12, size: .8}}),
    D_('Snare', {body: {f: 185, pamt: 10, pdec: .02, dec: .14, level: .7}, noise: {on: 1, type: 'highpass', f: 1800, q: .7, dec: .2, level: .8}, click: {level: .4}}),
    D_('Fat snare', {body: {f: 160, pamt: 14, pdec: .03, dec: .2, level: .9}, noise: {on: 1, type: 'bandpass', f: 2500, q: .5, dec: .28, level: .9}, drive: .3, fx: {rev: .25}}),
    D_('Clap', {body: {on: 0}, noise: {on: 1, type: 'bandpass', f: 1300, q: 1.2, dec: .22, level: 1}, click: {on: 0}, clap: 1, fx: {rev: .25, size: 1.5}}),
    D_('Closed hat', {body: {on: 0}, click: {on: 0}, metal: {on: 1, f: 420, dec: .05, hp: 8000, level: .6}, noise: {on: 1, type: 'highpass', f: 9000, q: .5, dec: .04, level: .3}}),
    D_('Open hat', {body: {on: 0}, click: {on: 0}, metal: {on: 1, f: 420, dec: .35, hp: 7500, level: .55}, noise: {on: 1, type: 'highpass', f: 8000, q: .5, dec: .3, level: .25}}),
    D_('Rim', {body: {f: 420, pamt: 6, pdec: .005, dec: .04, wave: 'triangle', level: .8}, noise: {on: 1, type: 'bandpass', f: 4500, q: 3, dec: .02, level: .4}, click: {level: .7}}),
    D_('Tom', {body: {f: 110, pamt: 12, pdec: .08, dec: .45}, click: {level: .3}, fx: {rev: .2}}),
    D_('Conga', {body: {f: 230, pamt: 8, pdec: .02, dec: .25, wave: 'triangle'}, click: {level: .5}}),
    D_('Cowbell', {body: {on: 0}, click: {on: 0}, metal: {on: 1, f: 560, dec: .3, hp: 600, level: .6}, tone: 4000}),
    D_('Shaker', {body: {on: 0}, click: {on: 0}, noise: {on: 1, type: 'highpass', f: 6000, q: .8, dec: .08, level: .7}}),
    D_('Zap', {body: {f: 90, pamt: 60, pdec: .12, dec: .25, wave: 'square', level: .6}, click: {on: 0}, tone: 5000}),
    D_('Glitch perc', {body: {f: 700, pamt: -24, pdec: .04, dec: .1, wave: 'square', level: .6}, noise: {on: 1, type: 'bandpass', f: 6000, q: 6, dec: .05, level: .5}, fx: {crush: .6, delay: .2, time: .09}})
  ];

  /* ================= engine ================= */
  const nbuf = new WeakMap();
  function noiseBuf(ctx) {
    if (nbuf.has(ctx)) return nbuf.get(ctx);
    const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    nbuf.set(ctx, b); return b;
  }
  function shaper(ctx, amt) {
    const w = ctx.createWaveShaper(), n = 1024, c = new Float32Array(n), k = 1 + amt * 40;
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k) }
    w.curve = c; w.oversample = '2x'; return w;
  }
  function crusher(ctx, amt) {
    const w = ctx.createWaveShaper(), steps = Math.round(2 ** (16 - amt * 13)), n = 4096, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * steps) / steps }
    w.curve = c; return w;
  }
  function impulse(ctx, secs) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * secs)), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5) }
    return b;
  }
  /** Shared effects chain for one patch on one context. Returns {input, out, dispose}. */
  function fxChain(ctx, fx, dest) {
    const input = ctx.createGain(), nodes = [];
    let x = input;
    const link = n => { x.connect(n); x = n; nodes.push(n) };
    if (fx.drive > 0.01) link(shaper(ctx, fx.drive));
    if (fx.crush > 0.01) link(crusher(ctx, fx.crush));
    const mix = ctx.createGain(); nodes.push(mix);
    x.connect(mix);
    if (fx.chorus > 0.01) {
      for (const [ph, pan] of [[0, -fx.width], [0.5, fx.width]]) {
        const d = ctx.createDelay(0.05), lfo = ctx.createOscillator(), dep = ctx.createGain(), g = ctx.createGain(), p = ctx.createStereoPanner();
        d.delayTime.value = 0.018; lfo.frequency.value = 0.7 + ph * 0.3; dep.gain.value = 0.004 * fx.chorus; g.gain.value = fx.chorus * 0.7; p.pan.value = pan;
        lfo.connect(dep).connect(d.delayTime); lfo.start();
        x.connect(d).connect(g).connect(p).connect(mix); nodes.push(d, lfo, dep, g, p);
      }
    }
    const outG = ctx.createGain(); nodes.push(outG);
    mix.connect(outG);
    if (fx.delay > 0.01) {
      const d = ctx.createDelay(2), fb = ctx.createGain(), wet = ctx.createGain(), tone = ctx.createBiquadFilter();
      d.delayTime.value = clamp(fx.time, 0.01, 2); fb.gain.value = clamp(fx.fb, 0, 0.92); wet.gain.value = fx.delay; tone.frequency.value = 4500;
      mix.connect(d); d.connect(tone).connect(fb).connect(d); tone.connect(wet).connect(outG); nodes.push(d, fb, wet, tone);
    }
    if (fx.rev > 0.01) {
      const cv = ctx.createConvolver(), wet = ctx.createGain();
      cv.buffer = impulse(ctx, clamp(fx.size, 0.2, 6)); wet.gain.value = fx.rev;
      mix.connect(cv).connect(wet).connect(outG); nodes.push(cv, wet);
    }
    outG.connect(dest);
    return {input, dispose() { try { outG.disconnect() } catch {} for (const n of nodes) { try { n.stop?.() } catch {} } }};
  }
  const mtof = n => 440 * Math.pow(2, (n - 69) / 12);
  const tc = s => Math.max(0.001, s / 4);

  /** Schedules one synth note. Returns a release function. */
  function synthVoice(ctx, p, input, note, vel, t, dur, glideFrom) {
    App.pulse?.('audio', 'synth'); App.pulse?.('audio');
    const f0 = mtof(note), v = (1 - p.vel) + p.vel * (vel / 127);
    const amp = ctx.createGain(), filt = ctx.createBiquadFilter(), trem = ctx.createGain();
    amp.gain.value = 0; trem.gain.value = 1;
    filt.type = p.filt.type; filt.Q.value = p.filt.res;
    const cut = clamp(p.filt.cut * Math.pow(f0 / 261.6, p.filt.key), 20, 18000);
    let pre = filt;
    if (p.filt.drive > 0.01) { const sh = shaper(ctx, p.filt.drive); sh.connect(filt); pre = sh }
    filt.connect(amp).connect(trem).connect(input);
    const srcs = [], freqParams = [], detParams = [];
    const fmGain = ctx.createGain(); fmGain.gain.value = p.fm.amt * f0;
    let mod = null;
    if (p.fm.amt > 0) { mod = ctx.createOscillator(); mod.frequency.value = f0 * p.fm.ratio; mod.connect(fmGain); srcs.push(mod) }
    const voices = clamp(Math.round(p.uni.voices), 1, 7);
    const oscOut = [];
    p.osc.forEach((o, oi) => {
      if (!o.on || o.level <= 0) return;
      for (let u = 0; u < voices; u++) {
        const sp = voices > 1 ? (u / (voices - 1)) * 2 - 1 : 0;
        const s = ctx.createOscillator(), g = ctx.createGain(), pan = ctx.createStereoPanner();
        s.type = o.wave;
        const f = f0 * Math.pow(2, o.oct + o.semi / 12);
        if (glideFrom != null && p.glide > 0) { s.frequency.setValueAtTime(mtof(glideFrom) * Math.pow(2, o.oct + o.semi / 12), t); s.frequency.exponentialRampToValueAtTime(f, t + p.glide) }
        else s.frequency.value = f;
        s.detune.value = o.fine + sp * p.uni.detune;
        g.gain.value = o.level / Math.sqrt(voices);
        pan.pan.value = sp * p.uni.spread;
        if (mod && oi === 0) fmGain.connect(s.frequency);
        s.connect(g).connect(pan); oscOut.push({s, pan, oi});
        srcs.push(s); freqParams.push(s.frequency); detParams.push(s.detune);
      }
    });
    if (p.ring && oscOut.some(o => o.oi === 1)) {        // ring-mod osc 1 by osc 2
      const ringG = ctx.createGain(); ringG.gain.value = 0;
      const a = oscOut.filter(o => o.oi === 0), b = oscOut.filter(o => o.oi === 1);
      b.forEach(o => o.pan.connect(ringG.gain));
      a.forEach(o => o.pan.connect(ringG));
      ringG.connect(pre);
      oscOut.filter(o => o.oi !== 0 && o.oi !== 1).forEach(o => o.pan.connect(pre));
    } else oscOut.forEach(o => o.pan.connect(pre));
    if (p.noise > 0) { const n = ctx.createBufferSource(), g = ctx.createGain(); n.buffer = noiseBuf(ctx); n.loop = true; g.gain.value = p.noise; n.connect(g).connect(pre); srcs.push(n) }
    // pitch envelope
    if (p.penv.amt) for (const d of detParams) { const base = d.value; d.setValueAtTime(base + p.penv.amt * 100, t); d.setTargetAtTime(base, t, tc(p.penv.d)) }
    // LFOs
    for (const l of p.lfo) {
      if (l.dest === 'off' || !l.amt) continue;
      const lo = ctx.createOscillator(), g = ctx.createGain(); lo.type = l.wave; lo.frequency.value = l.rate;
      lo.connect(g); srcs.push(lo);
      if (l.dest === 'pitch') { g.gain.value = l.amt * 1200; detParams.forEach(d => g.connect(d)) }
      else if (l.dest === 'cut') { g.gain.value = l.amt * 2400; g.connect(filt.detune) }
      else if (l.dest === 'amp') { g.gain.value = l.amt * 0.5; g.connect(trem.gain) }
      else if (l.dest === 'fm') { g.gain.value = l.amt * f0 * 3; g.connect(fmGain.gain) }
      else if (l.dest === 'res') { g.gain.value = l.amt * 10; g.connect(filt.Q) }
    }
    // filter envelope
    const fe = p.fenv, ae = p.aenv, peakF = clamp(cut + p.filt.env * v, 20, 20000), susF = clamp(cut + p.filt.env * v * fe.s, 20, 20000);
    filt.frequency.setValueAtTime(cut, t);
    filt.frequency.linearRampToValueAtTime(peakF, t + Math.max(0.001, fe.a));
    filt.frequency.setTargetAtTime(susF, t + fe.a, tc(fe.d));
    // amp envelope
    const peak = 0.35 * v;
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(peak, t + Math.max(0.001, ae.a));
    amp.gain.setTargetAtTime(peak * ae.s, t + ae.a, tc(ae.d));
    for (const s of srcs) s.start(t);
    let released = false;
    const release = (when = ctx.currentTime) => {
      if (released) return; released = true;
      const at = Math.max(when, t + 0.002);
      for (const [param, tgt, r] of [[amp.gain, 0, ae.r], [filt.frequency, cut, fe.r]]) {
        if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(at); else param.cancelScheduledValues(at);
        param.setTargetAtTime(tgt, at, tc(r));
      }
      const end = at + ae.r * 1.5 + 0.05;
      for (const s of srcs) { try { s.stop(end) } catch {} }
    };
    if (dur != null) release(t + dur);
    return release;
  }

  const METAL = [1, 1.483, 1.8, 2.546, 2.63, 3.897];
  function drumVoice(ctx, p, input, note, vel, t) {
    App.pulse?.('audio', 'synth'); App.pulse?.('audio');
    const v = vel / 127, tune = Math.pow(2, (p.tune + (note - 60)) / 12), dk = p.decay;
    const bus = ctx.createGain(), tone = ctx.createBiquadFilter();
    tone.type = 'lowpass'; tone.frequency.value = p.tone; bus.gain.value = 0.9 * v;
    let head = tone;
    if (p.drive > 0.01) { const sh = shaper(ctx, p.drive); sh.connect(tone); head = sh }
    tone.connect(bus).connect(input);
    const env = (g, level, dec, att = 0.001) => { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + att); g.gain.exponentialRampToValueAtTime(0.0008, t + att + Math.max(0.005, dec * dk)) };
    const stopAt = [];
    if (p.body.on) {
      const o = ctx.createOscillator(), g = ctx.createGain(), f = p.body.f * tune;
      o.type = p.body.wave;
      o.frequency.setValueAtTime(clamp(f * Math.pow(2, p.body.pamt / 12), 10, 20000), t);
      o.frequency.exponentialRampToValueAtTime(f, t + Math.max(0.002, p.body.pdec));
      env(g, p.body.level, p.body.dec); o.connect(g).connect(head); o.start(t); stopAt.push([o, p.body.dec * dk]);
    }
    if (p.noise.on) {
      const reps = p.clap ? 4 : 1;
      for (let r = 0; r < reps; r++) {
        const n = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain(), tt = t + r * 0.011;
        n.buffer = noiseBuf(ctx); fl.type = p.noise.type; fl.frequency.value = p.noise.f * Math.sqrt(tune); fl.Q.value = p.noise.q;
        const dec = r < reps - 1 ? 0.012 : p.noise.dec;
        g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(p.noise.level, tt + 0.001); g.gain.exponentialRampToValueAtTime(0.0008, tt + 0.001 + Math.max(0.005, dec * dk));
        n.connect(fl).connect(g).connect(head); n.start(tt, Math.random()); stopAt.push([n, dec * dk + r * 0.011]);
      }
    }
    if (p.click.on) {
      const n = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
      n.buffer = noiseBuf(ctx); fl.type = 'highpass'; fl.frequency.value = 2000; env(g, p.click.level, p.click.dec);
      n.connect(fl).connect(g).connect(head); n.start(t); stopAt.push([n, p.click.dec * dk]);
    }
    if (p.metal.on) {
      const hp = ctx.createBiquadFilter(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = p.metal.hp; bp.type = 'bandpass'; bp.frequency.value = Math.max(p.metal.hp * 1.3, 3000); bp.Q.value = 0.5;
      env(g, p.metal.level, p.metal.dec);
      for (const r of METAL) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = p.metal.f * r * tune; o.connect(hp); o.start(t); stopAt.push([o, p.metal.dec * dk]) }
      hp.connect(bp).connect(g).connect(head);
    }
    for (const [s, d] of stopAt) { try { s.stop(t + d + 0.1) } catch {} }
  }

  /** A playable instance of a patch on a context. */
  function instance(ctx, patch, dest) {
    const p = JSON.parse(JSON.stringify(patch));
    const fx = fxChain(ctx, p.fx, dest);
    const out = ctx.createGain(); out.gain.value = p.vol; out.connect(fx.input);
    let last = null;
    return {
      patch: p,
      play(note, vel, t, dur) {
        if (p.kind === 'drum') { drumVoice(ctx, p, out, note, vel, t); return () => {} }
        const rel = synthVoice(ctx, p, out, note, vel, t, dur, p.mono ? last : null); last = note; return rel;
      },
      dispose() { try { out.disconnect() } catch {} fx.dispose() }
    };
  }

  /* ================= live playing ================= */
  const S = Object.assign({cur: 0, user: [], patch: null, sec: 'osc', focus: null, oct: 4, vel: 100, seqSynth: false, seqDrums: false, kit: '808 classic', seqEP: false}, store.get('synth', {}));
  /* Built-in drum kits for the sequencer's pad tracks: pad label → [drum patch, semitones]. */
  const KITS = {
    '808 classic': {1: ['808 kick', 0], 2: ['808 kick', -5], 3: ['Tom', -5], 4: ['Snare', 0], 5: ['Clap', 0], 6: ['Rim', 0], 7: ['Closed hat', 0], 8: ['Open hat', 0], 9: ['Shaker', 0], '.': ['Cowbell', 0], 0: ['Conga', 0], ENT: ['Zap', 0]},
    'Techno': {1: ['Techno kick', 0], 2: ['Punch kick', 0], 3: ['Tom', -7], 4: ['Clap', 0], 5: ['Snare', 2], 6: ['Rim', 0], 7: ['Closed hat', 0], 8: ['Open hat', 0], 9: ['Shaker', 0], '.': ['Glitch perc', 0], 0: ['Cowbell', -3], ENT: ['Zap', -12]},
    'Boom bap': {1: ['Punch kick', 0], 2: ['808 kick', 0], 3: ['Conga', -5], 4: ['Fat snare', 0], 5: ['Snare', 0], 6: ['Rim', 0], 7: ['Closed hat', -2], 8: ['Open hat', -2], 9: ['Shaker', 0], '.': ['Tom', 0], 0: ['Conga', 0], ENT: ['Clap', 3]},
    'Glitch': {1: ['Punch kick', 3], 2: ['Techno kick', 0], 3: ['Zap', 0], 4: ['Glitch perc', 0], 5: ['Clap', 5], 6: ['Rim', 7], 7: ['Closed hat', 4], 8: ['Shaker', 5], 9: ['Glitch perc', 7], '.': ['Zap', 12], 0: ['Cowbell', 7], ENT: ['Glitch perc', -5]},
    'Latin perc': {1: ['808 kick', 0], 2: ['Conga', -7], 3: ['Conga', 0], 4: ['Rim', 0], 5: ['Clap', 0], 6: ['Cowbell', 0], 7: ['Shaker', 0], 8: ['Closed hat', 0], 9: ['Conga', 5], '.': ['Tom', 5], 0: ['Tom', -2], ENT: ['Cowbell', 5]}
  };
  if (!S.userKits) S.userKits = {};
  const allKits = () => Object.assign({}, KITS, S.userKits);
  if (!allKits()[S.kit]) S.kit = '808 classic';
  const fix = p => { try { return merge(p && p.kind === 'drum' ? DRUM : SYN, p || {}) } catch { return SYN() } };
  S.patch = S.patch ? fix(S.patch) : JSON.parse(JSON.stringify(PRESETS[0]));
  S.user = (S.user || []).map(fix);
  for (const p of [S.patch, ...S.user]) if (p.kind !== 'drum') { while (p.osc.length < 3) p.osc.push({on: 0, wave: 'sine', oct: 0, semi: 0, fine: 0, level: .5}); while (p.lfo.length < 2) p.lfo.push({wave: 'sine', rate: 1, dest: 'off', amt: 0}) }
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('synth', S), 300) };
  let live = null, liveSig = '';
  function liveInst() {
    const sig = JSON.stringify(S.patch);
    if (!live || sig !== liveSig) { live?.dispose(); live = instance(App.ac(), S.patch, App.bus()); liveSig = sig }
    return live;
  }
  const libInst = new Map();       // named patches used by Euclid lanes
  function patchByName(name) { return S.user.find(p => p.name === name) || PRESETS.find(p => p.name === name) }
  function instFor(name) {
    if (!name) return liveInst();
    let i = libInst.get(name);
    const p = patchByName(name); if (!p) return null;
    const sig = JSON.stringify(p);
    if (!i || i.sig !== sig) { i?.inst.dispose(); i = {inst: instance(App.ac(), p, App.bus()), sig}; libInst.set(name, i) }
    return i.inst;
  }
  const held = new Map();
  const when = delay => App.ac().currentTime + 0.012 + App.lead(delay || 0) / 1000;
  const Synth = {
    PRESETS, instance, render,
    noteOn(id, n, vel, delay) { Synth.noteOff(id); held.set(id, liveInst().play(n, vel, when(delay))) },
    noteOff(id) { const r = held.get(id); if (r) { r(); held.delete(id) } },
    hit(n, vel, delay, lenMs, patchName) { const i = instFor(patchName); if (i) i.play(n, vel, when(delay), Math.max(0.03, (lenMs || 200) / 1000)) },
    names: () => [...PRESETS, ...S.user].map(p => ({name: p.name, kind: p.kind})),
    get patch() { return S.patch },
    /* the sequencer asks these: play its Mel/Chd tracks on this synth, its pad tracks on a built-in kit, and also send to the EP? */
    get seqSynth() { return !!S.seqSynth }, set seqSynth(v) { S.seqSynth = !!v; save() }, get seqDrums() { return !!S.seqDrums }, set seqDrums(v) { S.seqDrums = !!v; save() }, get seqEP() { return !!S.seqEP }, set seqEP(v) { S.seqEP = !!v; save() }, KITS, allKits, get kit() { return S.kit }, set kit(v) { if (allKits()[v]) { S.kit = v; save() } }, kitEditor,
    drumPad(off, vel, delay, lenMs) {
      const lab = App.Pads.LAY.find(x => x[1] === off)?.[0], d = (allKits()[S.kit] || KITS['808 classic'])[lab]; if (!d || !d[0]) return;
      const i = instFor(d[0]); if (i) i.play(48 + (d[1] || 0), clamp(Math.round(vel * (d[2] ?? 1)), 1, 127), when(delay), Math.max(0.05, (lenMs || 200) / 1000));
    },
    setPatch(p) { S.patch = fix(JSON.parse(JSON.stringify(p))); save(); draw() },
    usePreset(name) { const p = [...PRESETS, ...S.user].find(x => x.name === name); if (p) { S.patch = fix(JSON.parse(JSON.stringify(p))); save(); draw() } },
  };
  App.Synth = Synth;
  on('alloff', soft => { for (const id of [...held.keys()]) if (!(soft && App.Chord?.latched && /^c\d+$/.test(id))) Synth.noteOff(id) });

  /* ================= render to a sample ================= */
  async function render(patch, note = 60, vel = 110, hold = 0.5) {
    const isDrum = patch.kind === 'drum';
    const tail = isDrum ? 0.4 + (patch.fx.rev > 0.01 ? patch.fx.size : 0) + (patch.fx.delay > 0.01 ? patch.fx.time * 6 : 0)
      : patch.aenv.r * 2 + (patch.fx.rev > 0.01 ? patch.fx.size : 0) + (patch.fx.delay > 0.01 ? patch.fx.time * 6 : 0);
    if (!isDrum) hold = Math.max(hold, Math.min(6, patch.aenv.a + patch.aenv.d * 0.5));
    const secs = Math.min(20, (isDrum ? 2.5 * patch.decay : hold + patch.aenv.a) + tail);
    const ctx = new OfflineAudioContext(2, Math.ceil(48000 * secs), 48000);
    instance(ctx, patch, ctx.destination).play(note, vel, 0.005, isDrum ? null : hold);
    const ab = await ctx.startRendering();
    // trim trailing silence
    const L = ab.getChannelData(0), R = ab.getChannelData(1);
    let end = ab.length; while (end > 2400 && Math.abs(L[end - 1]) < 0.0006 && Math.abs(R[end - 1]) < 0.0006) end--;
    let peak = 0; for (let i = 0; i < end; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const g = peak > 0 ? Math.min(30, 0.89 / peak) : 1;          // normalize to about -1 dBFS
    const outB = new AudioBuffer({numberOfChannels: 2, length: end, sampleRate: 48000});
    for (let c = 0; c < 2; c++) { const src = ab.getChannelData(c), dst = outB.getChannelData(c); for (let i = 0; i < end; i++) dst[i] = src[i] * g }
    return outB;
  }

  /* ================= UI ================= */
  const TAB = $('t-synth');
  const W = ['sine', 'triangle', 'sawtooth', 'square'], WN = {sine: 'Sine', triangle: 'Tri', sawtooth: 'Saw', square: 'Square'};
  const get = (o, path) => path.split('.').reduce((a, k) => a?.[k], o);
  const set = (o, path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v };
  const fmtT = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
  const fmtHz = v => v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz';
  const pct = v => Math.round(v * 100) + '%';
  // [path, label, min, max, step|'log', format]
  const SYN_SECS = {
    osc: () => [0, 1, 2].flatMap(i => [
      ['@osc', i],
      [`osc.${i}.level`, 'Level', 0, 1, .01, pct], [`osc.${i}.oct`, 'Octave', -3, 3, 1, v => (v > 0 ? '+' : '') + v],
      [`osc.${i}.semi`, 'Semitones', -12, 12, 1, v => (v > 0 ? '+' : '') + v], [`osc.${i}.fine`, 'Fine', -50, 50, 1, v => v + ' ct']
    ]).concat([['noise', 'Noise', 0, 1, .01, pct], ['fm.amt', 'FM amount', 0, 8, .05, v => v.toFixed(2)], ['fm.ratio', 'FM ratio', .25, 8, .25, v => v + '×'],
      ['@toggle', 'ring', 'Ring mod osc 1 × osc 2'], ['uni.voices', 'Uni voices', 1, 7, 1, v => v], ['uni.detune', 'Uni detune', 0, 60, 1, v => v + ' ct'], ['uni.spread', 'Spread', 0, 1, .01, pct]]),
    filter: () => [['@ftype'], ['filt.cut', 'Cutoff', 20, 18000, 'log', fmtHz], ['filt.res', 'Resonance', .1, 25, .1, v => v.toFixed(1)], ['filt.env', 'Env amount', -6000, 9000, 50, fmtHz],
      ['filt.key', 'Key tracking', 0, 1, .05, pct], ['filt.drive', 'Filter drive', 0, 1, .01, pct],
      ['fenv.a', 'Filter attack', .001, 5, 'log', fmtT], ['fenv.d', 'Filter decay', .005, 5, 'log', fmtT], ['fenv.s', 'Filter sustain', 0, 1, .01, pct], ['fenv.r', 'Filter release', .005, 6, 'log', fmtT]],
    env: () => [['aenv.a', 'Attack', .001, 6, 'log', fmtT], ['aenv.d', 'Decay', .005, 6, 'log', fmtT], ['aenv.s', 'Sustain', 0, 1, .01, pct], ['aenv.r', 'Release', .005, 8, 'log', fmtT],
      ['penv.amt', 'Pitch env', -24, 24, 1, v => (v > 0 ? '+' : '') + v + ' st'], ['penv.d', 'Pitch env time', .005, 2, 'log', fmtT],
      ['vel', 'Velocity sense', 0, 1, .05, pct], ['vol', 'Volume', 0, 1, .01, pct], ['glide', 'Glide (mono)', 0, 1, .01, fmtT], ['@toggle', 'mono', 'Mono (one note at a time, glides)']],
    mod: () => [0, 1].flatMap(i => [['@lfo', i], [`lfo.${i}.rate`, 'Rate', .05, 20, 'log', v => v.toFixed(2) + ' Hz'], [`lfo.${i}.amt`, 'Amount', 0, 1, .01, pct]]),
    fx: () => FX_PARAMS
  };
  const FX_PARAMS = [['fx.drive', 'Drive', 0, 1, .01, pct], ['fx.crush', 'Bitcrush', 0, 1, .01, pct], ['fx.chorus', 'Chorus', 0, 1, .01, pct], ['fx.width', 'Chorus width', 0, 1, .01, pct],
    ['fx.delay', 'Delay mix', 0, 1, .01, pct], ['fx.time', 'Delay time', .02, 1.5, 'log', fmtT], ['fx.fb', 'Feedback', 0, .9, .01, pct],
    ['fx.rev', 'Reverb mix', 0, 1, .01, pct], ['fx.size', 'Reverb size', .2, 6, .1, v => v.toFixed(1) + ' s']];
  const DRUM_SECS = {
    body: () => [['@toggle', 'body.on', 'Body (tone)'], ['@bwave'], ['body.f', 'Pitch', 20, 2000, 'log', fmtHz], ['body.pamt', 'Pitch sweep', -48, 72, 1, v => (v > 0 ? '+' : '') + v + ' st'],
      ['body.pdec', 'Sweep time', .002, 1, 'log', fmtT], ['body.dec', 'Decay', .01, 4, 'log', fmtT], ['body.level', 'Level', 0, 1, .01, pct]],
    noise: () => [['@toggle', 'noise.on', 'Noise'], ['@toggle', 'clap', 'Clap (repeat the attack)'], ['@ntype'], ['noise.f', 'Filter', 100, 16000, 'log', fmtHz], ['noise.q', 'Q', .2, 15, .1, v => v.toFixed(1)],
      ['noise.dec', 'Decay', .005, 3, 'log', fmtT], ['noise.level', 'Level', 0, 1, .01, pct]],
    metal: () => [['@toggle', 'metal.on', 'Metal (6 square oscillators)'], ['metal.f', 'Pitch', 100, 2000, 'log', fmtHz], ['metal.hp', 'High-pass', 200, 14000, 'log', fmtHz],
      ['metal.dec', 'Decay', .005, 3, 'log', fmtT], ['metal.level', 'Level', 0, 1, .01, pct], ['@toggle', 'click.on', 'Click'], ['click.dec', 'Click length', .001, .05, 'log', fmtT], ['click.level', 'Click level', 0, 1, .01, pct]],
    shape: () => [['tune', 'Tune', -24, 24, 1, v => (v > 0 ? '+' : '') + v + ' st'], ['decay', 'Decay ×', .2, 4, .05, v => v.toFixed(2) + '×'], ['drive', 'Drive', 0, 1, .01, pct],
      ['tone', 'Tone', 300, 18000, 'log', fmtHz], ['vol', 'Volume', 0, 1, .01, pct]],
    fx: () => FX_PARAMS
  };
  const SECNAMES = {synth: {osc: 'Osc', filter: 'Filter', env: 'Env', mod: 'LFO', fx: 'FX'}, drum: {body: 'Body', noise: 'Noise', metal: 'Metal', shape: 'Shape', fx: 'FX'}};

  const toSlider = (d, v) => d[4] === 'log' ? Math.log(v / d[2]) / Math.log(d[3] / d[2]) * 1000 : v;
  const fromSlider = (d, x) => d[4] === 'log' ? d[2] * Math.pow(d[3] / d[2], x / 1000) : +x;
  function setParam(d, v) {
    v = clamp(v, d[2], d[3]);
    if (d[4] !== 'log') v = Math.round(v / d[4]) * d[4];
    set(S.patch, d[0], +v.toFixed(5)); save();
  }
  function audition() {
    if (S.patch.kind === 'drum') Synth.hit(60, S.vel, 0, 200);
    else { Synth.noteOn('aud', 60, S.vel, 0); setTimeout(() => Synth.noteOff('aud'), 450) }
  }
  let audT = 0;
  const audSoon = () => { clearTimeout(audT); audT = setTimeout(audition, 220) };

  function row(d) {
    if (d[0] === '@osc') {
      const o = S.patch.osc[d[1]];
      return h('div', {class: 'sy-hd'}, h('b', {}, 'Osc ' + (d[1] + 1)),
        h('div', {class: 'seg'}, ...W.map(w => h('button', {'aria-pressed': o.wave === w, onclick: () => { o.wave = w; save(); draw(); audSoon() }}, WN[w]))),
        h('button', {class: 'nf' + (o.on ? ' on' : ''), onclick: () => { o.on = o.on ? 0 : 1; save(); draw(); audSoon() }}, o.on ? 'On' : 'Off'));
    }
    if (d[0] === '@lfo') {
      const l = S.patch.lfo[d[1]];
      const dest = h('select', {'aria-label': 'Destination'}, ...[['off', 'Off'], ['pitch', 'Pitch'], ['cut', 'Cutoff'], ['amp', 'Volume'], ['res', 'Resonance'], ['fm', 'FM amount']].map(([k, t]) => h('option', {value: k}, t)));
      dest.value = l.dest; dest.onchange = () => { l.dest = dest.value; save(); audSoon() };
      return h('div', {class: 'sy-hd'}, h('b', {}, 'LFO ' + (d[1] + 1)),
        h('div', {class: 'seg'}, ...W.map(w => h('button', {'aria-pressed': l.wave === w, onclick: () => { l.wave = w; save(); draw() }}, WN[w]))), dest);
    }
    if (d[0] === '@toggle') {
      const v = get(S.patch, d[1]);
      return h('label', {class: 'row'}, h('span', {}, d[2]), h('span', {class: 'nf'}, h('input', {type: 'checkbox', checked: !!v, onchange: e => { set(S.patch, d[1], e.target.checked ? 1 : 0); save(); audSoon() }})));
    }
    if (d[0] === '@ftype' || d[0] === '@ntype') {
      const path = d[0] === '@ftype' ? 'filt.type' : 'noise.type';
      const cur = get(S.patch, path);
      return h('div', {class: 'seg'}, ...[['lowpass', 'Low-pass'], ['bandpass', 'Band-pass'], ['highpass', 'High-pass'], ['notch', 'Notch']].map(([k, t]) => h('button', {'aria-pressed': cur === k, onclick: () => { set(S.patch, path, k); save(); draw(); audSoon() }}, t)));
    }
    if (d[0] === '@bwave') {
      const cur = S.patch.body.wave;
      return h('div', {class: 'seg'}, ...W.map(w => h('button', {'aria-pressed': cur === w, onclick: () => { S.patch.body.wave = w; save(); draw(); audSoon() }}, WN[w])));
    }
    const v = get(S.patch, d[0]);
    const out = h('b', {}, d[5](v));
    const r = h('input', {type: 'range', min: d[4] === 'log' ? 0 : d[2], max: d[4] === 'log' ? 1000 : d[3], step: d[4] === 'log' ? 1 : d[4], value: toSlider(d, v)});
    r.oninput = () => { setParam(d, fromSlider(d, +r.value)); out.textContent = d[5](get(S.patch, d[0])) };
    r.onchange = audSoon;
    const lab = h('button', {class: 'sy-lab' + (S.focus === d[0] ? ' on' : ''), onclick: () => { S.focus = d[0]; save(); draw() }}, d[1]);
    return h('div', {class: 'sy-row'}, lab, r, out);
  }
  function params() { return (S.patch.kind === 'drum' ? DRUM_SECS : SYN_SECS)[S.sec]?.() || [] }

  function draw() {
    if (TAB.hidden) return;
    const p = S.patch, kind = p.kind;
    if (!SECNAMES[kind][S.sec]) S.sec = Object.keys(SECNAMES[kind])[0];
    const keys = h('div', {class: 'sy-keys'});
    const KN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const style = App.Chord?.settings.keys || 'tiles';
    keys.className = 'sy-keys ' + style;
    const COL = {0: 1, 1: 2, 2: 3, 3: 4, 4: 5, 5: 7, 6: 8, 7: 9, 8: 10, 9: 11, 10: 12, 11: 13, 12: 15};
    for (let i = 0; i < 13; i++) {
      const n = (S.oct + 1) * 12 + i, black = [1, 3, 6, 8, 10].includes(i % 12);
      const st = `--h:${((i % 12) * 210) % 360}` + (style !== 'piano' ? `;grid-row:${black ? 1 : 2};grid-column:${COL[i]} / span 2` : '');
      keys.append(h('button', {class: 'sy-k' + (black ? ' b' : ''), 'data-n': n, 'data-i': i, style: st}, kind === 'drum' ? (i === 0 ? '●' : '') : KN[i % 12]));
    }
    TAB.replaceChildren(
      h('div', {class: 'row'},
        h('button', {onclick: presetSheet}, p.name),
        h('button', {class: 'nf', onclick: () => { randomize(); draw(); audSoon() }, 'aria-label': 'Random sound'}, '🎲'),
        h('button', {class: 'nf', onclick: useSheet}, 'Use ▸')),
      h('div', {class: 'seg'}, ...Object.entries(SECNAMES[kind]).map(([k, t]) => h('button', {'aria-pressed': S.sec === k, onclick: () => { S.sec = k; save(); draw() }}, t))),
      h('div', {class: 'sy-params'}, params().map(row)),
      // big octave buttons, kept off the screen edges (the R1's touch is weakest right at the edge)
      h('div', {class: 'row sy-octrow'}, h('button', {class: 'nf', onclick: () => octave(-1)}, '◀ OCT'),
        h('span', {class: 'lbl', id: 'syOct'}, 'Octave ' + S.oct + (kind === 'drum' ? ' · pitch' : '')),
        h('button', {class: 'nf', onclick: () => octave(1)}, 'OCT ▶')),
      keys, seqBox());
  }
  /* the built-in sounds with the sequencer (toggles) */
  function seqBox() {
    const chk = (k, label, after) => { const c = h('input', {type: 'checkbox'}); c.checked = !!S[k]; c.onchange = () => { S[k] = c.checked; save(); after?.() }; return h('label', {class: 'chk'}, c, ' ' + label) };
    const kit = h('select', {'aria-label': 'Drum kit'}, ...Object.keys(allKits()).map(k => h('option', {value: k, selected: S.kit === k}, (S.userKits[k] ? '★ ' : '') + k)));
    kit.onchange = () => { S.kit = kit.value; save(); [3, 7, 9, 4].forEach((o, n) => setTimeout(() => Synth.drumPad(o, 110, 0, 200), n * 160)) };
    return h('details', {class: 'syseq', open: S.seqSynth || S.seqDrums},
      h('summary', {}, '🔁 Play along with SEQ'),
      chk('seqSynth', 'Mel + Chd tracks play this synth sound'),
      chk('seqDrums', 'Pad tracks A–D play a built-in drum kit'),
      h('div', {class: 'row'}, h('label', {style: 'flex:1'}, 'Kit ', kit), h('button', {onclick: kitEditor}, '✎ Build a kit')),
      chk('seqEP', 'Also send those tracks to the K.O. II'),
      h('p', {class: 'lbl'}, 'Kits: 1-2 kicks · 3 tom/perc · 4-6 snare, clap, rim · 7-9 hats, shaker · . 0 ENT extras. The kit plays through the R1 like this synth.'));
  }
  /* Kit builder: pick a synth drum sound, tune and level for each of the 12 pads; save it as your own kit */
  const DRUMNAMES = () => PRESETS.filter(p => p.kind === 'drum').map(p => p.name);
  function kitEditor() {
    const base = allKits()[S.kit] || KITS['808 classic'];
    const draft = {}; for (const [lab] of App.Pads.LAY) { const d = base[lab] || ['', 0, 1]; draft[lab] = [d[0], d[1] || 0, d[2] ?? 1] }
    const test = lab => { const d = draft[lab]; if (!d[0]) return; const i = instFor(d[0]); if (i) i.play(48 + d[1], clamp(Math.round(110 * d[2]), 1, 127), when(0), 0.25) };
    const order = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'ENT'];
    const nm = h('input', {value: S.userKits[S.kit] ? S.kit : 'My kit', maxLength: 18, 'aria-label': 'Kit name'});
    App.sheet(b => b.append(h('h3', {}, '✎ Build a kit'),
      h('p', {class: 'lbl'}, 'One synth drum sound per pad, laid out like the EP. Starts from "' + S.kit + '". Tap ▶ to hear a pad.'),
      ...order.map(lab => {
        const d = draft[lab];
        const sel = h('select', {'aria-label': 'Pad ' + lab + ' sound'}, h('option', {value: ''}, '— empty —'), ...DRUMNAMES().map(n => h('option', {value: n, selected: d[0] === n}, n)));
        sel.onchange = () => { d[0] = sel.value; test(lab) };
        const tu = h('input', {type: 'range', min: -12, max: 12, step: 1, value: d[1], 'aria-label': 'Pad ' + lab + ' tune'}); tu.onchange = () => { d[1] = +tu.value; test(lab) };
        const lv = h('input', {type: 'range', min: 0.2, max: 1.4, step: 0.05, value: d[2], 'aria-label': 'Pad ' + lab + ' level'}); lv.onchange = () => { d[2] = +lv.value; test(lab) };
        return h('div', {class: 'kitrow'}, h('b', {}, lab), sel, h('button', {class: 'nf', onclick: () => test(lab)}, '▶'), h('div', {class: 'kitsl'}, h('span', {class: 'lbl'}, 'tune'), tu, h('span', {class: 'lbl'}, 'lvl'), lv));
      }),
      h('div', {class: 'row'}, nm, h('button', {class: 'on', onclick: () => {
        const n = (nm.value || 'My kit').trim().slice(0, 18); if (KITS[n]) return App.toast('That name is a built-in kit: pick another');
        S.userKits[n] = draft; S.kit = n; S.seqDrums = true; save(); App.closeSheet(); draw(); App.toast('★ Kit "' + n + '" saved · pad tracks + Euclid play it');
      }}, 'Save kit')),
      S.userKits[S.kit] ? h('button', {onclick: () => { delete S.userKits[S.kit]; S.kit = '808 classic'; save(); App.closeSheet(); draw() }}, 'Delete "' + S.kit + '"') : ''));
  }
  function octave(d) {
    S.oct = clamp(S.oct + d, 0, 8); save();
    for (const k of TAB.querySelectorAll('.sy-k')) k.dataset.n = (S.oct + 1) * 12 + (+k.dataset.i);     // retune the keys in place: no redraw, no scroll jump
    const l = $('syOct'); if (l) l.textContent = 'Octave ' + S.oct + (S.patch.kind === 'drum' ? ' · pitch' : '');
    App.toast('Octave ' + S.oct, 600);
  }
  // keyboard
  const kptr = new Map();
  TAB.addEventListener('pointerdown', e => {
    const k = e.target.closest('.sy-k'); if (!k) return;
    e.preventDefault(); try { TAB.setPointerCapture(e.pointerId) } catch {}
    const n = +k.dataset.n; k.classList.add('down');
    if (S.patch.kind === 'drum') { Synth.hit(n - 12, S.vel, 0, 200); setTimeout(() => k.classList.remove('down'), 120); return }
    kptr.set(e.pointerId, k); Synth.noteOn('k' + e.pointerId, n, S.vel, 0);
  });
  const upK = e => { const k = kptr.get(e.pointerId); if (!k) return; kptr.delete(e.pointerId); k.classList.remove('down'); Synth.noteOff('k' + e.pointerId) };
  TAB.addEventListener('pointerup', upK); TAB.addEventListener('pointercancel', upK);
  TAB.addEventListener('contextmenu', e => e.preventDefault());

  App.wheels.synth = dd => {
    const d = params().find(x => x[0] === S.focus); if (!d) return App.toast('Tap a control\'s name, then turn the wheel', 1500);
    if (d[4] === 'log') { const x = clamp(toSlider(d, get(S.patch, d[0])) + dd * 15, 0, 1000); setParam(d, fromSlider(d, x)) }
    else setParam(d, get(S.patch, d[0]) + dd * d[4] * (d[3] - d[2] > 50 ? 5 : 1));
    draw(); audSoon();
  };

  function presetSheet() {
    App.sheet(b => {
      for (const [kind, title] of [['synth', 'Synths'], ['drum', 'Drums']]) {
        b.append(h('h3', {}, title), h('div', {class: 'row'}, ...PRESETS.filter(p => p.kind === kind).map(p => h('button', {onclick: () => { S.patch = JSON.parse(JSON.stringify(p)); save(); App.closeSheet(); draw(); audSoon() }}, p.name))));
      }
      if (S.user.length) {
        b.append(h('h3', {}, 'Mine'));
        S.user.forEach((p, i) => b.append(h('div', {class: 'row'},
          h('button', {onclick: () => { S.patch = JSON.parse(JSON.stringify(p)); save(); App.closeSheet(); draw(); audSoon() }}, (p.kind === 'drum' ? '🥁 ' : '🎹 ') + p.name),
          h('button', {class: 'nf', onclick: () => { S.user.splice(i, 1); save(); App.closeSheet(); presetSheet() }}, '✕'))));
      }
      b.append(h('div', {class: 'row'}, h('button', {onclick: () => { S.patch = SYN(); save(); App.closeSheet(); draw() }}, 'New synth'), h('button', {onclick: () => { S.patch = DRUM(); save(); App.closeSheet(); draw() }}, 'New drum')));
    }, () => {});
  }
  function useSheet() {
    const nm = h('input', {value: S.patch.name, maxLength: 30, 'aria-label': 'Sound name'});
    const msg = h('div', {class: 'msg'});
    const note = h('input', {type: 'number', min: 24, max: 96, value: 60, 'aria-label': 'Render note'});
    const len = h('input', {type: 'number', min: .05, max: 8, step: .05, value: S.patch.kind === 'drum' ? '' : .6, 'aria-label': 'Hold length', disabled: S.patch.kind === 'drum'});
    const go = async kind => {
      msg.textContent = 'Rendering…';
      try {
        const ab = await render(S.patch, +note.value || 60, 115, +len.value || 0.6);
        const pcm = await App.Lib.fromAudioBuffer(ab);
        const id = await App.Lib.add({name: nm.value || S.patch.name, pcm, src: 'synth'});
        App.closeSheet();
        if (kind === 'ko') App.KO.uploadFromLib(id); else App.toast('Rendered into Sounds → Saved' + (kind === 'pad' ? '. Long-press an R1 pad to load it.' : ''), 3000);
      } catch (e) { msg.textContent = 'Render failed: ' + (e.message || e) }
    };
    App.sheet(b => b.append(
      h('h3', {}, 'Save the sound'), h('label', {}, 'Name', nm),
      h('div', {class: 'row'}, h('button', {onclick: () => { savePatch(nm.value); App.closeSheet() }}, 'Save as a patch')),
      h('p', {class: 'lbl'}, 'Saved drum patches show up as built-in sounds in Euclid lanes. Saved synth patches stay here.'),
      h('h3', {}, 'Drum kit to the KO II'),
      h('p', {class: 'lbl'}, 'Render several drum sounds at once and upload them into the matching banks (kicks to Kick, snares to Snare…).'),
      h('div', {class: 'row'}, h('button', {onclick: () => { App.closeSheet(); kitSheet() }}, 'Pick drums for a kit')),
      h('h3', {}, 'Render to a sample'),
      h('div', {class: 'row'}, h('label', {}, 'Note', note), h('label', {}, 'Hold (s)', len)),
      h('div', {class: 'row'}, h('button', {onclick: () => go('ko')}, 'Send to a KO II slot'), h('button', {onclick: () => go('lib')}, 'Add to Saved sounds')),
      msg), () => {});
  }
  function kitSheet() {
    const drums = [...PRESETS, ...S.user].filter(p => p.kind === 'drum'), picked = new Set();
    const msg = h('div', {class: 'msg'});
    App.sheet(b => b.append(h('h3', {}, 'Drum kit → KO II'),
      ...drums.map(p => h('label', {class: 'row'}, h('span', {}, p.name), h('span', {class: 'nf'}, h('input', {type: 'checkbox', onchange: e => e.target.checked ? picked.add(p) : picked.delete(p)})))),
      msg,
      h('div', {class: 'row'}, h('button', {onclick: async () => {
        if (!picked.size) return App.toast('Pick some drums');
        const ids = [];
        try {
          let i = 0;
          for (const p of picked) { msg.textContent = 'Rendering ' + (++i) + ' of ' + picked.size + '…'; const ab = await render(p, 60, 115); ids.push(await App.Lib.add({name: p.name, pcm: await App.Lib.fromAudioBuffer(ab), src: 'synth'})) }
          App.closeSheet(); App.KO.uploadMany(ids, 'auto');
        } catch (e) { msg.textContent = 'Failed: ' + (e.message || e) }
      }}, 'Render and upload'))), () => {});
  }
  function savePatch(name) {
    const p = JSON.parse(JSON.stringify(S.patch)); p.name = (name || p.name).slice(0, 30);
    if (PRESETS.some(x => x.name === p.name)) p.name += ' (mine)';
    const i = S.user.findIndex(x => x.name === p.name);
    if (i >= 0) S.user[i] = p; else S.user.push(p);
    S.patch.name = p.name; save(); draw(); App.toast('Saved ' + p.name);
  }
  // random sounds that stay musical
  const R = (a, b) => a + Math.random() * (b - a), pick = a => a[Math.floor(Math.random() * a.length)];
  function randomize() {
    if (S.patch.kind === 'drum') {
      const p = DRUM(); p.name = 'Random drum';
      p.body = {on: Math.random() < .8 ? 1 : 0, wave: pick(['sine', 'sine', 'triangle', 'square']), f: Math.exp(R(Math.log(35), Math.log(600))), pamt: Math.round(R(-12, 48)), pdec: Math.exp(R(Math.log(.005), Math.log(.2))), dec: Math.exp(R(Math.log(.03), Math.log(1.2))), level: R(.5, 1)};
      p.noise = {on: Math.random() < .55 ? 1 : 0, type: pick(['bandpass', 'highpass', 'lowpass']), f: Math.exp(R(Math.log(400), Math.log(12000))), q: R(.3, 6), dec: Math.exp(R(Math.log(.01), Math.log(.6))), level: R(.3, 1)};
      p.metal = {on: !p.body.on || Math.random() < .25 ? 1 : 0, f: R(250, 900), dec: Math.exp(R(Math.log(.02), Math.log(.8))), hp: R(1000, 9000), level: R(.3, .7)};
      p.click = {on: Math.random() < .6 ? 1 : 0, dec: R(.001, .01), level: R(.2, .8)};
      p.clap = p.noise.on && Math.random() < .2 ? 1 : 0; p.drive = Math.random() < .4 ? R(0, .7) : 0; p.tone = Math.exp(R(Math.log(2000), Math.log(18000)));
      p.fx = Object.assign(p.fx, {rev: Math.random() < .4 ? R(.05, .4) : 0, crush: Math.random() < .15 ? R(.2, .7) : 0, delay: Math.random() < .15 ? R(.1, .3) : 0});
      S.patch = p;
    } else {
      const p = SYN(); p.name = 'Random synth';
      p.osc = [0, 1, 2].map(i => ({on: i === 0 || Math.random() < .6 ? 1 : 0, wave: pick(W), oct: i === 2 ? pick([-1, -1, 0, 1]) : pick([0, 0, 0, -1, 1]), semi: pick([0, 0, 0, 7, 12, 5, -12]), fine: Math.round(R(-12, 12)), level: R(.3, .8)}));
      p.fm = {amt: Math.random() < .3 ? R(.3, 4) : 0, ratio: pick([.5, 1, 1.5, 2, 3, 3.5, 4, 7])};
      p.uni = {voices: pick([1, 1, 2, 3, 5]), detune: R(5, 35), spread: R(.3, 1)};
      p.filt = {type: pick(['lowpass', 'lowpass', 'lowpass', 'bandpass']), cut: Math.exp(R(Math.log(200), Math.log(8000))), res: R(.5, 12), env: R(-1000, 6000), key: R(0, .7), drive: Math.random() < .3 ? R(0, .6) : 0};
      const plucky = Math.random() < .5;
      p.aenv = plucky ? {a: R(.001, .01), d: R(.1, 1), s: R(0, .3), r: R(.1, .6)} : {a: R(.005, 1.5), d: R(.2, 2), s: R(.4, 1), r: R(.2, 2.5)};
      p.fenv = {a: R(.001, .5), d: R(.05, 1.5), s: R(0, .6), r: R(.1, 1.5)};
      p.penv = {amt: Math.random() < .2 ? Math.round(R(-12, 12)) : 0, d: R(.01, .3)};
      p.lfo = [{wave: pick(W), rate: Math.exp(R(Math.log(.1), Math.log(9))), dest: pick(['off', 'cut', 'pitch', 'amp', 'fm']), amt: R(.05, .5)}, {wave: pick(W), rate: R(.05, 2), dest: pick(['off', 'off', 'cut']), amt: R(.1, .4)}];
      p.fx = Object.assign(p.fx, {chorus: Math.random() < .4 ? R(.2, .7) : 0, delay: Math.random() < .4 ? R(.1, .35) : 0, time: pick([.125, .1875, .25, .375, .5]), rev: R(0, .45), size: R(1, 4), crush: Math.random() < .1 ? R(.2, .6) : 0, drive: Math.random() < .2 ? R(.1, .5) : 0});
      p.mono = Math.random() < .2 ? 1 : 0; p.glide = p.mono ? R(.02, .15) : 0;
      S.patch = p;
    }
    save();
  }

  App.shows.synth = draw;
  App.Synth.draw = draw;
})();
