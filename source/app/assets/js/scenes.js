/* Scenes: 8 snapshots of the whole groove (Euclid, step pattern, synth patch, chord key/scale, tempo).
   Tap to recall (lands on the next bar while playing), hold to save. */
(() => {
  const {$, h, store, on, Clock} = App;
  const clone = o => JSON.parse(JSON.stringify(o));
  const SC = Object.assign({slots: Array(8).fill(null), cur: -1, song: [], songLoop: true}, store.get('scenes', {}));
  while (SC.slots.length < 8) SC.slots.push(null);
  const save = () => store.set('scenes', SC);
  let pending = -1;

  const row = h('div', {class: 'scenes', id: 'scRow'});
  const root = $('t-seq');
  root.insertBefore(row, root.children[1] || null);

  function snapshot() {
    const cs = App.Chord.settings;
    return {
      euclid: App.Euclid.snapshot(), view: App.Euclid.S.view, pat: App.Seq.cur,
      synth: clone(App.Synth.patch), chords: {key: cs.key, scale: cs.scale, oct: cs.oct, sound: cs.sound},
      bpm: Clock.bpm, at: Date.now()
    };
  }
  function apply(i) {
    const s = SC.slots[i]; if (!s) return;
    App.Euclid.apply(s.euclid);
    if (s.view && s.view !== App.Euclid.S.view) $('eView')?.querySelector(`[data-v="${s.view}"]`)?.click();
    App.Seq.cur = s.pat ?? 0;
    if (s.synth) App.Synth.setPatch(s.synth);
    if (s.chords) { Object.assign(App.Chord.settings, s.chords); if (!App.Chord.SCALES[App.Chord.settings.scale]) App.Chord.settings.scale = 'Major'; App.store.set('chords', App.Chord.settings); App.Chord.setKeys(App.Chord.settings.keys) }
    if (s.bpm && Clock.src !== 'ext') Clock.setBpm(s.bpm);
    SC.cur = i; pending = -1; save(); draw();
    App.toast('Scene ' + (i + 1), 700);
  }
  function recall(i) {
    if (!SC.slots[i]) return App.toast('Scene ' + (i + 1) + ' is empty. Hold to save one.');
    if (App.Seq.playing) { pending = i; draw(); App.toast('Scene ' + (i + 1) + ' on the next bar', 900) } else apply(i);
  }
  function saveScene(i) { SC.slots[i] = snapshot(); SC.cur = i; save(); draw(); App.toast('Saved scene ' + (i + 1)) }
  // Runs before the sequencers hear this tick, so the bar's downbeat already plays the new scene.
  App.onFirst('tick', t => {
    if (pending < 0 || !App.Seq.playing) return;
    const rel = t.n - App.Seq.startN;
    if (rel > 0 && rel % 96 === 0) apply(pending);
  });
  on('transport', t => { if (t.on || App.Seq.playing) return;                    // the DAW stopping isn't the sequencer stopping
    if (!t.on && pending >= 0) apply(pending); if (!t.on && song.on) { song.on = false; draw() } });

  /* ---------- song mode: scenes chained with bar counts, played hands-free ---------- */
  const song = {on: false, pos: 0, bars: 0};
  App.onFirst('tick', t => {
    if (!song.on || !App.Seq.playing) return;
    const rel = t.n - App.Seq.startN;
    if (rel <= 0 || rel % 96) return;
    song.bars++;
    const cur = SC.song[song.pos]; if (!cur) return;
    if (song.bars >= cur.bars) {
      song.bars = 0; song.pos++;
      if (song.pos >= SC.song.length) { if (SC.songLoop) song.pos = 0; else { song.on = false; App.Seq.play(); App.toast('Song finished', 900); draw(); return } }
      const nx = SC.song[song.pos]; if (SC.slots[nx.s]) apply(nx.s);
    }
    draw();
  });
  function playSong() {
    const ok = SC.song.filter(e => SC.slots[e.s]); if (!ok.length) return App.toast('Add scenes to the song first');
    song.on = true; song.pos = 0; song.bars = 0; apply(SC.song[0].s);
    if (!App.Seq.playing) App.Seq.play();
    draw();
  }
  function stopSong() { song.on = false; draw() }
  function songSheet() {
    const body = h('div');
    const redraw = () => {
      const total = SC.song.reduce((n, e) => n + e.bars, 0);
      body.replaceChildren(
        h('p', {class: 'lbl'}, SC.song.length ? SC.song.length + ' parts · ' + total + ' bars · about ' + Math.round(total * 4 * 60 / App.Clock.bpm) + ' s at ' + Math.round(App.Clock.bpm) + ' BPM' : 'Chain your scenes: each part plays a scene for some bars, then the next part starts on the downbeat.'),
        ...SC.song.map((e, i) => {
          const sc = h('select', {'aria-label': 'Scene'}, ...SC.slots.map((x, j) => h('option', {value: j}, 'Scene ' + (j + 1) + (x ? '' : ' –')))); sc.value = e.s; sc.onchange = () => { e.s = +sc.value; save(); redraw() };
          const bs = h('select', {'aria-label': 'Bars'}, ...[1, 2, 4, 8, 16, 32].map(b => h('option', {value: b}, b + (b > 1 ? ' bars' : ' bar')))); bs.value = e.bars; bs.onchange = () => { e.bars = +bs.value; save(); redraw() };
          return h('div', {class: 'row songrow' + (song.on && song.pos === i ? ' songnow' : '')}, h('b', {class: 'lbl nf', style: 'width:1.4em'}, String(i + 1)), sc, bs,
            h('button', {class: 'nf', 'aria-label': 'Move up', onclick: () => { if (i) { [SC.song[i - 1], SC.song[i]] = [SC.song[i], SC.song[i - 1]]; save(); redraw() } }}, '↑'),
            h('button', {class: 'nf', 'aria-label': 'Remove', onclick: () => { SC.song.splice(i, 1); save(); redraw() }}, '✕'));
        }),
        h('div', {class: 'row'},
          h('button', {onclick: () => { SC.song.push({s: SC.cur >= 0 ? SC.cur : 0, bars: 4}); save(); redraw() }}, '+ Part'),
          h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = SC.songLoop; c.onchange = () => { SC.songLoop = c.checked; save() }; return c })(), ' Loop')),
        h('div', {class: 'row'}, h('button', {class: 'rsbtn', onclick: () => { song.on ? stopSong() : playSong(); redraw() }}, song.on ? '■ Stop song' : '▶ Play song')));
    };
    App.sheet(b => b.append(h('h3', {}, 'Song'), body)); redraw();
  }

  function draw() {
    row.replaceChildren(h('span', {class: 'sc-lab'}, 'SCENE'),
      ...SC.slots.map((s, i) => h('button', {class: 'sc' + (s ? ' full' : '') + (SC.cur === i ? ' cur' : '') + (pending === i ? ' wait' : ''), 'data-i': i, 'aria-label': 'Scene ' + (i + 1)}, i + 1)),
      h('button', {class: 'sc song' + (song.on ? ' cur' : ''), onclick: songSheet, 'aria-label': 'Song mode'}, song.on ? '♪' + (song.pos + 1) : 'SONG'));
  }
  // tap = recall, hold = save, double-hold on an empty one also saves
  let holdT = 0, held = false;
  row.addEventListener('pointerdown', e => {
    const b = e.target.closest('.sc:not(.song)'); if (!b) return;
    held = false; clearTimeout(holdT);
    holdT = setTimeout(() => { held = true; saveScene(+b.dataset.i) }, 550);
  });
  row.addEventListener('pointerup', e => {
    const b = e.target.closest('.sc:not(.song)'); clearTimeout(holdT);
    if (b && !held) recall(+b.dataset.i);
  });
  row.addEventListener('pointercancel', () => clearTimeout(holdT));
  row.addEventListener('contextmenu', e => e.preventDefault());

  App.Scenes = {
    step(d) { const full = SC.slots.map((s, i) => s ? i : -1).filter(i => i >= 0); if (!full.length) return App.toast('No scenes saved yet');
      const k = full.indexOf(pending >= 0 ? pending : SC.cur); recall(full[((k < 0 ? (d > 0 ? -1 : 0) : k) + d + full.length) % full.length]) },
    save: saveScene, recall, playSong, stopSong, get song() { return {on: song.on, pos: song.pos, bars: song.bars, list: SC.song} }, sheet: songSheet
  };
  draw();
})();
