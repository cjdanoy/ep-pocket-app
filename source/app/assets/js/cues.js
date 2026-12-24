/* SEQ cues: put a step-library phrase on a step of the Cue track. When the sequencer (or the EP as clock master) reaches
   that step, the phrase starts and plays on the clock, one 16th at a time, until it ends (or repeats until the next cue).
   Each cue keeps its own copy of the notes, so it can be edited without touching the library. */
(() => {
  const {h, store, clamp} = App;
  const SL = () => App.StepLib;
  const NN = () => App.Chord.NN;
  const DEF = {snd: 'seq', loop: false, gain: 100, oct: 0, target: 'free', group: 0};
  const opts = Object.assign({}, DEF, {cat: 'Bass'}, store.get('cueOpts', {}));
  const saveOpts = c => { for (const k of ['snd', 'loop', 'target', 'group', 'cat']) if (c[k] != null) opts[k] = c[k]; store.set('cueOpts', opts) };

  /* ---------- making a cue ---------- */
  function make(name, cat, arr, o) {
    const c = Object.assign({}, DEF, {snd: o.snd, loop: o.loop, target: o.target, group: o.group}, {name, cat, src: SL().unparse(arr)});
    const r = SL().render(arr, cat, c); c.len = r.len; c.ev = r.ev; c.edited = false;
    return c;
  }
  function rebuild(c, arr) {
    if (arr) c.src = SL().unparse(arr);
    const r = SL().render(SL().parse(c.src), c.cat, c); c.len = r.len; c.ev = r.ev; c.edited = false;
  }

  /* ---------- playing: called by the sequencer on every 16th ---------- */
  let act = null;                                   // {cue, k}
  const prevRef = {notes: null};
  const sndOf = c => c.snd === 'seq' ? App.Seq.snd() : c.snd === 'ep' ? undefined : c.snd;
  function fireEv(c, e, delay, stepMs) {
    const g = (c.gain ?? 100) / 100, snd = sndOf(c);
    if (e.c) App.Chord.play(Object.assign({}, e.c, {vel: clamp(Math.round(e.c.vel * g), 1, 127)}), delay, e.c.l * stepMs * 0.95, prevRef, snd);
    else if (e.pad) App.Seq.padOut(c.group, SL().padOff(e.pad), clamp(Math.round(e.v * g), 1, 127), delay, e.l * stepMs * 0.9);
    else App.Chord.note(e.n, clamp(Math.round(e.v * g), 1, 127), delay, e.l * stepMs * 0.92, snd);
  }
  function step(pat, i, delay, stepMs, silent) {
    const c = pat.cues?.[i];
    if (c && c.ev) { act = {cue: c, k: 0}; prevRef.notes = null }
    if (!act) return;
    if (act.k >= act.cue.len) { if (act.cue.loop) act.k = 0; else { act = null; return } }
    const evs = act.cue.ev[act.k]; act.k++;
    if (evs && !silent) for (const e of evs) fireEv(act.cue, e, delay, stepMs);
  }
  function reset() { act = null; prevRef.notes = null }

  /* ---------- hearing one on its own (not on the clock) ---------- */
  let hearT = [];
  function stopHear() { hearT.forEach(clearTimeout); hearT = []; App.NowPlaying?.clear('cue'); App.allOff?.() }
  function hear(c) {
    stopHear();
    const stepMs = 60000 / App.Clock.bpm / 4;
    App.NowPlaying?.set('cue', '📚 ' + c.name, stopHear);
    for (const k in c.ev) hearT.push(setTimeout(() => c.ev[k]?.forEach(e => fireEv(c, e, 0, stepMs)), k * stepMs));
    hearT.push(setTimeout(() => App.NowPlaying?.clear('cue'), c.len * stepMs + 200));
  }

  /* ---------- picking a phrase for a step ---------- */
  function pick(i) {
    const p = App.Seq.pattern(); if (i >= p.len) i = 0;
    App.sheet(b => {
      const list = h('div', {class: 'liblist'});
      const seg = (vals, get, set) => h('div', {class: 'seg'}, ...vals.map(([v, t]) => h('button', {'aria-pressed': String(get() === v), onclick: e => { set(v); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)); draw() }}, t)));
      const place = (name, arr) => {
        const pp = App.Seq.pattern(); pp.cues = pp.cues || {};
        pp.cues[i] = make(name, opts.cat, arr, opts); saveOpts(opts);
        App.Seq.save(); App.Seq.redraw(); App.closeSheet();
        App.toast('📚 ' + name + ' cued on step ' + (i + 1), 1400);
        setTimeout(() => edit(i), 50);
      };
      function draw() { list.replaceChildren(...SL().LIB[opts.cat].map(([name, str]) => h('button', {onclick: () => place(name, SL().parse(str))}, name))) }
      b.append(h('h3', {}, '📚 Cue a phrase on step ' + (i + 1)),
        h('p', {class: 'lbl'}, 'When the sequencer (or the EP as clock master) reaches step ' + (i + 1) + ', the phrase starts and plays in time from there.'),
        seg([['Bass', 'Bass'], ['Stabs', 'Stabs'], ['Riffs', 'Riffs'], ['Melodies', 'Melody']], () => opts.cat, v => { opts.cat = v; saveOpts(opts) }),
        list,
        h('div', {class: 'row'}, h('button', {onclick: () => place('🎲 ' + opts.cat, SL().generate(opts.cat, opts.cat === 'Bass' || opts.cat === 'Riffs' ? 16 : 32))}, '🎲 Make a new one')),
        h('div', {class: 'lbl'}, 'Plays'),
        seg([['free', 'Notes (any pitch)'], ['pads', '9 pads (chops)']], () => opts.target, v => { opts.target = v; saveOpts(opts) }));
      draw();
    });
  }

  /* ---------- editing a cue: its settings and its own notes ---------- */
  const name = n => NN()[n % 12] + (Math.floor(n / 12) - 1);
  const evLabel = e => e.c ? NN()[e.c.root] + (e.c.quals?.length ? e.c.quals[0].slice(0, 3) : '') : e.pad ? 'P' + e.pad : name(e.n);
  function edit(i) {
    const p = App.Seq.pattern(), c = p.cues?.[i]; if (!c) return pick(i);
    let page = 0, sel = -1;
    const changed = () => { c.edited = true; App.Seq.save(); App.Seq.redraw() };
    App.sheet(b => {
      const grid = h('div', {class: 'cuegrid'}), tools = h('div', {class: 'cuetools'}), pages = h('div', {class: 'seg'}), head = h('div', {class: 'lbl'});
      const seg = (vals, get, set) => h('div', {class: 'seg'}, ...vals.map(([v, t]) => h('button', {'aria-pressed': String(get() === v), onclick: e => { set(v); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)); App.Seq.save(); drawGrid() }}, t)));
      function lastBefore(k) { for (let j = k - 1; j >= 0; j--) if (c.ev[j]?.length) return c.ev[j][0]; for (let j = c.len - 1; j > k; j--) if (c.ev[j]?.length) return c.ev[j][0]; return null }
      function drawGrid() {
        head.textContent = c.name + ' · ' + c.len + ' steps · ' + (c.loop ? 'repeats until the next cue' : 'plays once') + (c.edited ? ' · edited' : '');
        const np = Math.ceil(c.len / 16); if (page >= np) page = 0;
        pages.hidden = np < 2;
        pages.replaceChildren(...Array.from({length: np}, (_, k) => h('button', {'aria-pressed': String(k === page), onclick: () => { page = k; drawGrid() }}, (k * 16 + 1) + '–' + Math.min(c.len, k * 16 + 16))));
        grid.replaceChildren(...Array.from({length: Math.min(16, c.len - page * 16)}, (_, j) => {
          const k = page * 16 + j, e = c.ev[k]?.[0];
          return h('button', {class: 'st' + (e ? ' on' : '') + (j % 4 === 0 ? ' q4' : '') + (k === sel ? ' sel' : ''), onclick: () => {
            if (!c.ev[k]?.length) { const like = lastBefore(k); c.ev[k] = [like ? JSON.parse(JSON.stringify(like)) : c.target === 'pads' ? {pad: 1, v: 100, l: 1} : {n: 48 + App.Chord.settings.key + 12 * (c.oct || 0), v: 96, l: 1}]; if (c.ev[k][0].c) c.ev[k][0].c.l = 1; else c.ev[k][0].l = 1; changed(); fireEv(c, c.ev[k][0], 0, 60000 / App.Clock.bpm / 4) }
            sel = k; drawGrid();
          }}, h('small', {}, e ? evLabel(e) : String(k + 1)));
        }));
        drawTools();
      }
      function drawTools() {
        const e = c.ev[sel]?.[0];
        if (!e) { tools.replaceChildren(h('p', {class: 'lbl'}, 'Tap a step to pick a note (an empty step gets a new one). Changes play live on the clock.')); return }
        const stepMs = 60000 / App.Clock.bpm / 4, audition = () => fireEv(c, e, 0, stepMs);
        const pitch = d => { if (e.c) { const r = e.c.root + d; if (Math.abs(d) === 12) e.c.oct = clamp(e.c.oct + Math.sign(d), 1, 7); else { e.c.root = ((r % 12) + 12) % 12 } } else if (e.pad) e.pad = clamp(e.pad + Math.sign(d) * (Math.abs(d) === 12 ? 3 : 1), 1, 9); else e.n = clamp(e.n + d, 0, 127); changed(); audition(); drawGrid() };
        const len = d => { const o = e.c || e; o.l = clamp(o.l + d, 1, 64); changed(); drawGrid() };
        const vel = d => { if (e.c) e.c.vel = clamp(e.c.vel + d, 1, 127); else e.v = clamp(e.v + d, 1, 127); changed(); drawGrid() };
        const L = (e.c || e).l, V = e.c ? e.c.vel : e.v;
        tools.replaceChildren(
          h('div', {class: 'lbl'}, 'Step ' + (sel + 1) + ': ' + evLabel(e) + ' · ' + L + ' step' + (L > 1 ? 's' : '') + ' · vel ' + V),
          h('div', {class: 'row'}, h('button', {onclick: () => pitch(-12)}, e.pad ? '◀◀' : '−oct'), h('button', {onclick: () => pitch(-1)}, '−'), h('button', {onclick: () => pitch(1)}, '+'), h('button', {onclick: () => pitch(12)}, e.pad ? '▶▶' : '+oct')),
          h('div', {class: 'row'}, h('button', {onclick: () => len(-1)}, '⟨ shorter'), h('button', {onclick: () => len(1)}, 'longer ⟩'), h('button', {onclick: () => vel(-10)}, 'vel −'), h('button', {onclick: () => vel(10)}, 'vel +')),
          h('div', {class: 'row'}, h('button', {onclick: () => { delete c.ev[sel]; sel = -1; changed(); drawGrid() }}, '🗑 Remove note'),
            h('button', {onclick: () => { const k = sel; const n = (k + 1) % c.len; if (!c.ev[n]?.length) { c.ev[n] = JSON.parse(JSON.stringify(c.ev[k])); delete c.ev[k]; sel = n; changed(); drawGrid() } }}, 'Move ▶'),
            h('button', {onclick: () => { const k = sel; const n = (k - 1 + c.len) % c.len; if (!c.ev[n]?.length) { c.ev[n] = JSON.parse(JSON.stringify(c.ev[k])); delete c.ev[k]; sel = n; changed(); drawGrid() } }}, '◀ Move')));
      }
      const shiftOct = d => {
        c.oct = (c.oct || 0) + d;
        for (const k in c.ev) for (const e of c.ev[k]) { if (e.c) e.c.oct = clamp(e.c.oct + d, 1, 7); else if (e.n != null) e.n = clamp(e.n + 12 * d, 0, 127) }
        App.Seq.save(); drawGrid(); App.toast('Octave ' + (c.oct > 0 ? '+' : '') + c.oct, 700);
      };
      const lvl = h('input', {type: 'range', min: 10, max: 150, step: 5, value: c.gain ?? 100}), lvlB = h('b', {}, (c.gain ?? 100) + '%');
      lvl.oninput = () => { c.gain = +lvl.value; lvlB.textContent = c.gain + '%'; App.Seq.save() };
      b.append(h('h3', {}, '📚 Cue · step ' + (i + 1)), head,
        h('div', {class: 'row'},
          h('button', {class: 'on', onclick: () => hear(c)}, '▶ Hear'),
          h('button', {onclick: stopHear}, '■'),
          h('button', {onclick: () => { stopHear(); pick(i) }}, '🔁 Change'),
          h('button', {onclick: () => { stopHear(); delete p.cues[i]; App.Seq.save(); App.Seq.redraw(); App.closeSheet(); App.toast('Cue removed', 900) }}, '🗑')),
        h('div', {class: 'lbl'}, 'Notes (this cue\'s own copy)'), pages, grid, tools,
        h('div', {class: 'row'},
          h('button', {onclick: () => { rebuild(c, SL().reNotes(SL().parse(c.src), c.cat)); sel = -1; App.Seq.save(); App.Seq.redraw(); drawGrid(); hear(c) }}, '🎲 Notes'),
          h('button', {onclick: () => { rebuild(c, SL().reRhythm(SL().parse(c.src), c.cat)); sel = -1; App.Seq.save(); App.Seq.redraw(); drawGrid(); hear(c) }}, '🎲 Rhythm'),
          h('button', {onclick: () => { rebuild(c); for (const k in c.ev) for (const e of c.ev[k]) { if (e.c) e.c.oct = clamp(e.c.oct, 1, 7) } sel = -1; App.Seq.save(); App.Seq.redraw(); drawGrid() }}, '↺ Reset notes')),
        h('div', {class: 'row'}, h('button', {onclick: () => shiftOct(-1)}, '◀ Octave'), h('button', {onclick: () => shiftOct(1)}, 'Octave ▶')),
        h('div', {class: 'lbl'}, 'When it ends'),
        seg([[false, 'Play once'], [true, '🔁 Repeat until the next cue']], () => !!c.loop, v => { c.loop = v; saveOpts(c) }),
        h('div', {class: 'lbl'}, 'Sound'),
        c.target === 'pads'
          ? seg([[0, 'Pads A'], [1, 'B'], [2, 'C'], [3, 'D']], () => c.group, v => { c.group = v; saveOpts(c) })
          : seg([['seq', 'Like Mel'], ['ep', 'K.O. II'], ['synth', '🎹 Synth'], ['both', 'KO+Synth'], ['chops', '🔪 Chops']], () => c.snd, v => { c.snd = v; saveOpts(c) }),
        h('label', {}, 'Level ', lvlB, lvl),
        h('p', {class: 'lbl'}, 'The cue starts when the playhead reaches step ' + (i + 1) + ' and runs on the clock from there, across pattern and song changes, until it ends or another cue takes over. The R1 wheel on a cue step sets its level.'));
      drawGrid();
    }, stopHear);
  }

  App.Cues = {step, reset, pick, edit, hear, make};
})();
