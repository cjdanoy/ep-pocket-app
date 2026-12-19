/* Gen → 🥁 Drums: new drum grooves on every 🎲, like Gen's melodies.
   Each style learns from a set of classic patterns (written below as 16-step rows: x = hit, o = soft/ghost, X = accent):
   for every drum and every step it works out how often real grooves of that style hit there. A new groove is rolled
   from those odds (so the backbone stays, the details change), then gets ghost notes, accents, hat rolls (trap),
   bar-to-bar variation and fills. Written onto a pad group's tracks: 1 kick · 2 kick 2 · 3 tom · 4 snare · 5 clap ·
   6 rim · 7 hat · 8 open hat · 9 perc: the same layout as Kit Forge and the built-in synth kits. */
(() => {
  const {$, h, store, clamp} = App;
  const PAD = {kick: '1', kick2: '2', tom: '3', snare: '4', clap: '5', rim: '6', hat: '7', ohat: '8', perc: '9'};
  // corpus: style → list of grooves; each groove = {drum: '16 steps'}
  const C = {
    'House': [
      {kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.', ohat: '..x...x...x...x.'},
      {kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx', ohat: '..x...x...x...x.'},
      {kick: 'x...x...x...x..x', snare: '....x.......x...', hat: '..x...x...x...x.', perc: '...x.....x....x.'},
      {kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', ohat: '..x.......x.....', rim: '.......x......x.'},
    ],
    'Techno': [
      {kick: 'x...x...x...x...', hat: '..x...x...x...x.', clap: '....x.......x...', perc: 'x..x..x...x..x..'},
      {kick: 'x...x...x...x...', hat: 'x.x.x.x.x.x.x.x.', rim: '...x..x....x..x.', ohat: '..x...x...x...x.'},
      {kick: 'x...x...x...x...', hat: 'xxxxxxxxxxxxxxxx', clap: '....x.......x...', tom: '..........x...x.'},
    ],
    'Boom bap': [
      {kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x..x......x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', ohat: '..............x.'},
      {kick: 'x.......xx....x.', snare: '....x..o....x...', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x..x....x.x.....', snare: '....x.......x..o', hat: 'x.xxx.x.x.xxx.x.'},
    ],
    'Trap': [
      {kick: 'x......x..x.....', snare: '........x.......', hat: 'x.x.x.x.x.x.x.x.', ohat: '..............x.'},
      {kick: 'x.....x...x..x..', snare: '........x.......', hat: 'xxxxxxxxxxxxxxxx', clap: '........x.......'},
      {kick: 'x......xx.......', snare: '........x.......', hat: 'x.x.x.xxx.x.x.xx', perc: '.....x.......x..'},
    ],
    'Drum & bass': [
      {kick: 'x.........x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x.........xx....', snare: '....x..o....x..o', hat: 'x.xxx.x.x.xxx.x.', ohat: '......x.........'},
      {kick: 'x.x.......x.....', snare: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', perc: '...x.......x....'},
    ],
    'Garage 2-step': [
      {kick: 'x......x..x.....', snare: '....x.......x...', hat: '..x...x...x...x.', rim: '.x....x....x..x.'},
      {kick: 'x.........x..x..', snare: '....x.......x...', hat: 'x.xx.xx.x.xx.xx.', ohat: '..x.......x.....'},
    ],
    'Reggaeton': [
      {kick: 'x...x...x...x...', snare: '...x..x....x..x.', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x...x...x...x...', rim: '...x..x....x..x.', hat: 'xxxxxxxxxxxxxxxx', perc: '..x.......x.....'},
    ],
    'Afrobeats': [
      {kick: 'x..x...x..x.....', snare: '......x.......x.', hat: 'x.x.x.x.x.x.x.x.', perc: '..x..x....x..x..', rim: '...x......x.....'},
      {kick: 'x.....x...x.....', clap: '....x.......x...', perc: 'x..x..x.x..x..x.', hat: '..x...x...x...x.'},
    ],
    'Funk': [
      {kick: 'x.x....x..x.....', snare: '....x..o.o..x..o', hat: 'xxxxxxxxxxxxxxxx'},
      {kick: 'x..x..x...x..x..', snare: '....x.o.....x.o.', hat: 'x.x.x.x.x.x.x.x.', ohat: '..............x.'},
      {kick: 'x.x...x...xx....', snare: '.o..x..o.o..x...', hat: 'xxxxxxxxxxxxxxxx'},
    ],
    'Disco': [
      {kick: 'x...x...x...x...', snare: '....x.......x...', ohat: '..x...x...x...x.', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x...x...x...x...', clap: '....x.......x...', ohat: '..x...x...x...x.', perc: 'x...x...x...x...'},
    ],
    'Lo-fi': [
      {kick: 'x......x..x.....', snare: '....x..o....x...', hat: 'x.x.x.x.x.x.x.x.', rim: '..........o.....'},
      {kick: 'x.........x..x..', snare: '....x.......x..o', hat: 'x.xxx.x.x.x.x.xx'},
    ],
    'Breakbeat': [
      {kick: 'x.x.......xx....', snare: '....x..x.x..x..x', hat: 'x.x.x.x.x.x.x.x.'},
      {kick: 'x.........x.x...', snare: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', ohat: '......x.........', tom: '.............xx.'},
    ],
  };
  const DRUMS = ['kick', 'kick2', 'tom', 'snare', 'clap', 'rim', 'hat', 'ohat', 'perc'];
  // odds per style: drum → [16] probability of a hit, and of it being soft
  const odds = new Map();
  function learn(style) {
    if (odds.has(style)) return odds.get(style);
    const L = C[style], o = {};
    for (const d of DRUMS) {
      const p = new Float32Array(16), soft = new Float32Array(16); let seen = 0;
      for (const g of L) { if (!g[d]) continue; seen++; for (let i = 0; i < 16; i++) { const c = g[d][i]; if (c !== '.') p[i]++; if (c === 'o') soft[i]++ } }
      if (!seen) continue;
      for (let i = 0; i < 16; i++) { soft[i] = p[i] ? soft[i] / p[i] : 0; p[i] /= seen }      // odds among grooves that use this drum
      o[d] = {p, soft, use: seen / L.length};
    }
    odds.set(style, o); return o;
  }

  const D = Object.assign({style: 'Boom bap', bars: 2, busy: 50, ghosts: 40, fills: 4, human: 30, group: 0, rolls: true}, store.get('gendrums', {}));
  const save = () => store.set('gendrums', D);
  const R = Math.random;
  function generate() {
    const o = learn(D.style), busy = D.busy / 50, bars = D.bars, out = {};
    // which drums play in this groove (styles with optional parts pick them like a drummer would)
    const on = DRUMS.filter(d => o[d] && (o[d].use >= 0.99 || R() < o[d].use + 0.15 * (busy - 1)));
    // a groove always keeps its backbeat drum: if the roll dropped both snare and clap, bring back the style's usual one
    if ((o.snare || o.clap) && !on.includes('snare') && !on.includes('clap')) on.push((o.clap?.use || 0) >= (o.snare?.use || 0) ? 'clap' : 'snare');
    const bar1 = {};
    for (const d of on) {
      const {p, soft} = o[d], row = [];
      for (let i = 0; i < 16; i++) {
        let q = p[i];
        if (q >= 0.99) q = 1;                                   // the backbone (four on the floor, the backbeat) stays
        else q = clamp(q * (0.6 + 0.4 * busy) + (q === 0 ? (d === 'hat' || d === 'perc' ? 0.06 : 0.02) * busy : 0), 0, 0.95);
        row.push(R() < q ? {soft: R() < soft[i]} : null);
      }
      bar1[d] = row;
    }
    if (bar1.kick && !bar1.kick[0]) bar1.kick[0] = {soft: false};
    // ghost notes on the snare between hits
    if (bar1.snare && D.ghosts > 0) for (let i = 1; i < 16; i++) if (!bar1.snare[i] && i % 4 && R() < D.ghosts / 400) bar1.snare[i] = {soft: true};
    for (let b = 0; b < bars; b++) {
      const fill = D.fills && (b + 1) % D.fills === 0 && bars >= 2;
      for (const d of on) {
        for (let i = 0; i < 16; i++) {
          let s = bar1[d][i];
          if (b > 0 && R() < 0.08 * busy && d !== 'kick') s = s ? null : (o[d].p[i] > 0 ? {soft: true} : s);   // small bar-to-bar changes
          if (fill && i >= 12 && (d === 'hat' || d === 'ohat')) s = null;
          if (!s) continue;
          const st = b * 16 + i, accent = i % 4 === 0, v = s.soft ? 52 : accent ? 118 : d === 'hat' ? 86 : 104;
          const hum = Math.round((R() - 0.5) * D.human * 0.5);
          const step = {v: clamp(v + hum, 1, 127), c: 100, l: 1};
          if (D.rolls && d === 'hat' && /Trap/.test(D.style) && R() < 0.18 * busy) step.r = [2, 3, 4][Math.floor(R() * 3)];
          ((out[d] = out[d] || {}))[st] = step;
        }
      }
      if (fill) {                                               // a fill over the last beat: snare/tom run building up
        const who = R() < 0.5 && on.includes('tom') ? 'tom' : 'snare';
        for (let i = 12; i < 16; i++) if (R() < 0.75) ((out[who] = out[who] || {}))[b * 16 + i] = {v: 70 + (i - 12) * 14, c: 100, l: 1, ...(R() < 0.25 ? {r: 2} : {})};
        if (on.includes('ohat') || on.includes('clap')) ((out.clap = out.clap || {}))[b * 16 + 12] = {v: 110, c: 100, l: 1};
      }
    }
    return {style: D.style, bars, tracks: out};
  }

  /* ---------- sound + preview ---------- */
  const offOf = d => App.Pads.LAY.find(x => x[0] === PAD[d])[1];
  let cur = null, hist = [], timers = [];
  function stop() { timers.forEach(clearTimeout); timers = []; App.NowPlaying?.clear('drums') }
  function hear() {
    if (!cur) return; stop();
    const stepMs = 60000 / App.Clock.bpm / 4, g = D.group, Sy = App.Synth;
    for (const d in cur.tracks) for (const st in cur.tracks[d]) {
      const s = cur.tracks[d][st], o = offOf(d), sw = st % 2 ? (App.Seq.pattern().swing || 0) / 100 * stepMs * 0.5 : 0;
      for (let k = 0; k < (s.r || 1); k++) timers.push(setTimeout(() => {
        const v = k ? Math.round(s.v * 0.8) : s.v;
        if (Sy?.seqDrums) { Sy.drumPad(o, v, 0, 150); if (!Sy.seqEP) return }
        App.hit(36 + g * 12 + o, v, App.Pads.settings.ch, 0, 80);
      }, st * stepMs + sw + k * stepMs / (s.r || 1)));
    }
    App.NowPlaying?.set('drums', '🥁 groove', () => stop());
    timers.push(setTimeout(() => App.NowPlaying?.clear('drums'), cur.bars * 16 * stepMs + 200));
  }
  function make() { cur = generate(); hist.unshift(cur); hist = hist.slice(0, 8); App.Gen.show(); hear() }
  function use() {
    if (!cur) return App.toast('Generate one first');
    const p = App.Seq.pattern(), g = D.group;
    p.len = Math.max(16, cur.bars * 16);
    for (const d of DRUMS) delete p.tracks[g + ':' + offOf(d)];
    for (const d in cur.tracks) p.tracks[g + ':' + offOf(d)] = JSON.parse(JSON.stringify(cur.tracks[d]));
    App.Seq.save(); App.Seq.showTrack(g, offOf('kick')); App.Seq.redraw();
    App.toast('🥁 ' + cur.style + ', ' + cur.bars + ' bar' + (cur.bars > 1 ? 's' : '') + ' → group ' + 'ABCD'[g] + ' (pattern ' + (App.Seq.cur + 1) + ') · ↶ undoes', 2200);
  }
  function grid(cv) {
    const g = cv.getContext('2d'), W = cv.width, H = cv.height; g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
    if (!cur) { g.fillStyle = '#8c8a84'; g.font = '22px "Pocket Pixel", monospace'; g.fillText('tap 🎲 GENERATE', 12, H / 2 + 6); return }
    const rows = DRUMS.filter(d => cur.tracks[d]), L = cur.bars * 16, rh = H / Math.max(1, rows.length);
    rows.forEach((d, r) => {
      g.fillStyle = '#8c8a84'; g.font = '13px "Pocket Pixel", monospace'; g.fillText(d, 2, r * rh + rh * 0.7);
      for (const st in cur.tracks[d]) { const s = cur.tracks[d][st], x = 44 + st / L * (W - 46); g.fillStyle = s.v < 70 ? '#6b5b4f' : d.startsWith('kick') ? '#ff5a1f' : d === 'snare' || d === 'clap' ? '#f4a6b8' : '#9EE6C9'; g.fillRect(x, r * rh + 2, Math.max(2, (W - 46) / L - 1), rh - 4) }
    });
  }
  function ui() {
    const seg = (k, opts) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': String(D[k] === v), onclick: () => { D[k] = v; save(); App.Gen.show() }}, t)));
    const rng = (label, k, mn, mx) => { const o = h('b', {}, D[k]), r = h('input', {type: 'range', min: mn, max: mx, value: D[k]}); r.oninput = () => { D[k] = +r.value; o.textContent = D[k]; save() }; return h('label', {class: 'lbl'}, label + ' ', o, r) };
    const st = h('select', {'aria-label': 'Drum style'}, ...Object.keys(C).map(k => h('option', {value: k, selected: D.style === k}, k))); st.onchange = () => { D.style = st.value; save(); make() };
    const cv = h('canvas', {class: 'genroll', width: 448, height: 140});
    const Sy = App.Synth;
    const el = h('div', {},
      h('div', {class: 'row'}, h('button', {class: 'loopbig genbig', onclick: make}, '🎲 GENERATE')),
      cv,
      h('div', {class: 'lbl gencap'}, cur ? cur.style + ' · ' + cur.bars + ' bar' + (cur.bars > 1 ? 's' : '') + ' · ' + Object.keys(cur.tracks).join(', ') : 'Learned from ' + Object.values(C).reduce((a, x) => a + x.length, 0) + ' classic grooves.'),
      h('div', {class: 'row'}, h('button', {onclick: () => timers.length ? (stop(), App.Gen.show()) : hear()}, '▶ Hear / ■'), h('button', {class: 'on', onclick: use}, '⬇ Use it')),
      hist.length > 1 ? h('div', {class: 'seg genhist'}, ...hist.map((x, i) => h('button', {'aria-pressed': String(x === cur), onclick: () => { cur = x; App.Gen.show(); hear() }}, '#' + (hist.length - i)))) : '',
      h('label', {}, 'Style ', st),
      h('div', {class: 'lbl'}, 'Length'), seg('bars', [[1, '1 bar'], [2, '2'], [4, '4'], [8, '8']]),
      rng('Busy', 'busy', 0, 100), rng('Ghost notes', 'ghosts', 0, 100), rng('Human feel', 'human', 0, 100),
      h('div', {class: 'lbl'}, 'Fills'), seg('fills', [[0, 'None'], [2, 'Every 2 bars'], [4, 'Every 4'], [8, 'Every 8']]),
      (() => { const c = h('input', {type: 'checkbox'}); c.checked = D.rolls; c.onchange = () => { D.rolls = c.checked; save() }; return h('label', {class: 'chk'}, c, ' Hat rolls (trap)') })(),
      h('div', {class: 'lbl'}, 'Pad group'), seg('group', [[0, 'A'], [1, 'B'], [2, 'C'], [3, 'D']]),
      Sy ? h('div', {}, h('div', {class: 'lbl'}, 'Plays on'), h('div', {class: 'seg'}, ...[[false, 'K.O. II'], [true, '🥁 Synth kit']].map(([v, t]) => h('button', {'aria-pressed': String(!!Sy.seqDrums === v), onclick: () => { Sy.seqDrums = v; App.Gen.show() }}, t)))) : '',
      h('p', {class: 'lbl'}, 'Each style learns how often real grooves hit each drum on each step, then rolls a new one: the backbone stays, the details change. Pads: 1 kick · 2 kick 2 · 3 tom · 4 snare · 5 clap · 6 rim · 7 hat · 8 open hat · 9 perc (the Kit Forge and synth kit layout). "Use it" fills that group\'s tracks in this pattern; ↶ Undo brings the old ones back.'));
    setTimeout(() => grid(cv));
    return el;
  }
  App.GenDrums = {ui, generate, learn, C, get cur() { return cur }, stop};
})();
