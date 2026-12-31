/* Step sequencer: 8 patterns, tracks for EP groups A-D, the R1 sampler and a chord track.
   Runs on the shared clock (its own tempo, or follows the EP's clock). */
(() => {
  const {$, h, store, clamp, on, emit, Clock} = App;
  const TR = ['A', 'B', 'C', 'D', 'R1', 'Chd', 'Mel', 'Cue'];
  const NAME = n => App.Chord.NN[n % 12] + (Math.floor(n / 12) - 1);
  const blank = () => ({len: 16, swing: 0, tracks: {}, chords: {}, mel: {}, cues: {}});
  const D = Object.assign({pats: Array.from({length: 8}, blank), cur: 0, song: [], mode: 'pat'}, store.get('seq', {}));
  while (D.pats.length < 8) D.pats.push(blank());
  D.pats.forEach(p => { if (!p.mel) p.mel = {} });
  let saveT = 0;
  /* ---------- undo / redo: every change to a pattern is kept (30 deep), whatever made it:
     steps, shake to clear, the library, Gen, clearing… ↶ brings the pattern back as it was ---------- */
  // empty tracks don't count as an edit (looking at a pad makes one), so browsing never wipes Redo
  const snap = p => JSON.stringify(Object.assign({}, p, {tracks: Object.fromEntries(Object.entries(p.tracks || {}).filter(([, t]) => Object.keys(t).length)), chords: p.chords || {}, mel: p.mel || {}, cues: p.cues || {}}));
  const U = {undo: [], redo: [], snaps: D.pats.map(snap), quiet: false};
  function record() {                                  // compare every pattern with how it was last time
    if (U.quiet) return;
    let any = false;
    D.pats.forEach((p, i) => { const j = snap(p); if (U.snaps[i] != null && j !== U.snaps[i]) { U.undo.push({i, j: U.snaps[i]}); any = true } U.snaps[i] = j });
    if (!any) return;
    while (U.undo.length > 30) U.undo.shift();
    U.redo.length = 0; drawUndo();
  }
  function restore(from, to) {
    const e = from.pop(); if (!e) return App.toast('Nothing to ' + (from === U.undo ? 'undo' : 'redo'), 900);
    to.push({i: e.i, j: snap(D.pats[e.i])});
    D.pats[e.i] = JSON.parse(e.j); if (!D.pats[e.i].mel) D.pats[e.i].mel = {};
    U.quiet = true; D.cur = e.i; if (D.mode !== 'song') playPat = D.cur; store.set('seq', D); U.quiet = false;
    U.snaps[e.i] = e.j; App.allOff?.(); V.sel = -1; draw(); drawUndo();
    App.toast((from === U.undo ? '↶ Undone' : '↷ Redone') + ' · pattern ' + (e.i + 1), 900);
  }
  const undo = () => restore(U.undo, U.redo), redo = () => restore(U.redo, U.undo);
  function drawUndo() { const r = $('sUndoRow'); if (!r) return; r.hidden = !U.undo.length && !U.redo.length; r.style.display = r.hidden ? 'none' : ''; $('sUndo').disabled = !U.undo.length; $('sRedo').disabled = !U.redo.length }
  const save = () => { record(); clearTimeout(saveT); saveT = setTimeout(() => store.set('seq', D), 300) };
  const V = {track: 0, pad: 9, page: 0, sel: -1};     // pad = note offset in the group (9 = pad "7")
  let playing = false, rec = false, startN = 0, base = 0, nowStep = -1, songPos = 0, playPat = D.cur;
  const recent = [];                                    // [step index, time] of scheduled steps, for live record
  const chordPrev = {notes: null};

  const P = () => D.pats[D.cur];
  const keyOf = (g, o) => g + ':' + o;
  const padLabel = o => App.Pads.LAY.find(x => x[1] === o)[0];

  const root = $('t-seq');
  root.append(
    h('div', {class: 'row'},
      h('button', {id: 'sPlay', class: 'nf', style: 'width:54px'}, '▶'),
      h('button', {id: 'sSolo', class: 'nf', title: 'Mute the sequencer: it keeps following the clock but sends nothing; unmute to drop back in on the next step', style: 'width:54px', hidden: true}, '🔊 seq'),
      h('button', {id: 'sRec', class: 'nf', style: 'width:46px'}, '●'),
      h('button', {id: 'sRoll', class: 'nf', title: 'Hold: repeat the current step on the beat (slide up = faster)', style: 'width:54px'}, 'ROLL'),
      h('button', {id: 'sPat'}, ''),
      h('button', {id: 'sBpm'}, ''),
      h('button', {id: 'sSet', class: 'nf', 'aria-label': 'Sequencer settings'}, '⚙')),
    h('div', {class: 'seg', id: 'sTracks'}, ...TR.map((t, i) => h('button', {'data-t': i}, t)), h('button', {'data-lib': 1, 'aria-label': 'Step library'}, '📚')),
    h('div', {class: 'mini', id: 'sPads'}),
    h('div', {class: 'row undorow', id: 'sUndoRow', hidden: true, style: 'display:none'},
      h('button', {id: 'sUndo', class: 'nf', onclick: () => undo(), 'aria-label': 'Undo'}, '↶ Undo'),
      h('button', {id: 'sRedo', class: 'nf', onclick: () => redo(), 'aria-label': 'Redo'}, '↷ Redo')),
    h('div', {class: 'seg', id: 'sPages'}),
    h('div', {class: 'steps', id: 'sSteps'}),
    h('div', {class: 'msg', id: 'sMsg'})
  );

  function trackSteps() {
    if (V.track === 5) return P().chords;
    if (V.track === 6) return P().mel || (P().mel = {});
    if (V.track === 7) return P().cues || (P().cues = {});
    const k = keyOf(V.track, V.pad);
    return P().tracks[k] || (P().tracks[k] = {});
  }
  function draw() {
    const p = P();
    $('sPlay').textContent = playing ? '■' : (Clock.src === 'ext' ? '▶ EP' : Clock.src === 'link' ? '▶ Link' : '▶');
    $('sPlay').classList.toggle('on', playing);
    $('sSolo').hidden = !playing;
    $('sSolo').textContent = muted ? '🔇 seq' : '🔊 seq'; $('sSolo').classList.toggle('on', muted);
    $('sSteps').classList.toggle('muted', muted);
    $('sRec').classList.toggle('on', rec);
    $('sPat').textContent = (D.mode === 'song' ? 'Song · ' : '') + 'Pattern ' + (D.cur + 1) + ' · ' + p.len;
    $('sBpm').textContent = Clock.src === 'ext' ? 'EP clock' + (Clock.extBpm ? ' ' + Math.round(Clock.extBpm) : '') : Clock.src === 'link' ? 'Link ' + Clock.bpm + (Clock.link.peers > 0 ? ' · ' + Clock.link.peers + ' peer' + (Clock.link.peers > 1 ? 's' : '') : ' · alone') : Clock.bpm + ' BPM';
    for (const b of $('sTracks').children) b.setAttribute('aria-pressed', +b.dataset.t === V.track);
    const pads = $('sPads');
    pads.hidden = V.track >= 5;
    pads.replaceChildren(...App.Pads.LAY.map(([t, o]) => {
      const st = p.tracks[keyOf(V.track, o)], has = st && Object.keys(st).length;
      return h('button', {'data-o': o, class: has ? 'has' : '', 'aria-pressed': o === V.pad}, t);
    }));
    const pages = Math.ceil(p.len / 16);
    if (V.page >= pages) V.page = 0;
    $('sPages').hidden = pages < 2;
    if (pages <= 4) $('sPages').replaceChildren(...Array.from({length: pages}, (_, i) => h('button', {'data-p': i, 'aria-pressed': i === V.page}, 'Steps ' + (i * 16 + 1) + '–' + (i * 16 + 16))));
    else $('sPages').replaceChildren(                                  // long patterns (Gen makes up to 32 bars): page through bar by bar
      h('button', {'data-p': Math.max(0, V.page - 1)}, '◀'),
      h('button', {'data-p': V.page, 'aria-pressed': 'true'}, 'Bar ' + (V.page + 1) + ' / ' + pages),
      h('button', {'data-p': Math.min(pages - 1, V.page + 1)}, '▶'),
      h('button', {'data-follow': 1, 'aria-pressed': String(!!V.follow)}, 'Follow'));
    const steps = trackSteps();
    $('sSteps').replaceChildren(...Array.from({length: 16}, (_, j) => {
      const i = V.page * 16 + j, s = steps[i];
      const lab = V.track === 7 && s ? '📚' + (s.name || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4) : V.track === 5 && s ? App.Chord.NN[s.root] + (s.quals?.length ? '·' : '') : V.track === 6 && s ? NAME(s.n) : (s && s.r > 1 ? '×' + s.r : s && s.c < 100 ? s.c + '%' : '');
      return h('button', {class: 'st' + (s ? ' on' : '') + (j % 4 === 0 ? ' q4' : '') + (i === nowStep ? ' now' : '') + (i === V.sel ? ' sel' : ''), 'data-i': i},
        s ? h('span', {class: 'vb', style: `right:${100 - (s.v || 100) / 1.27}%`}) : null, h('small', {}, lab || (j + 1 + V.page * 16)));
    }));
    $('sMsg').textContent = V.track === 7 && !rec ? 'Cue track: tap a step to start a library phrase there (it plays in time from that step). Tap a cue to edit its notes.' : rec ? (playing ? 'Recording: play pads or chords.' : 'Step input: play a pad or chord to fill the selected step.')
      : V.sel >= 0 ? 'Step ' + (V.sel + 1) + ' selected: the wheel sets its velocity. Hold a step to edit it.'
      : 'Tap steps to switch them on. The wheel changes tempo.';
  }
  function markNow(i) {
    const prevB = $('sSteps').querySelector('.now'); if (prevB) prevB.classList.remove('now');
    const b = $('sSteps').querySelector(`[data-i="${i}"]`); if (b) b.classList.add('now');
  }

  /* ---------- editing ---------- */
  let longT = 0, longDone = false;
  $('sSteps').addEventListener('pointerdown', e => {
    const b = e.target.closest('.st'); if (!b) return;
    const i = +b.dataset.i; longDone = false;
    clearTimeout(longT); longT = setTimeout(() => { longDone = true; editStep(i) }, 500);
  });
  $('sSteps').addEventListener('click', e => {
    clearTimeout(longT);
    const b = e.target.closest('.st'); if (!b || longDone) return;
    const i = +b.dataset.i, steps = trackSteps();
    if (V.track === 7) { V.sel = i; draw(); return steps[i] ? App.Cues?.edit(i) : App.Cues?.pick(i) }     // cues: tap = choose / edit the phrase
    if (steps[i]) { delete steps[i]; if (V.sel === i) V.sel = -1 }
    else if (V.track === 6) steps[i] = {n: V.lastNote ?? 48 + App.Chord.settings.key, v: 100, l: 1};
    else if (V.track === 5) { const last = App.Seq.lastChord; if (last) steps[i] = {...last, l: 2}; else { editStep(i); return } }
    else steps[i] = {v: App.Pads.settings.vel, c: 100, l: 1};
    if (steps[i]) V.sel = i;
    save(); draw();
  });
  $('sSteps').addEventListener('contextmenu', e => e.preventDefault());
  $('sTracks').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.lib) return V.track === 7 && App.Cues ? App.Cues.pick(V.sel >= 0 ? V.sel : V.page * 16) : App.StepLib?.open(); V.track = +b.dataset.t; V.sel = -1; draw() };
  $('sPads').onclick = e => { const b = e.target.closest('button'); if (b) { V.pad = +b.dataset.o; V.sel = -1; draw() } };
  $('sPages').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.follow) V.follow = !V.follow; else { V.page = +b.dataset.p; V.follow = false } draw() };

  function editStep(i) {
    if (V.track === 7) return P().cues?.[i] ? App.Cues?.edit(i) : App.Cues?.pick(i);
    const steps = trackSteps(), isC = V.track === 5, isM = V.track === 6;
    if (!steps[i] && isM) steps[i] = {n: V.lastNote ?? 48 + App.Chord.settings.key, v: 100, l: 1};
    if (!steps[i]) steps[i] = isC ? {root: 0, quals: [], oct: App.Chord.settings.oct, vel: 100, l: 2} : {v: 100, c: 100, l: 1};
    const s = steps[i]; V.sel = i;
    const num = (label, k, min, max, unit = '') => {
      const o = h('output', {}, s[k] + unit), r = h('input', {type: 'range', min, max, value: s[k]});
      r.oninput = () => { s[k] = +r.value; o.textContent = s[k] + unit; save() };
      return h('label', {}, label, ' ', o, r);
    };
    App.sheet(b => {
      b.append(h('h3', {}, (isC ? 'Chord' : isM ? 'Note' : TR[V.track] + ' pad ' + padLabel(V.pad)) + ', step ' + (i + 1)));
      if (isM) {
        const o = h('output', {}, NAME(s.n));
        const nudge = d => { s.n = clamp(s.n + d, 0, 127); V.lastNote = s.n; o.textContent = NAME(s.n); save(); App.Chord.note(s.n, s.v, 0, 250) };
        b.append(h('div', {class: 'row'}, h('button', {onclick: () => nudge(-12)}, '−oct'), h('button', {onclick: () => nudge(-1)}, '−'), o, h('button', {onclick: () => nudge(1)}, '+'), h('button', {onclick: () => nudge(12)}, '+oct')),
          num('Velocity', 'v', 1, 127), num('Length (steps)', 'l', 1, 32));
      } else if (isC) {
        const r = h('select', {}, App.Chord.NN.map((n, k) => h('option', {value: k}, n))); r.value = s.root;
        r.onchange = () => { s.root = +r.value; save() };
        const q = h('div', {class: 'quals'}, App.Chord.QUALS.map(([k, l]) => {
          const bt = h('button', {class: s.quals.includes(k) ? 'arm' : ''}, l);
          bt.onclick = () => { s.quals = s.quals.includes(k) ? s.quals.filter(x => x !== k) : [...s.quals, k]; bt.classList.toggle('arm'); save() };
          return bt;
        }));
        const oc = h('select', {}, [2, 3, 4, 5, 6].map(o => h('option', {value: o}, 'Octave ' + o))); oc.value = s.oct;
        oc.onchange = () => { s.oct = +oc.value; save() };
        b.append(h('div', {class: 'row'}, h('label', {}, 'Root', r), h('label', {}, 'Octave', oc)), q, num('Velocity', 'vel', 1, 127), num('Length (steps)', 'l', 1, 16));
        b.append(h('div', {class: 'row'}, h('button', {onclick: () => App.Chord.play(s, 0, 500, {notes: null})}, 'Hear it')));
      } else {
        b.append(num('Velocity', 'v', 1, 127), num('Chance', 'c', 5, 100, '%'), num('Length (steps)', 'l', 1, 16));
        const seg = (opts, cur, set) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': cur() === v, onclick: e => { set(v); save(); draw(); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', x === e.currentTarget) }}, t)));
        b.append(h('div', {class: 'lbl'}, 'Ratchet (hits in this step)'), seg([[1, 'Off'], [2, '2'], [3, '3'], [4, '4'], [6, '6'], [8, '8']], () => s.r || 1, v => { s.r = v }),
          h('div', {class: 'lbl'}, 'Ratchet feel'), seg([['flat', 'Even'], ['up', 'Swell'], ['down', 'Fade']], () => s.rf || 'flat', v => { s.rf = v }));
      }
      b.append(h('div', {class: 'row'},
        h('button', {onclick: () => { delete steps[i]; V.sel = -1; save(); App.closeSheet() }}, 'Clear step'),
        h('button', {onclick: () => App.closeSheet()}, 'Done')));
    }, draw);
  }

  /* ---------- transport ---------- */
  function play() {
    if (playing) { if (Clock.src === 'link') Clock.play(false); else stop(); return }
    if (Clock.run) return rejoin();                          // the project is still running (seq-only stop, Link, the EP, the DAW): come back in on the next bar
    if (Clock.src === 'link') { Clock.play(true); return }
    if (Clock.src === 'ext') { App.toast('Press play on the EP. It needs MIDI clock out on (system code 102).'); armedExt = true; return }
    begin();
    if (Clock.sendOut && Clock.src === 'int' && !App.store.get('epClkTip')) { App.store.set('epClkTip', 1); App.toast('The EP starts and stops with the R1 when its clock is set to receive (system code 101).', 3500) }
    startN = 0;
    Clock.want('seq', true);
  }
  /* mute the R1's sequencer: it keeps counting steps on the clock (playhead, song mode) but sends nothing,
     so unmuting drops it straight back in on the next step, in time with everything else */
  let muted = false;
  function stopSeqOnly() {
    if (!playing) return;
    muted = !muted;
    if (muted) { roll = null; App.allOff?.() }
    draw();
    App.toast(muted ? '🔇 Sequencer muted · still following the clock' : '🔊 Sequencer back in', 1200);
  }
  function rejoin() {
    begin(); startN = Math.ceil((Clock.n + 1) / 96) * 96;
    if (Clock.src === 'int') { Clock.want('seq', true); Clock.want('keep', false) }
    App.toast('Sequencer comes in on the next bar', 1200);
  }
  let armedExt = false;
  function begin(soon) { App.Cues?.reset(); playing = true; emit('transport', {on: true}); base = 0; songPos = 0; playPat = D.mode === 'song' && D.song.length ? D.song[0] : D.cur; chordPrev.notes = null; soon ? setTimeout(draw, 40) : draw() }
  function stop() {
    App.Cues?.reset();
    playing = false; muted = false; armedExt = false; nowStep = -1; markNow(-1); emit('transport', {on: false});
    Clock.want('keep', false); Clock.want('seq', false);        // always let go, or coming back to the R1 clock later would start the EP by itself
    App.panic(); draw();
  }
  on('extstart', () => { if (Clock.ext()) { startN = Clock.n - Clock.n % 96; begin(true) } });          // continuing mid-bar: play from the same spot in the bar
  on('extstop', () => { if (Clock.ext() && playing) { playing = false; muted = false; nowStep = -1; markNow(-1); emit('transport', {on: false}); App.panic(); draw() } });
  on('bpm', () => { if (App.tab === 'seq') draw() });
  on('linkpeers', () => { if (App.tab === 'seq') draw() });

  /* ---------- shake to clear: a good shake on the SEQ screen asks to clear the current pattern ---------- */
  {
    let peaks = [], asking = false;
    addEventListener('devicemotion', e => {
      if (D.shakeClear === false || App.tab !== 'seq' || asking || !$('sheet').hidden) return;
      const a = e.acceleration || {}, m = Math.hypot(a.x || 0, a.y || 0, a.z || 0), t = performance.now();
      if (m < 15) return;
      peaks = peaks.filter(x => t - x < 900); if (peaks.length && t - peaks[peaks.length - 1] < 120) return;
      peaks.push(t);
      if (peaks.length < 3) return;                     // three jolts inside ~1 s = a shake, not a bump
      peaks = []; asking = true;
      navigator.vibrate?.(40);
      App.sheet(b => b.append(h('h3', {}, '🫨 Clear pattern ' + (D.cur + 1) + '?'),
        h('p', {class: 'lbl'}, 'Are you sure you want to clear the pattern? Every track in it (pads, chords, Mel) is wiped.'),
        h('div', {class: 'row'},
          h('button', {onclick: () => App.closeSheet()}, 'Keep it'),
          h('button', {class: 'on', onclick: () => { const len = P().len; D.pats[D.cur] = Object.assign(blank(), {len}); save(); App.closeSheet(); App.allOff?.(); draw(); App.toast('Pattern ' + (D.cur + 1) + ' cleared') }}, 'Clear it'))),
        () => { asking = false; setTimeout(() => { peaks = [] }, 400) });
    });
  }

  /* ---------- stutter roll: hold ROLL to repeat the step that was playing, on the grid; the song keeps moving underneath ---------- */
  const RR = [[12, '1/8'], [8, '1/8T'], [6, '1/16'], [4, '1/16T'], [3, '1/32'], [2, '1/48']];
  let roll = null;
  const rollRate = (e, y0) => RR[clamp(2 + Math.round((y0 - e.clientY) / 28), 0, RR.length - 1)][0];   // starts at 1/16; slide up = faster, down = slower
  // where the sequencer's pad hits and notes go: the EP, and/or the built-in kit / synth (Synth tab → Play along with SEQ)
  const padOut = (g, o, v, delay, len) => { if (App.cap) return App.cap.push({g, o, v, at: delay, len}); const Sy = App.Synth; if (Sy?.seqDrums) { Sy.drumPad(o, v, delay, len); if (!Sy.seqEP) return } const r = App.epRoute(g, o); App.hit(r.n, v, r.ch, delay, len) };
  const melSnd = () => { if (App.ChopInst?.seq) return 'chops'; const Sy = App.Synth; return Sy?.seqSynth ? (Sy.seqEP ? 'both' : 'synth') : undefined };
  function fire(pat, i, delay, stepMs, isRoll, k) {
    for (const key in pat.tracks) {
      const s = pat.tracks[key][i]; if (!s) continue;
      if (!isRoll && s.c < 100 && Math.random() * 100 >= s.c) continue;
      const [g, o] = key.split(':').map(Number);
      if (isRoll) { const v = clamp(Math.round(s.v * (0.7 + 0.3 * ((k % 4) === 0))), 1, 127); if (g === 4) App.Pads.playLocal(o, v, delay); else padOut(g, o, v, delay, stepMs * 0.6); continue }
      const rr = s.r > 1 ? s.r : 1, gap = stepMs / rr;                // ratchet: r even hits inside the step, a touch quieter after the first
      for (let q = 0; q < rr; q++) {
        const v = rr === 1 ? s.v : q ? Math.max(1, Math.round(s.v * (s.rf === 'up' ? 0.55 + 0.45 * q / (rr - 1) : s.rf === 'down' ? 1 - 0.45 * q / (rr - 1) : 0.85))) : (s.rf === 'up' ? Math.round(s.v * 0.55) : s.v);
        if (g === 4) App.Pads.playLocal(o, v, delay + q * gap);
        else padOut(g, o, v, delay + q * gap, rr > 1 ? gap * 0.8 : s.l * stepMs * 0.9);
      }
    }
    const c = pat.chords[i];
    if (c) App.Chord.play(c, delay, (isRoll ? 0.6 : c.l * 0.95) * stepMs, chordPrev, melSnd());
    const m = pat.mel?.[i];
    if (m) App.Chord.note(m.n, isRoll ? clamp(Math.round(m.v * (0.7 + 0.3 * ((k % 4) === 0))), 1, 127) : m.v, delay, (isRoll ? 0.6 : m.l * 0.92) * stepMs, melSnd());
  }
  /** Everything pattern p would play, as events instead of sound (Seq → EP). Whole bars: odd lengths repeat until they fit. */
  function capture(p) {
    const gcd = (a, b) => b ? gcd(b, a % b) : a, total = p.len * 16 / gcd(p.len, 16), stepMs = 15000 / Clock.bpm, out = [];
    const grab = (src, f) => { App.cap = []; try { f() } finally { const c = App.cap; App.cap = null; for (const e of c) out.push(Object.assign(e, {src})) } };
    const keep = chordPrev.notes; chordPrev.notes = null;
    App.Cues?.reset();
    for (let k = 0; k < total; k++) {
      const i = k % p.len, at = k * stepMs + (i % 2 ? p.swing / 100 * stepMs * 0.5 : 0);
      grab('pads', () => fire({tracks: p.tracks, chords: {}, mel: {}}, i, at, stepMs, false, 0));
      grab('chords', () => fire({tracks: {}, chords: p.chords || {}, mel: {}}, i, at, stepMs, false, 0));
      grab('mel', () => fire({tracks: {}, chords: {}, mel: p.mel || {}}, i, at, stepMs, false, 0));
      grab('cues', () => App.Cues?.step(p, i, at, stepMs, false));
    }
    App.Cues?.reset(); chordPrev.notes = keep;
    return {bars: total / 16, stepMs, ev: out};
  }
  on('tick', t => {
    if (!playing) return;
    const rel = t.n - startN;
    if (rel < 0) return;
    // where we are always comes from the clock (base = the tick this pass of the pattern began), so glitches, Euclid
    // and patterns of different lengths can never push the sequencer off the bar
    if (!t.glitch) {
      if (rel < base) base = 0;
      while (rel - base >= D.pats[playPat].len * 6) {
        base += D.pats[playPat].len * 6;
        if (D.mode === 'song' && D.song.length) { songPos = (songPos + 1) % D.song.length; playPat = D.song[songPos] }
      }
    }
    if (App.Euclid?.active) return;                     // Euclid is the engine right now
    if (roll && !muted && rel % roll.rate === 0 && !(roll.first && performance.now() + t.delay - roll.at < t.ms * roll.rate * 0.5)) { roll.first = false; fire(roll.pat, roll.i, t.delay, t.ms * roll.rate, true, roll.k++) }
    if (rel % 6) return;
    const pat = D.pats[playPat];
    const i = ((Math.floor((rel - base) / 6) % pat.len) + pat.len) % pat.len;     // glitch replays earlier ticks: follow them
    const stepMs = t.ms * 6;
    const delay = t.delay + (i % 2 ? pat.swing / 100 * stepMs * 0.5 : 0);
    if (!roll && !muted) fire(pat, i, delay, stepMs, false, 0);       // while rolling, the repeat replaces the normal steps; muted = count only
    if (!t.glitch) App.Cues?.step(pat, i, delay, stepMs, muted || !!roll);   // step-library cues: start on their step, then run on the clock
    const when = performance.now() + delay;
    recent.push([i, when, playPat]); if (recent.length > 8) recent.shift();
    if (playPat === D.cur) setTimeout(() => { if (playing) { nowStep = i; if (V.follow && Math.floor(i / 16) !== V.page && App.tab === 'seq') { V.page = Math.floor(i / 16); draw() } if (App.tab === 'seq') markNow(i) } }, delay);
  });
  {
    const b = $('sRoll');
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); if (!playing) return App.toast('Press ▶ first: ROLL repeats the step that\'s playing', 1500);
      try { b.setPointerCapture(e.pointerId) } catch {}
      const last = recent[recent.length - 1], i = last ? last[0] : Math.max(0, nowStep);
      roll = {pat: D.pats[last ? last[2] : playPat], i, rate: 6, y0: e.clientY, k: 0, first: true, at: performance.now()}; b.classList.add('on');
    });
    b.addEventListener('pointermove', e => { if (roll && b.hasPointerCapture?.(e.pointerId)) { const r = rollRate(e, roll.y0); if (r !== roll.rate) { roll.rate = r; b.textContent = RR.find(x => x[0] === r)[1] } } });
    const up = () => { roll = null; b.classList.remove('on'); b.textContent = 'ROLL' };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('contextmenu', e => e.preventDefault());
  }

  /* ---------- recording ---------- */
  on('rec', ev => {
    if (ev.kind === 'chord') App.Seq.lastChord = {root: ev.root, quals: ev.quals, oct: ev.oct, vel: ev.vel};
    if (!rec) return;
    const pat = P();
    let i;
    if (playing) {
      const now = performance.now(), stepMs = Clock.tickMs() * 6;
      const past = recent.filter(r => r[1] <= now + 1 && r[2] === D.cur);
      if (!past.length) return;
      const [si, st] = past[past.length - 1];
      i = now - st > stepMs / 2 ? (si + 1) % pat.len : si;
    } else {
      if (V.sel < 0) V.sel = V.page * 16;
      i = V.sel;
    }
    if (ev.kind === 'chord') pat.chords[i] = {root: ev.root, quals: ev.quals, oct: ev.oct, vel: ev.vel, l: 2};
    else { const k = keyOf(ev.g, ev.o); (pat.tracks[k] = pat.tracks[k] || {})[i] = {v: ev.vel, c: 100, l: 1} }
    if (!playing) { V.sel = (i + 1) % pat.len; V.page = Math.floor(V.sel / 16) }
    save();
    if (App.tab === 'seq') draw();
  });

  $('sPlay').onclick = play; $('sSolo').onclick = stopSeqOnly;
  $('sRec').onclick = () => { rec = !rec; draw() };
  $('sPat').onclick = () => settings();
  $('sBpm').onclick = () => App.show('more');
  $('sSet').onclick = () => settings();

  function settings() {
    const p = P();
    const pat = h('select', {}, D.pats.map((x, i) => h('option', {value: i}, 'Pattern ' + (i + 1) + (Object.keys(x.tracks).some(k => Object.keys(x.tracks[k]).length) || Object.keys(x.chords).length || Object.keys(x.mel || {}).length ? ' •' : ''))));
    pat.value = D.cur; pat.onchange = () => { App.Seq.cur = +pat.value; V.sel = -1; save(); App.closeSheet(); settings() };
    const len = h('select', {}, [8, 16, 24, 32, 48, 64, 128, 256, 512].map(n => h('option', {value: n}, n + ' steps' + (n >= 64 ? ' (' + n / 16 + ' bars)' : '')))); if (![8, 16, 24, 32, 48, 64, 128, 256, 512].includes(p.len)) len.append(h('option', {value: p.len}, p.len + ' steps')); len.value = p.len;
    len.onchange = () => { p.len = +len.value; save() };
    const sw = h('input', {type: 'range', min: 0, max: 60, value: p.swing}), swo = h('output', {}, p.swing + '%');
    sw.oninput = () => { p.swing = +sw.value; swo.textContent = p.swing + '%'; save() };
    const mode = h('select', {}, h('option', {value: 'pat'}, 'Loop this pattern'), h('option', {value: 'song'}, 'Play the song chain')); mode.value = D.mode;
    mode.onchange = () => { D.mode = mode.value; save() };
    const chain = h('input', {value: D.song.map(x => x + 1).join(' '), placeholder: 'e.g. 1 1 2 3', inputmode: 'numeric'});
    chain.onchange = () => { D.song = chain.value.split(/[\s,]+/).map(Number).filter(n => n >= 1 && n <= 8).map(n => n - 1); save() };
    const copyTo = h('select', {}, h('option', {value: ''}, 'Copy this pattern to…'), D.pats.map((x, i) => i === D.cur ? null : h('option', {value: i}, 'Pattern ' + (i + 1))));
    copyTo.onchange = () => { if (copyTo.value !== '') { D.pats[+copyTo.value] = JSON.parse(JSON.stringify(p)); save(); App.toast('Copied to pattern ' + (+copyTo.value + 1)) } };
    let clearArmed = false;
    const clr = h('button', {onclick: () => {
      if (!clearArmed) { clearArmed = true; clr.textContent = 'Tap again to clear pattern ' + (D.cur + 1); return }
      D.pats[D.cur] = blank(); save(); App.closeSheet(); App.toast('Pattern cleared');
    }}, 'Clear pattern');
    App.sheet(b => b.append(
      h('h3', {}, 'Sequencer'),
      h('div', {class: 'row'}, h('label', {}, 'Pattern', pat), h('label', {}, 'Length', len)),
      h('label', {}, 'Swing ', swo, sw),
      h('label', {}, 'Play mode', mode),
      h('label', {}, 'Song chain (pattern numbers in order)', chain),
      h('div', {class: 'row'}, copyTo),
      h('div', {class: 'row'}, clr),
      (() => { const c = h('input', {type: 'checkbox'}); c.checked = D.shakeClear !== false; c.onchange = () => { D.shakeClear = c.checked; save() }; return h('label', {class: 'chk'}, c, ' Shake the R1 to clear the pattern (asks first)') })(),
      h('details', {}, h('summary', {}, 'How it works'),
        h('ul', {}, h('li', {}, 'Pick a track (A–D are the EP groups, R1 is the R1\'s own sampler, Chd is chords), pick a pad, tap steps.'),
          h('li', {}, 'Hold a step to set velocity, chance and length.'),
          h('li', {}, '● records what you play on the Pads and Chords screens while it runs. Stopped, it fills one step at a time.'),
          h('li', {}, 'Tempo and EP clock sync are in More.')))
    ), draw);
  }

  App.wheels.seq = d => {
    if (V.sel >= 0) {
      const s = trackSteps()[V.sel];
      if (s && V.track === 7) { s.gain = clamp((s.gain ?? 100) + d * 6, 10, 150); save(); App.toast("Cue level " + s.gain + "%", 600); return }
      if (s) { if (V.track === 5) s.vel = clamp((s.vel || 100) + d * 6, 1, 127); else s.v = clamp(s.v + d * 6, 1, 127); save(); draw(); App.toast('Velocity ' + (s.v || s.vel), 600); return }
    }
    if (Clock.src !== 'ext') { Clock.setBpm(Clock.bpm + d); draw() }
  };
  on('bpm', () => { if (App.tab === 'seq') draw() });
  on('clocksrc', () => { if (playing) stop(); draw() });
  App.Seq = {lastChord: null, get playing() { return playing }, get startN() { return startN }, stop, play,
    get cur() { return D.cur }, set cur(v) { D.cur = clamp(v, 0, 7); if (D.mode !== 'song') playPat = D.cur; save(); if (App.tab === 'seq') draw() },
    get mode() { return D.mode }, set mode(v) { D.mode = v; save() },
    pattern: () => P(), save: () => save(), redraw: () => draw(), showTrack(t, pad) { V.track = t; if (pad != null) V.pad = pad; V.sel = -1; App.show('seq'); draw() },
    snd: () => melSnd(), padOut, capture, get page() { return V.page }, get track() { return V.track }, undo, redo, get song() { return D.song.slice() }, set song(a) { D.song = a.filter(n => n >= 0 && n < 8); save() }, patternAt: i => D.pats[i], select(i) { D.cur = clamp(i, 0, 7); if (D.mode !== 'song') playPat = D.cur; save(); if (App.tab === 'seq') draw() },
    get rec() { return rec }, set rec(v) { rec = !!v; draw() }, get muted() { return muted }, mute: () => stopSeqOnly()};
  App.shows.seq = draw;
})();
