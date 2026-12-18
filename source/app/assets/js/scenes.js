/* Scenes: 8 snapshots of the whole groove (Euclid, step pattern, synth patch, chord key/scale, tempo).
   Tap to recall (lands on the next bar while playing), hold to save. */
(() => {
  const {$, h, store, on, Clock} = App;
  const clone = o => JSON.parse(JSON.stringify(o));
  const SC = Object.assign({slots: Array(8).fill(null), cur: -1}, store.get('scenes', {}));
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
  on('transport', t => { if (!t.on && pending >= 0) apply(pending) });

  function draw() {
    row.replaceChildren(h('span', {class: 'sc-lab'}, 'SCENE'),
      ...SC.slots.map((s, i) => h('button', {class: 'sc' + (s ? ' full' : '') + (SC.cur === i ? ' cur' : '') + (pending === i ? ' wait' : ''), 'data-i': i, 'aria-label': 'Scene ' + (i + 1)}, i + 1)));
  }
  // tap = recall, hold = save, double-hold on an empty one also saves
  let holdT = 0, held = false;
  row.addEventListener('pointerdown', e => {
    const b = e.target.closest('.sc'); if (!b) return;
    held = false; clearTimeout(holdT);
    holdT = setTimeout(() => { held = true; saveScene(+b.dataset.i) }, 550);
  });
  row.addEventListener('pointerup', e => {
    const b = e.target.closest('.sc'); clearTimeout(holdT);
    if (b && !held) recall(+b.dataset.i);
  });
  row.addEventListener('pointercancel', () => clearTimeout(holdT));
  row.addEventListener('contextmenu', e => e.preventDefault());

  App.Scenes = {
    step(d) { const full = SC.slots.map((s, i) => s ? i : -1).filter(i => i >= 0); if (!full.length) return App.toast('No scenes saved yet');
      const k = full.indexOf(pending >= 0 ? pending : SC.cur); recall(full[((k < 0 ? (d > 0 ? -1 : 0) : k) + d + full.length) % full.length]) },
    save: saveScene, recall
  };
  draw();
})();
