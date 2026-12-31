/* DAW (Sounds → DAW): a tiny arranger. 4 tracks on a beat grid at the project tempo. Drop Saved sounds (radio and Dig
   chops, recordings, KO II sounds) onto the grid, drag them around, trim, copy, mute, loop it, record Ableton Link Audio
   straight onto a track, then bounce the whole thing to one sound in Saved (and on to the EP). Play also starts the EP
   when the R1 sends it clock. */
(() => {
  const {$, h, store, clamp, on} = App;
  const Lib = App.Lib, N = App.native, Clock = App.Clock;
  const NT = 4, CELL = 22, LANE = 46;
  const D = Object.assign({bars: 4, snap: 1, tracks: Array.from({length: NT}, (_, i) => ({name: 'Track ' + (i + 1), vol: 0.8, mute: false, solo: false, clips: []})), loop: true}, store.get('daw', {}));
  while (D.tracks.length < NT) D.tracks.push({name: 'Track ' + (D.tracks.length + 1), vol: 0.8, mute: false, solo: false, clips: []});
  /* undo / redo: every change to the arrangement is a step */
  const H = {list: [JSON.stringify(D)], i: 0};
  const save = () => {
    store.set('daw', D);
    const j = JSON.stringify(D); if (j === H.list[H.i]) return;
    H.list = H.list.slice(0, H.i + 1); H.list.push(j); if (H.list.length > 60) H.list.shift(); H.i = H.list.length - 1;
  };
  function undoRedo(d) {
    const k = H.i + d; if (k < 0 || k >= H.list.length) return App.toast(d < 0 ? 'Nothing to undo' : 'Nothing to redo', 800);
    H.i = k; const st = JSON.parse(H.list[k]); for (const key of Object.keys(st)) D[key] = st[key];
    store.set('daw', D); sel = null; App.DAWFx?.all(); draw(); live();
  }
  let sel = null, pick = null, playing = false, startT = 0, timer = 0, srcs = [], nextLoop = 0, raf = 0;

  const pane = $('lkDaw') || $('t-link').appendChild(h('div', {id: 'lkDaw'}));
  const FX0 = {pan: 0, mono: false, lo: 0, mid: 0, hi: 0, comp: 0, sat: 0, dly: 0, dlyTime: 0.375, dlyFb: 0.35, rev: 0, revSize: 0.6};
  for (const t of D.tracks) t.fx = Object.assign({}, FX0, t.fx || {});
  const recs = new Map();   // track -> beat it started at
  const armed = new Set();  // tracks waiting for play / the next bar

  const beats = () => D.bars * 4;
  const spb = () => 60 / Clock.bpm;
  const nameOf = id => Lib.list().find(s => s.id === id)?.name || '(missing)';
  const durOf = id => Lib.list().find(s => s.id === id)?.dur || 0;
  const fit = c => Math.max(D.snap, Math.round(durOf(c.sid) / spb() / D.snap) * D.snap);   // length that fits the sound

  function draw() {
    const W = beats() * CELL;
    const grid = h('div', {class: 'dgrid', style: `width:${W + 70}px`});
    // ruler
    const ruler = h('div', {class: 'druler', style: `width:${W}px;margin-left:70px`});
    for (let b = 0; b < D.bars; b++) ruler.append(h('span', {style: `left:${b * 4 * CELL}px`}, String(b + 1)));
    grid.append(ruler);
    D.tracks.forEach((t, ti) => {
      const head = h('div', {class: 'dhead'},
        h('b', {}, t.name),
        h('div', {class: 'dhb'},
          h('button', {class: t.mute ? 'on' : '', onclick: () => { t.mute = !t.mute; save(); sendFx(ti); draw(); live() }}, 'M'),
          h('button', {class: t.solo ? 'on' : '', onclick: () => { t.solo = !t.solo; save(); D.tracks.forEach((_, i) => sendFx(i)); draw(); live() }}, 'S'),
          h('button', {class: recs.has(ti) ? 'on rec' : armed.has(ti) ? 'armed' : '', title: 'Arm / record this track\'s Link Audio input', onclick: () => recLink(ti)}, '●'),
          h('button', {class: fxOn(t) ? 'on' : '', title: 'Effects', onclick: () => fxSheet(ti)}, 'FX')));
      const lane = h('div', {class: 'dlane', 'data-t': ti, style: `width:${W}px;background-size:${CELL}px 100%,${CELL * 4}px 100%`});
      lane.onclick = e => {
        if (e.target !== lane) return;
        const beat = Math.floor((e.offsetX / CELL) / D.snap) * D.snap;
        if (pick != null) { const c = {sid: pick, start: beat, len: 0, off: 0}; c.len = Math.min(fit(c), beats() - beat); t.clips.push(c); sel = c; save(); draw(); live(); }
        else { sel = null; draw() }
      };
      for (const c of t.clips) {
        const el = h('div', {class: 'dclip' + (sel === c ? ' sel' : ''), style: `left:${c.start * CELL}px;width:${Math.max(6, c.len * CELL - 2)}px`}, h('span', {}, nameOf(c.sid)));
        dragClip(el, c, ti);
        lane.append(el);
      }
      grid.append(h('div', {class: 'drow'}, head, lane));
    });
    grid.append(h('div', {class: 'dhead dphantom'}), h('i', {class: 'dplay', id: 'dPlay', style: 'left:70px'}));

    const sounds = Lib.list();
    const pk = h('select', {class: 'dpick'}, h('option', {value: ''}, sounds.length ? 'Pick a sound, then tap the grid' : 'No sounds in Saved yet'),
      ...sounds.slice().reverse().map(s => h('option', {value: s.id, selected: s.id === pick}, s.name + ' · ' + s.dur.toFixed(1) + 's')));
    pk.onchange = () => { pick = pk.value ? +pk.value : null; if (pick) App.Lib.play(pick, 0.9) };

    const tools = sel ? h('div', {class: 'row dtools'},
      h('button', {onclick: () => { sel.len = Math.max(D.snap, sel.len - D.snap); save(); draw(); live() }}, 'Len −'),
      h('button', {onclick: () => { sel.len = Math.min(beats() - sel.start, sel.len + D.snap); save(); draw(); live() }}, 'Len +'),
      h('button', {onclick: () => { const tr = D.tracks.find(t => t.clips.includes(sel)); const c = Object.assign({}, sel, {start: sel.start + sel.len}); if (c.start < beats()) { c.len = Math.min(c.len, beats() - c.start); tr.clips.push(c); sel = c; save(); draw(); live() } }}, 'Copy →'),
      h('button', {onclick: () => { sel.off = Math.max(0, sel.off + D.snap * spb() / 2) % Math.max(0.01, durOf(sel.sid)); save(); draw(); live() }, title: 'Start later inside the sound'}, 'Slip'),
      h('button', {onclick: () => { for (const t of D.tracks) t.clips = t.clips.filter(c => c !== sel); sel = null; save(); draw(); live() }}, 'Delete'))
      : h('p', {class: 'lbl'}, pick != null ? 'Tap a spot on a track to drop the sound there.' : 'Pick a sound, tap the grid to place it, drag clips to move them. Tap a clip for length, copy and delete.');

    const vols = h('div', {class: 'dvols'}, ...D.tracks.map((t, i) => {
      const r = h('input', {type: 'range', min: 0, max: 1, step: 0.01, value: t.vol}); r.oninput = () => { t.vol = +r.value; save(); sendFx(i); live() };
      return h('label', {}, String(i + 1), r);
    }));

    pane.replaceChildren(
      h('div', {class: 'row'},
        h('button', {class: 'big' + (playing || joinPending ? ' on' : ''), onclick: () => playing || joinPending ? stop() : userPlay()}, playing ? '■ Stop' : joinPending ? '… waiting' : '▶ Play'),
        h('button', {class: D.loop ? 'on' : '', onclick: () => { D.loop = !D.loop; save(); draw() }}, 'Loop'),
        h('button', {class: D.click ? 'on' : '', title: 'Metronome', onclick: () => { D.click = !D.click; store.set('daw', D); draw() }}, 'Click'),
        h('button', {onclick: bounce}, 'Bounce')),
      h('div', {class: 'row'}, h('button', {disabled: H.i <= 0, onclick: () => undoRedo(-1)}, '↶ Undo'), h('button', {disabled: H.i >= H.list.length - 1, onclick: () => undoRedo(1)}, '↷ Redo'),
        armed.size || recs.size ? h('span', {class: 'lbl drec'}, recs.size ? '● REC' : '● armed: starts with ' + (playing ? 'the next bar' : 'play')) : ''),
      h('div', {class: 'row'},
        h('label', {class: 'lbl'}, 'Bars ', sel4('bars', [1, 2, 4, 8, 16], v => { D.bars = v; for (const t of D.tracks) t.clips = t.clips.filter(c => c.start < beats()).map(c => (c.len = Math.min(c.len, beats() - c.start), c)); })),
        h('label', {class: 'lbl'}, 'Snap ', sel4('snap', [[1, '1 beat'], [0.5, '1/8'], [0.25, '1/16'], [4, 'bar']])),
        h('span', {class: 'lbl'}, Math.round(Clock.bpm) + ' BPM')),
      pk, h('div', {class: 'dscroll'}, grid), tools, vols,
      h('p', {class: 'lbl'}, 'Tracks 1–4 are Link inputs 1–4 above: ● records that input in time, FX works on the live input and on the clips.'));
  }
  function sel4(k, opts, after) {
    const s = h('select', {}, ...opts.map(o => { const [v, t] = Array.isArray(o) ? o : [o, String(o)]; return h('option', {value: v, selected: D[k] === v}, t) }));
    s.onchange = () => { D[k] = +s.value; after?.(+s.value); save(); draw(); live() }; return s;
  }
  function dragClip(el, c, ti) {
    let x0 = 0, y0 = 0, s0 = 0, t0 = ti, moved = false;
    el.onpointerdown = e => { e.stopPropagation(); el.setPointerCapture(e.pointerId); x0 = e.clientX; y0 = e.clientY; s0 = c.start; t0 = ti; moved = false };
    el.onpointermove = e => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const dx = e.clientX - x0, dy = e.clientY - y0; if (Math.abs(dx) + Math.abs(dy) > 6) moved = true; if (!moved) return;
      c.start = clamp(Math.round((s0 + dx / CELL) / D.snap) * D.snap, 0, beats() - D.snap);
      el.style.left = c.start * CELL + 'px';
      const nt = clamp(t0 + Math.round(dy / LANE), 0, NT - 1); el.style.transform = `translateY(${(nt - t0) * LANE}px)`; el.dataset.nt = nt;
    };
    el.onpointerup = () => {
      if (!moved) { sel = sel === c ? null : c; draw(); return }
      const nt = el.dataset.nt != null ? +el.dataset.nt : t0;
      if (nt !== t0) { D.tracks[t0].clips = D.tracks[t0].clips.filter(x => x !== c); D.tracks[nt].clips.push(c) }
      c.len = Math.min(c.len, beats() - c.start); sel = c; save(); draw(); live();
    };
  }

  /* ---------- playback: WebAudio, scheduled a loop ahead, in time with the R1 clock ---------- */
  const audible = t => !t.mute && (!D.tracks.some(x => x.solo) || t.solo);
  async function schedule(at) {
    const ctx = App.ac(); chains = new Map();
    for (const t of D.tracks) {
      if (!audible(t)) continue;
      for (const c of t.clips) {
        const b = await Lib.buffer(c.sid); if (!b || !playing) continue;
        const s = ctx.createBufferSource(); s.buffer = b;
        s.connect(chainFor(ctx, t, App.bus()));
        const when = at + c.start * spb(), dur = Math.min(c.len * spb(), Math.max(0, b.duration - c.off));
        if (dur <= 0 || when + dur < ctx.currentTime) continue;
        const late = Math.max(0, ctx.currentTime - when);
        s.start(when + late, c.off + late, dur - late); srcs.push(s); s.onended = () => { srcs = srcs.filter(x => x !== s) };
      }
    }
  }
  /* Following a master clock (Link / the EP): the DAW starts when the master starts, on its first beat, and stops with it.
     ▶ here while the master is stopped starts everyone (Link); while it's playing, the DAW joins on the next bar, in place. */
  const follows = () => Clock.src !== 'int';
  let base = null, joinPending = false;
  on('extstart', () => { if (!follows()) return; base = Clock.n - Clock.n % 96; if (D.tracks.some(t => t.clips.length) || armed.size) joinPending = true });
  on('extstop', () => { if (follows() && playing) stop(true); joinPending = false });
  on('tick', t => {
    if (!follows() || base == null || !(joinPending || playing)) return;       // nothing to play: don't wake the audio engine on the beat
    const rel = t.n - base, len = beats() * 24; if (rel < 0) return;
    const at = App.ac().currentTime + t.delay / 1000;
    if (joinPending && !playing && rel % 96 === 0) { joinPending = false; play(at - ((rel % len) / 24) * spb()); return }
    if (playing && rel % len === 0) {                        // keep locked to the master once per loop
      const drift = at - (startT + Math.round((at - startT) / (len / 24 * spb())) * (len / 24 * spb()));
      if (Math.abs(drift) > 0.012) { startT += drift; nextLoop += drift; clickT += drift }
    }
  });
  function userPlay() {
    if (!follows()) return play();
    if (Clock.run) { if (base == null) base = Clock.n - (Clock.n % 96); joinPending = true; App.toast('DAW joins on the next bar', 1000); draw(); return }
    if (Clock.src === 'link') { Clock.play(true); joinPending = true; App.toast('Starting everyone · the DAW comes in with them', 1200) }
    else App.toast('The EP is the master: press play on the EP and the DAW follows', 2200);
  }
  let endT = 0, spbNow = 0;                                     // spbNow = the beat length playback is using
  function play(at) {
    const ctx = App.ac(); playing = true; spbNow = spb();
    startT = at != null ? at : ctx.currentTime + 0.08; nextLoop = startT;
    while (nextLoop + beats() * spb() < ctx.currentTime) nextLoop += beats() * spb();
    if (Clock.src === 'int') { Clock.want('daw', true) }
    const tick = () => {
      if (!playing) return;
      const now = App.ac().currentTime, len = beats() * spb();
      if (D.click) while (clickT < now + 0.3) { blip(clickT, clickN % 4 === 0); clickT += spb(); clickN++ } else { const b = Math.ceil((now - startT) / spb()); clickN = b; clickT = startT + b * spb() }
      if (nextLoop < now + 0.3) { schedule(nextLoop); if (D.loop) nextLoop += len; else { nextLoop = Infinity; clearTimeout(endT); endT = setTimeout(() => { if (playing && !D.loop) stop() }, (len + 0.2) * 1000) } }
    };
    { const b = Math.max(0, Math.ceil((ctx.currentTime - startT) / spb())); clickT = startT + b * spb(); clickN = b }
    for (const ti of armed) { const bar = 4 * spb(), k = Math.max(0, Math.ceil((ctx.currentTime - startT - 0.005) / bar)); startRecAt(ti, startT + k * bar, (k * 4) % beats()) }
    tick(); timer = setInterval(tick, 50); head(); draw(); App.emit('transport', {on: true});
  }
  function stop(fromMaster) {
    if (!fromMaster && follows() && Clock.src === 'link' && Clock.run) Clock.play(false);   // ■ here stops everyone when following Link
    joinPending = false;
    playing = false; clearInterval(timer); clearTimeout(endT); cancelAnimationFrame(raf);
    for (const s of srcs) try { s.stop() } catch {}
    srcs = []; Clock.want('daw', false); for (const ti of [...recs.keys()]) recLink(ti); for (const t of recTimers) clearTimeout(t); recTimers = []; draw(); App.emit('transport', {on: false});
  }
  function live() { if (!playing) return; for (const s of srcs) try { s.stop() } catch {} srcs = []; const ctx = App.ac(), len = beats() * spb(); const old = spbNow || spb(), pos = (((ctx.currentTime - startT) / old) % beats()) * spb(); spbNow = spb(); startT = ctx.currentTime - pos; nextLoop = startT; schedule(startT); nextLoop = D.loop ? startT + len : Infinity }
  function head() {
    const el = $('dPlay'); if (el && playing) { const len = beats() * spb(), p = ((App.ac().currentTime - startT) % len + len) % len; el.style.left = 70 + p / spb() * CELL + 'px'; el.style.display = 'block' }
    if (playing) raf = requestAnimationFrame(head);
  }
  const posBeat0 = () => playing ? Math.floor((((App.ac().currentTime - startT) % (beats() * spb())) / spb()) / D.snap) * D.snap : 0;

  /* ---------- record Link Audio inputs onto their tracks (several at once is fine) ---------- */
  let clickT = 0, clickN = 0, recTimers = [];
  function blip(at, accent) {
    const ctx = App.ac(); if (at < ctx.currentTime) return;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = accent ? 1760 : 1100;
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, at + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + 0.06);
  }
  /* ● arms a track; recording starts with play (from the top) or, if already playing, on the next bar. ● again stops the take. */
  function recLink(ti) {
    if (recs.has(ti)) return finishTake(ti);
    if (armed.has(ti)) { armed.delete(ti); draw(); return }
    if (!N?.linkRecSlot) return App.toast('Link Audio works in the R1 app');
    if (!App.LinkIn?.slotOn(ti)) return App.toast('Pick a channel for input ' + (ti + 1) + ' first (Link Audio inputs, above)', 3000);
    armed.add(ti);
    if (playing) {
      const now = App.ac().currentTime, bar = 4 * spb(), k = Math.ceil((now - startT + 0.02) / bar), at = startT + k * bar;
      startRecAt(ti, at, (k * 4) % beats());
      App.toast('● Track ' + (ti + 1) + ' records from the next bar', 1200);
    } else App.toast('● Track ' + (ti + 1) + ' armed: recording starts when you press play', 1500);
    draw();
  }
  function startRecAt(ti, at, beat) {
    const ms = Math.max(0, (at - App.ac().currentTime) * 1000 - 5);
    recTimers.push(setTimeout(() => {
      if (!armed.has(ti) || !playing) return;
      armed.delete(ti);
      if (!N.linkRecSlot(ti)) { App.toast('Recording didn\'t start'); draw(); return }
      recs.set(ti, beat); draw();
    }, ms));
  }
  async function finishTake(ti) {
    const beat = recs.get(ti); recs.delete(ti); draw();
    const n = N.linkRecSlotStop(ti); if (!n) return App.toast('Nothing came in on input ' + (ti + 1));
    try {
      const ab = await App.Clips.decode(n), pcm = await Lib.fromAudioBuffer(ab);
      const id = await Lib.add({name: (D.tracks[ti].name || 'Link') + ' take ' + new Date().toTimeString().slice(0, 5), pcm, src: 'link'});
      const c = {sid: id, start: beat, len: 0, off: 0}; c.len = Math.max(D.snap, Math.min(fit(c), beats() - beat));
      overwrite(D.tracks[ti], c.start, c.start + c.len);
      D.tracks[ti].clips.push(c); sel = c; save(); draw(); live(); App.toast('Take is on ' + D.tracks[ti].name + ' (Undo brings back what it replaced)', 2000);
    } catch (e) { App.toast('Couldn\'t open the take') }
  }
  /* a new take replaces whatever was under it on that track: covered clips go, overlapping ones are trimmed or split */
  function overwrite(t, s0, e0) {
    const out = [];
    for (const c of t.clips) {
      const cs = c.start, ce = c.start + c.len;
      if (ce <= s0 || cs >= e0) { out.push(c); continue }
      if (cs < s0) out.push(Object.assign({}, c, {len: s0 - cs}));
      if (ce > e0) out.push(Object.assign({}, c, {start: e0, len: ce - e0, off: c.off + (e0 - cs) * spb()}));
    }
    t.clips = out;
  }
  App.DAWOverwrite = overwrite;

  /* ---------- effects: the same chain live (native, on the Link input) and on clips (WebAudio, here) ---------- */
  const fxOn = t => { const f = t.fx; return f.pan || f.mono || f.lo || f.mid || f.hi || f.comp || f.sat || f.dly || f.rev };
  function sendFx(i) { const t = D.tracks[i]; N?.linkFx?.(i, JSON.stringify(Object.assign({}, t.fx, {vol: t.vol, mute: t.mute, solo: t.solo}))) }
  let chains = new Map(); const irs = new WeakMap();
  function ir(ctx, size) {
    const key = ctx; let m = irs.get(key); if (!m) irs.set(key, m = {});
    const k = size.toFixed(2); if (m[k]) return m[k];
    const R = ctx.sampleRate, n = Math.floor(R * (0.6 + size * 2.4)), b = ctx.createBuffer(2, n, R);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5) }
    return m[k] = b;
  }
  function chainFor(ctx, t, dest) {
    if (chains.has(t)) return chains.get(t);
    const f = t.fx, nodes = [];
    const inp = ctx.createGain(); let x = inp;
    if (f.mono) { inp.channelCount = 1; inp.channelCountMode = 'explicit' }
    const add = n => { x.connect(n); x = n };
    if (f.lo) { const b = ctx.createBiquadFilter(); b.type = 'lowshelf'; b.frequency.value = 200; b.gain.value = f.lo; add(b) }
    if (f.mid) { const b = ctx.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = 1000; b.Q.value = 0.9; b.gain.value = f.mid; add(b) }
    if (f.hi) { const b = ctx.createBiquadFilter(); b.type = 'highshelf'; b.frequency.value = 5000; b.gain.value = f.hi; add(b) }
    if (f.comp) { const c = ctx.createDynamicsCompressor(); c.threshold.value = -f.comp * 30; c.ratio.value = 1 + f.comp * 7; c.attack.value = 0.003; c.release.value = 0.12; add(c); const mk = ctx.createGain(); mk.gain.value = 1 + f.comp * 1.2; add(mk) }
    if (f.sat) { const w = ctx.createWaveShaper(), n = 1024, cv = new Float32Array(n), k = 1 + f.sat * 12; for (let i = 0; i < n; i++) { const v = i / (n - 1) * 2 - 1; cv[i] = Math.tanh(k * v) / Math.tanh(k) } w.curve = cv; w.oversample = '2x'; add(w) }
    const sum = ctx.createGain(); x.connect(sum);
    if (f.dly) { const d = ctx.createDelay(2), fb = ctx.createGain(), wet = ctx.createGain(); d.delayTime.value = f.dlyTime; fb.gain.value = f.dlyFb; wet.gain.value = f.dly; x.connect(d); d.connect(fb).connect(d); d.connect(wet).connect(sum) }
    if (f.rev) { const cv = ctx.createConvolver(), wet = ctx.createGain(); cv.buffer = ir(ctx, f.revSize); wet.gain.value = f.rev * 0.8; x.connect(cv).connect(wet).connect(sum) }
    let out = sum;
    if (f.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = f.pan; out.connect(p); out = p }
    const g = ctx.createGain(); g.gain.value = t.vol; out.connect(g).connect(dest);
    chains.set(t, inp); return inp;
  }
  function fxSheet(i) {
    const t = D.tracks[i], f = t.fx;
    const rows = [['vol', 'Volume', 0, 1, 0.01, v => Math.round(v * 100) + '%', t], ['pan', 'Pan', -1, 1, 0.05, v => v === 0 ? 'C' : (v < 0 ? 'L' : 'R') + Math.round(Math.abs(v) * 100)],
      ['lo', 'EQ low', -12, 12, 0.5, v => v.toFixed(1) + ' dB'], ['mid', 'EQ mid', -12, 12, 0.5, v => v.toFixed(1) + ' dB'], ['hi', 'EQ high', -12, 12, 0.5, v => v.toFixed(1) + ' dB'],
      ['comp', 'Compressor', 0, 1, 0.01, v => Math.round(v * 100) + '%'], ['sat', 'Saturation', 0, 1, 0.01, v => Math.round(v * 100) + '%'],
      ['dly', 'Delay', 0, 1, 0.01, v => Math.round(v * 100) + '%'], ['dlyTime', 'Delay time', 0.05, 1.5, 0.005, v => Math.round(v * 1000) + ' ms'], ['dlyFb', 'Delay feedback', 0, 0.9, 0.01, v => Math.round(v * 100) + '%'],
      ['rev', 'Reverb', 0, 1, 0.01, v => Math.round(v * 100) + '%'], ['revSize', 'Reverb size', 0, 1, 0.01, v => Math.round(v * 100) + '%']];
    const apply = () => { save(); sendFx(i); live(); draw() };
    App.sheet(b => b.append(h('h3', {}, t.name + ' · FX'),
      (() => { const c = h('input', {type: 'checkbox', checked: f.mono}); c.onchange = () => { f.mono = c.checked; apply() }; return h('label', {class: 'row'}, h('span', {}, 'Mono (sum to one channel)'), h('span', {class: 'nf'}, c)) })(),
      ...rows.map(([k, lab, mn, mx, st, show, obj]) => { const o = obj || f, out = h('b', {}, show(o[k])), r = h('input', {type: 'range', min: mn, max: mx, step: st, value: o[k]});
        r.oninput = () => { o[k] = +r.value; out.textContent = show(o[k]); sendFx(i) }; r.onchange = apply; return h('div', {class: 'sy-row'}, h('span', {class: 'sy-lab'}, lab), r, out) }),
      h('div', {class: 'row'}, h('button', {onclick: () => { t.fx = Object.assign({}, FX0); apply(); App.closeSheet() }}, 'Reset FX'),
        h('button', {onclick: () => { const ch = App.LinkIn?.slotName?.(i); if (ch) { t.name = ch; apply() } App.closeSheet() }}, 'Done'))));
  }
  App.DAWFx = {send: sendFx, all: () => D.tracks.forEach((_, i) => sendFx(i))};

  /* ---------- bounce: mix everything to one sound in Saved ---------- */
  async function bounce() {
    const len = beats() * spb(), R = Lib.RATE;
    const off = new OfflineAudioContext(1, Math.ceil(len * R), R); chains = new Map();
    let any = false;
    for (const t of D.tracks) {
      if (!audible(t)) continue;
      for (const c of t.clips) {
        const b = await Lib.buffer(c.sid); if (!b) continue;
        const s = off.createBufferSource(); s.buffer = b; s.connect(chainFor(off, t, off.destination));
        const dur = Math.min(c.len * spb(), b.duration - c.off); if (dur <= 0) continue;
        s.start(c.start * spb(), c.off, dur); any = true;
      }
    }
    if (!any) return App.toast('Nothing to bounce yet');
    if (len > 60) return App.toast('Bounces are capped at 60 s. Use fewer bars or a faster tempo.');
    App.toast('Bouncing…', 900);
    const r = await off.startRendering(), d = r.getChannelData(0);
    let pk = 0; for (const v of d) pk = Math.max(pk, Math.abs(v)); if (pk > 0.98) for (let i = 0; i < d.length; i++) d[i] *= 0.98 / pk;   // never clips
    const id = await Lib.add({name: 'DAW bounce ' + Math.round(Clock.bpm) + 'bpm ' + D.bars + 'bar', pcm: Lib.floatToPcm(d), src: 'daw'});
    App.toast('Bounced to Saved: send it to the EP from there', 2500);
    return id;
  }

  on('libchange', () => { if (App.tab === 'link' && !playing) draw() });
  on('bpm', () => { if (playing) live(); if (App.tab === 'link') draw() });
  App.DAW = {show: draw, stop, play: userPlay, bounce, get D() { return D }, get playing() { return playing }, setName(i, n) { if (n && D.tracks[i] && D.tracks[i].name !== n) { D.tracks[i].name = n.slice(0, 14); save(); if (!pane.hidden) draw() } }};
})();
