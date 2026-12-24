/* Euclid: Euclidean + generative drum machine for the EP. Up to 8 lanes, each with its own length
   (polymeters), hits, rotation, rate, accents, chance, ratchets, mutation and fills.
   Plays on the shared transport (Seq's play button, the EP's clock or Ableton Link). */
(() => {
  const {$, h, store, clamp, on, emit, Clock} = App;
  const root = $('t-seq');
  const LAY = App.Pads.LAY;                                  // [label, note offset]
  const padName = o => (LAY.find(x => x[1] === o) || ['?'])[0];
  const GROUPS = ['A', 'B', 'C', 'D', 'R1'];
  const ROLES = ['kick', 'snare', 'clap', 'hat', 'open', 'rim', 'perc', 'tom'];
  const RATES = [[24, '1/4'], [12, '1/8'], [8, '1/8T'], [6, '1/16'], [4, '1/16T'], [3, '1/32']];
  // Default role -> EP pad (group A). Change them in Kit if your kit is laid out differently.
  const PROGS = {last: 'The last chord you played', '0 4 5 3': 'I – V – vi – IV', '5 3 0 4': 'vi – IV – I – V', '0 5 3 4': 'I – vi – IV – V', '1 4 0': 'ii – V – I', '0 3': 'I – IV', '0 6 5 4': 'I – vii – vi – V', rand: 'Random chords in the key'};
  const chordPrev = new WeakMap();
  function chordFor(l, rel, hitN) {
    const C = App.Chord, cs = C.settings;
    if (!l.chord || l.chord.src === 'last') return App.Seq.lastChord || {root: cs.key, quals: [], oct: cs.oct};
    const sc = C.SCALES[cs.scale] || C.SCALES.Major;
    let deg;
    if (l.chord.src === 'rand') deg = Math.floor(Math.random() * sc.length);
    else { const prog = l.chord.src.split(' ').map(Number), i = l.chord.adv === 'hit' ? hitN : Math.floor(rel / 96); deg = prog[i % prog.length] }
    return {root: (cs.key + sc[deg % sc.length]) % 12, quals: [], oct: cs.oct};
  }
  const SYNKIT = {kick: '808 kick', snare: 'Snare', clap: 'Clap', hat: 'Closed hat', open: 'Open hat', rim: 'Rim', perc: 'Conga', tom: 'Tom'};
  const KIT0 = {kick: [0, 3], snare: [0, 4], clap: [0, 5], hat: [0, 6], open: [0, 7], rim: [0, 8], perc: [0, 9], tom: [0, 10]};

  /* ---------- presets ----------
     lane: [role, steps, hits, rotate, rate(ticks/step), velocity, chance%, accentHits, ratchet%] */
  const P = (name, style, lanes, swing = 0) => ({name, style, swing, lanes: lanes.map(([role, n, k, rot = 0, rate = 6, vel = 100, prob = 100, acc = 0, rat = 0]) => ({role, n, k, rot, rate, vel, prob, acc, rat}))});
  const PRESETS = [
    P('Four on the floor', 'House', [['kick', 16, 4], ['clap', 16, 2, 4], ['hat', 16, 4, 2, 6, 90], ['open', 16, 4, 2, 6, 70, 40], ['perc', 16, 5, 1, 6, 70, 70]]),
    P('Deep house shuffle', 'House', [['kick', 16, 4], ['clap', 16, 2, 4, 6, 95], ['hat', 16, 16, 0, 6, 70, 85, 4], ['rim', 16, 3, 3, 6, 75, 80], ['perc', 12, 5, 0, 6, 60, 60]], 18),
    P('Warehouse techno', 'Techno', [['kick', 16, 4], ['hat', 16, 4, 2, 6, 100], ['rim', 16, 5, 3, 6, 80], ['perc', 16, 7, 1, 6, 60, 70, 2], ['clap', 32, 2, 8, 6, 90]]),
    P('Rolling techno', 'Techno', [['kick', 16, 4], ['hat', 16, 16, 0, 6, 70, 90, 4, 6], ['rim', 7, 3, 0, 6, 80], ['perc', 5, 2, 0, 6, 70], ['tom', 16, 3, 2, 6, 75, 50]]),
    P('Broken techno', 'Techno', [['kick', 16, 5, 0], ['snare', 16, 2, 4], ['hat', 16, 11, 0, 6, 75, 90, 3], ['perc', 9, 4, 0, 6, 70], ['rim', 11, 4, 0, 6, 70]]),
    P('Boom bap', 'Hip hop', [['kick', 16, 3, 0], ['snare', 16, 2, 4, 6, 110], ['hat', 16, 8, 0, 6, 80, 100, 4], ['perc', 16, 2, 7, 6, 60, 50]], 25),
    P('Lazy boom bap', 'Hip hop', [['kick', 32, 5, 0, 6, 110], ['snare', 16, 2, 4], ['hat', 16, 8, 0, 6, 70, 90, 4], ['rim', 16, 3, 5, 6, 60, 40]], 35),
    P('Trap', 'Trap', [['kick', 32, 5, 0, 6, 115], ['snare', 16, 1, 8, 12], ['hat', 16, 16, 0, 6, 80, 100, 4, 25], ['open', 32, 2, 14, 6, 70, 60], ['perc', 32, 3, 5, 6, 70, 50]]),
    P('Drill', 'Trap', [['kick', 32, 4, 1, 6, 110], ['snare', 32, 3, 12, 6, 105], ['hat', 12, 7, 0, 8, 80, 100, 3, 20], ['perc', 16, 3, 2, 6, 70, 60]]),
    P('Lo-fi', 'Hip hop', [['kick', 16, 3, 0, 6, 95], ['snare', 16, 2, 4, 6, 90], ['hat', 16, 8, 0, 6, 55, 80, 2], ['rim', 16, 2, 6, 6, 50, 50]], 40),
    P('Two-step garage', 'UK', [['kick', 16, 2, 0], ['snare', 16, 2, 4], ['hat', 16, 8, 1, 6, 80, 100, 2], ['rim', 16, 3, 2, 6, 70], ['kick', 32, 3, 10, 6, 90, 70]], 30),
    P('UK funky', 'UK', [['kick', 16, 4], ['rim', 16, 5, 1, 6, 80], ['perc', 16, 7, 2, 6, 70, 90], ['hat', 16, 8, 1, 6, 70], ['clap', 16, 2, 4]], 20),
    P('Breakbeat', 'Breaks', [['kick', 16, 3, 0, 6, 110], ['snare', 16, 2, 4, 6, 105], ['hat', 16, 8, 0, 6, 75, 100, 3], ['snare', 32, 3, 14, 6, 70, 60], ['open', 16, 1, 14, 6, 70, 50]]),
    P('Jungle roll', 'Drum & bass', [['kick', 16, 2, 0, 6, 110], ['snare', 16, 2, 4, 6, 110], ['snare', 16, 5, 3, 6, 70, 70, 0, 20], ['hat', 16, 16, 0, 6, 65, 90, 4], ['perc', 7, 3, 0, 6, 60]]),
    P('Liquid DnB', 'Drum & bass', [['kick', 32, 3, 0, 6, 110], ['snare', 16, 2, 4], ['hat', 16, 8, 0, 6, 70, 100, 2], ['open', 16, 2, 6, 6, 60, 60], ['rim', 16, 3, 1, 6, 60, 60]]),
    P('Footwork', 'Footwork', [['kick', 16, 5, 0, 6, 110, 100, 0, 15], ['clap', 12, 5, 0, 8, 90], ['hat', 16, 6, 1, 6, 70], ['perc', 24, 7, 0, 4, 70, 80]]),
    P('Dembow', 'Latin', [['kick', 16, 4], ['snare', 16, 3, 3, 6, 100], ['rim', 8, 3, 0, 6, 70], ['hat', 16, 8, 0, 6, 70]]),
    P('Cumbia', 'Latin', [['kick', 16, 2], ['rim', 16, 4, 2, 6, 80], ['perc', 16, 8, 1, 6, 70, 100, 2], ['hat', 16, 16, 0, 6, 55, 90, 4]]),
    P('Son clave 3-2', 'Latin', [['rim', 16, 5, 0], ['kick', 16, 4, 0, 6, 90], ['hat', 16, 8, 0, 6, 60], ['perc', 16, 3, 2, 6, 70]]),
    P('Bossa', 'Latin', [['kick', 16, 4, 0, 6, 80], ['rim', 16, 5, 3, 6, 80], ['hat', 16, 16, 0, 6, 50, 100, 4]], 10),
    P('Tresillo', 'Afro', [['kick', 8, 3], ['rim', 16, 5, 2, 6, 80], ['hat', 16, 8, 1, 6, 70], ['perc', 12, 5, 0, 8, 70]]),
    P('Afrobeats', 'Afro', [['kick', 16, 3, 0], ['rim', 16, 5, 2, 6, 85], ['snare', 16, 2, 4], ['perc', 16, 7, 0, 6, 70, 90], ['hat', 16, 8, 1, 6, 70]], 15),
    P('Amapiano', 'Afro', [['kick', 16, 4, 0, 6, 100], ['rim', 16, 5, 1, 6, 85], ['perc', 32, 9, 2, 6, 70, 80], ['hat', 16, 8, 1, 6, 65], ['tom', 32, 3, 6, 6, 90, 60]], 12),
    P('Bembe 12/8', 'Afro', [['perc', 12, 7, 0, 8, 85], ['kick', 12, 4, 0, 8, 100], ['hat', 12, 12, 0, 8, 55, 100, 4], ['rim', 12, 5, 2, 8, 70]]),
    P('Samba', 'Latin', [['kick', 16, 4, 2], ['tom', 16, 8, 0, 6, 70], ['rim', 16, 7, 0, 6, 75], ['hat', 16, 16, 0, 6, 60, 100, 4], ['perc', 16, 5, 1, 6, 70]]),
    P('Reggae one drop', 'Reggae', [['kick', 16, 1, 8], ['rim', 16, 1, 8, 6, 95], ['hat', 16, 8, 0, 6, 70, 100, 2]], 30),
    P('Polyrhythm 3:4', 'Poly', [['kick', 12, 3, 0, 8], ['perc', 16, 4, 0, 6, 80], ['hat', 16, 8, 0, 6, 60], ['rim', 12, 5, 0, 8, 70]]),
    P('Polymeter 5/7', 'Poly', [['kick', 16, 4], ['rim', 5, 2, 0, 6, 80], ['perc', 7, 3, 0, 6, 75], ['hat', 9, 5, 0, 6, 65], ['tom', 11, 3, 0, 6, 70]]),
    P('Glitch', 'Experimental', [['kick', 13, 5, 0, 6, 110, 90], ['snare', 11, 3, 2, 6, 100, 85, 0, 30], ['hat', 32, 19, 0, 3, 60, 80, 5, 25], ['perc', 9, 4, 0, 4, 70, 70], ['rim', 7, 2, 0, 6, 80, 70]]),
    P('Minimal click', 'Experimental', [['kick', 16, 4], ['rim', 16, 3, 7, 6, 70], ['perc', 13, 3, 0, 6, 60, 70], ['hat', 16, 6, 1, 6, 50, 80]]),
    P('Half-time', 'Experimental', [['kick', 32, 3, 0, 6, 110], ['snare', 32, 1, 16, 6, 110], ['hat', 16, 8, 0, 6, 70, 100, 2, 10], ['perc', 32, 5, 3, 6, 60, 60]]),
    P('Empty', 'Basics', [['kick', 16, 0], ['snare', 16, 0], ['hat', 16, 0]])
  ];
  const STYLES = [...new Set(PRESETS.map(p => p.style))];

  /* ---------- state ---------- */
  const clone = o => JSON.parse(JSON.stringify(o));
  const mkLane = (l, kit) => Object.assign({on: true, mute: false, solo: false, mut: 0, g: kit[l.role][0], o: kit[l.role][1], custom: null}, l);
  const S = Object.assign({
    enabled: true, view: 'steps', preset: 0, kit: clone(KIT0), swing: 0, human: 0, density: 100, fill: 0,
    lanes: [], base: null, sel: 0, param: 'k', user: []
  }, store.get('euclid', {}));
  if (!S.lanes.length) loadPreset(0, false);
  S.lanes = S.lanes.map(l => Object.assign({on: true, mute: false, solo: false, mut: 0, acc: 0, rat: 0, prob: 100, vel: 100, rate: 6, rot: 0, custom: null, note: null, ch: null, syn: null}, l));
  if (!S.kit) S.kit = clone(KIT0);
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('euclid', S), 300) };

  function loadPreset(i, keepKit = true) {
    const p = i < 0 ? S.user[-i - 1] : PRESETS[i];
    if (!p) return;
    S.preset = i; S.swing = p.swing || 0;
    S.lanes = p.lanes.map(l => l.g != null ? clone(l) : mkLane(l, keepKit ? S.kit : KIT0));
    S.base = clone(S.lanes); S.sel = 0;
  }

  /* ---------- rhythm math ---------- */
  // Euclidean pattern by the Bresenham method: E(3,8) = x..x..x.
  const eu = (n, k, r) => { k = clamp(k, 0, n); return Array.from({length: n}, (_, i) => (((i + r) % n + n) % n * k) % n < k) };
  const pattern = l => l.custom && l.custom.length === l.n ? l.custom : eu(l.n, effK(l), l.rot);
  const accents = l => l.acc ? eu(l.n, Math.min(l.acc, l.n), l.rot) : null;
  const MOD = {density: 0, swing: 0};                  // live offsets from the mod matrix
  const effK = l => clamp(Math.round(l.k * clamp(S.density + MOD.density * 100, 0, 300) / 100), 0, l.n);
  const padNote = l => l.g === 4 ? null : 36 + l.g * 12 + l.o;
  const noteOf = l => l.note != null ? l.note : padNote(l);          // a custom MIDI note wins over the pad
  const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const nName = n => NN[n % 12] + (Math.floor(n / 12) - 1);
  const chOf = l => l.ch != null ? l.ch : App.Pads.settings.ch;

  /* ---------- UI ---------- */
  const seg = h('div', {class: 'seg', id: 'eView'}, h('button', {'data-v': 'steps'}, 'Steps'), h('button', {'data-v': 'euclid'}, 'Euclid'), h('button', {'data-v': 'gen'}, 'Gen'));
  const box = h('div', {id: 'eBox', hidden: true});
  root.prepend(seg);
  root.append(box);
  seg.onclick = e => { const b = e.target.closest('button'); if (b) { S.view = b.dataset.v; save(); setView() } };
  function setView() {
    for (const b of seg.children) b.setAttribute('aria-pressed', b.dataset.v === S.view);
    for (const c of root.children) if (c !== seg && c !== box && c.id !== 'gBox' && !c.classList.contains('scenes') && !c.classList.contains('rsrow')) c.hidden = S.view !== 'steps';
    box.hidden = S.view !== 'euclid';
    const gb = $('gBox'); if (gb) gb.hidden = S.view !== 'gen';
    if (S.view === 'euclid') draw(); else if (S.view === 'gen') App.Gen?.show(); else App.shows.seqSteps?.();
  }

  const PARAMS = [
    ['k', 'Hits', l => 0, l => l.n], ['n', 'Steps', () => 1, () => 32], ['rot', 'Rotate', () => 0, l => l.n - 1],
    ['rate', 'Rate'], ['vel', 'Velocity', () => 1, () => 127], ['acc', 'Accents', () => 0, l => l.n],
    ['prob', 'Chance %', () => 0, () => 100], ['rat', 'Ratchet %', () => 0, () => 100], ['mut', 'Mutate %', () => 0, () => 100],
    ['note', 'MIDI note'], ['ch', 'MIDI ch']
  ];
  const fmtParam = (key, l) => key === 'note' ? (noteOf(l) == null ? 'R1 pad' : nName(noteOf(l)) + ' ' + noteOf(l) + (l.note != null ? '*' : '')) : key === 'ch' ? (l.ch != null ? l.ch + 1 : 'pads ' + (App.Pads.settings.ch + 1)) : key === 'rate' ? RATES.find(r => r[0] === l.rate)?.[1] || l.rate : key === 'k' && S.density !== 100 ? l.k + '→' + effK(l) : l[key];

  function bump(key, d) {
    const l = S.lanes[S.sel]; if (!l) return;
    if (key === 'rate') { const i = RATES.findIndex(r => r[0] === l.rate); l.rate = RATES[clamp(i + d, 0, RATES.length - 1)][0] }
    else if (key === 'note') { l.note = clamp((noteOf(l) ?? 36) + d, 0, 127); if (!App.Seq.playing) App.hit(l.note, l.vel, chOf(l), 0, 120) }
    else if (key === 'ch') { l.ch = clamp((l.ch ?? App.Pads.settings.ch) + d, 0, 15) }
    else {
      const p = PARAMS.find(x => x[0] === key);
      if (key === 'n') { l.n = clamp(l.n + d, 1, 32); l.k = Math.min(l.k, l.n); l.rot = l.rot % l.n; l.acc = Math.min(l.acc, l.n); l.custom = null }
      else if (key === 'rot') { l.rot = ((l.rot + d) % l.n + l.n) % l.n; if (l.custom) l.custom = l.custom.map((_, i) => l.custom[((i - d) % l.n + l.n) % l.n]) }
      else { const step = key === 'vel' || key === 'prob' || key === 'rat' || key === 'mut' ? 5 : 1; l[key] = clamp(l[key] + d * step, p[2](l), p[3](l)); if (key === 'k') l.custom = null }
    }
    save(); draw();
  }

  function laneRow(l, i) {
    const pat = pattern(l), acc = accents(l);
    const cells = pat.map((x, j) => h('i', {class: 'ec' + (x ? ' on' : '') + (x && acc?.[j] ? ' ac' : ''), 'data-j': j}));
    const row = h('div', {class: 'erow' + (i === S.sel ? ' sel' : '') + (l.mute ? ' mute' : '') + (l.solo ? ' solo' : ''), 'data-i': i},
      h('button', {class: 'elab', 'data-i': i}, h('b', {}, l.kind === 'chord' ? 'chords' : l.role), h('small', {}, l.kind === 'chord' ? '♫ ' + (l.chord?.src === 'last' || !l.chord ? 'last chord' : l.chord.src === 'rand' ? 'random' : PROGS[l.chord.src]) : l.syn ? '🔊 ' + l.syn : l.note != null ? nName(l.note) + (l.ch != null ? ' ch' + (l.ch + 1) : '') : GROUPS[l.g] + (l.g === 4 ? '' : ' ' + padName(l.o)) + (l.ch != null ? ' ch' + (l.ch + 1) : ''))),
      h('div', {class: 'ecells', 'data-i': i, style: 'grid-template-columns:repeat(' + l.n + ',1fr)'}, cells),
      h('button', {class: 'enum', 'data-i': i}, effK(l) + '/' + l.n));
    return row;
  }

  function draw() {
    if (box.hidden) return;
    const l = S.lanes[S.sel];
    const pName = S.preset < 0 ? (S.user[-S.preset - 1]?.name || 'My pattern') : PRESETS[S.preset]?.name;
    const playBtn = h('button', {class: 'nf' + (App.Seq.playing ? ' on' : ''), style: 'width:54px', onclick: () => { App.Seq.play(); setTimeout(draw, 60) }},
      App.Seq.playing ? '■' : Clock.src === 'link' ? '▶ Link' : Clock.src === 'ext' ? '▶ EP' : '▶');
    box.replaceChildren(
      h('div', {class: 'row'}, playBtn,
        h('button', {onclick: presetSheet}, pName || 'Presets'),
        h('button', {class: 'nf' + (S.enabled ? ' on' : ''), onclick: () => { S.enabled = !S.enabled; save(); draw() }}, S.enabled ? 'On' : 'Off')),
      (() => {                                         // drums: the K.O. II, or a built-in synth kit (build your own in Synth → Play along with SEQ)
        const Sy = App.Synth; if (!Sy) return '';
        const kit = h('select', {'aria-label': 'Built-in kit', hidden: !Sy.seqDrums}, ...Object.keys(Sy.allKits()).map(k => h('option', {value: k, selected: Sy.kit === k}, k)));
        kit.onchange = () => { Sy.kit = kit.value; [3, 7, 9].forEach((o, n) => setTimeout(() => Sy.drumPad(o, 110, 0, 200), n * 150)) };
        return h('div', {class: 'row ekit'}, h('div', {class: 'seg'}, ...[[false, 'K.O. II'], [true, '🥁 Synth kit']].map(([v, t]) => h('button', {'aria-pressed': String(!!Sy.seqDrums === v), onclick: () => { Sy.seqDrums = v; draw() }}, t))), kit, Sy.seqDrums ? h('button', {class: 'nf', onclick: () => Sy.kitEditor()}, '✎') : '');
      })(),
      h('div', {id: 'eLanes'}, S.lanes.map(laneRow)),
      l ? h('div', {class: 'eparams'}, PARAMS.map(([k, name]) => h('button', {class: 'ep' + (S.param === k ? ' on' : ''), 'data-k': k},
        h('small', {}, name), h('b', {}, fmtParam(k, l))))) : '',
      l ? h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => bump(S.param, -1)}, '−'),
        h('div', {class: 'lbl', style: 'text-align:center'}, 'Wheel or −/+ edits ' + PARAMS.find(p => p[0] === S.param)[1].toLowerCase()),
        h('button', {class: 'nf', onclick: () => bump(S.param, 1)}, '+')) : '',
      l ? h('div', {class: 'row scrollx'},
        h('button', {onclick: () => { l.mute = !l.mute; save(); draw() }, class: l.mute ? 'on' : ''}, 'Mute'),
        h('button', {onclick: () => { l.solo = !l.solo; save(); draw() }, class: l.solo ? 'on' : ''}, 'Solo'),
        h('button', {onclick: () => padSheet(l)}, l.kind === 'chord' ? 'Chord settings' : 'Sound / MIDI note'),
        h('button', {onclick: () => { mutate(l, true); save(); draw() }}, 'Mutate now'),
        h('button', {onclick: () => { const b = S.base?.[S.sel]; if (b) { S.lanes[S.sel] = clone(b); save(); draw() } }}, 'Reset lane'),
        h('button', {onclick: () => { if (S.lanes.length < 8) { S.lanes.push(mkLane({role: 'perc', n: 16, k: 3, rot: 0, rate: 6, vel: 90, prob: 100, acc: 0, rat: 0}, S.kit)); S.sel = S.lanes.length - 1; save(); draw() } else App.toast('8 lanes max') }}, '+ Lane'),
        h('button', {onclick: () => { if (S.lanes.length < 8) { const c = mkLane({role: 'perc', n: 16, k: 3, rot: 0, rate: 6, vel: 90, prob: 100, acc: 0, rat: 0}, S.kit); c.kind = 'chord'; c.chord = {src: '0 4 5 3', adv: 'bar', len: 2}; S.lanes.push(c); S.sel = S.lanes.length - 1; save(); draw() } else App.toast('8 lanes max') }}, '+ Chord lane'),
        h('button', {onclick: () => { if (S.lanes.length > 1) { S.lanes.splice(S.sel, 1); S.sel = Math.max(0, S.sel - 1); save(); draw() } }}, 'Delete lane')) : '',
      h('h3', {}, 'Generate'),
      h('div', {class: 'row'}, h('button', {onclick: () => generate()}, '🎲 New groove'), h('button', {onclick: () => generate(true)}, '🎲 Vary this one')),
      h('div', {class: 'egrid'},
        knob('Density', 'density', 25, 200, '%', 5), knob('Swing', 'swing', 0, 60, '%', 2),
        knob('Humanize', 'human', 0, 100, '%', 5), knob('Fill every', 'fill', 0, 8, ' bars', 1)),
      h('div', {class: 'row'}, h('button', {onclick: () => { S.lanes.forEach(x => mutate(x, true)); save(); draw() }}, 'Mutate all'),
        h('button', {onclick: () => { if (S.base) { S.lanes = clone(S.base); save(); draw() } }}, 'Back to preset'),
        h('button', {onclick: saveUser}, 'Save as mine')),
      h('details', {}, h('summary', {}, 'How Euclid works'),
        h('ul', {}, h('li', {}, 'Each lane spreads its hits as evenly as possible over its steps (3 hits in 8 steps = the tresillo). Rotate slides the pattern. Lanes can have different lengths, so they drift against each other.'),
          h('li', {}, 'Tap a lane\'s steps to edit them by hand. Changing hits or steps goes back to the even spread.'),
          h('li', {}, 'Mutate % lets a lane change a little at the start of each bar. Fill every N bars busies up the last bar of each phrase.'),
          h('li', {}, 'Steps and Euclid share the play button, but only the one on screen plays. Flip between them to switch grooves live. Kit sets which EP pad each sound uses.'))),
      h('div', {class: 'row'}, h('button', {onclick: kitSheet}, 'Kit: which pad plays what'),
        h('button', {class: S.lanes.some(x => x.syn) ? 'on' : '', onclick: () => { const on = !S.lanes.some(x => x.syn); for (const x of S.lanes) x.syn = on ? (SYNKIT[x.role] || 'Conga') : null; save(); draw(); App.toast(on ? 'Playing on the built-in drum synth' : 'Back to the EP') }}, S.lanes.some(x => x.syn) ? 'Built-in drums: on' : 'Built-in drums: off'))
    );
  }
  function knob(name, key, mn, mx, unit, step) {
    return h('div', {class: 'eknob'}, h('small', {}, name),
      h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => { S[key] = clamp(S[key] - step, mn, mx); save(); draw() }}, '−'),
        h('b', {}, key === 'fill' && !S[key] ? 'off' : S[key] + unit),
        h('button', {class: 'nf', onclick: () => { S[key] = clamp(S[key] + step, mn, mx); save(); draw() }}, '+')));
  }
  box.addEventListener('click', e => {
    const p = e.target.closest('.ep'); if (p) { S.param = p.dataset.k; save(); draw(); return }
    const c = e.target.closest('.ec');
    if (c) {
      const i = +c.parentNode.dataset.i, j = +c.dataset.j, l = S.lanes[i];
      l.custom = pattern(l).slice(); l.custom[j] = !l.custom[j]; S.sel = i; save(); draw(); return;
    }
    const r = e.target.closest('.elab,.enum,.ecells'); if (r) { S.sel = +r.dataset.i; save(); draw() }
  });

  // Hold a lane's name (KICK, CLAP, HAT…) and slide to change the MIDI note it sends
  App.holdDial(root, {match: '.elab', get: b => {
    const l = S.lanes[+b.dataset.i]; if (!l || l.kind === 'chord') return null;
    return {title: l.role + ' · MIDI note', value: noteOf(l) ?? 36, min: 0, max: 127, fmt: n => nName(n) + '  ' + n,
      preview: n => App.hit(n, l.vel || 100, chOf(l), 0, 90),
      set: n => { l.note = n; S.sel = +b.dataset.i; save(); draw(); App.toast(l.role + ' → ' + nName(n) + ' (' + n + ')', 1000) }};
  }});

  function presetSheet() {
    App.sheet(b => {
      b.append(h('h3', {}, 'Presets'));
      for (const st of STYLES) {
        b.append(h('div', {class: 'lbl'}, st), h('div', {class: 'row'}, ...PRESETS.map((p, i) => p.style === st ? h('button', {class: S.preset === i ? 'on' : '', onclick: () => { loadPreset(i); save(); App.closeSheet(); draw() }}, p.name) : '').filter(Boolean)));
      }
      if (S.user.length) {
        b.append(h('div', {class: 'lbl'}, 'Mine'));
        S.user.forEach((p, i) => b.append(h('div', {class: 'row'},
          h('button', {onclick: () => { loadPreset(-i - 1); save(); App.closeSheet(); draw() }}, p.name),
          h('button', {class: 'nf', onclick: () => { S.user.splice(i, 1); if (S.preset === -i - 1) S.preset = 0; save(); App.closeSheet(); presetSheet() }}, '✕'))));
      }
    }, () => {});
  }
  function saveUser() {
    const name = 'Mine ' + (S.user.length + 1) + ' · ' + new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
    S.user.push({name, swing: S.swing, lanes: clone(S.lanes)});
    S.preset = -S.user.length; S.base = clone(S.lanes); save(); draw(); App.toast('Saved as ' + name);
  }
  function padPicker(cur, pick) {
    const grp = h('div', {class: 'seg'}, ...GROUPS.map((g, i) => h('button', {'aria-pressed': i === cur.g, onclick: () => { cur.g = i; pick(cur); refresh() }}, g)));
    const pads = h('div', {class: 'mini', style: 'grid-template-columns:repeat(3,1fr)'});
    function refresh() {
      for (const [i, b] of [...grp.children].entries()) b.setAttribute('aria-pressed', i === cur.g);
      pads.replaceChildren(...LAY.map(([t, o]) => h('button', {'aria-pressed': o === cur.o, onclick: () => { cur.o = o; pick(cur); refresh(); audition(cur.g, o) }}, t)));
    }
    refresh();
    return [grp, pads];
  }
  function audition(g, o) { if (g === 4) App.Pads.playLocal(o, 100, 0); else App.hit(36 + g * 12 + o, 100, App.Pads.settings.ch, 0, 120) }
  function padSheet(l) {
    App.sheet(b => {
      const role = h('select', {'aria-label': 'Sound'}, ...ROLES.map(r => h('option', {value: r}, r)));
      role.value = l.role;
      role.onchange = () => { l.role = role.value; const k = S.kit[l.role]; l.g = k[0]; l.o = k[1]; save(); App.closeSheet(); padSheet(l) };
      b.append(h('h3', {}, 'Lane sound'), h('label', {}, 'Name', role), ...padPicker({g: l.g, o: l.o}, c => { l.g = c.g; l.o = c.o; l.note = null; save(); midi() }));
      const kindSel = h('select', {'aria-label': 'This lane plays'}, h('option', {value: 'drum'}, 'Drums / a MIDI note'), h('option', {value: 'chord'}, 'Chords (from the chord pad)'));
      kindSel.value = l.kind || 'drum';
      kindSel.onchange = () => { l.kind = kindSel.value; if (l.kind === 'chord' && !l.chord) l.chord = {src: 'last', adv: 'bar', len: 2}; save(); App.closeSheet(); padSheet(l) };
      b.append(h('label', {}, 'This lane plays', kindSel));
      if (l.kind === 'chord') {
        l.chord = l.chord || {src: 'last', adv: 'bar', len: 2};
        const src = h('select', {}, ...Object.entries(PROGS).map(([k, t]) => h('option', {value: k}, t))); src.value = l.chord.src;
        src.onchange = () => { l.chord.src = src.value; l._hits = 0; save() };
        const adv = h('select', {}, h('option', {value: 'bar'}, 'Every bar'), h('option', {value: 'hit'}, 'Every hit')); adv.value = l.chord.adv;
        adv.onchange = () => { l.chord.adv = adv.value; save() };
        const len = h('select', {}, ...[1, 2, 3, 4, 8].map(n => h('option', {value: n}, n + ' step' + (n > 1 ? 's' : '')))); len.value = l.chord.len;
        len.onchange = () => { l.chord.len = +len.value; save() };
        b.append(h('label', {}, 'Which chords', src), h('label', {}, 'Next chord', adv), h('label', {}, 'Each chord lasts', len),
          h('p', {class: 'lbl'}, 'Chords follow the key, scale, voicing and sound (EP or synth) set in Chords → ⚙. The hits/steps/rotate controls make the rhythm.'));
        return;
      }
      const syn = h('select', {'aria-label': 'Built-in drum sound'}, h('option', {value: ''}, 'Off: play the EP / MIDI'), ...(App.Synth?.names() || []).filter(x => x.kind === 'drum').map(x => h('option', {value: x.name}, x.name)));
      syn.value = l.syn || ''; syn.onchange = () => { l.syn = syn.value || null; save(); if (l.syn) App.Synth.hit(60, l.vel, 0, 200, l.syn) };
      b.append(h('h3', {}, 'Built-in drum sound'), h('label', {}, 'Play this lane on the R1\'s own drum synth', syn));
      const mBox = h('div', {});
      b.append(h('h3', {}, 'MIDI out'), mBox);
      function midi() {
        const n = noteOf(l);
        const inp = h('input', {type: 'number', min: 0, max: 127, value: n ?? '', placeholder: 'R1 pad', inputmode: 'numeric', 'aria-label': 'MIDI note'});
        inp.onchange = () => { if (inp.value === '') l.note = null; else l.note = clamp(Math.round(+inp.value), 0, 127); save(); midi() };
        const set = d => { l.note = clamp((noteOf(l) ?? 36) + d, 0, 127); save(); midi(); App.hit(l.note, l.vel, chOf(l), 0, 120) };
        const chS = h('select', {'aria-label': 'MIDI channel'}, h('option', {value: ''}, 'Same as pads (' + (App.Pads.settings.ch + 1) + ')'), ...Array.from({length: 16}, (_, i) => h('option', {value: i}, 'Channel ' + (i + 1))));
        chS.value = l.ch != null ? l.ch : ''; chS.onchange = () => { l.ch = chS.value === '' ? null : +chS.value; save() };
        mBox.replaceChildren(
          h('div', {class: 'lbl'}, n == null ? 'Plays the R1 sampler pad. Set a note to send MIDI instead.' : 'Sends ' + nName(n) + ' (note ' + n + ')' + (l.note != null ? ', custom' : ', from the pad')),
          h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => set(-12)}, '−oct'), h('button', {class: 'nf', onclick: () => set(-1)}, '−'), inp,
            h('button', {class: 'nf', onclick: () => set(1)}, '+'), h('button', {class: 'nf', onclick: () => set(12)}, '+oct')),
          h('label', {}, 'Channel', chS),
          h('div', {class: 'row'},
            h('button', {onclick: () => { l.note = null; save(); midi() }}, 'Use the pad\'s note'),
            h('button', {onclick: () => { for (const x of S.lanes) if (x.role === l.role) { x.note = l.note; x.ch = l.ch } save(); App.toast('All ' + l.role + ' lanes use this') }}, 'Same for all ' + l.role)),
          h('div', {class: 'row'}, h('button', {onclick: () => App.hit(noteOf(l) ?? 36, l.vel, chOf(l), 0, 150)}, '▶ Test')));
      }
      midi();
    }, draw);
  }
  function kitSheet() {
    App.sheet(b => {
      b.append(h('h3', {}, 'Kit'), h('p', {class: 'lbl'}, 'Pick the EP pad for each sound. Presets and new lanes use this. Tapping a pad plays it.'));
      for (const r of ROLES) {
        const cur = {g: S.kit[r][0], o: S.kit[r][1]};
        b.append(h('div', {class: 'lbl'}, r), ...padPicker(cur, c => {
          S.kit[r] = [c.g, c.o];
          for (const l of S.lanes) if (l.role === r) { l.g = c.g; l.o = c.o }
          save();
        }));
      }
      b.append(h('div', {class: 'row'}, h('button', {onclick: () => { S.kit = clone(KIT0); save(); App.closeSheet() }}, 'Reset kit'), h('button', {onclick: () => App.closeSheet()}, 'Done')));
    }, draw);
  }

  /* ---------- generative ---------- */
  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  function mutate(l, force) {
    const moves = [
      () => { l.rot = ((l.rot + (Math.random() < .5 ? 1 : -1)) % l.n + l.n) % l.n },
      () => { l.k = clamp(l.k + (Math.random() < .5 ? 1 : -1), l.role === 'kick' ? 1 : 0, l.n) },
      () => { l.acc = clamp(l.acc + (Math.random() < .5 ? 1 : -1), 0, l.k) },
      () => { l.rat = clamp(l.rat + (Math.random() < .5 ? 10 : -10), 0, 40) }
    ];
    if (force || Math.random() * 100 < l.mut) { l.custom = null; moves[rnd(0, moves.length - 1)]() }
  }
  function generate(vary) {
    if (!vary) {
      const style = STYLES[rnd(0, STYLES.length - 2)];
      const opts = PRESETS.map((p, i) => [p, i]).filter(([p]) => p.style === style);
      loadPreset(opts[rnd(0, opts.length - 1)][1]);
    }
    for (const l of S.lanes) {
      if (l.role === 'kick' && Math.random() < .6) continue;              // keep the floor mostly steady
      if (Math.random() < .5) l.rot = rnd(0, l.n - 1);
      if (Math.random() < .5) l.k = clamp(l.k + rnd(-2, 2), l.role === 'kick' ? 1 : 0, l.n);
      if (Math.random() < .3) l.acc = rnd(0, Math.min(5, l.k));
      if (Math.random() < .25) l.prob = rnd(60, 100);
      if ((l.role === 'hat' || l.role === 'perc') && Math.random() < .3) l.rat = rnd(5, 30);
      if (Math.random() < .2 && l.role !== 'kick') l.n = [12, 16, 16, 16, 24, 32, 7, 5, 9][rnd(0, 8)], l.k = Math.min(l.k, l.n), l.rot %= l.n;
      l.custom = null;
    }
    S.swing = vary ? S.swing : rnd(0, 3) * 8;
    S.base = clone(S.lanes); save(); draw(); App.toast('New groove (' + (PRESETS[S.preset]?.style || '') + ')');
  }

  /* ---------- playback ---------- */
  let on_ = false;
  on('transport', t => { on_ = t.on; if (t.on) for (const l of S.lanes) l._hits = 0; if (!box.hidden) draw(); if (!t.on) for (const c of box.querySelectorAll('.ec.now')) c.classList.remove('now') });
  const etick = t => {
    if (!App.cap && (!on_ || S.view !== 'euclid')) return;
    if (!S.enabled) { if (!S._warned) { S._warned = true; App.toast('Euclid is switched Off (top right)') } return }
    const rel = App.cap ? t.n : t.n - App.Seq.startN; if (rel < 0) return;
    const bar = Math.floor(rel / 96), inFill = S.fill > 0 && bar % S.fill === S.fill - 1;
    if (rel % 96 === 0 && rel > 0 && !App.cap) { let ch = false; for (const l of S.lanes) if (l.mut) { const before = JSON.stringify(l); mutate(l); ch = ch || before !== JSON.stringify(l) } if (ch) { save(); if (!box.hidden) draw() } }
    const solo = S.lanes.some(l => l.solo);
    const ch = App.Pads.settings.ch;
    S.lanes.forEach((l, li) => {
      if (rel % l.rate) return;
      const idx = rel / l.rate, step = idx % l.n;
      if (!box.hidden && step >= 0 && !App.cap) setTimeout(() => markStep(li, step), t.delay);
      if (l.mute || (solo && !l.solo)) return;
      let hit = pattern(l)[step];
      if (l.kind === 'chord') {
        if (!hit || (l.prob < 100 && Math.random() * 100 >= l.prob)) return;
        l._hits = (l._hits || 0) + 1;
        const c = chordFor(l, rel, l._hits - 1), stepMs = t.ms * l.rate;
        if (!chordPrev.has(l)) chordPrev.set(l, {notes: null});
        App.Chord.play(Object.assign({}, c, {vel: l.vel}), t.delay, stepMs * (l.chord?.len || 2) * 0.92, chordPrev.get(l));
        return;
      }
      if (inFill && !hit && l.role !== 'kick' && Math.random() < .25) hit = true;
      if (!hit) return;
      if (l.prob < 100 && Math.random() * 100 >= l.prob) return;
      const stepMs = t.ms * l.rate;
      let delay = t.delay;
      if (l.rate === 6 && idx % 2) delay += clamp(S.swing + MOD.swing * 60, 0, 75) / 100 * stepMs * 0.5;       // swing the off-16ths
      if (S.human) delay += Math.random() * S.human / 100 * 12;
      const acc = accents(l)?.[step];
      let vel = clamp(Math.round(l.vel * (acc ? 1 : (l.acc ? 0.72 : 1)) - (S.human ? Math.random() * S.human / 100 * 20 : 0)), 1, 127);
      let reps = 1;
      if ((l.rat && Math.random() * 100 < l.rat) || (inFill && Math.random() < .2)) reps = [2, 3, 4][rnd(0, 2)];
      for (let r = 0; r < reps; r++) {
        const d = delay + r * stepMs / reps, v = r ? Math.max(1, Math.round(vel * (0.8 - r * 0.1))) : vel;
        if (App.cap) {                                 // Seq → EP: note it down instead of playing it
          const n = noteOf(l), len = Math.min(80, stepMs / reps * 0.8);
          if (l.syn) App.cap.push({r1: true, o: 0}); else if (n == null) App.cap.push({r1: true, o: l.o});
          else if (n >= 36 && n < 84) App.cap.push({g: Math.floor((n - 36) / 12), o: (n - 36) % 12, v, at: d, len}); else App.cap.push({n, v, at: d, len});
          continue;
        }
        if (l.syn && App.Synth) App.Synth.hit(60, v, d, Math.min(400, stepMs / reps), l.syn);
        else if (l.note == null && l.g === 4) App.Pads.playLocal(l.o, v, d);
        else {
          const Sy = App.Synth;                         // Synth tab → "pad tracks play a built-in kit" covers Euclid lanes on EP pads too
          if (Sy?.seqDrums && l.note == null && l.g >= 0 && l.g < 4) { Sy.drumPad(l.o, v, d, Math.min(200, stepMs / reps)); if (!Sy.seqEP) continue }
          const rt = l.note == null && l.ch == null && l.g >= 0 && l.g < 4 ? App.epRoute(l.g, l.o) : {n: noteOf(l), ch: chOf(l)};
          App.hit(rt.n, v, rt.ch, d, Math.min(80, stepMs / reps * 0.8));
        }
      }
    });
  };
  on('tick', etick);
  /** The next `bars` bars of this groove as events (Seq → EP). Chance, fills and humanize are rolled once. */
  function capture(bars) {
    const ms = 60000 / Clock.bpm / 24, hits = S.lanes.map(l => l._hits), out = [];
    S.lanes.forEach(l => { l._hits = 0; chordPrev.delete(l) });
    try { for (let n = 0; n < bars * 96; n++) { App.cap = []; etick({n, delay: n * ms, ms}); for (const e of App.cap) out.push(Object.assign(e, {src: e.g != null || e.r1 ? 'pads' : 'chords'})) } }
    finally { App.cap = null; S.lanes.forEach((l, i) => { l._hits = hits[i] }) }
    return {bars, stepMs: ms * 6, ev: out};
  }
  function markStep(li, step) {
    const row = box.querySelector('.ecells[data-i="' + li + '"]'); if (!row) return;
    row.querySelector('.ec.now')?.classList.remove('now');
    row.children[step]?.classList.add('now');
  }

  const prevWheel = App.wheels.seq;
  App.wheels.seq = d => { if (S.view === 'euclid') bump(S.param, d); else prevWheel?.(d) };
  const prevShow = App.shows.seq;
  App.shows.seqSteps = prevShow;
  App.shows.seq = () => { setView() };
  on('bpm', () => { if (!box.hidden) draw() });
  App.Euclid = {capture, S, PRESETS, MOD, apply(st) { const view = S.view; Object.assign(S, clone(st)); S.view = view; save(); draw() }, snapshot() { const c = clone(S); delete c.view; delete c.user; for (const l of c.lanes) delete l._hits; return c }, eu, pattern, loadPreset, generate, mutateAll() { S.lanes.forEach(x => mutate(x, true)); save(); draw() }, get active() { return S.view === 'euclid' }};
  setView();
})();
