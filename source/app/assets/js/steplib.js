/* Step library: ready-made bass lines, chord stabs, riffs and melodies for the sequencer, in your key and scale.
   Phrases are written as 16th-note tokens:
     1-9 (and up)  scale degree (8 = octave),   b / # before it = flat / sharp,   ' after = octave up, , = octave down
     -             hold the previous note,       .  rest,      ! after a note = accent
   Stabs:  1 = the chord on degree 1 (diatonic), :min :maj :sus :dim = chord type, +7 +M7 +9 +6 = extension.
   "Free" puts notes on the Mel track (any note, any octave) or stabs on the Chd track;
   "9 pads" folds the phrase onto pads 1-9 of a group (for chopped clips: degree 1 = pad 1 …). */
(() => {
  const {$, h, store, clamp} = App;
  const LIB = {
    Bass: [
      ['Offbeat house', '. . 1 . . . 1 . . . 1 . . . 1 .'],
      ['Rolling techno', '1 . 1 1 . 1 1 . 1 . 1 1 . 1 8 .'],
      ['Boom bap walk', '1 - - . . . 1 . b3 - . . 4 - 5 .'],
      ['Disco octaves', '1, . 1 . 1, . 1 . 4, . 4 . 5, . 5 .'],
      ['Funk slap', '1! . . 1 b7, . 1 . . 1 . 4 . 5 b7 8'],
      ['Reese (DnB)', '1 - - - - - - . b6, - - - b7, - - .'],
      ['UK garage skip', '1 . . 1 . . 5, . . 1 . . b7, . 1 .'],
      ['808 glide (trap)', '1 - - - - - . . 1 - . . b6, - - -'],
      ['Dem bow', '1 . . 1 . . 1 . 4 . . 4 . . 4 .'],
      ['Lo-fi walk', '1 - - . 3 - - . 4 - - . 5 - b7 .'],
      ['Acid 303', '1 8 1 b3 1 . 8 b7 1 4 1 . 5 8 b3 1'],
      ['Motown groove', '1 . . 1 5, . 6, . 1 . . 1 4 . 3 .'],
      ['Afrobeats bounce', '1 . . 1 . . 5 . . 1 . . 6, . 5, .'],
      ['Minimal pulse', '. 1 . . . 1 . . . 1 . . . 1 . 1'],
      ['Pop eighths I-V-vi-IV', '1 . 1 . 1 . 1 . 5, . 5, . 5, . 5, . 6, . 6, . 6, . 6, . 4, . 4, . 4, . 4, .'],
      ['Dub drop', '1 - - - . . . . 5, - . . b7, - 8, -'],
    ],
    Stabs: [
      ['House organ', '. . 1+7 . . . 1+7 . . . 1+7 . . . 1+7 .'],
      ['Deep house 2-chord', '1+7 - . . . . 4+9 . . . 1+7 - . . 4+9 .'],
      ['Pop I-V-vi-IV', '1 - - - . . . . 5 - - - . . . . 6 - - - . . . . 4 - - - . . . .'],
      ['Garage offbeat', '. . 1+7 . . 1+7 . . . . 6+7 . . 6+7 . .'],
      ['Neo-soul ii-V-I', '2+9 - - - - - - . 5+9 - - - - - - . 1+M7 - - - - - - - - - - - - - - .'],
      ['Techno stab', '1:min . . . . . 1:min . . . 1:min . . . . .'],
      ['Disco upstrokes', '. . 1+7 . . . 1+7 . . . 4+7 . . . 4+7 .'],
      ['Lo-fi jazz', '1+M7 - - - - . . . 6+9 - - . 2+7 - 5+7 -'],
      ['Dub skank', '. . . . 1 . . . . . . . 1 . . .'],
      ['Gospel push', '1+9 - - . . . 4+9 - - . . 5:sus - 5+7 - .'],
      ['Trance pump', '1 . 1 . 1 . 1 . 6 . 6 . 4 . 5 .'],
      ['Sad pop i-VI-III-VII', '1:min - - - - - - - 6 - - - - - - - 3 - - - - - - - 7 - - - - - - -'],
    ],
    Riffs: [
      ['Funk guitar', '1 . 8 . b7 8 . 5 . 4 . b3 . 1 . .'],
      ['Synth arp riff', '1 3 5 8 5 3 1 3 5 8 9 8 5 3 1 .'],
      ['Rock power', '1 . 1 . b3 . 4 . 1 . 1 . b7, . 1 .'],
      ['Highlife guitar', '5 3 1 3 5 . 6 5 . 3 . 2 1 . . .'],
      ['Synthwave run', '1 - 5 - 8 - 7 - 5 - 3 - 2 - 3 -'],
      ['Dancehall hook', '1 . . 1 . . 5 . 4 . . 3 . . 1 .'],
      ['Blues lick', '5 b7 8 . b7 5 4 b3 1 - - - . . . .'],
      ['Arcade bleeps', '8 . 5 . 8 . 6 5 4 . 5 . 3 . 1 .'],
      ['Hip-hop keys', '3 - 1 . 3 - 4 . 5 - 4 . 3 - 2 .'],
      ['Montuno', '1 3 5 3 8 5 3 5 1 3 5 3 8 5 6 5'],
      ['Acid riff', '1 8 1 b3 . 1 8 b7 1 . 5 1 8 . b3 4'],
      ['Jersey bounce', '. 5 . 5 . 6 . 5 . 3 . 5 . 1 . .'],
    ],
    Melodies: [
      ['Eepy lullaby', '3 - - . 2 - 1 - 2 - 3 - 5 - - - 3 - - . 2 - 1 - 2 - - - 1 - - -'],
      ['Pop hook', '5 - 5 - 6 - 5 - 3 - - - 1 - 2 - 3 - 3 - 2 - 1 - 2 - - - - - - -'],
      ['Call and answer', '1 . 3 . 5 - - . . . . . . . . . 6 . 5 . 3 - - . . . . . . . . .'],
      ['Pentatonic float', '5 - - 6 8 - - - 6 - 5 - 3 - - -'],
      ['House vocal chop', '8 . . 8 . . 7 . 8 . . 5 . . 6 .'],
      ['Lo-fi sigh', '3 - - - 2 - - - 1 - - - 7, - - -'],
      ['Game fanfare', '1 . 1 . 1 . 1 - 5, - - - 6, - - - 7, - - - 1 - - . 7, 1 - - - - - -'],
      ['Trance lead', '8 . 7 . 8 . 5 . 6 . 5 . 3 . 5 .'],
      ['R&B run', '8 7 6 5 6 - 5 . 3 - 2 . 1 - - -'],
      ['Bell motif', '5 . 3 . 5 . 6 . 5 . 3 . 1 . . .'],
      ['Ambient long tones', '1 - - - - - - - 5 - - - - - - - 4 - - - - - - - 3 - - - - - - -'],
      ['Afrobeat lead', '5 . 6 5 3 . 5 . 6 . 8 . 6 5 3 .'],
      ['Sad piano', '3 - 5 - 6 - - - 5 - 3 - 2 - - - 1 - 2 - 3 - - - 2 - - - - - - -'],
      ['Hyperpop squeak', '8 8 9 8 . 5 . 8 10 9 8 . 6 . 5 .'],
    ]
  };
  const BASE = {Bass: 2, Riffs: 3, Melodies: 4, Stabs: 0};      // octave the phrase sits in (Stabs use the chord octave)
  const QT = ['maj', 'min', 'sus', 'dim'], EX = ['6', '7', 'M7', '9'];

  /* ---------- tokens ---------- */
  function parse(str) {
    return str.trim().split(/\s+/).map(t => {
      if (t === '.') return null;
      if (t === '-') return {tie: true};
      const m = /^([b#]?)(\d+)([',]*)(!?)((?:[:+][A-Za-z0-9]+)*)$/.exec(t); if (!m) return null;
      const o = {deg: +m[2], acc: m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0, oct: (m[3].match(/'/g) || []).length - (m[3].match(/,/g) || []).length, acc2: !!m[4]};
      for (const x of (m[5].match(/[:+][A-Za-z0-9]+/g) || [])) { if (x[0] === ':') o.type = x.slice(1); else (o.ext = o.ext || []).push(x.slice(1)) }
      return o;
    });
  }
  const tok = s => !s ? '.' : s.tie ? '-' : (s.acc < 0 ? 'b' : s.acc > 0 ? '#' : '') + s.deg + (s.oct > 0 ? "'".repeat(s.oct) : ','.repeat(-s.oct)) + (s.acc2 ? '!' : '') + (s.type ? ':' + s.type : '') + (s.ext || []).map(e => '+' + e).join('');
  const unparse = a => a.map(tok).join(' ');

  /** scale degree → semitones above the key (degrees past the scale wrap up an octave) */
  function semis(deg, acc) {
    // plain degrees follow the scale; b / # are fixed colours (b3, b7 = the blues notes) in any scale
    const sc = acc ? App.Chord.SCALES.Major : App.Chord.SCALES[App.Chord.settings.scale] || App.Chord.SCALES.Major, d = deg - 1, n = sc.length;
    return sc[((d % n) + n) % n] + 12 * Math.floor(d / n) + acc;
  }
  const midiOf = (t, cat, octShift) => clamp(12 * (BASE[cat] + 1 + octShift + t.oct) + App.Chord.settings.key + semis(t.deg, t.acc), 0, 127);

  /* ---------- generator (🎲) ---------- */
  const R = () => Math.random(), pick = a => a[Math.floor(R() * a.length)];
  const POOL = {Bass: [1, 1, 1, 1, 5, 5, 8, 4, 6, 3], Riffs: [1, 3, 5, 8, 2, 4, 6, 5, 3, 1], Melodies: [1, 2, 3, 5, 6, 8, 3, 5, 4, 7, 9], Stabs: [1, 1, 4, 5, 6, 2, 3]};
  function nextDeg(cat, prev) {
    if (cat === 'Bass' || cat === 'Stabs' || prev == null || R() < 0.3) return pick(POOL[cat]);
    return clamp(prev + pick([-2, -1, -1, 1, 1, 2, 0, 3, -3]), 1, cat === 'Melodies' ? 10 : 9);    // melodies walk by steps
  }
  function rhythm(cat, len) {
    const dens = {Bass: 0.42, Riffs: 0.55, Melodies: 0.38, Stabs: 0.2}[cat], on = [];
    for (let i = 0; i < len; i++) {
      const w = i % 4 === 0 ? 1.5 : i % 2 === 0 ? 1 : 0.7;
      on.push(R() < dens * w * (cat === 'Stabs' && i % 4 === 2 ? 1.8 : 1));
    }
    if (!on.some(Boolean)) on[0] = true;
    if (cat === 'Bass') on[0] = true;
    return on;
  }
  function generate(cat, len = 16) {
    const on = rhythm(cat, len), out = []; let prev = null;
    for (let i = 0; i < len; i++) {
      if (!on[i]) { out.push(prev && (cat === 'Melodies' || cat === 'Stabs') && R() < 0.55 ? {tie: true} : null); continue }
      const d = nextDeg(cat, prev?.deg), t = {deg: d, acc: 0, oct: cat === 'Bass' && R() < 0.12 ? -1 : 0, acc2: i % 4 === 0 && R() < 0.4};
      if (cat === 'Stabs' && R() < 0.4) t.ext = [pick(['7', '9', 'M7'])];
      out.push(t); prev = t;
    }
    // repeat the first half for a hook-like shape now and then
    if (len >= 16 && R() < 0.5) { const half = len / 2; for (let i = half; i < len; i++) if (R() < 0.75) out[i] = out[i - half] && {...out[i - half]} }
    return out;
  }
  /** new notes, same rhythm */
  function reNotes(arr, cat) { let prev = null; return arr.map(t => { if (!t || t.tie) return t; const n = {...t, deg: nextDeg(cat, prev?.deg), acc: 0}; prev = n; return n }) }
  /** same notes in order, new rhythm */
  function reRhythm(arr, cat) {
    const notes = arr.filter(t => t && !t.tie), on = rhythm(cat, arr.length), slots = on.map((x, i) => x ? i : -1).filter(i => i >= 0);
    while (slots.length < notes.length) { const free = arr.map((_, i) => i).filter(i => !slots.includes(i)); if (!free.length) break; slots.push(pick(free)) }
    slots.sort((a, b) => a - b);
    const out = arr.map(() => null); notes.forEach((n, k) => { if (k < slots.length) out[slots[k]] = n });
    for (let i = 1; i < out.length; i++) if (!out[i] && out[i - 1] && (cat === 'Melodies' || cat === 'Stabs') && R() < 0.4) out[i] = {tie: true};
    return out;
  }

  /* ---------- putting a phrase into the pattern ---------- */
  const PADNUM = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const padOff = n => App.Pads.LAY.find(x => x[0] === PADNUM[n - 1])[1];
  function insert(arr, cat, o) {
    const p = App.Seq.pattern(), L = p.len;
    const len = arr.length, at = i => arr[i % len];
    if (o.target === 'pads') {
      const g = o.group;
      if (o.replace) for (const n of PADNUM.keys()) delete p.tracks[g + ':' + padOff(n + 1)];
      for (let i = 0; i < L; i++) {
        const t = at(i); if (!t || t.tie) continue;
        let l = 1; while (l < 16 && at(i + l)?.tie) l++;
        const pad = t.deg >= 1 && t.deg <= 9 ? t.deg : ((t.deg - 1) % 7 + 7) % 7 + 1, k = g + ':' + padOff(pad);   // degree n → pad n (past 9: folded)
        (p.tracks[k] = p.tracks[k] || {})[i] = {v: t.acc2 ? 120 : 100, c: 100, l};
      }
    } else if (cat === 'Stabs') {
      if (o.replace) p.chords = {};
      for (let i = 0; i < L; i++) {
        const t = at(i); if (!t || t.tie) continue;
        let l = 1; while (l < 32 && at(i + l)?.tie) l++;
        const quals = []; if (t.type && QT.includes(t.type)) quals.push(t.type); for (const e of t.ext || []) if (EX.includes(e)) quals.push(e);
        p.chords[i] = {root: (App.Chord.settings.key + semis(t.deg, t.acc)) % 12, quals, oct: clamp(App.Chord.settings.oct + o.oct + t.oct, 1, 7), vel: t.acc2 ? 118 : 100, l};
      }
    } else {
      if (o.replace) p.mel = {};
      p.mel = p.mel || {};
      for (let i = 0; i < L; i++) {
        const t = at(i); if (!t || t.tie) continue;
        let l = 1; while (l < 32 && at(i + l)?.tie) l++;
        p.mel[i] = {n: midiOf(t, cat, o.oct), v: clamp((t.acc2 ? 118 : 96) + Math.round((R() - 0.5) * 8), 1, 127), l};
      }
    }
    App.Seq.save(); App.Seq.redraw();
  }

  /** a phrase as clocked events from step 0: {len, ev: {step: [{n,v,l} | {c: chord step} | {pad: 1-9, v, l}]}} (used by SEQ cues) */
  function render(arr, cat, o) {
    const ev = {};
    arr.forEach((t, i) => {
      if (!t || t.tie) return;
      let l = 1; while (l < 64 && arr[i + l]?.tie) l++;
      let e;
      if (o.target === 'pads') e = {pad: t.deg >= 1 && t.deg <= 9 ? t.deg : ((t.deg - 1) % 7 + 7) % 7 + 1, v: t.acc2 ? 120 : 100, l};
      else if (cat === 'Stabs') {
        const quals = []; if (t.type && QT.includes(t.type)) quals.push(t.type); for (const x of t.ext || []) if (EX.includes(x)) quals.push(x);
        e = {c: {root: (App.Chord.settings.key + semis(t.deg, t.acc)) % 12, quals, oct: clamp(App.Chord.settings.oct + (o.oct || 0) + t.oct, 1, 7), vel: t.acc2 ? 118 : 100, l}};
      } else e = {n: midiOf(t, cat, o.oct || 0), v: t.acc2 ? 118 : 96, l};
      (ev[i] = ev[i] || []).push(e);
    });
    return {len: arr.length, ev};
  }

  /* ---------- hear a phrase ---------- */
  let hearT = [];
  function hear(arr, cat, o) {
    hearT.forEach(clearTimeout); hearT = [];
    App.NowPlaying?.set('phrase', '🎵 preview', () => stopHear());
    hearT.push(setTimeout(() => App.NowPlaying?.clear('phrase'), arr.length * 60000 / App.Clock.bpm / 4 + 200));
    const stepMs = 60000 / App.Clock.bpm / 4;
    arr.forEach((t, i) => {
      if (!t || t.tie) return;
      let l = 1; while (arr[i + l]?.tie) l++;
      hearT.push(setTimeout(() => {
        const snd = App.Seq?.snd?.();
        if (cat === 'Stabs') App.Chord.play({root: (App.Chord.settings.key + semis(t.deg, t.acc)) % 12, quals: [...(t.type ? [t.type] : []), ...(t.ext || [])].filter(q => QT.includes(q) || EX.includes(q)), oct: clamp(App.Chord.settings.oct + o.oct + t.oct, 1, 7), vel: 100}, 0, l * stepMs * 0.9, {notes: null}, snd);
        else App.Chord.note(midiOf(t, cat, o.oct), t.acc2 ? 118 : 96, 0, l * stepMs * 0.9, snd);
      }, i * stepMs));
    });
  }

  /* ---------- the sheet ---------- */
  const O = Object.assign({cat: 'Bass', oct: 0, target: 'free', group: 0, replace: true}, store.get('steplib', {}));
  const saveO = () => store.set('steplib', {cat: O.cat, oct: O.oct, target: O.target, group: O.group, replace: O.replace});
  let cur = null, curName = '';                     // selected phrase (token array) and its name
  /* ---------- try it on the steps: the phrase goes into the pattern and loops; ✓ Keep or ✕ Cancel (back exactly as it was) ---------- */
  let tryBase = null, tryPat = -1, startedPlay = false;
  const putBack = () => { const p = App.Seq.patternAt(tryPat), b = JSON.parse(tryBase); for (const k of Object.keys(p)) delete p[k]; Object.assign(p, b) };
  function tryIt() {
    if (!cur) return;
    if (tryBase == null || tryPat !== App.Seq.cur) { tryPat = App.Seq.cur; tryBase = JSON.stringify(App.Seq.pattern()) }
    else putBack();
    stopHear(); insert(cur, O.cat, O);
    App.closeSheet();
    App.Seq.showTrack(O.target === 'pads' ? O.group : O.cat === 'Stabs' ? 5 : 6, O.target === 'pads' ? padOff(1) : null);
    if (!App.Seq.playing) { App.Seq.play(); startedPlay = App.Seq.playing }
    tryBar();
  }
  function endTry(keep) {
    if (tryBase == null) return;
    if (!keep) { putBack(); App.Seq.save(); App.Seq.redraw(); if (startedPlay && App.Seq.playing) App.Seq.stop() }
    App.toast(keep ? '✓ ' + curName + ' kept' : '✕ Back to how it was', 1200);
    tryBase = null; tryPat = -1; startedPlay = false; tryBar();
  }
  function tryBar() {
    let bar = $('libTry');
    if (!bar) { bar = h('div', {id: 'libTry', class: 'trybar'}); const st = $('sTracks'); st.parentNode.insertBefore(bar, st) }
    if (tryBase == null) { bar.hidden = true; bar.style.display = 'none'; return }
    bar.hidden = false; bar.style.display = '';
    bar.replaceChildren(h('span', {class: 'lbl'}, 'Trying: ' + curName),
      h('button', {class: 'on', onclick: () => endTry(true)}, '✓ Keep'),
      h('button', {onclick: () => endTry(false)}, '✕ Cancel'),
      h('button', {'aria-label': 'New notes', onclick: () => { cur = reNotes(cur, O.cat); curName = curName.replace(/ ·.*$/, '') + ' · new notes'; tryIt() }}, '🎲'),
      h('button', {'aria-label': 'Back to the library', onclick: open}, '📚'));
  }
  function open() {
    App.sheet(b => {
      const seg = (opts, val, set) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': String(val() === v), onclick: e => { set(v); saveO(); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', 'false'); e.currentTarget.setAttribute('aria-pressed', 'true'); after() }}, t)));
      const list = h('div', {class: 'liblist'}), sel = h('div', {class: 'lbl libsel'}), padRow = h('div', {});
      const after = () => { drawList(); padRow.hidden = O.target !== 'pads' };
      function drawList() {
        list.replaceChildren(...LIB[O.cat].map(([name, str]) => h('button', {class: curName === name ? 'on' : '', onclick: () => { cur = parse(str); curName = name; tryIt() }}, name)));
        showSel();
      }
      function showSel() { sel.textContent = cur ? '♪ ' + curName + ' · ' + cur.length + ' steps · key ' + App.Chord.NN[App.Chord.settings.key] + ' ' + App.Chord.settings.scale : 'Tap a phrase: it goes on the steps and loops, then ✓ Keep or ✕ Cancel.' }
      b.append(h('h3', {}, '📚 Step library'),
        seg([['Bass', 'Bass'], ['Stabs', 'Stabs'], ['Riffs', 'Riffs'], ['Melodies', 'Melody']], () => O.cat, v => { O.cat = v; cur = null; curName = '' }),
        list, sel,
        h('div', {class: 'row'},
          h('button', {onclick: () => { cur = generate(O.cat, O.cat === 'Bass' || O.cat === 'Riffs' ? 16 : pick([16, 32])); curName = '🎲 New ' + O.cat.toLowerCase(); tryIt() }}, '🎲 New'),
          h('button', {onclick: () => { if (!cur) return App.toast('Pick or roll a phrase first'); cur = reNotes(cur, O.cat); curName = curName.replace(/ ·.*$/, '') + ' · new notes'; tryIt() }}, '🎲 Notes'),
          h('button', {onclick: () => { if (!cur) return App.toast('Pick or roll a phrase first'); cur = reRhythm(cur, O.cat); curName = curName.replace(/ ·.*$/, '') + ' · new rhythm'; tryIt() }}, '🎲 Rhythm'),
          h('button', {'aria-label': 'Hear it once', onclick: () => cur && hear(cur, O.cat, O)}, '▶')),
        soundRow(),
        h('div', {class: 'lbl'}, 'Octave'), seg([[-2, '−2'], [-1, '−1'], [0, '0'], [1, '+1'], [2, '+2']], () => O.oct, v => { O.oct = v }),
        h('div', {class: 'lbl'}, 'Where it goes'),
        seg([['free', 'Free (any note)'], ['pads', '9 pads (chops)']], () => O.target, v => { O.target = v }),
        padRow,
        seg([[true, 'Replace'], [false, 'Add']], () => O.replace, v => { O.replace = v }),
        h('button', {class: 'loopbig', onclick: () => {
          if (!cur) return App.toast('Pick or roll a phrase first');
          if (tryBase != null) { App.closeSheet(); return endTry(true) }
          insert(cur, O.cat, O); App.closeSheet();
          App.Seq.showTrack(O.target === 'pads' ? O.group : O.cat === 'Stabs' ? 5 : 6, O.target === 'pads' ? padOff(1) : null);
          App.toast('♪ ' + curName + (O.target === 'pads' ? ' → pads 1-9, group ' + 'ABCD'[O.group] : O.cat === 'Stabs' ? ' → Chd track' : ' → Mel track'), 1800);
        }}, '⬇ Put it in this pattern'),
        h('p', {class: 'lbl'}, 'Free: notes go on the Mel track (any pitch, any octave, played on the chord channel/sound), stabs on the Chd track. 9 pads: degree 1-7 → pads 1-7 (8 and 9 for the octave), for chopped clips. Everything follows the key and scale in Chords → ⚙.'));
      padRow.append(h('div', {class: 'lbl'}, 'Pad group'), seg([[0, 'A'], [1, 'B'], [2, 'C'], [3, 'D']], () => O.group, v => { O.group = v }));
      padRow.hidden = O.target !== 'pads';
      drawList();
    });
  }
  /** re-roll what's already on the Mel / Chd track in this pattern */
  function rerollTrack(which, cat) {
    const p = App.Seq.pattern();
    if (which === 'mel') {
      const steps = Object.keys(p.mel || {}).map(Number).sort((a, b) => a - b); if (!steps.length) return App.toast('The Mel track is empty: use 📚 first');
      const lo = Math.min(...steps.map(i => p.mel[i].n)); let prev = null;
      for (const i of steps) { const d = nextDeg('Melodies', prev); prev = d; p.mel[i].n = clamp(12 * Math.floor(lo / 12) + App.Chord.settings.key + semis(d, 0), 0, 127) }
    }
    App.Seq.save(); App.Seq.redraw();
  }
  /** EP / Synth / Both for the sequencer's notes (Mel + Chd), plus the synth patch: used by the library, Gen */
  function soundRow() {
    const Sy = App.Synth, CI = App.ChopInst; if (!Sy) return '';
    const v = CI?.seq ? 'chops' : !Sy.seqSynth ? 'ep' : Sy.seqEP ? 'both' : 'synth';
    const extra = h('div', {});
    const fill = k => { extra.replaceChildren(
      k === 'synth' || k === 'both' ? (() => { const pat = h('select', {'aria-label': 'Synth sound'}, ...Sy.names().filter(p => p.kind !== 'drum').map(p => h('option', {value: p.name, selected: Sy.patch?.name === p.name}, '🎹 ' + p.name))); pat.onchange = () => Sy.usePreset(pat.value); return pat })() : '',
      k === 'chops' && CI ? CI.picker() : '') };
    const seg = h('div', {class: 'seg'}, ...[['ep', 'K.O. II'], ['synth', '🎹 Synth'], ['both', 'KO+Synth'], ['chops', '🔪 Chops']].map(([k, t]) => h('button', {'aria-pressed': String(v === k), onclick: e => {
      if (CI) CI.seq = k === 'chops';
      Sy.seqSynth = k === 'synth' || k === 'both'; if (Sy.seqSynth) Sy.seqEP = k === 'both';
      for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)); fill(k) }}, t)));
    fill(v);
    return h('div', {}, h('div', {class: 'lbl'}, 'Notes play on (Mel + Chd tracks, previews)'), seg, extra);
  }
  const stopHear = () => { hearT.forEach(clearTimeout); hearT = []; App.NowPlaying?.clear('phrase'); App.allOff?.() };
  App.StepLib = {soundRow, open, LIB, parse, unparse, generate, reNotes, reRhythm, insert, rerollTrack, hear, stopHear, render, padOff};
})();
