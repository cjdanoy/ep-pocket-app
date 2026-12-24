/* Gen (SEQ → Gen): a riff machine that improvises 4–32 bar lines the way a player would.
   It learns from a corpus of real melodies: public-domain folk songs, classical themes, blues/jazz licks
   and common genre phrases (transcribed as scale degrees and note lengths). From them it trains, in the app:
     • a pitch model: what interval comes next after the last two (order-2 Markov chain, backing off to order 1 and 0)
     • a rhythm model: what note length (or rest) comes next at this spot in the bar, after the last length
   Then it writes phrases with real song shape (motifs that come back with variations, AABA-style sections,
   cadences that land home), in your key, scale, register and range. Not a neural net: a small statistical model
   trained on real tunes, which is why the lines sound played rather than random. */
(() => {
  const {$, h, store, clamp} = App;

  /* ---------- corpus: "degree:length" (length in 16ths), r = rest, , = octave down, ' = up, b/# = flat/sharp ---------- */
  const C = {
    folk: [
      // Ode to Joy, Twinkle Twinkle, Frère Jacques, When the Saints, Oh! Susanna, Yankee Doodle, Amazing Grace, Simple Gifts,
      // Shenandoah, Auld Lang Syne, Londonderry Air, Swing Low
      '3:4 3:4 4:4 5:4 5:4 4:4 3:4 2:4 1:4 1:4 2:4 3:4 3:6 2:2 2:8 3:4 3:4 4:4 5:4 5:4 4:4 3:4 2:4 1:4 1:4 2:4 3:4 2:6 1:2 1:8',
      '1:4 1:4 5:4 5:4 6:4 6:4 5:8 4:4 4:4 3:4 3:4 2:4 2:4 1:8 5:4 5:4 4:4 4:4 3:4 3:4 2:8 5:4 5:4 4:4 4:4 3:4 3:4 2:8',
      '1:4 2:4 3:4 1:4 1:4 2:4 3:4 1:4 3:4 4:4 5:8 3:4 4:4 5:8 5:2 6:2 5:2 4:2 3:4 1:4 5:2 6:2 5:2 4:2 3:4 1:4 1:4 5,:4 1:8 1:4 5,:4 1:8',
      '1:4 3:4 4:4 5:16 r:4 1:4 3:4 4:4 5:16 r:4 1:4 3:4 4:4 5:8 3:8 1:8 3:8 2:16',
      '1:2 2:2 3:4 5:4 5:6 6:2 5:4 3:4 1:6 2:2 3:4 3:4 2:4 1:4 2:12 1:2 2:2 3:4 5:4 5:6 6:2 5:4 3:4 1:6 2:2 3:4 3:4 2:4 2:4 1:12',
      '1:4 1:4 2:4 3:4 1:4 3:4 2:8 1:4 1:4 2:4 3:4 1:8 7,:8 1:4 1:4 2:4 3:4 4:4 3:4 2:4 1:4 7,:4 5,:4 6,:4 7,:4 1:8 1:8',
      '5,:4 1:8 3:2 1:2 3:8 2:4 1:8 6,:4 5,:8 5,:4 1:8 3:2 1:2 3:8 2:4 5:12 r:4 3:4 5:6 3:2 5:2 3:2 1:8 5,:4 6,:6 1:2 1:2 6,:2 5,:8 5,:4 1:8 3:2 1:2 3:8 2:4 1:12',
      '5,:2 5,:2 1:4 1:2 2:2 3:2 1:2 3:2 4:2 5:4 5:2 4:2 3:4 2:2 1:2 2:4 2:4 2:4 5,:4 1:4 1:2 2:2 3:4 3:2 4:2 5:4 4:2 3:2 2:4 1:12',
      '5,:4 1:2 1:2 1:6 2:2 3:2 4:2 6:6 5:10 8:4 7:6 6:2 5:4 6:2 5:2 3:4 5:4 5:12',
      '5,:4 1:6 1:2 1:4 3:4 2:6 1:2 2:4 3:2 2:2 1:6 1:2 3:4 5:4 6:12',
      '5,:2 6,:2 7,:2 1:6 7,:2 1:2 3:2 2:2 1:2 6,:2 5,:6 3,:2 5,:2 6,:2 7,:2 1:6 7,:2 1:2 2:2 3:8 r:4',
      '3:6 1:2 3:8 3:4 3:2 1:2 6,:4 5,:4 r:8 3:6 5:2 5:4 5:4 6:4 5:12',
    ],
    folkMinor: [
      // Greensleeves, Scarborough Fair, House of the Rising Sun, Drunken Sailor
      '1:2 3:4 4:2 5:3 6:1 5:2 4:4 2:2 7,:3 1:1 2:2 3:4 1:2 1:3 7,:1 1:2 2:4 7,:2 5,:4 1:2 3:4 4:2 5:3 6:1 5:2 4:4 2:2 7,:3 1:1 2:2 3:3 2:1 1:2 7,:3 6,:1 7,:2 1:6',
      '1:4 1:4 5:4 5:2 5:2 2:4 3:2 2:2 1:8 r:4 5:4 7:4 8:4 7:4 5:4 6:4 4:4 5:12 r:4 8:4 8:4 8:4 7:4 5:4 5:4 4:4 3:4 2:4 1:12',
      '5,:2 1:4 3:2 4:4 3:4 1:2 1:4 3:2 4:4 3:4 1:4 r:4 5,:2 1:4 3:2 4:4 5:4 4:2 3:4 1:2 3:4 r:4',
      '5:4 5:2 5:2 5:4 5:2 5:2 5:4 1:4 3:4 5:4 4:4 4:2 4:2 4:4 4:2 4:2 4:4 7,:4 2:4 4:4 5:4 5:2 5:2 5:4 5:2 5:2 5:4 6:4 7:4 8:4 7:4 5:4 4:4 2:4 1:8',
    ],
    classical: [
      // Bach Minuet in G, Für Elise (opening), Eine kleine Nachtmusik (opening), Pachelbel's Canon (upper line), The Entertainer (opening)
      '5:4 1:2 2:2 3:2 4:2 5:4 1:4 1:4 6:4 4:2 5:2 6:2 7:2 8:4 1:4 1:4 4:4 5:2 4:2 3:2 2:2 3:4 4:2 3:2 2:2 1:2 7,:4 1:2 2:2 3:2 1:2 2:12',
      '5:1 #4:1 5:1 #4:1 5:1 2:1 4:1 3:1 1:3 r:1 3,:1 5,:1 1:1 2:3 r:1 5,:1 #7,:1 2:1 3:3 r:1 5,:1 5:1 #4:1 5:1 #4:1 5:1 2:1 4:1 3:1 1:3 r:1 3,:1 5,:1 1:1 2:3 r:1 5,:1 3:1 2:1 1:6',
      '1:4 r:2 5,:2 1:4 r:2 5,:2 1:2 5,:2 1:2 3:2 5:8 4:4 r:2 2:2 4:4 r:2 2:2 4:2 2:2 7,:2 2:2 5,:8',
      '3:4 2:4 1:4 7,:4 6,:4 5,:4 6,:4 7,:4 1:2 7,:2 1:2 3,:2 5,:2 6,:2 7,:2 5,:2 3:2 1:2 2:2 7,:2 1:2 3:2 5:2 4:2',
      '2:1 #2:1 3:2 8:4 3:2 8:4 3:2 8:12 8:2 9:2 #9:2 10:2 8:2 9:2 10:4 7:2 9:4 8:8',
    ],
    blues: [
      '1:2 b3:2 4:2 #4:2 5:4 b7:2 8:6 8:2 b7:2 5:2 b7:4 5:2 4:2 b3:4 1:8',
      '5:2 b7:2 8:4 b7:2 5:2 b3:4 4:2 b3:2 1:4 r:4 b7,:2 1:6',
      '8:3 b7:1 5:2 4:2 b3:2 1:6 r:2 b3:2 4:2 #4:2 5:8',
      '5:2 b7:2 5:4 b3:2 1:2 b3:4 r:4 5:2 6:2 5:2 b3:2 1:8',
      'b3:1 3:3 1:2 b7,:2 1:4 r:2 5:2 b7:2 8:2 b7:2 5:2 4:4 b3:2 1:6',
    ],
    jazz: [
      '5:2 4:2 3:2 2:2 1:2 7,:2 b7,:2 6,:2 5,:2 6,:2 7,:2 2:2 4:2 6:2 5:4',
      '3:2 5:2 7:2 9:4 8:2 7:2 6:2 5:4 3:2 4:2 #4:2 5:4 r:4',
      '2:2 4:2 6:2 8:2 7:2 5:2 3:2 1:2 7,:6 r:2 b7,:2 6,:2 5,:8',
      '9:3 8:1 7:2 5:2 r:2 6:2 #4:2 5:6 r:4 3:2 2:2 1:4',
    ],
    funk: [
      '1:1 r:1 1:1 b7,:1 r:2 1:2 b3:1 r:1 4:2 r:2 b3:1 1:1 r:2',
      '8:1 r:1 b7:1 5:1 r:2 5:1 b7:1 8:2 r:2 5:2 4:1 b3:1',
      '1:2 r:1 1:1 5:2 r:2 b7:1 8:1 r:2 5:2 4:2',
      '5:1 r:1 5:1 r:1 b7:1 8:1 r:2 b3:1 4:1 #4:1 5:1 r:4',
    ],
    pop: [
      '5:2 5:2 5:2 6:2 5:4 3:4 r:2 3:2 2:2 1:2 2:4 r:4 5:2 5:2 5:2 6:2 8:4 7:4 r:2 6:2 5:2 3:2 5:8',
      '3:3 3:3 3:2 2:2 1:2 2:4 r:2 1:2 6,:2 1:4 3:4 2:3 1:3 1:10',
      '1:2 1:2 3:2 5:2 r:2 5:2 6:2 5:2 3:4 r:4 2:2 2:2 3:2 2:2 1:8',
      '3:2 3:2 2:2 3:4 5:4 3:2 2:2 1:4 r:4 6,:2 1:2 2:2 3:2 2:6 r:2',
    ],
    house: [
      '8:3 8:3 7:2 r:2 5:2 6:4 r:2 8:3 8:3 10:2 r:2 9:2 8:4',
      '1:2 r:1 3:1 r:2 5:2 r:2 5:1 6:1 r:2 5:2 3:2 r:2 1:2 r:2',
      '5:3 5:3 5:2 r:2 6:2 5:2 3:2 r:3 3:3 2:2 1:2 r:6',
    ],
    trap: [
      '8:3 5:3 6:2 5:3 3:3 2:2 1:3 b3:3 1:2 r:6',
      '5:2 r:1 5:1 b7:2 r:2 8:3 b7:1 5:2 4:2 r:2 b3:2 r:4',
      '1:3 1:3 b3:2 4:3 b3:3 1:2 b7,:4 1:4 r:8',
    ],
    lofi: [
      '3:4 5:2 7:6 6:4 5:2 3:2 r:4 2:4 4:2 6:6 5:8',
      '9:4 8:2 7:2 r:2 5:2 6:4 r:4 3:2 4:2 5:8 r:4',
      '5:6 3:2 2:4 1:4 7,:6 r:2 1:2 2:2 3:8',
    ],
    game: [
      '1:2 3:2 5:2 8:2 r:2 7:2 5:2 3:2 4:2 6:2 8:2 r:2 7:4 5:4',
      '1:2 1:2 5:2 5:2 6:2 4:2 5:4 3:2 4:2 2:4 1:8',
      '5:1 6:1 7:1 8:5 7:2 5:2 3:2 5:6 4:2 3:2 2:2 1:8',
    ],
    ambient: ['1:12 5:4 4:16 3:12 2:4 1:16', '5:8 6:8 8:16 7:8 5:8 3:16', '3:16 2:8 5:8 1:24 r:8'],
    bass: [
      '1:3 1:1 r:2 1:2 5,:2 r:2 b7,:2 1:2', '1:2 r:2 1:2 b3:2 r:2 4:2 r:2 5:2', '1:6 r:2 5,:4 6,:2 7,:2',
      '1:1 r:1 8:1 r:1 1:1 r:1 b7:1 r:1 1:1 r:1 5:1 r:1 b3:2 4:2', '1:4 1:2 r:2 4,:4 5,:4', '1:2 r:1 1:1 r:2 5,:2 b7,:2 r:2 1:4',
    ],
  };
  const STYLES = {
    'Folk singer':  {c: ['folk', 'folkMinor'], scale: 'Major', reg: 'mid', range: 2, dens: 45, rests: 25, rep: 65, temp: 0.9},
    'Pop topline':  {c: ['pop', 'folk'], scale: 'Major', reg: 'mid', range: 1, dens: 55, rests: 30, rep: 75, temp: 0.85},
    'Classical':    {c: ['classical', 'folk'], scale: 'Major', reg: 'mid', range: 2, dens: 65, rests: 10, rep: 55, temp: 0.9},
    'Blues guitar': {c: ['blues', 'funk'], scale: 'Minor pent.', reg: 'low', range: 2, dens: 60, rests: 35, rep: 45, temp: 1.1},
    'Jazz sax':     {c: ['jazz', 'blues'], scale: 'Dorian', reg: 'mid', range: 2, dens: 70, rests: 25, rep: 35, temp: 1.2},
    'Lo-fi keys':   {c: ['lofi', 'jazz'], scale: 'Major', reg: 'mid', range: 2, dens: 35, rests: 35, rep: 60, temp: 0.95},
    'House keys':   {c: ['house', 'pop'], scale: 'Dorian', reg: 'high', range: 1, dens: 55, rests: 45, rep: 80, temp: 0.9},
    'Trap lead':    {c: ['trap', 'blues'], scale: 'Minor', reg: 'high', range: 1, dens: 60, rests: 40, rep: 70, temp: 1.0},
    'Funk riff':    {c: ['funk', 'blues'], scale: 'Mixolydian', reg: 'low', range: 1, dens: 80, rests: 50, rep: 75, temp: 1.0},
    'Video game':   {c: ['game', 'classical'], scale: 'Major', reg: 'high', range: 2, dens: 70, rests: 15, rep: 65, temp: 0.9},
    'Sad ballad':   {c: ['folkMinor', 'classical'], scale: 'Minor', reg: 'mid', range: 2, dens: 40, rests: 25, rep: 60, temp: 0.9},
    'Ambient':      {c: ['ambient', 'lofi'], scale: 'Lydian', reg: 'mid', range: 2, dens: 15, rests: 40, rep: 50, temp: 1.0},
    'Bassline':     {c: ['bass', 'funk'], scale: 'Minor', reg: 'bass', range: 1, dens: 55, rests: 45, rep: 80, temp: 0.9},
  };
  const REG = {bass: ['Bass', 0], low: ['Riffs', 0], mid: ['Melodies', 0], high: ['Melodies', 1]};   // → step-library octave + shift

  /* ---------- training ---------- */
  const DURS = [1, 2, 3, 4, 6, 8, 12, 16];
  const snapDur = d => DURS.reduce((a, b) => Math.abs(b - d) < Math.abs(a - d) ? b : a);
  function tune(str) {        // → [{s (diatonic step from the tonic) | null for a rest, d}]
    return str.trim().split(/\s+/).map(t => {
      const [n, d] = t.split(':'); const dur = Math.max(1, +d || 4);
      if (n === 'r') return {s: null, d: dur};
      const m = /^[b#]?(\d+)([',]*)$/.exec(n); if (!m) return {s: null, d: dur};
      return {s: (+m[1] - 1) + 7 * ((m[2].match(/'/g) || []).length - (m[2].match(/,/g) || []).length), d: dur};
    });
  }
  const add = (map, k, v) => { const o = map.get(k) || map.set(k, new Map()).get(k); o.set(v, (o.get(v) || 0) + 1) };
  const models = new Map();
  function train(style) {
    if (models.has(style)) return models.get(style);
    const M = {p2: new Map(), p1: new Map(), p0: new Map(), r2: new Map(), r1: new Map(), r0: new Map(), starts: new Map(), n: 0};
    for (const key of STYLES[style].c) for (const str of C[key]) {
      const t = tune(str); M.n++;
      let pos = 0, prevD = 'S', i1 = 'S', i2 = 'S', last = null;
      for (const ev of t) {
        const rk = ev.s == null ? 'r' + snapDur(ev.d) : snapDur(ev.d);
        add(M.r2, (pos % 16) + '|' + prevD, rk); add(M.r1, String(pos % 16), rk); add(M.r0, '', rk);
        prevD = rk; pos += ev.d;
        if (ev.s == null) continue;
        if (last == null) add(M.starts, '', ev.s);
        else { const iv = clamp(ev.s - last, -9, 9); add(M.p2, i2 + ',' + i1, iv); add(M.p1, String(i1), iv); add(M.p0, '', iv); i2 = i1; i1 = iv }
        last = ev.s;
      }
    }
    models.set(style, M); return M;
  }
  /** sample from counts with temperature and an optional weight function */
  function draw(map, temp, w) {
    if (!map || !map.size) return null;
    let tot = 0; const arr = [];
    for (const [v, c] of map) { const x = Math.pow(c, 1 / temp) * (w ? w(v) : 1); if (x > 0) { arr.push([v, x]); tot += x } }
    let r = Math.random() * tot; for (const [v, x] of arr) if ((r -= x) <= 0) return v;
    return arr.length ? arr[arr.length - 1][0] : null;
  }
  const pick2 = (m, k2, k1, temp, w) => draw(m.p2.get(k2), temp, w) ?? draw(m.p1.get(k1), temp, w) ?? draw(m.p0.get(''), temp, w) ?? 0;

  /* ---------- generating ---------- */
  function line(P, M, steps, startS, ctx) {   // one phrase of `steps` 16ths
    const out = []; let pos = 0, prevD = ctx?.prevD || 'S', i1 = ctx?.i1 ?? 'S', i2 = ctx?.i2 ?? 'S', s = startS;
    const n = P.n, lo = P.lo, hi = P.hi, dens = P.dens / 50, rest = P.rests / 30;
    while (pos < steps) {
      const left = steps - pos;
      let rk = draw(M.r2.get((pos % 16) + '|' + prevD), P.temp, v => {
        const isR = String(v)[0] === 'r', d = +String(v).replace('r', '');
        if (d > left) return 0;
        return (isR ? rest : 1) * (d <= 2 ? dens : d >= 8 ? 1 / dens : 1);
      }) ?? draw(M.r1.get(String(pos % 16)), P.temp) ?? 4;
      let d = +String(rk).replace('r', ''); if (d > left) d = left;
      if (String(rk)[0] === 'r' && out.length) { out.push({s: null, d}); prevD = rk; pos += d; continue }
      if (out.length || ctx?.cont) {
        const iv = pick2(M, i2 + ',' + i1, String(i1), P.temp, v => { const t = s + v; return t < lo || t > hi ? 0.04 : 1 });
        let t = s + iv; if (t > hi) t = s - Math.abs(iv); if (t < lo) t = s + Math.abs(iv); t = clamp(t, lo, hi);
        i2 = i1; i1 = t - s; s = t;
      }
      out.push({s, d}); prevD = String(rk)[0] === 'r' ? snapDur(d) : rk; pos += d;
    }
    return {notes: out, end: {s, i1, i2, prevD}};
  }
  const stable = s => [0, 2, 4].includes(((s % 7) + 7) % 7);
  function cadence(notes, toS) {   // last note lands home (or on a stable tone at a half-way point)
    for (let k = notes.length - 1; k >= 0; k--) if (notes[k].s != null) {
      const cur = notes[k].s, target = toS(cur); notes[k].s = target; break;
    }
    return notes;
  }
  function vary(notes, M, P) {    // repeat a motif, rewriting its tail like a player would
    const c = notes.map(x => ({...x})), from = Math.max(1, Math.floor(c.length * (0.55 + Math.random() * 0.25)));
    let s = c.slice(0, from).filter(x => x.s != null).pop()?.s ?? 0, i1 = 'S', i2 = 'S';
    for (let k = from; k < c.length; k++) if (c[k].s != null && Math.random() < 0.8) {
      const iv = pick2(M, i2 + ',' + i1, String(i1), P.temp); let t = clamp(s + iv, P.lo, P.hi); i2 = i1; i1 = t - s; s = t; c[k].s = t;
    }
    return c;
  }
  function generate(P) {
    const M = train(P.style), unit = 32, units = Math.max(1, P.bars * 16 / unit);
    const form = units <= 1 ? ['A'] : units === 2 ? ['A', "A'"] : units === 4 ? ['A', "A'", 'B', "A''"] : units === 8 ? ['A', "A'", 'B', "A''", 'C', "C'", 'B', "A'''"] : null;
    const shape = form || Array.from({length: units}, (_, k) => ['A', "A'", 'B', "A''", 'C', "C'", 'B', "A'''"][k % 8]);
    const seen = {}; let notes = [], ctx = null;
    const start = draw(M.starts.get(''), P.temp, v => v >= P.lo && v <= P.hi ? 1 : 0.05) ?? 0;
    shape.forEach((sec, k) => {
      const base = sec[0], isLast = k === shape.length - 1, half = k % 2 === 1;
      let ph;
      if (seen[base] && Math.random() * 100 < P.rep) ph = sec.includes("'") ? vary(seen[base], M, P) : seen[base].map(x => ({...x}));
      else { const r = line(P, M, unit, ctx ? ctx.s : clamp(start, P.lo, P.hi), ctx && {...ctx, cont: true}); ph = r.notes; if (!seen[base]) seen[base] = ph.map(x => ({...x})) }
      // phrase ends: home at the end of sections, a stable tone half way
      cadence(ph, cur => isLast || (k % 4 === 3) ? Math.round(cur / 7) * 7 : half ? cur : (stable(cur) ? cur : cur + (((cur % 7) + 7) % 7 === 1 ? -1 : 1)));
      notes = notes.concat(ph);
      const lastN = ph.filter(x => x.s != null).pop(); ctx = {s: lastN ? lastN.s : (ctx?.s ?? 0), i1: 'S', i2: 'S', prevD: 'S'};
    });
    return notes;
  }
  /** notes → step-library tokens (degrees in the chosen scale; 7-step model mapped onto 5-note scales too) */
  function toTokens(notes, P) {
    const n = (App.Chord.SCALES[App.Chord.settings.scale] || App.Chord.SCALES.Major).length;
    const out = []; let pos = 0;
    for (const e of notes) {
      if (e.s == null) { for (let k = 0; k < e.d; k++) out.push(null) }
      else {
        const sN = n === 7 ? e.s : Math.round(e.s * n / 7);
        out.push({deg: ((sN % n) + n) % n + 1, acc: 0, oct: Math.floor(sN / n), acc2: pos % 16 === 0});
        for (let k = 1; k < e.d; k++) out.push({tie: true});
      }
      pos += e.d;
    }
    return out.slice(0, P.bars * 16);
  }

  /* ---------- chords under the melody: score each diatonic chord against the notes in its window,
     then pick the best path with common-practice moves (I→IV→V→I, ii→V, vi→IV…), starting and ending on I ---------- */
  const MOVE = {0: {3: 1, 4: 1, 5: .8, 1: .5, 2: .3}, 1: {4: 1.2, 3: .4, 6: .3}, 2: {5: 1, 3: .7}, 3: {4: 1, 0: .9, 1: .6}, 4: {0: 1.3, 5: .8, 3: .3}, 5: {3: 1, 1: .9, 4: .5}, 6: {0: 1.2, 2: .4}};
  const parentScale = () => { const sc = App.Chord.settings.scale, L = App.Chord.SCALES[sc] || []; return L.length === 7 ? sc : /minor|blues/i.test(sc) ? 'Minor' : 'Major' };
  function harmonize(notes, bars, per, style) {
    const W = Math.max(1, Math.round(bars * 16 / per)), w = Array.from({length: W}, () => new Float32Array(7));
    let pos = 0;
    for (const e of notes) { if (e.s != null) { const k = Math.min(W - 1, Math.floor(pos / per)); w[k][((e.s % 7) + 7) % 7] += e.d * (pos % per === 0 ? 1.6 : pos % 4 === 0 ? 1.2 : 1) } pos += e.d }
    const sc = App.Chord.SCALES[parentScale()], qual = d => { const t = (sc[(d + 2) % 7] - sc[d] + 12) % 12, f = (sc[(d + 4) % 7] - sc[d] + 12) % 12; return f === 6 ? 'dim' : t === 4 ? 'maj' : 'min' };
    const fit = (k, c) => { let a = 0, out = 0; for (let t = 0; t < 7; t++) { const v = w[k][t]; if (t === c || t === (c + 2) % 7 || t === (c + 4) % 7) a += v; else out += v } return a - 0.45 * out - (qual(c) === 'dim' ? 8 : 0) };
    // Viterbi over windows
    let best = Array.from({length: 7}, (_, c) => ({sc: fit(0, c) + (c === 0 ? 8 : 0), path: [c]}));
    for (let k = 1; k < W; k++) {
      const nxt = [];
      for (let c = 0; c < 7; c++) {
        let top = null;
        for (let a = 0; a < 7; a++) { const v = best[a].sc + (a === c ? 0.2 : (MOVE[a][c] || 0) * 2.2); if (!top || v > top.v) top = {v, a} }
        let v = top.v + fit(k, c);
        if (k === W - 1) v += c === 0 ? 40 : 0;                      // end on I (the melody lands home there too)
        if (k === W - 2 && W > 2) v += c === 4 ? 4 : c === 3 ? 2 : 0;       // …via V (or IV)
        nxt.push({sc: v, path: best[top.a].path.concat(c)});
      }
      best = nxt;
    }
    const path = best.reduce((a, b) => b.sc > a.sc ? b : a).path, rich = /Jazz|Lo-fi|Sad|House/.test(style);
    return path.map((c, k) => {
      const q = qual(c), quals = [q];
      if (rich) quals.push(q === 'maj' ? (c === 4 ? '7' : 'M7') : q === 'min' ? '7' : '');
      return {at: k * per, deg: c, root: (App.Chord.settings.key + sc[c]) % 12, quals: quals.filter(Boolean), name: App.Chord.NN[(App.Chord.settings.key + sc[c]) % 12] + (q === 'min' ? 'm' : q === 'dim' ? '°' : '')};
    });
  }
  const STABS = {house: [2, 6, 10, 14], funk: [0, 3, 6, 10, 13], def: [0, 6, 10]};
  function chordSteps(ch, per, mode, style, oct) {
    const out = {};
    for (const c of ch) {
      if (mode === 'held') out[c.at] = {root: c.root, quals: c.quals, oct, vel: 88, l: per};
      else { const pat = /House/.test(style) ? STABS.house : /Funk|Trap/.test(style) ? STABS.funk : STABS.def;
        for (const o of pat) if (o < per) out[c.at + o] = {root: c.root, quals: c.quals, oct, vel: o === 0 ? 104 : 92, l: 2}; }
    }
    return out;
  }

  /* ---------- UI ---------- */
  const G = Object.assign({style: 'Folk singer', bars: 8, reg: 'mid', range: 2, dens: 45, rests: 25, rep: 65, temp: 0.9, target: 'free', group: 0, auto: true, swing: false, chords: 'held', parts: 'both', per: 16, songAt: 0, songBars: 8}, store.get('gen', {}));
  const saveG = () => store.set('gen', G);
  let cur = null, hist = [], playing = false;
  const root = $('t-seq'), box = h('div', {id: 'gBox', hidden: true});
  root.append(box);
  const params = () => { const r = G.range * 7, lo = G.reg === 'bass' ? 0 : -2; return {style: G.style, bars: G.bars, n: 7, lo, hi: lo + r + 2, dens: G.dens, rests: G.rests, rep: G.rep, temp: G.temp} };
  const chordOct = reg => clamp(App.Chord.settings.oct - (reg === 'mid' || reg === 'high' ? 1 : 0), 2, 6);
  function piece(P, bars) {
    const notes = generate(Object.assign({}, P, {bars})), toks = toTokens(notes, Object.assign({}, P, {bars}));
    const ch = G.chords !== 'off' ? harmonize(notes, bars, G.per, G.style) : [];
    return {toks, notes, ch, style: G.style, bars, key: App.Chord.NN[App.Chord.settings.key], scale: App.Chord.settings.scale, reg: G.reg, chords: G.chords, per: G.per};
  }
  function make() {
    cur = piece(params(), G.bars);
    hist.unshift(cur); hist = hist.slice(0, 8);
    drawUI(); if (G.auto) hear();
  }
  let chordT = [];
  function hear() {
    if (!cur) return; stopHear();
    const [cat, sh] = REG[cur.reg]; playing = true; drawUI();
    if (G.parts !== 'chords') App.StepLib.hear(cur.toks, cat, {oct: sh});
    if (G.parts !== 'mel' && cur.ch?.length && cur.chords !== 'off') {
      const stepMs = 60000 / App.Clock.bpm / 4, steps = chordSteps(cur.ch, cur.per, cur.chords, cur.style, chordOct(cur.reg)), snd = App.Seq?.snd?.();
      for (const at in steps) { const c = steps[at]; chordT.push(setTimeout(() => App.Chord.play(c, 0, c.l * stepMs * 0.92, {notes: null}, snd), at * stepMs)) }
    }
    stopT = setTimeout(() => { playing = false; drawUI() }, cur.toks.length * 60000 / App.Clock.bpm / 4 + 300);
  }
  let stopT = 0;
  function stopHear() { App.StepLib.stopHear?.(); chordT.forEach(clearTimeout); chordT = []; clearTimeout(stopT); playing = false }
  function use() {
    if (!cur) return App.toast('Generate one first');
    const p = App.Seq.pattern(); p.len = cur.bars * 16; if (G.swing) p.swing = Math.max(p.swing || 0, 18);
    const [cat, sh] = REG[cur.reg];
    if (G.parts !== 'chords') App.StepLib.insert(cur.toks, cat === 'Bass' ? 'Bass' : cat, {target: G.target, oct: sh, group: G.group, replace: true});
    if (G.parts !== 'mel' && cur.ch?.length && cur.chords !== 'off') { p.chords = chordSteps(cur.ch, cur.per, cur.chords, cur.style, chordOct(cur.reg)); App.Seq.save(); App.Seq.redraw() }
    App.toast('⬇ ' + cur.style + ', ' + cur.bars + ' bars' + (G.parts === 'chords' ? ' (chords only) → Chd track' : G.parts === 'mel' ? ' (melody only)' : '') + (G.parts === 'chords' ? '' : ' → ' + (G.target === 'pads' ? 'pads 1-9, group ' + 'ABCD'[G.group] : 'Mel track')) + ' (pattern ' + (App.Seq.cur + 1) + ')', 2000);
  }
  /* Song: a verse, a chorus and a bridge in one key, written into three patterns and chained V C V C B C */
  function makeSong() {
    stopHear();
    const at = clamp(G.songAt, 0, 5), bars = G.songBars, base = params();
    const sec = {
      verse:  piece(Object.assign({}, base, {dens: Math.max(5, base.dens - 10), rep: Math.min(100, base.rep + 10)}), bars),
      chorus: piece(Object.assign({}, base, {lo: base.lo + 2, hi: base.hi + 2, dens: Math.min(100, base.dens + 15), rep: 85}), bars),
      bridge: piece(Object.assign({}, base, {temp: base.temp + 0.2, rests: Math.min(100, base.rests + 10)}), Math.max(4, bars / 2)),
    };
    const [cat, sh] = REG[G.reg];
    ['verse', 'chorus', 'bridge'].forEach((k, n) => {
      const x = sec[k]; App.Seq.select(at + n);
      const p = App.Seq.pattern(); p.len = x.bars * 16; if (G.swing) p.swing = Math.max(p.swing || 0, 18);
      if (G.parts !== 'chords') App.StepLib.insert(x.toks, cat, {target: G.target, oct: sh, group: G.group, replace: true});
      if (G.parts !== 'mel' && x.ch.length && x.chords !== 'off') { p.chords = chordSteps(x.ch, x.per, x.chords, x.style, chordOct(x.reg)); App.Seq.save() }
    });
    App.Seq.song = [at, at + 1, at, at + 1, at + 2, at + 1]; App.Seq.mode = 'song'; App.Seq.select(at);
    cur = sec.chorus; hist.unshift(sec.verse, sec.chorus); hist = hist.slice(0, 8); drawUI();
    App.toast('🎵 Song: verse → pattern ' + (at + 1) + ', chorus → ' + (at + 2) + ', bridge → ' + (at + 3) + ' · chain V C V C B C · ▶ plays it (↶ undoes)', 3500);
  }
  function roll(cv) {
    const g = cv.getContext('2d'), W = cv.width, H = cv.height; g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
    if (!cur) { g.fillStyle = '#8c8a84'; g.font = '22px "Pocket Pixel", monospace'; g.fillText('tap 🎲 GENERATE', 12, H / 2 + 6); return }
    const L = cur.toks.length, ss = cur.notes.filter(x => x.s != null).map(x => x.s), lo = Math.min(...ss) - 1, hi = Math.max(...ss) + 1;
    for (let b = 0; b <= L / 16; b++) { g.fillStyle = b % 4 ? '#1d1c1a' : '#34322e'; g.fillRect(b * 16 / L * W, 0, 1, H) }
    if (cur.ch?.length && cur.chords !== 'off') { g.font = '16px "Pocket Pixel", monospace'; for (const c of cur.ch) { g.fillStyle = '#9EE6C9'; g.fillText(c.name, c.at / L * W + 3, 16) } }
    let pos = 0;
    for (const e of cur.notes) {
      if (e.s != null) { const y = H - 4 - (e.s - lo) / (hi - lo) * (H - 8); g.fillStyle = ((e.s % 7) + 7) % 7 === 0 ? '#ff5a1f' : '#f4a6b8'; g.fillRect(pos / L * W + 1, y - 3, Math.max(2, e.d / L * W - 1), 6) }
      pos += e.d;
    }
  }
  function drawUI() {
    if (box.hidden) return;
    // 🎵 Melody | 🥁 Drums
    const modeSeg = h('div', {class: 'seg genmode'}, ...[['mel', '🎵 Melody'], ['drums', '🥁 Drums']].map(([v, t]) => h('button', {'aria-pressed': String((G.mode || 'mel') === v), onclick: () => { G.mode = v; saveG(); stopHear(); App.GenDrums?.stop(); drawUI() }}, t)));
    if (G.mode === 'drums' && App.GenDrums) { box.replaceChildren(modeSeg, App.GenDrums.ui()); return }
    const sel = (label, k, opts, after) => { const s = h('select', {'aria-label': label}, ...opts.map(([v, t]) => h('option', {value: v, selected: String(G[k]) === String(v)}, t))); s.onchange = () => { G[k] = isNaN(+s.value) ? s.value : +s.value; saveG(); after?.() }; return s };
    const seg = (k, opts) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': String(G[k] === v), onclick: () => { G[k] = v; saveG(); drawUI() }}, t)));
    const rng = (label, k, mn, mx, st = 1, fmt = v => v) => { const o = h('b', {}, fmt(G[k])), r = h('input', {type: 'range', min: mn, max: mx, step: st, value: G[k]}); r.oninput = () => { G[k] = +r.value; o.textContent = fmt(G[k]); saveG() }; return h('label', {class: 'lbl'}, label + ' ', o, r) };
    const st = sel('Style', 'style', Object.keys(STYLES).map(k => [k, k]), () => { const d = STYLES[G.style]; Object.assign(G, {reg: d.reg, range: d.range, dens: d.dens, rests: d.rests, rep: d.rep, temp: d.temp}); App.Chord.setKey(null, d.scale); saveG(); drawUI() });
    const key = h('select', {'aria-label': 'Key'}, ...App.Chord.NN.map((n, i) => h('option', {value: i, selected: App.Chord.settings.key === i}, n))); key.onchange = () => { App.Chord.setKey(+key.value, null); drawUI() };
    const sc = h('select', {'aria-label': 'Scale'}, ...Object.keys(App.Chord.SCALES).map(k => h('option', {value: k, selected: App.Chord.settings.scale === k}, k))); sc.onchange = () => { App.Chord.setKey(null, sc.value); drawUI() };
    const cv = h('canvas', {class: 'genroll', width: 448, height: 120});
    box.replaceChildren(modeSeg,
      h('div', {class: 'row'}, h('button', {class: 'loopbig genbig', onclick: make}, '🎲 GENERATE')),
      cv,
      h('div', {class: 'lbl gencap'}, cur ? cur.style + ' · ' + cur.bars + ' bars · ' + cur.key + ' ' + cur.scale + ' · ' + cur.notes.filter(x => x.s != null).length + ' notes' : 'Learned from ' + Object.values(C).reduce((a, x) => a + x.length, 0) + ' real melodies and licks.'),
      h('div', {class: 'row'}, h('button', {onclick: () => playing ? (stopHear(), drawUI()) : hear()}, playing ? '■ Stop' : '▶ Hear'), h('button', {class: 'on', onclick: use}, '⬇ Use it')),
      h('div', {class: 'lbl'}, 'Play and use'), (() => { const sg = seg('parts', [['both', '🎵+🎹 Both'], ['mel', '🎵 Melody only'], ['chords', '🎹 Chords only']]); sg.querySelectorAll('button')[2].onclick = () => { G.parts = 'chords'; if (G.chords === 'off') G.chords = 'held'; saveG(); stopHear(); drawUI(); if (cur && (!cur.ch?.length || cur.chords === 'off')) { cur.ch = harmonize(cur.notes, cur.bars, G.per, cur.style); cur.chords = G.chords; cur.per = G.per; drawUI() } }; sg.querySelectorAll('button')[0].onclick = () => { G.parts = 'both'; saveG(); stopHear(); drawUI() }; sg.querySelectorAll('button')[1].onclick = () => { G.parts = 'mel'; saveG(); stopHear(); drawUI() }; return sg })(),
      h('div', {class: 'lbl'}, 'Chords under it'), seg('chords', [['off', 'Off'], ['held', 'Held'], ['stabs', 'Stabs']]),
      G.chords !== 'off' ? seg('per', [[16, '1 chord a bar'], [8, '2 a bar']]) : '',
      h('details', {class: 'gensong'}, h('summary', {}, '🎵 Make a song (verse, chorus, bridge)'),
        h('div', {class: 'row'}, h('label', {}, 'Into patterns ', sel('Song patterns', 'songAt', [0, 1, 2, 3, 4, 5].map(i => [i, (i + 1) + '–' + (i + 3)]))), h('label', {}, ' Bars ', sel('Section bars', 'songBars', [[4, '4'], [8, '8'], [16, '16']]))),
        h('button', {class: 'loopbig', onclick: makeSong}, '🎵 Generate the song'),
        h('p', {class: 'lbl'}, 'Writes a verse, a chorus (higher, busier, hookier) and a bridge in this key and style into three patterns, with chords if they\'re on, and sets the song chain to V C V C B C. Press ▶ in Steps to hear it all. ↶ Undo brings the old patterns back.')),
      hist.length > 1 ? h('div', {class: 'seg genhist'}, ...hist.map((x, i) => h('button', {'aria-pressed': String(x === cur), onclick: () => { cur = x; drawUI(); hear() }}, '#' + (hist.length - i)))) : '',
      App.StepLib.soundRow(),
      h('label', {}, 'Style ', st),
      h('div', {class: 'row'}, key, sc),
      h('div', {class: 'lbl'}, 'Length'), seg('bars', [[4, '4 bars'], [8, '8'], [16, '16'], [32, '32']]),
      h('div', {class: 'lbl'}, 'Register'), seg('reg', [['bass', 'Bass'], ['low', 'Low'], ['mid', 'Mid'], ['high', 'High']]),
      h('div', {class: 'lbl'}, 'Range'), seg('range', [[1, '1 oct'], [2, '2 oct'], [3, '3 oct']]),
      rng('Busy', 'dens', 5, 100), rng('Rests', 'rests', 0, 100), rng('Repeats (hooks)', 'rep', 0, 100), rng('Wildness', 'temp', 0.4, 2, 0.05, v => (+v).toFixed(2)),
      (() => { const c = h('input', {type: 'checkbox'}); c.checked = G.auto; c.onchange = () => { G.auto = c.checked; saveG() }; return h('label', {class: 'chk'}, c, ' Play each new one right away') })(),
      (() => { const c = h('input', {type: 'checkbox'}); c.checked = G.swing; c.onchange = () => { G.swing = c.checked; saveG() }; return h('label', {class: 'chk'}, c, ' Swing it (sets the pattern swing)') })(),
      h('div', {class: 'lbl'}, 'Goes to'), seg('target', [['free', 'Mel track (any note)'], ['pads', '9 pads (chops)']]),
      G.target === 'pads' ? seg('group', [[0, 'A'], [1, 'B'], [2, 'C'], [3, 'D']]) : '',
      h('p', {class: 'lbl'}, 'Gen trains a small model on real tunes (public-domain folk songs, classical themes, blues and jazz licks, genre phrases): which interval and note length tends to come next. Then it improvises new lines with hooks that come back and endings that land home. "Use it" sets the pattern to that many bars and fills the Mel track (or pads 1-9).'));
    roll(cv);
  }
  App.Gen = {show() { drawUI() }, generate, train, harmonize, STYLES, C, tune, _cur: () => cur};
})();
