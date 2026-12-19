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
  const save = () => store.set('daw', D);
  let sel = null, pick = null, playing = false, startT = 0, timer = 0, srcs = [], nextLoop = 0, raf = 0, recTrack = -1, recBeat = 0;

  const pane = h('div', {id: 'snDaw', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'daw'}, 'DAW'));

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
          h('button', {class: t.mute ? 'on' : '', onclick: () => { t.mute = !t.mute; save(); draw(); live() }}, 'M'),
          h('button', {class: t.solo ? 'on' : '', onclick: () => { t.solo = !t.solo; save(); draw(); live() }}, 'S'),
          h('button', {class: recTrack === ti ? 'on rec' : '', title: 'Record Link Audio onto this track', onclick: () => recLink(ti)}, '●')));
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
      const r = h('input', {type: 'range', min: 0, max: 1, step: 0.01, value: t.vol}); r.oninput = () => { t.vol = +r.value; save(); live() };
      return h('label', {}, String(i + 1), r);
    }));

    pane.replaceChildren(
      h('div', {class: 'row'},
        h('button', {class: 'big' + (playing ? ' on' : ''), onclick: () => playing ? stop() : play()}, playing ? '■ Stop' : '▶ Play'),
        h('button', {class: D.loop ? 'on' : '', onclick: () => { D.loop = !D.loop; save(); draw() }}, 'Loop'),
        h('button', {onclick: bounce}, 'Bounce')),
      h('div', {class: 'row'},
        h('label', {class: 'lbl'}, 'Bars ', sel4('bars', [1, 2, 4, 8, 16], v => { D.bars = v; for (const t of D.tracks) t.clips = t.clips.filter(c => c.start < beats()).map(c => (c.len = Math.min(c.len, beats() - c.start), c)); })),
        h('label', {class: 'lbl'}, 'Snap ', sel4('snap', [[1, '1 beat'], [0.5, '1/8'], [0.25, '1/16'], [4, 'bar']])),
        h('span', {class: 'lbl'}, Math.round(Clock.bpm) + ' BPM')),
      pk, h('div', {class: 'dscroll'}, grid), tools, vols,
      h('details', {}, h('summary', {}, 'Recording Ableton Link Audio here'),
        h('ol', {}, h('li', {}, 'Sounds → Clips → Link Audio: turn it on and pick the input channel (a track from Live, Move, Note or the LinkEffekt plug-in).'),
          h('li', {}, 'Come back here and tap ● on a track. It records from where the playhead is and lands on that track, in time.'),
          h('li', {}, 'Tap ● again to stop. The take also lands in Saved.'))));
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
    const ctx = App.ac();
    for (const t of D.tracks) {
      if (!audible(t)) continue;
      for (const c of t.clips) {
        const b = await Lib.buffer(c.sid); if (!b || !playing) continue;
        const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = t.vol;
        s.connect(g).connect(App.bus());
        const when = at + c.start * spb(), dur = Math.min(c.len * spb(), Math.max(0, b.duration - c.off));
        if (dur <= 0 || when + dur < ctx.currentTime) continue;
        const late = Math.max(0, ctx.currentTime - when);
        s.start(when + late, c.off + late, dur - late); srcs.push(s); s.onended = () => { srcs = srcs.filter(x => x !== s) };
      }
    }
  }
  function play() {
    const ctx = App.ac(); playing = true;
    startT = ctx.currentTime + 0.08; nextLoop = startT;
    if (Clock.src === 'int') { Clock.want('daw', true) }
    const tick = () => {
      if (!playing) return;
      const now = App.ac().currentTime, len = beats() * spb();
      if (nextLoop < now + 0.3) { schedule(nextLoop); if (D.loop) nextLoop += len; else { nextLoop = Infinity; setTimeout(() => { if (playing && !D.loop) stop() }, (len + 0.2) * 1000) } }
    };
    tick(); timer = setInterval(tick, 50); head(); draw(); App.emit('transport', {on: true});
  }
  function stop() {
    playing = false; clearInterval(timer); cancelAnimationFrame(raf);
    for (const s of srcs) try { s.stop() } catch {}
    srcs = []; Clock.want('daw', false); if (recTrack >= 0) recLink(recTrack); draw(); App.emit('transport', {on: false});
  }
  function live() { if (!playing) return; for (const s of srcs) try { s.stop() } catch {} srcs = []; const ctx = App.ac(), len = beats() * spb(); const pos = (ctx.currentTime - startT) % len; startT = ctx.currentTime - pos; nextLoop = startT; schedule(startT); nextLoop = D.loop ? startT + len : Infinity }
  function head() {
    const el = $('dPlay'); if (el && playing) { const len = beats() * spb(), p = ((App.ac().currentTime - startT) % len + len) % len; el.style.left = 70 + p / spb() * CELL + 'px'; el.style.display = 'block' }
    if (playing) raf = requestAnimationFrame(head);
  }
  const posBeat = () => playing ? Math.floor((((App.ac().currentTime - startT) % (beats() * spb())) / spb()) / D.snap) * D.snap : 0;

  /* ---------- record Ableton Link Audio onto a track ---------- */
  async function recLink(ti) {
    if (recTrack < 0) {
      if (!N?.linkRecStart) return App.toast('Link Audio works in the R1 app');
      if (!App.LinkIn?.listening) return App.toast('Turn on Link Audio in Sounds → Clips and pick an input channel first', 3000);
      if (!N.linkRecStart()) return App.toast('Link recording didn\'t start');
      recTrack = ti; recBeat = posBeat(); if (!playing) play(); else draw(); App.toast('● Recording Link Audio onto ' + D.tracks[ti].name); return;
    }
    const t = recTrack; recTrack = -1; draw();
    const n = N.linkRecStop(); if (!n) return App.toast('Nothing came in from Link');
    try {
      const ab = await App.Clips.decode(n), pcm = await Lib.fromAudioBuffer(ab);
      const id = await Lib.add({name: 'Link take ' + new Date().toTimeString().slice(0, 5), pcm, src: 'link'});
      const c = {sid: id, start: recBeat, len: 0, off: 0}; c.len = Math.min(fit(c), beats() - recBeat);
      D.tracks[t].clips.push(c); sel = c; save(); draw(); live(); App.toast('Link take is on ' + D.tracks[t].name);
    } catch (e) { App.toast('Couldn\'t open the Link take') }
  }

  /* ---------- bounce: mix everything to one sound in Saved ---------- */
  async function bounce() {
    const len = beats() * spb(), R = Lib.RATE;
    const off = new OfflineAudioContext(1, Math.ceil(len * R), R);
    let any = false;
    for (const t of D.tracks) {
      if (!audible(t)) continue;
      for (const c of t.clips) {
        const b = await Lib.buffer(c.sid); if (!b) continue;
        const s = off.createBufferSource(), g = off.createGain(); s.buffer = b; g.gain.value = t.vol; s.connect(g).connect(off.destination);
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

  on('libchange', () => { if (!pane.hidden && !playing) draw() });
  on('bpm', () => { if (!pane.hidden) { if (playing) live(); draw() } });
  App.DAW = {show: draw, stop, play, bounce, get D() { return D }, get playing() { return playing }};
})();
