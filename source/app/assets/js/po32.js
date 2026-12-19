/* PO-32 Tonic (KO II tab): build a kit of up to 16 synth drum sounds (each with a morph pair) and up to 16 patterns, then
   send it to the Tonic as its transfer tone: out of the K.O. II (EP output → Tonic line in) or the R1 speaker (Tonic mic).
   Every send is kept in the library to resend later. The Tonic takes synth settings and patterns, not samples. */
(() => {
  const {$, h, store, clamp} = App;
  const N = App.native;
  /* ---- human values → the Tonic's 21 normalized parameters ---- */
  const lg = (hz) => clamp(Math.log(hz / 20) / Math.log(1000), 0, 1);
  const dcy = ms => clamp((Math.log10(Math.max(10, ms) / 1000) + 2) / 3, 0, 1);
  const solve = (f, y) => { let a = 0, b = 1; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; f(m) < y ? a = m : b = m } return (a + b) / 2 };
  const atk = ms => ms <= 0 ? 0 : solve(x => x * 0.01995262315 * Math.pow(10, 2.4 * x), ms / 1000);   // libpo32 synth curve
  const lvl = db => solve(x => x <= 0 ? -1e9 : 60 * x - 49 - 1 / x, db);
  const D3 = {sine: 0, tri: 0.5, saw: 1, decay: 0, lfo: 0.5, noise: 1, LP: 0, BP: 0.5, HP: 1, exp: 0, lin: 0.5, mod: 1};
  function P(o) {
    o = Object.assign({wave: 'sine', freq: 60, a: 0, d: 300, mod: 'decay', rate: 60, amt: 0, nf: 'LP', nfreq: 20000, q: 0.7, nenv: 'exp', na: 0, nd: 100, mix: 0, dist: 0, eqf: 1000, eqg: 0, level: 0, vel: 100}, o);
    const rate = o.mod === 'decay' ? dcy(o.rate) : o.mod === 'lfo' ? clamp(o.rate / 2000, 0, 1) : lg(o.rate);
    return [D3[o.wave], lg(o.freq), atk(o.a), dcy(o.d), D3[o.mod], rate, clamp(o.amt / 192 + 0.5, 0, 1), D3[o.nf], lg(o.nfreq), clamp(Math.log10(o.q / 0.1) / 5, 0, 1),
      D3[o.nenv], atk(o.na), dcy(o.nd), clamp(o.mix, 0, 1), clamp(o.dist, 0, 1), lg(o.eqf), clamp((o.eqg + 40) / 80, 0, 1), o.level <= -60 ? 0 : lvl(o.level), o.vel / 200, o.vel / 200, o.vel / 400].map(v => Math.round(v * 10000) / 10000);
  }
  const PRESETS = {
    kick: ['Kick', P({freq: 50, d: 420, amt: 36, rate: 45, mix: 0.06, nd: 8, nfreq: 4000})],
    kick808: ['808 boom', P({freq: 42, d: 1500, amt: 18, rate: 60, level: 1})],
    kickpunch: ['Punch kick', P({wave: 'tri', freq: 56, d: 260, amt: 48, rate: 30, mix: 0.12, nd: 15, nfreq: 6000, dist: 0.35})],
    snare: ['Snare', P({wave: 'tri', freq: 190, d: 120, amt: 10, rate: 30, mix: 0.62, nf: 'BP', nfreq: 3500, q: 0.9, nd: 190})],
    snaretight: ['Tight snare', P({freq: 240, d: 70, amt: 8, rate: 20, mix: 0.72, nf: 'HP', nfreq: 2500, nd: 110, dist: 0.2})],
    clap: ['Clap', P({mix: 1, nf: 'BP', nfreq: 1300, q: 1.5, nenv: 'mod', nd: 260, level: 1})],
    rim: ['Rim', P({wave: 'tri', freq: 1700, d: 25, mix: 0.25, nf: 'HP', nfreq: 6000, nd: 15})],
    hat: ['Closed hat', P({mix: 1, nf: 'HP', nfreq: 9000, q: 0.8, nd: 45, level: -3})],
    ohat: ['Open hat', P({mix: 1, nf: 'HP', nfreq: 8000, q: 0.8, nd: 420, level: -4})],
    ride: ['Ride', P({wave: 'saw', freq: 3100, d: 700, mod: 'lfo', rate: 470, amt: 14, mix: 0.55, nf: 'HP', nfreq: 7000, nd: 900, level: -6})],
    tomlo: ['Low tom', P({freq: 95, d: 380, amt: 12, rate: 120, mix: 0.05})],
    tommid: ['Mid tom', P({freq: 140, d: 320, amt: 12, rate: 110, mix: 0.05})],
    tomhi: ['High tom', P({freq: 210, d: 260, amt: 12, rate: 100, mix: 0.05})],
    cowbell: ['Cowbell', P({wave: 'saw', freq: 560, d: 240, mod: 'lfo', rate: 300, amt: 7, eqf: 900, eqg: 8, level: -4})],
    zap: ['Zap', P({freq: 1500, d: 160, amt: -70, rate: 70, level: -3})],
    blip: ['Blip', P({wave: 'tri', freq: 880, d: 90})],
    shaker: ['Shaker', P({mix: 1, nf: 'BP', nfreq: 6000, q: 2, na: 15, nd: 60, nenv: 'lin', level: -6})],
    laser: ['Laser', P({wave: 'saw', freq: 2400, d: 300, amt: -90, rate: 200, dist: 0.3, level: -6})],
    wood: ['Woodblock', P({freq: 980, d: 45, eqf: 1200, eqg: 6})],
    fmbell: ['FM bell', P({freq: 700, d: 1200, mod: 'lfo', rate: 990, amt: 24, level: -6})],
    noise: ['Noise burst', P({mix: 1, nfreq: 2000, nd: 300, dist: 0.6, level: -6})],
    silent: ['(empty)', P({level: -99})]
  };
  const PK = Object.keys(PRESETS);
  const DEF = ['kick', 'snare', 'hat', 'ohat', 'clap', 'rim', 'tomlo', 'tommid', 'tomhi', 'cowbell', 'zap', 'shaker', 'kick808', 'snaretight', 'ride', 'blip'];
  const blankKit = () => ({name: 'New kit', tempo: 120, swing: 0, sounds: DEF.map(k => ({name: PRESETS[k][0], L: PRESETS[k][1].slice(), R: PRESETS[k][1].slice(), pitch: -1, morph: -1})),
    patterns: [{n: 1, steps: Array.from({length: 16}, () => []), acc: Array(16).fill(0)}]});
  let K = store.get('po32.kit', null) || blankKit();
  const LIB = () => store.get('po32.lib', []);
  const saveK = () => store.set('po32.kit', K);
  let slot = 0, pat = 0, ins = 1, sending = false, prog = '';

  /* ---- UI ---- */
  const box = h('div', {id: 'poBox'});
  // its own partition at the top of KO II, apart from the K.O. II sound manager below (folds away; remembers)
  const part = h('details', {class: 'kopart', id: 'tonicPart'}, h('summary', {}, '🥁 PO-32 Tonic', h('span', {class: 'lbl'}, ' · drum kits + patterns by sound')), box);
  part.open = App.store.get('tonicOpen', true); part.ontoggle = () => App.store.set('tonicOpen', part.open);
  $('t-ko').prepend(part, h('div', {class: 'kodiv'}, '📦 K.O. II SOUNDS'));
  const opt = (v, t, cur) => h('option', {value: v, selected: String(cur) === String(v)}, t);
  function draw() {
    const s = K.sounds[slot];
    const P_ = K.patterns[pat] || K.patterns[0];
    const lane = i => (i - 1) % 4;
    const grid = h('div', {class: 'pogrid'}, ...Array.from({length: 16}, (_, st) => {
      const on = P_.steps[st].includes(ins);
      return h('button', {class: (on ? 'on ' : '') + (st % 4 === 0 ? 'beat' : ''), onclick: () => {
        const arr = P_.steps[st];
        if (on) P_.steps[st] = arr.filter(x => x !== ins); else P_.steps[st] = arr.filter(x => lane(x) !== lane(ins)).concat(ins);
        saveK(); draw() }}, (P_.acc[st] ? '!' : '') + (on ? '●' : P_.steps[st].length ? '·' : ''));
    }));
    box.replaceChildren(
      h('p', {class: 'lbl'}, 'Builds Tonic sounds and patterns here and sends them as the Tonic\'s transfer tone. It carries synth settings and patterns, not samples.'),
      h('div', {class: 'row'}, h('label', {class: 'lbl'}, 'Kit ', (() => { const i = h('input', {value: K.name, maxLength: 24}); i.onchange = () => { K.name = i.value; saveK() }; return i })())),
      h('div', {class: 'pogrid slots'}, ...K.sounds.map((x, i) => h('button', {class: i === slot ? 'on' : '', onclick: () => { slot = i; draw() }, title: x.name}, String(i + 1)))),
      h('div', {class: 'row'}, h('b', {}, (slot + 1) + ' · '), (() => { const i = h('input', {value: s.name, maxLength: 20}); i.onchange = () => { s.name = i.value; saveK() }; return i })(),
        h('button', {class: 'nf', onclick: () => N?.po32Preview?.(JSON.stringify(s.L), 110)}, '▶ L'), h('button', {class: 'nf', onclick: () => N?.po32Preview?.(JSON.stringify(s.R), 110)}, '▶ R')),
      h('div', {class: 'row'},
        h('label', {class: 'lbl'}, 'Sound (left) ', sel(PK.map(k => [k, PRESETS[k][0]]), '', v => { s.L = PRESETS[v][1].slice(); if (s.name === '' || PRESETS[Object.keys(PRESETS).find(k => PRESETS[k][0] === s.name)]) s.name = PRESETS[v][0]; saveK(); draw(); N?.po32Preview?.(JSON.stringify(s.L), 110) })),
        h('label', {class: 'lbl'}, 'Morph to (right) ', sel([['same', 'Same as left'], ...PK.map(k => [k, PRESETS[k][0]])], '', v => { s.R = v === 'same' ? s.L.slice() : PRESETS[v][1].slice(); saveK(); N?.po32Preview?.(JSON.stringify(s.R), 110) }))),
      ...[['Pitch', 1], ['Decay', 3], ['Noise', 13], ['Noise tone', 8], ['Drive', 14], ['Level', 17]].map(([lab, k]) => {
        const r = h('input', {type: 'range', min: 0, max: 1, step: 0.005, value: s.L[k]});
        r.oninput = () => { const d = +r.value - s.L[k]; s.L[k] = +r.value; s.R[k] = clamp(s.R[k] + d, 0, 1); saveK() };
        r.onchange = () => N?.po32Preview?.(JSON.stringify(s.L), 110);
        return h('div', {class: 'sy-row'}, h('span', {class: 'sy-lab'}, lab), r);
      }),
      h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => $('poMt').click()}, 'Import Microtonic .mtdrum'), h('input', {id: 'poMt', type: 'file', multiple: true, hidden: true, onchange: importMt})),
      h('h3', {}, 'Patterns'),
      h('div', {class: 'row'}, h('label', {class: 'lbl'}, 'Pattern ', sel(K.patterns.map((p, i) => [i, 'Pattern ' + p.n]), pat, v => { pat = +v; draw() })),
        h('button', {class: 'nf', onclick: () => { if (K.patterns.length >= 16) return; const used = K.patterns.map(p => p.n); let n = 1; while (used.includes(n)) n++; K.patterns.push({n, steps: Array.from({length: 16}, () => []), acc: Array(16).fill(0)}); pat = K.patterns.length - 1; saveK(); draw() }}, '+ Pattern'),
        K.patterns.length > 1 ? h('button', {class: 'nf', onclick: () => { K.patterns.splice(pat, 1); pat = 0; saveK(); draw() }}, 'Delete') : ''),
      h('label', {class: 'lbl'}, 'Drawing sound ', sel(K.sounds.map((x, i) => [i + 1, (i + 1) + ' ' + x.name]), ins, v => { ins = +v; draw() })),
      grid,
      h('div', {class: 'pogrid acc'}, ...Array.from({length: 16}, (_, st) => h('button', {class: P_.acc[st] ? 'on' : '', onclick: () => { P_.acc[st] = P_.acc[st] ? 0 : 1; saveK(); draw() }}, 'acc'))),
      h('p', {class: 'lbl'}, 'The Tonic plays one sound per group at each step: 1·5·9·13, 2·6·10·14, 3·7·11·15, 4·8·12·16.'),
      h('div', {class: 'row'}, h('label', {class: 'lbl'}, 'Tempo ', (() => { const i = h('input', {type: 'number', min: 30, max: 250, value: K.tempo}); i.onchange = () => { K.tempo = clamp(+i.value | 0, 30, 250); saveK() }; return i })()),
        h('label', {class: 'lbl'}, 'Swing ', sel([[0, 'Off'], [3, 'Light'], [6, 'Medium'], [9, 'Heavy']], K.swing, v => { K.swing = +v; saveK() }))),
      h('h3', {}, 'Send to the Tonic'),
      h('ol', {class: 'lbl'}, h('li', {}, 'Cable from the EP\'s output to the Tonic\'s input (or hold the Tonic\'s mic to the R1).'), h('li', {}, 'On the Tonic press acc + sound to enter receive mode.'), h('li', {}, 'Tap a send button here.')),
      h('div', {class: 'row'}, h('label', {class: 'lbl'}, 'Out ', sel([['ep', 'K.O. II output (cable)'], ['speaker', 'R1 speaker (Tonic mic)']], store.get('po32.out', 'ep'), v => store.set('po32.out', v))),
        h('label', {class: 'lbl'}, 'Level ', (() => { const r = h('input', {type: 'range', min: 0.1, max: 1, step: 0.05, value: store.get('po32.lvl', 0.7)}); r.onchange = () => store.set('po32.lvl', +r.value); return r })())),
      sending ? h('div', {class: 'row'}, h('span', {class: 'lbl', id: 'poProg'}, prog || 'Sending…'), h('button', {class: 'nf', onclick: () => N?.po32Stop?.()}, '■ Stop'))
        : h('div', {class: 'row'}, h('button', {onclick: () => send('all')}, 'Send whole kit + patterns'), h('button', {class: 'nf', onclick: () => send('sound')}, 'Send sound ' + (slot + 1)), h('button', {class: 'nf', onclick: () => send('patterns')}, 'Patterns only')),
      h('p', {class: 'lbl', id: 'poRoute'}),
      h('h3', {}, 'Library'),
      h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => { addLib('saved'); App.toast('Kit saved to the library') }}, 'Save kit'), h('button', {class: 'nf', onclick: () => { K = blankKit(); slot = 0; pat = 0; saveK(); draw() }}, 'New kit'),
        h('button', {class: 'nf', onclick: () => { if (!confirm('Send an empty kit to the Tonic? Its 16 sounds become silent and pattern 1 is cleared.')) return; const k = blankKit(); k.name = 'Cleared'; k.sounds.forEach(x => { x.L = PRESETS.silent[1].slice(); x.R = x.L.slice(); x.name = '(empty)' }); send('all', k) }}, 'Clear the Tonic')),
      ...LIB().slice().reverse().map((e, ri) => { const i = LIB().length - 1 - ri; return h('div', {class: 'row'}, h('span', {class: 'lbl'}, e.kit.name + ' · ' + e.what + ' · ' + new Date(e.t).toLocaleString()),
        h('button', {class: 'nf', onclick: () => { K = JSON.parse(JSON.stringify(e.kit)); slot = 0; pat = 0; saveK(); draw(); App.toast('Loaded ' + K.name) }}, 'Load'),
        h('button', {class: 'nf', onclick: () => { K = JSON.parse(JSON.stringify(e.kit)); saveK(); send('all') }}, 'Resend'),
        h('button', {class: 'nf', onclick: () => { const l = LIB(); l.splice(i, 1); store.set('po32.lib', l); draw() }}, '✕')) }));
  }
  function sel(opts, cur, f) { const s = h('select', {}, ...(cur === '' ? [h('option', {value: '', selected: true}, '— pick —')] : []), ...opts.map(([v, t]) => opt(v, t, cur))); s.onchange = () => { if (s.value !== '') f(s.value) }; return s }
  function addLib(what, kit = K) { const l = LIB(); l.push({t: Date.now(), what, kit: JSON.parse(JSON.stringify(kit))}); while (l.length > 40) l.shift(); store.set('po32.lib', l) }
  function payload(what, kit) {
    const sounds = what === 'patterns' ? [] : (what === 'sound' ? [slot] : kit.sounds.map((_, i) => i)).map(i => ({slot: i + 1, L: kit.sounds[i].L, R: kit.sounds[i].R, pitch: kit.sounds[i].pitch, morph: kit.sounds[i].morph}));
    const patterns = what === 'sound' ? [] : kit.patterns.map(p => {
      const lanes = [0, 1, 2, 3].map(ln => Array.from({length: 16}, (_, st) => p.steps[st].find(x => (x - 1) % 4 === ln) || 0));
      return {n: p.n, lanes, acc: p.acc};
    });
    return JSON.stringify({sounds, patterns, tempo: kit.tempo, swing: kit.swing, state: patterns.length > 0});
  }
  function send(what, kit = K) {
    if (!N?.po32Send) return App.toast('Sending works in the R1 app');
    if (!N.po32Available()) return App.toast('This build doesn\'t include the PO-32 engine');
    const r = N.po32Send(payload(what, kit), store.get('po32.out', 'ep'), store.get('po32.lvl', 0.7));
    if (r !== 'ok') return App.toast(r, 3000);
    sending = true; prog = 'Sending… keep the Tonic in receive mode'; addLib(what === 'all' ? 'whole kit' : what === 'sound' ? 'sound ' + (slot + 1) : 'patterns', kit); draw();
  }
  window.__po32 = (ev, a, b) => {
    if (ev === 'progress') { prog = `Sending ${a.toFixed(1)} / ${b.toFixed(1)} s`; const el = $('poProg'); if (el) el.textContent = prog }
    else if (ev === 'done') { sending = false; prog = ''; App.toast(!a ? '✓ Sent. The Tonic should show it received.' : a === 'stopped' ? 'Stopped' : a, 3000); draw() }
    else if (ev === 'route') { const el = $('poRoute'); if (el) el.textContent = a }
  };
  async function importMt(e) {
    let i = slot, n = 0;
    for (const f of e.target.files) {
      const p = N?.po32Mtdrum?.(await f.text()); if (!p) { App.toast(f.name + ' didn\'t read as a Microtonic drum patch'); continue }
      const arr = JSON.parse(p); K.sounds[i] = {name: f.name.replace(/\.mtdrum$/i, '').slice(0, 20), L: arr, R: arr.slice(), pitch: -1, morph: -1}; i = (i + 1) % 16; n++;
    }
    e.target.value = ''; saveK(); draw(); if (n) App.toast('Imported ' + n + ' sound' + (n > 1 ? 's' : ''));
  }
  App.shows.ko = (f => () => { f?.(); draw() })(App.shows.ko);
  draw();
  App.Po32 = {PRESETS, P, get kit() { return K }, payload, send};
})();
