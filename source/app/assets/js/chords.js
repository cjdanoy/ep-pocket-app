/* WASDaug Pocket: hold chord-quality buttons, tap a root key, get a voice-led chord.
   Same idea as the WASDaug plugin: the keys are one octave of roots, the buttons are the numpad. */
(() => {
  const {$, h, store, clamp, on, emit, Clock} = App;
  const NN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const SCALES = {
    Major: [0, 2, 4, 5, 7, 9, 11], Minor: [0, 2, 3, 5, 7, 8, 10], Dorian: [0, 2, 3, 5, 7, 9, 10],
    Mixolydian: [0, 2, 4, 5, 7, 9, 10], 'Harmonic minor': [0, 2, 3, 5, 7, 8, 11], Phrygian: [0, 1, 3, 5, 7, 8, 10],
    Lydian: [0, 2, 4, 6, 7, 9, 11], 'Major pent.': [0, 2, 4, 7, 9], 'Minor pent.': [0, 3, 5, 7, 10]
  };
  // the numpad: top row picks the chord type, bottom row stacks extensions (like WASDaug 7 8 9 / and 4 5 6 *)
  const QUALS = [['dim', 'Dim'], ['min', 'Min'], ['maj', 'Maj'], ['sus', 'Sus'], ['6', '6'], ['7', '7'], ['M7', 'M7'], ['9', '9']];
  const TYPE = {maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], sus: [0, 5, 7]};
  const EXT = {6: 9, 7: 10, M7: 11, 9: 14};

  const S = Object.assign({
    key: 0, scale: 'Major', diatonic: true, assist: true, lock: false, oct: 4, inv: 0, spread: 0, bass: false, lead: true,
    strum: 0, trigger: 'auto', qmode: 'hold', hold: false, vel: 100, ch: 0, notesOnly: false,
    arp: false, arpRate: 6, arpPat: 'up', arpOct: 1, arpGate: 0.6, arpSwing: 0, arpTilt: 'off', arpTiltAxis: 'fb', arpTiltAmt: 0.6, holdSame: 'replay', arpFollow: true, wheel: 'inv',
    mLR: 'off', mFB: 'off', mCompass: 'off', shake: 'off', mTwist: 'off', excl: true, sound: 'ep', keys: 'tiles'
  }, store.get('chords', {}));
  const save = () => store.set('chords', S);
  if (!SCALES[S.scale]) S.scale = 'Major';
  if (!['tiles', 'ring', 'piano'].includes(S.keys)) S.keys = 'tiles';

  /* ---------- engine ---------- */
  const inScale = (pc, key, sc) => SCALES[sc].includes(((pc - key) % 12 + 12) % 12);
  function snap(n, key, sc) {
    if (inScale(n, key, sc)) return n;
    return inScale(n - 1, key, sc) ? n - 1 : inScale(n + 1, key, sc) ? n + 1 : n;
  }
  /** Intervals for a root given the armed qualities. Pure. */
  function intervals(root, quals, o) {
    const sc = SCALES[o.scale] || SCALES.Major, rel = ((root - o.key) % 12 + 12) % 12;
    const types = quals.filter(q => TYPE[q]), exts = quals.filter(q => EXT[q] != null);
    const deg = sc.length === 7 ? sc.indexOf(rel) : -1;
    const dia = o.diatonic && deg >= 0 && !types.length;
    const up = k => { const i = deg + k; return sc[i % 7] + 12 * Math.floor(i / 7) - rel };
    let iv = new Set();
    if (dia) [0, up(2), up(4)].forEach(x => iv.add(x));
    else (types.length ? types : ['maj']).forEach(t => TYPE[t].forEach(x => iv.add(x)));
    for (const e of exts) iv.add(dia && e !== 'M7' ? up({6: 5, 7: 6, 9: 8}[e]) : EXT[e]);
    return [...iv].sort((a, b) => a - b);
  }
  function chordName(root, iv) {
    const has = x => iv.includes(x);
    let q = has(4) && has(3) ? '(♭3)' : has(3) && has(6) && !has(7) ? 'dim' : has(3) ? 'm' : has(5) && !has(4) ? 'sus4' : has(8) && !has(7) && has(4) ? 'aug' : '';
    let e = '';
    const sev = has(10) ? '7' : has(11) ? 'maj7' : has(9) && q === 'dim' ? '7' : '';
    if (q === 'dim' && has(10)) { q = 'm'; e = '7♭5' }
    else if (has(14) && sev) e = sev.replace('7', '9');
    else { e = sev; if (has(9) && q !== 'dim') e = (e ? e + '(13)' : '6'); if (has(14)) e += 'add9'; if (has(13)) e += '♭9' }
    if (q === 'm' && e === 'maj7') return NN[root % 12] + 'm(maj7)';
    return NN[root % 12] + q + e;
  }
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  /** Build a voicing. prev = last chord's notes (for voice leading). Pure. */
  function build(root, quals, o, prev, extra = {}) {
    const rootMidi = (o.oct + 1) * 12 + root;
    let iv = intervals(root, quals, o);
    if (o.notesOnly) iv = [0];
    let base = iv.map(x => rootMidi + x);
    if (o.lock) base = [...new Set(base.map(n => snap(n, o.key, o.scale)))].sort((a, b) => a - b);
    let v = base;
    if (o.lead && prev && prev.length && base.length > 1) {
      let best = null, bc = 1e9;
      for (let r = 0; r < base.length; r++) for (const sh of [-12, 0, 12]) {
        const c = base.map((n, i) => n + (i < r ? 12 : 0) + sh).sort((a, b) => a - b);
        if (c[0] < rootMidi - 8 || c[0] > rootMidi + 10) continue;
        const cost = c.reduce((s, n) => s + Math.min(...prev.map(p => Math.abs(n - p))), 0) + 0.5 * Math.abs(mean(c) - mean(prev));
        if (cost < bc) { bc = cost; best = c }
      }
      if (best) v = best;
    }
    const inv = (o.inv || 0) + (extra.inv || 0);
    v = v.slice();
    for (let i = 0; i < Math.abs(inv) && v.length > 1; i++) {
      if (inv > 0) v.push(v.shift() + 12); else v.unshift(v.pop() - 12);
    }
    const spread = clamp((o.spread || 0) + (extra.spread || 0), 0, 2);
    if (spread === 1 && v.length >= 3) { const i = v.length - 2; v[i] -= 12 }
    if (spread === 2 && v.length >= 3) v = v.map((n, i) => i % 2 ? n + 12 : n);
    if (o.bass && !o.notesOnly) v.push(Math.min(...v) - 12 - (((Math.min(...v) - rootMidi) % 12 + 12) % 12));
    v = [...new Set(v.filter(n => n >= 0 && n <= 127))].sort((a, b) => a - b);
    return {notes: v, name: o.notesOnly ? NN[root % 12] + Math.floor(rootMidi / 12 - 1) : chordName(root, iv), iv};
  }

  /* ---------- live state ---------- */
  const armed = new Set();          // quality buttons held or toggled
  const motionQ = new Set();        // qualities added by tilting
  const motionX = {inv: 0, spread: 0, vel: 0};
  let transpose = 0;                // compass
  const rootsDown = [];             // pointer-held roots, newest last
  let sounding = [];                // notes currently on
  let cur = null;                   // {root, quals}
  let prev = null, strumDir = 1;
  // One quality per row: Dim/Min/Maj/Sus are one row, 6/7/M7/9 the other.
  const ROWS = [['dim', 'min', 'maj', 'sus'], ['6', '7', 'M7', '9']];
  const wheelQ = {tri: null, ext: null};          // picked with the scroll wheel
  const twistQ = {ext: null};                      // picked by twisting the R1
  let armOrder = [];                               // most recent last
  function qualsNow() {
    if (!S.excl) return [...new Set([...armed, ...motionQ, wheelQ.tri, wheelQ.ext, twistQ.ext].filter(Boolean))];
    const out = [];
    ROWS.forEach((row, ri) => {
      const pressed = armOrder.filter(q => armed.has(q) && row.includes(q));
      const pick = pressed.length ? pressed[pressed.length - 1]
        : [...motionQ].reverse().find(q => row.includes(q)) || (ri === 1 ? twistQ.ext : null) || (ri === 0 ? wheelQ.tri : wheelQ.ext);
      if (pick) out.push(pick);
    });
    return out;
  }
  const toEP = () => S.sound === 'ep' || S.sound === 'both' || S.sound === 'ep+chops', toSyn = () => S.sound === 'synth' || S.sound === 'both', toChop = () => S.sound === 'chops' || S.sound === 'ep+chops';
  const out = {
    on(id, n, vel, delay) { if (toEP()) App.noteOn(id, n, vel, S.ch, delay); if (toSyn()) App.Synth?.noteOn(id, n, vel, delay); if (toChop()) App.ChopInst?.hit(n, vel, delay, 0) },
    off(id) { App.noteOff(id); App.Synth?.noteOff(id) },
    hit(n, vel, delay, len) { if (toEP()) App.hit(n, vel, S.ch, delay, len); if (toSyn()) App.Synth?.hit(n, vel, delay, len); if (toChop()) App.ChopInst?.hit(n, vel, delay, len) }
  };
  function drawChopPick() { const b = $('cChopPick'); if (b) b.replaceChildren(toChop() && App.ChopInst ? App.ChopInst.picker() : '') }
  const opts = () => Object.assign({}, S, {key: (S.key + transpose + 12) % 12});
  /** like out.hit, but a caller (the sequencer) may pick the sound: 'ep', 'synth' or 'both' */
  const hitVia = (snd, n, vel, delay, len) => {
    if (App.cap) { App.cap.push({n, v: vel, at: delay, len}); return }
    const s = snd || S.sound;
    if (s === 'ep' || s === 'both' || s === 'ep+chops') App.hit(n, vel, S.ch, delay, len);
    if (s === 'synth' || s === 'both') App.Synth?.hit(n, vel, delay, len);
    if (s === 'chops' || s === 'ep+chops') App.ChopInst?.hit(n, vel, delay, len);           // 🔪 a folder of chops played from the notes
  };

  function release() {
    sounding.forEach((n, i) => out.off('c' + i));
    sounding = [];
    stopArp();
  }
  function trigger(root, fromRetrigger) {
    lastRoot = root;
    const q = qualsNow();
    const r = (root + transpose + 12) % 12;
    const c = build(r, q, opts(), prev, motionX);
    release();
    cur = {root, quals: q, name: c.name || c.label || ""};
    prev = c.notes;
    show(c);
    const vel = clamp(S.vel + motionX.vel, 1, 127);
    if (S.arp) { startArp(c.notes, vel); }
    else {
      const ord = strumDir > 0 ? c.notes : c.notes.slice().reverse();
      ord.forEach((n, i) => out.on('c' + i, n, vel, S.strum * i));
      sounding = ord;
      if (S.strum) strumDir = -strumDir;
    }
    if (!fromRetrigger) emit('rec', {kind: 'chord', root: r, quals: q, oct: S.oct, vel});
    markKeys();
    return c;
  }
  function idle() { $('cName').textContent = '—'; $('cNotes').textContent = NN[opts().key] + ' ' + S.scale; const mid = $('ringMid'); if (mid) mid.textContent = '' }
  function stopAll() { release(); cur = null; idle(); markKeys() }
  addEventListener('blur', () => { if (!S.hold) { rootsDown.length = 0; ptr.clear?.(); stopAll() } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !S.hold) { rootsDown.length = 0; stopAll() } });
  function retrigger() { if (cur && (sounding.length || arpNotes)) trigger(cur.root, true) }
  /* a key press: hold + same key = replay (or stop, if set to toggle); hold + arp while stopped = pick the chord, it starts with play */
  const running = () => !!(Clock.run || App.Seq?.playing || App.DAW?.playing);
  let pending = null;
  function pressKey(r) {
    if (S.hold && S.holdSame === 'toggle' && cur && cur.root === r && (sounding.length || arpNotes)) { stopAll(); return }
    if (S.hold && S.arp && S.arpFollow && !running()) { if (toSyn() || toChop()) App.ac(); pending = r; lastRoot = r; release(); cur = null; const c = build((r + transpose + 12) % 12, qualsNow(), opts(), prev, motionX); show(c); markKeys(); App.toast('▶ ' + (c.name || '') + ' starts with play', 900); return }
    pending = null; trigger(r);
  }
  const startPending = () => { if (pending != null && S.hold && S.arp && S.arpFollow) { const r = pending; pending = null; trigger(r, true) } };
  const stopToPending = () => { if (S.hold && S.arp && S.arpFollow && cur && arpNotes && !running()) { pending = cur.root; release(); markKeys() } };
  on('transport', e => setTimeout(() => e?.on ? startPending() : stopToPending(), 0));
  // Right away, before the first tick: a moment later and beat 1 is already gone.
  on('extstart', startPending); on('clkstart', startPending); on('extstop', () => setTimeout(stopToPending, 0));

  /* ---------- arp ----------
     Locked to the clock's grid: step = tick / rate, so the pattern lines up with the bar the EP (or Link) is playing.
     Pattern steps (Cthulhu-style): a number = a chord tone (0 = lowest; past the top wraps up an octave),
     ^ / v = octave up / down, ! = accent, c = the whole chord, r = rest, - = hold the previous step longer. */
  const ARPS = {
    up: ['Up', null], down: ['Down', null], updown: ['Up-down', null], random: ['Random', null],
    alberti: ['Alberti', '0 2 1 2'], thirds: ['Broken thirds', '0 2 1 3 2 4 3 1'], pedal: ['Pedal root', '0 2 0 3 0 1 0 2'],
    ladder: ['Ladder', '0 1 2 3 1 2 3 4'], cascade: ['Cascade', '3 2 1 0 2 1 0 r'], chime: ['Chime', '4 3 4 2 4 1 4 0'],
    octbounce: ['Octave bounce', '0 0^ 1 1^ 2 2^ 1 1^'], synthwave: ['Synthwave', '0 0^ 2 0^ 1 0^ 2 0^'], pick: ['Guitar pick', '0 2 1 2 3 2 1 2'],
    arcade: ['Arcade', '0 1 2 3^ 2 1'], echo: ['Echo climb', '0 1 0 2 1 3 2 4'], skip: ['Euro skip', '0 r 2 1 r 3 2 r'],
    bounce332: ['3·3·2 bounce', '0! - - 2 - - 1 -'], tresillo: ['Tresillo stabs', 'c! r r c r r c r'], pulse: ['Pulse stabs', 'c - r c r c - r'],
    gate: ['Trance gate', 'c! c r c c r c c r c r c c! r c r'], dub: ['Dub offbeat', 'r r c r r r c r'], piano: ['Piano ballad', '0v 2 1^ 2 0v 2 1^ 2'],
    rise: ['Riser', '0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15'], hooky: ['Hook', '2! 1 0 1 2 2 2 r 1 1 1 r 2 4 4 r'], waltz: ['Waltz', '0v! 2 2']
  };
  const parse = str => str.split(/\s+/).filter(Boolean).map(tk => ({
    rest: tk === 'r', tie: tk === '-', chord: tk[0] === 'c', i: parseInt(tk, 10) || 0,
    oct: (tk.match(/\^/g) || []).length - (tk.match(/v/g) || []).length, acc: tk.includes('!')
  }));
  let arpNotes = null, arpBase = null, arpVel = 100, arpUser = '';
  /* tilt → arp: live offsets on top of the arp settings (never saved), limited by "how far" */
  const AT = {rate: 0, gate: 0, swing: 0, oct: 0, vel: 0, pat: null};
  const ARATES = [24, 12, 8, 6, 4, 3], ARN = {24: '1/4', 12: '1/8', 8: '1/8T', 6: '1/16', 4: '1/16T', 3: '1/32'};
  const effRate = () => { if (!AT.rate) return S.arpRate; const i = ARATES.indexOf(+S.arpRate); return ARATES[clamp((i < 0 ? 3 : i) + AT.rate, 0, ARATES.length - 1)] };
  const effPat = () => AT.pat || S.arpPat;
  function startArp(notes, vel) {
    const n = [];
    for (let o = 0; o < S.arpOct; o++) for (const x of notes) n.push(x + 12 * o);
    arpNotes = n.filter(x => x <= 127); arpBase = notes.slice(); arpVel = vel;
    Clock.wantTicks('arp', true);                              // ticks only: holding a chord never starts or stops the EP
  }
  function stopArp() { arpNotes = null; Clock.wantTicks('arp', false) }
  const patOf = () => { const p = ARPS[S.arpPat]; return p && p[1] ? parse(p[1]) : S.arpPat === 'user' && arpUser ? parse(arpUser) : null };
  on('clk', t => {
    const R = effRate();
    if (!arpNotes || t.n % R || t.late > 40) return;           // too late to land on its step: wait for the next one
    const step = Math.floor(t.n / R), len = t.ms * R;
    let L = arpNotes; if (AT.oct > 0) { L = L.slice(); for (let o = 1; o <= AT.oct; o++) for (const x of arpBase) { const y = x + 12 * (S.arpOct - 1 + o); if (y <= 127) L.push(y) } }
    const k = L.length, gate = clamp(S.arpGate + AT.gate, 0.05, 1), vv = clamp(arpVel + AT.vel, 1, 127);
    const swing = step % 2 ? clamp(S.arpSwing + AT.swing, 0, 0.6) * len * 0.5 : 0, at = t.delay + swing;
    const P = effPat(), pat = AT.pat ? (ARPS[P]?.[1] ? parse(ARPS[P][1]) : null) : patOf();
    if (!pat) {                                               // classic modes, also locked to the grid
      let i;
      if (P === 'down') i = k - 1 - (step % k);
      else if (P === 'random') i = Math.floor(Math.random() * k);
      else if (P === 'updown' && k > 1) { const p = step % (2 * k - 2); i = p < k ? p : 2 * k - 2 - p }
      else i = step % k;
      out.hit(L[i], vv, at, len * gate); return;
    }
    const pos = step % pat.length, s = pat[pos];
    if (s.rest || s.tie) return;
    let hold = 1; for (let j = 1; j < pat.length && pat[(pos + j) % pat.length].tie; j++) hold++;
    const vel = Math.min(127, s.acc ? vv + 25 : vv), dur = len * (hold - 1 + gate);
    if (s.chord) { for (const n of arpBase) out.hit(n, vel, at, dur); return }
    const note = L[((s.i % k) + k) % k] + 12 * (Math.floor(s.i / k) + s.oct);
    if (note >= 0 && note <= 127) out.hit(note, vel, at, dur);
    markStep(pos, pat.length);
  });
  function markStep(pos, n) { const el = $('arpSteps'); if (!el || el.offsetParent === null) return; [...el.children].forEach((b, i) => b.classList.toggle('now', i === pos)) }

  /* ---------- UI ---------- */
  const root = $('t-chords');
  root.append(
    h('div', {class: 'chwrap'},
      h('div', {},
        h('div', {class: 'cname'}, h('span', {class: 'big', id: 'cName'}, '—'), h('span', {class: 'dim', id: 'cNotes'}, 'Hold buttons, tap a key')),
        h('div', {class: 'quals', id: 'quals'}, QUALS.map(([k, l]) => h('button', {'data-q': k}, l))),
        h('div', {class: 'motion', id: 'cMotion'})),
      h('div', {},
        h('div', {class: 'piano', id: 'piano'}),
        h('div', {class: 'row tools'},
          h('button', {id: 'cOd', 'aria-label': 'Octave down'}, 'Oct−'),
          h('button', {id: 'cOu', 'aria-label': 'Octave up'}, 'Oct+'),
          h('button', {id: 'cKey'}, ''),
          h('button', {id: 'cHold'}, 'Hold'),
          h('button', {id: 'cArp'}, 'Arp'),
          h('button', {id: 'cGyro'}, 'Gyro'),
          h('button', {id: 'cLatch', class: S.qmode === 'toggle' ? 'on' : '', 'aria-label': 'Latch the quality buttons'}, 'Latch'),
          h('button', {id: 'cNext', class: S.trigger === 'wait' ? 'on' : '', 'aria-label': 'Quality changes wait for the next key'}, 'Q→key'),
          h('button', {id: 'cSet', 'aria-label': 'Chord settings'}, '⚙ Set'))))
  );
  // piano: 7 white + 5 black keys, one octave
  const WH = [0, 2, 4, 5, 7, 9, 11], BL = {1: 0, 3: 1, 6: 3, 8: 4, 10: 5};
  const piano = $('piano');
  // Key styles: 'tiles' (two rows of glowing squircles, one colour per note), 'ring' (circle of fifths), 'piano'.
  const FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const TILECOL = {0: 1, 2: 3, 4: 5, 5: 7, 7: 9, 9: 11, 11: 13, 1: 2, 3: 4, 6: 8, 8: 10, 10: 12};
  function layoutKeys() {
    piano.className = 'piano ' + S.keys;
    piano.replaceChildren();
    const key = (pc, cls, style) => h('div', {class: 'key ' + cls, 'data-r': pc, style: style + `;--h:${(pc * 210) % 360}`}, h('span', {}, NN[pc]));
    if (S.keys === 'piano') {
      WH.forEach((pc, i) => piano.append(key(pc, 'w', `left:${i * 100 / 7}%;width:${100 / 7}%`)));
      for (const pc in BL) piano.append(key(+pc, 'b', `left:${(BL[pc] + 0.68) * 100 / 7}%;width:${0.64 * 100 / 7}%`));
    } else if (S.keys === 'ring') {
      FIFTHS.forEach((pc, i) => {
        const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
        piano.append(key(pc, [1, 3, 6, 8, 10].includes(pc) ? 'b' : 'w', `left:${50 + 39 * Math.cos(a)}%;top:${50 + 39 * Math.sin(a)}%`));
      });
      piano.append(h('div', {class: 'ringmid', id: 'ringMid'}));
    } else {
      for (let pc = 0; pc < 12; pc++) {
        const sharp = [1, 3, 6, 8, 10].includes(pc), c = TILECOL[pc] * 1;
        piano.append(key(pc, sharp ? 'b' : 'w', `grid-row:${sharp ? 1 : 2};grid-column:${c} / span 2`));
      }
    }
  }
  layoutKeys();

  let lastRoot = null;                       // the key you played last keeps an outline
  /* does root + qualities stay inside the key's scale (as this app would actually voice it)? */
  function fits(pc, quals, o) { return intervals(pc, quals, o).every(x => inScale(pc + x, o.key, o.scale)) }
  function markKeys() {
    const o = opts(), heldQ = qualsNow();
    for (const k of piano.children) {
      const r = +k.dataset.r;
      k.classList.toggle('inkey', inScale(r + transpose, o.key, o.scale));
      k.classList.toggle('root', (r + transpose) % 12 === o.key);
      k.classList.toggle('down', !!cur && cur.root === r && (sounding.length > 0 || !!arpNotes));
      k.classList.toggle('last', lastRoot === r);
      // scale assist: with a quality held, keys whose chord would leave the scale go grey (still playable)
      k.classList.toggle('offs', S.assist !== false && heldQ.length > 0 && !fits((r + transpose + 12) % 12, heldQ, o));
    }
    const ref = cur ? cur.root : lastRoot, refPc = ref == null ? null : (ref + transpose + 12) % 12;
    for (const b of $('quals').children) {
      const live = qualsNow().includes(b.dataset.q);
      // scale assist: on the key you're on (or played last), qualities that leave the scale go grey
      b.classList.toggle('offs', S.assist !== false && refPc != null && !fits(refPc, [b.dataset.q], o));
      b.classList.toggle('arm', armed.has(b.dataset.q) && live);
      b.classList.toggle('mo', live && !armed.has(b.dataset.q));
    }
    $('cKey').textContent = NN[o.key] + ' ' + (S.scale.length > 6 ? S.scale.slice(0, 5) + '.' : S.scale) + (S.lock ? ' 🔒' : '');
    $('cHold').classList.toggle('on', S.hold);
    $('cArp').classList.toggle('on', S.arp);
    $('cGyro')?.classList.toggle('on', S.mFB === 'quality' || S.mLR === 'ext' || S.mTwist === 'ext');
    $('cOd').textContent = 'Oct ' + S.oct + ' −'; $('cOu').textContent = 'Oct ' + S.oct + ' +';
  }
  function show(c) {
    $('cName').textContent = c.name;
    const mid = $('ringMid'); if (mid) mid.textContent = c.name;
    $('cNotes').textContent = c.notes.map(n => NN[n % 12] + (Math.floor(n / 12) - 1)).join(' ');
    markKeys();
  }

  // root keys: multi-touch
  const ptr = new Map();
  piano.addEventListener('pointerdown', e => {
    const k = e.target.closest('.key'); if (!k) return;
    e.preventDefault(); try { piano.setPointerCapture(e.pointerId) } catch {}
    const r = +k.dataset.r;
    ptr.set(e.pointerId, r); rootsDown.push(r);
    pressKey(r);
  });
  on('up', id => {
    if (!ptr.has(id)) return;
    const r = ptr.get(id); ptr.delete(id);
    const i = rootsDown.lastIndexOf(r); if (i >= 0) rootsDown.splice(i, 1);
    if (S.hold) return;
    if (rootsDown.length) { if (cur && cur.root === r) trigger(rootsDown[rootsDown.length - 1], true) }
    else stopAll();
  });
  piano.addEventListener('contextmenu', e => e.preventDefault());

  // quality buttons: hold (or toggle) to arm
  const qptr = new Map();
  $('quals').addEventListener('pointerdown', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.preventDefault();
    const q = b.dataset.q;
    const row = ROWS.find(r => r.includes(q));
    if (S.qmode === 'toggle') {
      if (armed.has(q)) armed.delete(q);
      else { if (S.excl) row.forEach(x => armed.delete(x)); armed.add(q) }
    } else { try { $('quals').setPointerCapture(e.pointerId) } catch {} qptr.set(e.pointerId, q); armed.add(q) }
    armOrder = armOrder.filter(x => x !== q); armOrder.push(q);
    markKeys();
    if (S.trigger === 'auto') retrigger();
  });
  on('up', id => {
    if (!qptr.has(id)) return;
    armed.delete(qptr.get(id)); qptr.delete(id); markKeys();
    if (S.trigger === 'auto') retrigger();
  });
  $('quals').addEventListener('contextmenu', e => e.preventDefault());

  $('cOd').onclick = () => { S.oct = clamp(S.oct - 1, 0, 8); prev = null; save(); markKeys(); retrigger() };
  $('cOu').onclick = () => { S.oct = clamp(S.oct + 1, 0, 8); prev = null; save(); markKeys(); retrigger() };
  $('cHold').onclick = () => { S.hold = !S.hold; save(); if (!S.hold) { pending = null; if (!rootsDown.length) stopAll() } markKeys() };
  $('cArp').onclick = () => { S.arp = !S.arp; save(); retrigger(); markKeys() };
  $('cKey').onclick = () => settings('key');
  $('cSet').onclick = () => settings();

  /* ---------- scroll wheel ---------- */
  const WHEEL = {inv: 'Inversion', spread: 'Spread', vel: 'Velocity', oct: 'Octave', strum: 'Strum'};
  function cycle(list, cur, d) { const all = [null, ...list]; const i = all.indexOf(cur); return all[((i + d) % all.length + all.length) % all.length] }
  if (!WHEEL[S.wheel]) S.wheel = 'inv';             // quality/extension moved to the gyro
  App.wheels.chords = d => {
    if (false) {
      const k = S.wheel === 'quality' ? 'tri' : 'ext';
      wheelQ[k] = cycle(S.wheel === 'quality' ? ['maj', 'min', 'dim', 'sus'] : ['6', '7', 'M7', '9'], wheelQ[k], d);
      App.toast((S.wheel === 'quality' ? 'Quality: ' : 'Extension: ') + (wheelQ[k] ? QUALS.find(x => x[0] === wheelQ[k])[1] : (S.wheel === 'quality' ? 'key\'s own' : 'none')), 900);
      markKeys(); if (S.trigger === 'auto') retrigger(); return;
    }
    if (S.wheel === 'inv') S.inv = clamp(S.inv + d, -4, 4);
    else if (S.wheel === 'spread') S.spread = clamp(S.spread + d, 0, 2);
    else if (S.wheel === 'vel') S.vel = clamp(S.vel + d * 8, 1, 127);
    else if (S.wheel === 'oct') { S.oct = clamp(S.oct + d, 0, 8); prev = null }
    else if (S.wheel === 'strum') S.strum = clamp(S.strum + d * 10, 0, 150);
    save();
    const v = {inv: S.inv, spread: ['close', 'drop-2', 'wide'][S.spread], vel: S.vel, oct: S.oct, strum: S.strum + ' ms'}[S.wheel];
    App.toast(WHEEL[S.wheel] + ': ' + v, 900);
    if (S.wheel !== 'strum' && S.wheel !== 'vel') retrigger();
    markKeys();
  };

  /* ---------- motion: tilt, compass, shake ---------- */
  let rest = store.get('chords.rest', null), lastO = null, lastSig = '';
  // The next reading becomes "level" (lastO can be minutes old if the gyro was off, and a stored rest is from another session).
  function calibrate() { rest = null; lastSig = ''; motion.shown = ''; App.toast(oriSrc ? 'Level set. Tilt away from here.' : 'Hold it level: the first tilt reading sets level', 1500) }
  function motion(o) {
    lastO = o;
    if (!rest) { rest = {...o}; store.set('chords.rest', rest) }
    const dg = o.g - rest.g, db = o.b - rest.b;
    motionQ.clear(); motionX.inv = 0; motionX.spread = 0; motionX.vel = 0;
    const tags = [];
    // tilt away = brighter quality (Maj, Sus), towards you = darker (Min, Dim); tilt right = 7, 9 · left = M7, 6
    const qOf = v => v > 28 ? 'sus' : v > 8 ? 'maj' : v < -28 ? 'dim' : v < -8 ? 'min' : null;
    const xOf = v => v > 25 ? '9' : v > 8 ? '7' : v < -25 ? '6' : v < -8 ? 'M7' : null;
    const add = x => x && motionQ.add(x);
    if (S.mFB === 'quality') add(qOf(-db));
    if (S.mLR === 'ext') add(xOf(dg));
    if (S.mLR === 'quality') add(qOf(dg));
    else if (S.mLR === 'inv') motionX.inv = Math.round(clamp(dg / 15, -3, 3));
    else if (S.mLR === 'spread') motionX.spread = Math.min(2, Math.floor(Math.abs(dg) / 20));
    if (S.mFB === 'ext') add(xOf(-db));
    else if (S.mFB === 'vel') motionX.vel = Math.round(clamp(-db * 1.2, -80, 27));
    else if (S.mFB === 'fx' && App.out) { const v = clamp(Math.round(64 - db * 1.5), 0, 127); if (v !== motion.fx) { motion.fx = v; App.cc(12, v, S.ch) } }
    let tr = 0;
    if (S.mCompass === 'key' && o.a != null && rest.a != null) tr = Math.round(((((o.a - rest.a) % 360) + 360) % 360) / 30) % 12;
    if (S.mCompass === 'ext' && o.a != null && rest.a != null) {
      const yaw = ((o.a - rest.a + 540) % 360) - 180;              // -180..180, turning left is positive
      motionQ.delete('6'); motionQ.delete('7'); motionQ.delete('M7'); motionQ.delete('9');
      if (yaw > 50) motionQ.add('9'); else if (yaw > 20) motionQ.add('7'); else if (yaw < -50) motionQ.add('6'); else if (yaw < -20) motionQ.add('M7');
    }
    if (S.arpTilt !== 'off') {
      const v = clamp((S.arpTiltAxis === 'lr' ? dg : -db) / 35, -1, 1) * S.arpTiltAmt;      // −1..1, scaled by "how far"
      AT.rate = AT.gate = AT.swing = AT.oct = AT.vel = 0; AT.pat = null;
      const T = S.arpTilt;
      if (T === 'rate') AT.rate = Math.round(v * 3);
      else if (T === 'gate') AT.gate = v * 0.55;
      else if (T === 'swing') AT.swing = Math.max(0, v) * 0.6;
      else if (T === 'oct') AT.oct = Math.max(0, Math.round(v * 2));
      else if (T === 'vel') AT.vel = Math.round(v * 50);
      else if (T === 'pat') { const L = ['down', 'updown', 'up', 'random']; AT.pat = L[clamp(Math.floor((v + 1) / 2 * L.length), 0, L.length - 1)] }
      else if (T === 'filter' && App.out) { const c = clamp(Math.round(64 + v * 63), 0, 127); if (c !== motion.afx) { motion.afx = c; App.cc(12, c, S.ch) } }
      const lab = T === 'rate' ? ARN[effRate()] : T === 'gate' ? 'gate ' + Math.round(clamp(S.arpGate + AT.gate, 0.05, 1) * 100) + '%' : T === 'swing' ? 'swing ' + Math.round(clamp(S.arpSwing + AT.swing, 0, 0.6) * 100) + '%'
        : T === 'oct' ? '+' + AT.oct + ' oct' : T === 'vel' ? 'vel ' + (AT.vel > 0 ? '+' : '') + AT.vel : T === 'pat' ? AT.pat : 'filter ' + (motion.afx ?? 64);
      tags.push('arp ' + lab);
    }
    if (twistQ.ext) tags.push('twist ' + twistQ.ext);
    if (motionQ.size) tags.push([...motionQ].join('+'));
    if (motionX.inv) tags.push('inv ' + motionX.inv);
    if (motionX.spread) tags.push('spread ' + motionX.spread);
    if (motionX.vel) tags.push('vel ' + (motionX.vel > 0 ? '+' : '') + motionX.vel);
    if (tr) tags.push('key +' + tr);
    const shown = tags.join(' · ') + '|' + tr, sig = tags.filter(t => !t.startsWith('arp ')).join(' · ') + '|' + tr;
    if (shown === motion.shown) return;
    motion.shown = shown;
    $('cMotion').textContent = tags.length ? '↻ ' + tags.join(' · ') : (anyMotion() ? 'Motion on: level' : '');
    if (sig === lastSig) return;                       // only the arp changed: it follows live, the chord isn't re-struck
    lastSig = sig;
    const trChanged = tr !== transpose; transpose = tr;
    $('cMotion').textContent = tags.length ? '↻ ' + tags.join(' · ') : (anyMotion() ? 'Motion on: level' : '');
    markKeys();
    if (S.trigger === 'auto' && (!trChanged || cur)) retrigger();
  }
  const anyMotion = () => S.mLR !== 'off' || S.mFB !== 'off' || S.mCompass !== 'off' || S.shake !== 'off' || S.mTwist !== 'off' || S.arpTilt !== 'off';
  let lastMo = 0;
  function onOri(e) {
    if (!anyMotion() || (App.tab !== 'chords' && !(S.arpTilt !== 'off' && arpNotes))) return;     // tilt → arp keeps working on other screens while the arp runs
    const t = performance.now(); if (t - lastMo < 30) return; lastMo = t;
    motion({b: e.beta || 0, g: e.gamma || 0, a: e.alpha});
  }
  // Use whichever orientation event actually carries tilt data (the absolute one is empty without a compass).
  let oriSrc = null;
  const pickOri = kind => e => { if (e.beta == null && e.gamma == null) return; if (oriSrc && oriSrc !== kind) return; oriSrc = kind; onOri(e) };
  addEventListener('deviceorientation', pickOri('rel'));
  addEventListener('deviceorientationabsolute', e => { if (oriSrc === 'rel') return; if (e.beta == null) return; pickOri('abs')(e) });
  let lastTwist = 0;
  addEventListener('devicemotion', e => {
    if (S.mTwist === 'off' || App.tab !== 'chords') return;
    const r = e.rotationRate || {}, z = r.alpha || 0, t = performance.now();   // spin around the screen's axis
    if (Math.abs(z) > 110 && t - lastTwist > 300) {
      lastTwist = t;
      twistQ.ext = cycle(['6', '7', 'M7', '9'], twistQ.ext, z > 0 ? 1 : -1);
      App.toast('Extension: ' + (twistQ.ext || 'none'), 700);
      lastSig = ''; markKeys(); if (S.trigger === 'auto') retrigger();
    }
  });
  let lastShake = 0;
  addEventListener('devicemotion', e => {
    if (S.shake === 'off' || App.tab !== 'chords' || !cur) return;
    const a = e.acceleration || {}, m = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const t = performance.now();
    if (m > 14 && t - lastShake > 250) { lastShake = t; const s = S.strum; S.strum = Math.max(s, 35); trigger(cur.root, true); S.strum = s }
  });

  /* ---------- settings sheet ---------- */
  function arpRng(label, key, mn, mx, st, show) {
    const out = h('b', {}, show(S[key])), r = h('input', {type: 'range', min: mn, max: mx, step: st, value: S[key]});
    r.oninput = () => { S[key] = +r.value; out.textContent = show(S[key]); save() };
    return h('label', {class: 'lbl'}, label + ' ', out, r);
  }
  function drawSteps() {
    const el = $('arpSteps'); if (!el) return;
    const p = ARPS[S.arpPat], pat = p && p[1] ? parse(p[1]) : null;
    el.replaceChildren(...(pat ? pat.map(s => h('i', {class: s.rest ? 'rest' : s.tie ? 'tie' : s.chord ? 'chord' : '', title: ''}, s.rest ? '·' : s.tie ? '—' : s.chord ? 'C' : String(s.i) + (s.oct > 0 ? '↑' : s.oct < 0 ? '↓' : '')))
      : [h('span', {class: 'lbl'}, (p ? p[0] : '') + ' (plays through the chord)')]));
  }
  setTimeout(drawSteps, 0);
  function sel(label, key, choices, after) {
    const s = h('select', {}, Object.entries(choices).map(([v, t]) => h('option', {value: v}, t)));
    s.value = String(S[key]);
    s.onchange = () => { const v = s.value; S[key] = isNaN(+v) || typeof S[key] === 'string' ? v : +v; save(); prev = null; markKeys(); after && after() };
    return h('label', {}, label, s);
  }
  function chk(label, key) {
    const c = h('input', {type: 'checkbox', checked: !!S[key]});
    c.onchange = () => { S[key] = c.checked; save(); prev = null; markKeys(); retrigger() };
    return h('label', {class: 'row'}, h('span', {}, label), h('span', {class: 'nf'}, c));
  }
  function rng(label, key, min, max, step, unit) {
    const o = h('output', {}, S[key] + unit), r = h('input', {type: 'range', min, max, step, value: S[key]});
    r.oninput = () => { S[key] = +r.value; o.textContent = S[key] + unit; save() };
    return h('label', {}, label, ' ', o, r);
  }
  /* ---------- gyro: tilt picks the quality, tilt forward/back (or a twist) picks the extension ---------- */
  if (S.mLR === 'quality' && S.mFB === 'ext') { S.mFB = 'quality'; S.mLR = 'ext' }        // 2.11: quality moved to forward/back
  const gyroOn = () => S.mFB === 'quality' || S.mLR === 'ext' || S.mTwist === 'ext';
  function setGyro(on) {
    if (on) { if (S.gyroQ !== false) S.mFB = 'quality'; if (S.gyroX !== false) S.mLR = 'ext'; calibrate() }
    else { if (S.mFB === 'quality') S.mFB = 'off'; if (S.mLR === 'ext') S.mLR = 'off'; if (S.mTwist === 'ext') S.mTwist = 'off'; motionQ.clear(); twistQ.ext = null; $('cMotion').textContent = '' }
    save(); lastSig = ''; markKeys(); retrigger();
  }
  function gyroRows() {
    const ck = (label, get, set) => { const c = h('input', {type: 'checkbox'}); c.checked = get(); c.onchange = () => { set(c.checked); save(); lastSig = ''; markKeys(); retrigger() }; return h('label', {class: 'row'}, h('span', {}, label), h('span', {class: 'nf'}, c)) };
    return [h('h3', {}, 'Gyro'),
      h('p', {class: 'lbl'}, 'Hold the R1 level and tap "Set level here". Then tilt while you play.'),
      ck('Tilt away / towards you changes the quality (away: Maj → Sus · towards: Min → Dim)', () => S.mFB === 'quality', v => { S.mFB = v ? 'quality' : 'off'; S.gyroQ = v }),
      ck('Tilt left / right changes the extension (right: 7 → 9 · left: M7 → 6)', () => S.mLR === 'ext', v => { S.mLR = v ? 'ext' : 'off'; S.gyroX = v }),
      ck('Quick twist steps through extensions', () => S.mTwist === 'ext', v => { S.mTwist = v ? 'ext' : 'off'; twistQ.ext = null }),
      h('div', {class: 'row'}, h('button', {onclick: calibrate}, 'Set level here'))];
  }
  $('cNext').onclick = () => { S.trigger = S.trigger === 'wait' ? 'auto' : 'wait'; save(); $('cNext').classList.toggle('on', S.trigger === 'wait'); App.toast(S.trigger === 'wait' ? 'Q→key: line up a quality / extension, it plays on your next key (the same key replays)' : 'Qualities change the playing chord right away', 2200) };
  $('cLatch').onclick = () => { App.Chord.setLatch(S.qmode !== 'toggle'); App.toast(S.qmode === 'toggle' ? 'Latch on: tap a quality to keep it, tap again to drop it' : 'Latch off: hold a quality while you play', 1600) };
  $('cGyro').onclick = () => { setGyro(!gyroOn()); App.toast(gyroOn() ? 'Gyro on: level set here, tilt to change chords' : 'Gyro off', 1500) };

  function settings(focus) {
    const keyOpts = Object.fromEntries(NN.map((n, i) => [i, n]));
    App.sheet(b => b.append(
      ...gyroRows(),
      h('h3', {}, 'Key and scale'),
      h('div', {class: 'row'}, sel('Key', 'key', keyOpts), sel('Scale', 'scale', Object.fromEntries(Object.keys(SCALES).map(k => [k, k])))),
      chk('Diatonic chords (no button held = the key\'s own chord)', 'diatonic'),
      chk('Scale assist (grey out keys and qualities that leave the scale)', 'assist'),
      chk('Scale lock (snap every note into the scale)', 'lock'),
      chk('Single notes instead of chords', 'notesOnly'),
      h('h3', {}, 'Voicing'),
      chk('Voice leading (move as little as possible)', 'lead'),
      chk('Add bass note', 'bass'),
      h('div', {class: 'row'}, sel('Spread', 'spread', {0: 'Close', 1: 'Drop-2', 2: 'Wide'}), sel('Inversion', 'inv', {'-4': '−4', '-3': '−3', '-2': '−2', '-1': '−1', 0: '0', 1: '+1', 2: '+2', 3: '+3', 4: '+4'})),
      rng('Strum', 'strum', 0, 150, 5, ' ms'),
      rng('Velocity', 'vel', 1, 127, 1, ''),
      h('h3', {}, 'Buttons'),
      h('div', {class: 'row'},
        sel('Quality buttons', 'qmode', {hold: 'Hold to arm', toggle: 'Tap to toggle'}, () => { armed.clear(); markKeys() }),
        sel('Change while held', 'trigger', {auto: 'Retrigger', wait: 'Next key'}, () => $('cNext')?.classList.toggle('on', S.trigger === 'wait'))),
      sel('With Hold on, tapping the playing key', 'holdSame', {replay: 'Replays it (Hold button stops)', toggle: 'Stops it'}),
      chk('Hold + Arp: the chord waits for play and stops with stop', 'arpFollow'),
      chk('One quality per row (Dim/Min/Maj/Sus, and 6/7/M7/9)', 'excl'),
      sel('Keys look like', 'keys', {tiles: 'Tiles (colour per note)', ring: 'Ring (circle of fifths)', piano: 'Piano'}, () => { layoutKeys(); markKeys(); App.Synth?.draw?.() }),
      sel('Scroll wheel', 'wheel', WHEEL),
      h('h3', {}, 'Sound'),
      sel('Chords play on', 'sound', {ep: 'The EP (MIDI)', synth: 'Built-in synth', both: 'EP + synth', chops: '🔪 Chops (a Saved folder)', 'ep+chops': 'EP + chops'}, () => drawChopPick()),
      h('div', {id: 'cChopPick'}, toChop() && App.ChopInst ? App.ChopInst.picker() : ''),
      h('h3', {}, 'Arp'),
      h('div', {class: 'row'},
        sel('Rate', 'arpRate', {12: '1/8', 6: '1/16', 4: '1/16T', 3: '1/32'}),
        sel('Octaves', 'arpOct', {1: '1', 2: '2', 3: '3'})),
      sel('Pattern', 'arpPat', Object.fromEntries(Object.entries(ARPS).map(([k, v]) => [k, v[0]])), drawSteps),
      h('div', {id: 'arpSteps', class: 'arpsteps'}),
      h('div', {class: 'row'}, arpRng('Gate', 'arpGate', 0.1, 1, 0.05, v => Math.round(v * 100) + '%'), arpRng('Swing', 'arpSwing', 0, 0.6, 0.02, v => Math.round(v * 100) + '%')),
      h('h3', {}, 'Tilt → arp'),
      sel('Tilting changes', 'arpTilt', {off: 'Nothing', rate: 'Speed (1/4 … 1/32)', gate: 'Gate (short ↔ long)', swing: 'Swing', oct: 'Octave range (+1, +2)', pat: 'Direction (down · up-down · up · random)', vel: 'Velocity', filter: 'EP filter (CC 12)'}, () => { calibrate(); if (S.arpTilt === 'off') { Object.assign(AT, {rate: 0, gate: 0, swing: 0, oct: 0, vel: 0, pat: null}) } }),
      h('div', {class: 'row'}, sel('Tilt', 'arpTiltAxis', {fb: 'Forward / back', lr: 'Left / right'}, calibrate), arpRng('How far', 'arpTiltAmt', 0.1, 1, 0.05, v => Math.round(v * 100) + '%')),
      h('div', {class: 'row'}, h('button', {onclick: calibrate}, 'Set level here')),
      h('p', {class: 'lbl'}, 'Hold the R1 level and tap "Set level here"; tilting away from that changes the arp live, inside the range you set. The saved arp settings above don\'t change.'),
      h('p', {class: 'lbl'}, 'The arp is locked to the clock: it lines up with the bar the EP or Link is playing, and holding a chord never starts or stops the EP.'),
      h('h3', {}, 'Motion (more options)'),
      sel('Tilt left / right', 'mLR', {off: 'Off', ext: 'Extensions (7, 9 · M7, 6)', quality: 'Chord quality', inv: 'Inversion', spread: 'Spread'}, calibrate),
      sel('Tilt forward / back', 'mFB', {off: 'Off', quality: 'Chord quality (away: Maj, Sus · towards: Min, Dim)', ext: 'Extensions', vel: 'Velocity', fx: 'EP FX knob X'}, calibrate),
      sel('Turn around (compass)', 'mCompass', {off: 'Off', key: 'Shift the key', ext: 'Extension (turn left 7/9, right M7/6)'}, calibrate),
      sel('Quick twist (gyro)', 'mTwist', {off: 'Off', ext: 'Step through extensions'}, () => { twistQ.ext = null }),
      sel('Shake', 'shake', {off: 'Off', strum: 'Strum the chord again'}),
      h('div', {class: 'row'}, h('button', {onclick: calibrate}, 'Set level here')),
      h('h3', {}, 'Output'),
      sel('MIDI channel for chords', 'ch', Object.fromEntries(Array.from({length: 16}, (_, i) => [i, 'Channel ' + (i + 1)]))),
      h('details', {}, h('summary', {}, 'Playing chords on the EP'),
        h('ul', {}, h('li', {}, 'Chords play one sound melodically, so put that sound in KEYS mode on the EP.'),
          h('li', {}, 'If chords come out as drum pads, set the EP\'s MIDI channel for that group to match the channel here.')))
    ));
    if (focus === 'key') $('shBody').querySelector('select').focus();
  }

  /* ---------- outside notes (iPad) and the sequencer ---------- */
  App.Chord = {
    NN, SCALES, QUALS, build, settings: S,
    setKeys(k) { S.keys = k; save(); layoutKeys(); markKeys(); App.Synth?.draw?.() },
    setKey(k, scale) { if (k != null) S.key = ((k % 12) + 12) % 12; if (scale && SCALES[scale]) S.scale = scale; save(); prev = null; if (!cur) idle(); markKeys() },
    toggle(k) { if (k === 'hold') $('cHold').click(); else if (k === 'arp') $('cArp').click(); else if (k === 'gyro') $('cGyro').click() },
    /** One note through the chord channel and sound (the sequencer's Mel track, the step library). */
    note(n, vel, delay, lenMs, snd) { hitVia(snd, n, vel, delay, lenMs) },
    /** Play a stored chord step from the sequencer. */
    play(step, delay, lenMs, prevRef, snd) {
      const o = Object.assign({}, S, {oct: step.oct ?? S.oct});
      const c = build(step.root, step.quals || [], o, prevRef.notes, {});
      prevRef.notes = c.notes;
      c.notes.forEach((n, i) => hitVia(snd, n, step.vel || S.vel, delay + (S.strum ? S.strum * i : 0), lenMs));
      return c;
    },
    /** iPad notes through the chord engine: the note picks the root and octave. */
    /** Remote play from the phone: press / lift a root, arm a quality (same rules as the screen, latch included). */
    press(r, on) {
      if (on) { rootsDown.push(r); pressKey(r) }
      else { const i = rootsDown.lastIndexOf(r); if (i >= 0) rootsDown.splice(i, 1); if (S.hold) return;
        if (rootsDown.length) { if (cur && cur.root === r) trigger(rootsDown[rootsDown.length - 1], true) } else stopAll() }
    },
    qual(q, on) {
      const row = ROWS.find(r => r.includes(q)); if (!row) return;
      if (S.qmode === 'toggle') { if (!on) return; if (armed.has(q)) armed.delete(q); else { if (S.excl) row.forEach(x => armed.delete(x)); armed.add(q) } }
      else if (on) armed.add(q); else armed.delete(q);
      armOrder = armOrder.filter(x => x !== q); armOrder.push(q); markKeys(); if (S.trigger === 'auto') retrigger();
    },
    get armed() { return [...armed] },
    get latched() { return !!(S.hold && cur) },
    get playing() { return cur && (sounding.length || arpNotes) ? cur.name : '' },
    setLatch(onOff) { S.qmode = onOff ? 'toggle' : 'hold'; armed.clear(); save(); markKeys(); const b = $('cLatch'); if (b) b.classList.toggle('on', onOff) },
    set(k, v) { S[k] = v; save(); prev = null; markKeys(); if (k === 'keys') this.setKeys(v) },
    external(note, vel, isOn) {
      if (isOn) { const o = S.oct; S.oct = Math.floor(note / 12) - 1; const v = S.vel; S.vel = vel; trigger(((note % 12) - transpose + 12) % 12); S.oct = o; S.vel = v }
      else { release(); cur = null; markKeys() }
    }
  };
  App.shows.chords = () => markKeys();
  on('alloff', soft => { if (soft && S.hold && cur) return; sounding = []; stopArp(); cur = null; rootsDown.length = 0; ptr.clear(); markKeys() });
  markKeys();
})();
