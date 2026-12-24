/* Kit Forge: one record → a playable 12-pad EP kit.
   Pick a sound (Saved or Clips) → optional stem split → find every hit → sort them into kicks, snares, hats (closed/open),
   percussion, a bass hit, stabs and a vocal chop → review and swap → upload to the EP and put them on a group's 12 pads
   in your project (vault backup first). */
(() => {
  const {$, h, store, clamp} = App;
  const Lib = App.Lib, N = App.native;
  // EP pad layout (top-left → bottom-right) and what goes where: kicks bottom-left like a drum pad
  const PADS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'ENT'];
  const MIXED = [['hat', 'Hat'], ['ohat', 'Open hat'], ['perc', 'Perc'], ['snare', 'Snare'], ['snare', 'Snare 2'], ['perc', 'Perc 2'],
    ['kick', 'Kick'], ['kick', 'Kick 2'], ['bass', 'Bass'], ['stab', 'Stab'], ['stab', 'Stab 2'], ['vox', 'Vox']];
  // drums only (from a record's drum stem): every pad a drum hit sampled from the record
  const DRUMS = [['hat', 'Hat'], ['ohat', 'Open hat'], ['hat', 'Hat 2'], ['snare', 'Snare'], ['snare', 'Snare 2'], ['perc', 'Clap/perc'],
    ['kick', 'Kick'], ['kick', 'Kick 2'], ['kick', 'Kick 3'], ['perc', 'Perc'], ['snare', 'Snare 3'], ['ohat', 'Open hat 2']];
  let PLAN = MIXED, MODE = 'mixed';
  const MAXLEN = {kick: 0.6, snare: 0.5, hat: 0.18, ohat: 0.8, perc: 0.45, bass: 0.8, stab: 1.0, vox: 1.0};
  const K = {cands: {}, pick: [], rate: 48000, name: 'Forge', busy: false};

  /* ---------- analysis ---------- */
  function fft(re, im) {                       // in place, length power of 2
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t } }
    }
  }
  function feat(x, rate) {
    const n = 2048, re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 0; i < n && i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
    fft(re, im);
    let lo = 0, lm = 0, mid = 0, hi = 0, tot = 0, cen = 0;
    for (let k = 1; k < n / 2; k++) { const f = k * rate / n, m = re[k] * re[k] + im[k] * im[k]; tot += m; cen += f * m;
      if (f < 150) lo += m; else if (f < 800) lm += m; else if (f < 5000) mid += m; else hi += m }
    tot = tot || 1e-9;
    let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
    let end = x.length; const th = pk * 0.03; for (let i = x.length - 1; i > 0; i--) if (Math.abs(x[i]) > th) { end = i; break }
    // noisiness: zero crossings per second over the first 50 ms
    let zc = 0; const m = Math.min(x.length, Math.round(rate * 0.05)); for (let i = 1; i < m; i++) if ((x[i] >= 0) !== (x[i - 1] >= 0)) zc++;
    return {lo: lo / tot, lm: lm / tot, mid: mid / tot, hi: hi / tot, cen: cen / tot, pk, dur: end / rate, zc: zc / (m / rate)};
  }
  function classify(f) {
    const noisy = Math.min(f.zc / 3000, 1), bright = f.cen > 8000 ? 1 : f.cen / 8000;
    const s = {
      kick: f.lo * 2.2 + f.lm * 0.5 - f.hi * 2 - Math.min(f.cen / 2000, 1) - (f.cen > 1500 ? 1.5 : 0),
      snare: noisy * 0.9 + (f.mid + f.lm * 0.6) * 0.9 - f.lo * 1.5 - (f.cen > 9000 ? 0.8 : 0) + (f.cen > 1200 && f.cen < 8000 ? 0.3 : 0),
      hat: f.hi * 1.6 + bright * 0.8 - f.lo * 2 - Math.max(0, f.dur - 0.12) * 3,
      ohat: f.hi * 1.6 + bright * 0.8 - f.lo * 2 + (f.dur > 0.2 ? 0.6 : -0.6),
      perc: 0.35 + f.lm * 0.6 - Math.abs(f.cen - 1500) / 5000
    };
    return s;
  }
  function slice(x, a, b, rate, kind) {
    const len = Math.min(b - a, Math.round((MAXLEN[kind] || 0.6) * rate));
    const s = x.slice(a, a + len); let pk = 0; for (const v of s) pk = Math.max(pk, Math.abs(v));
    const g = pk > 0 ? 0.89 / pk : 1, fi = Math.min(48, s.length >> 4), fo = Math.min(Math.round(rate * 0.012), s.length >> 2);
    for (let i = 0; i < s.length; i++) s[i] *= g;
    for (let i = 0; i < fi; i++) s[i] *= i / fi;
    for (let i = 0; i < fo; i++) s[s.length - 1 - i] *= i / fo;
    let end = s.length; for (let i = s.length - 1; i > 0; i--) if (Math.abs(s[i]) > 0.004) { end = Math.min(s.length, i + 64); break }
    return s.subarray(0, Math.max(64, end));
  }
  function hitsOf(x, rate, count, sens) {
    const cuts = App.Chop.findHits(x, rate, count, sens);
    return cuts.map((a, i) => [a, i + 1 < cuts.length ? cuts[i + 1] : x.length]).filter(([a, b]) => b - a > rate * 0.03);
  }
  function analyse(stems, rate) {
    const C = {kick: [], snare: [], hat: [], ohat: [], perc: [], bass: [], stab: [], vox: []};
    const drums = stems.drums || stems.mix;
    for (const [a, b] of hitsOf(drums, rate, 64, 0.55)) {
      const raw = drums.subarray(a, Math.min(b, a + Math.round(rate * 0.9))), f = feat(raw, rate);
      if (f.pk < 0.02) continue;
      const sc = classify(f);
      let best = 'perc', bv = -1e9; for (const k in sc) if (sc[k] > bv) { bv = sc[k]; best = k }
      if (best === 'ohat' && f.dur < 0.15) best = 'hat';
      if (best === 'hat' && f.dur > 0.3) best = 'ohat';
      C[best].push({kind: best, x: slice(drums, a, b, rate, best), score: bv + f.pk, f});
    }
    // tonal pads: a fixed window from each strong onset (not cut at the next hit), so they're real notes / loop chops
    const tonal = (src, kind) => { if (!src) return;
      for (const [a] of hitsOf(src, rate, 24, 0.4)) { const b = Math.min(src.length, a + Math.round(MAXLEN[kind] * rate)), raw = src.subarray(a, b), f = feat(raw, rate); if (f.pk < 0.03 || b - a < rate * 0.2) continue;
        C[kind].push({kind, x: slice(src, a, b, rate, kind), score: f.pk + Math.min(f.dur, 1), f}) } };
    tonal(stems.bass, 'bass'); tonal(stems.other || stems.mix, 'stab'); tonal(stems.vocals, 'vox');
    for (const k in C) {                         // strongest first, and drop near-duplicates so swaps give real choices
      C[k].sort((p, q) => q.score - p.score);
      const kept = [];
      for (const c of C[k]) if (kept.every(o => Math.abs(o.f.cen - c.f.cen) > 120 || Math.abs(o.f.dur - c.f.dur) > 0.05)) kept.push(c);
      C[k] = kept.slice(0, 12);
    }
    return C;
  }
  /** pick for each pad: the n-th best of its kind, borrowing from neighbours when a kind came up empty */
  const BORROW = {kick: ['perc', 'bass'], snare: ['perc', 'hat'], hat: ['ohat', 'perc'], ohat: ['hat', 'perc'], perc: ['snare', 'hat', 'stab'], bass: ['kick', 'stab'], stab: ['vox', 'perc', 'bass'], vox: ['stab', 'perc']};
  function choose() {
    const used = new Set();
    K.pick = PLAN.map(([kind]) => {
      for (const k of [kind, ...BORROW[kind]]) { const c = (K.cands[k] || []).find(x => !used.has(x)); if (c) { used.add(c); return c } }
      return null;
    });
  }

  /* ---------- flow ---------- */
  function open() {
    const sounds = Lib.list().slice().reverse(), clips = App.Clips?.list?.() || [];
    const st = App.Clips?.stemInfo?.() || {};
    const src = h('select', {'aria-label': 'Source'}, h('option', {value: ''}, '— pick a record or loop —'),
      ...clips.map(c => h('option', {value: 'c:' + c.name}, '🎞 ' + c.name.replace(/\.wav$/i, ''))),
      ...sounds.map(s => h('option', {value: 's:' + s.id}, '♪ ' + s.name + ' · ' + s.dur.toFixed(1) + 's')));
    const useStems = h('input', {type: 'checkbox'}); useStems.checked = !!(st.lib && st.model) && store.get('kf.stems', true);
    let mode = store.get('kf.mode', 'mixed');
    const modeSeg = h('div', {class: 'seg'}, ...[['mixed', 'Full kit (drums, bass, stabs, vox)'], ['drums', 'Drums only']].map(([v, t]) => h('button', {'aria-pressed': String(mode === v), onclick: e => { mode = v; store.set('kf.mode', v); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)) }}, t)));
    App.sheet(b => b.append(h('h3', {}, '🔨 Kit Forge'),
      h('p', {class: 'lbl'}, 'Turns a record or loop into a 12-pad kit: kicks, snares, hats, percussion, a bass hit, stabs and a vocal chop, then puts it on your EP\'s pads.'),
      src, modeSeg,
      h('label', {class: 'chk'}, useStems, st.lib && st.model ? ' Split into stems first (cleaner drums, real bass/stab/vox; takes a few minutes)' : ' Stem split (download the stem model in Sounds → Clips first)'),
      h('div', {class: 'row'}, h('button', {onclick: () => { if (!src.value) return App.toast('Pick something first'); store.set('kf.stems', useStems.checked); start(src.value, useStems.checked && st.lib && st.model, mode) }}, 'Forge'))));
  }
  async function toFloat(ab) { const L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L, m = new Float32Array(ab.length); for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2; return m }
  async function start(v, stems, mode = 'mixed') {
    if (K.busy) return; K.busy = true;
    MODE = mode; PLAN = mode === 'drums' ? DRUMS : MIXED;
    try {
      let clip = null, ab;
      if (typeof v === 'object') { ab = v.ab; K.name = (v.name || 'Dig').slice(0, 10) }
      else if (v.startsWith('c:')) { clip = v.slice(2); K.name = clip.replace(/\.wav$/i, '').slice(0, 10) }
      else { const id = +v.slice(2); ab = await Lib.buffer(id); K.name = (Lib.name(id) || 'Forge').slice(0, 10) }
      if (stems) {
        if (!clip) { App.toast('Preparing for the stem split…', 1200); clip = await App.Clips.fromBuffer(ab, K.name + '-forge') }
        const started = App.Clips.split(clip, async e => {
          try {
            if (!e.ok) { K.busy = false; return App.toast(e.error === 'cancelled' ? 'Split cancelled' : e.error, 4000) }
            const S = {}, names = e.files.map(f => f.split('/').pop());
            for (const k of MODE === 'drums' ? ['drums'] : ['drums', 'bass', 'vocals', 'other']) { const f = names.find(n => n.endsWith('-' + k + '.wav')); if (f) { const b = await App.Clips.decode(f); K.rate = b.sampleRate; S[k] = await toFloat(b) } }
            await finish(S);
          } catch (x) { K.busy = false; App.toast("Kit Forge: " + (x.message || x), 4000) }
        });
        if (!started) K.busy = false;
        return;
      }
      if (clip) ab = await App.Clips.decode(clip);
      K.rate = ab.sampleRate; finish({mix: await toFloat(ab)});
    } catch (e) { K.busy = false; App.toast('Kit Forge: ' + (e.message || e), 4000) }
  }
  function finish(stems) {
    App.toast('Finding and sorting the hits…', 1500);
    setTimeout(() => {
      K.cands = analyse(stems, K.rate); choose(); K.busy = false;
      if (K.pick.every(p => !p)) return App.toast('No usable hits found in that sound');
      review();
    }, 40);
  }
  let src = null;
  function play(c) {
    if (!c) return; try { src?.stop() } catch {}
    const ctx = App.ac(), b = ctx.createBuffer(1, c.x.length, K.rate); b.getChannelData(0).set(c.x);
    src = ctx.createBufferSource(); src.buffer = b; src.connect(App.bus()); src.start();
  }
  function swap(i) {
    const [kind] = PLAN[i], pool = [kind, ...BORROW[kind]].flatMap(k => K.cands[k] || []);
    if (!pool.length) return;
    const taken = new Set(K.pick.filter((p, j) => j !== i));
    const cur = pool.indexOf(K.pick[i]);
    for (let s = 1; s <= pool.length; s++) { const c = pool[(cur + s) % pool.length]; if (!taken.has(c)) { K.pick[i] = c; break } }
    play(K.pick[i]); review();
  }
  function review() {
    const nm = h('input', {value: K.name, maxLength: 10, 'aria-label': 'Kit name'});
    const proj = h('select', {'aria-label': 'Project'}, ...Array.from({length: 9}, (_, i) => h('option', {value: i + 1, selected: i + 1 === store.get('kf.proj', 1)}, 'Project ' + (i + 1))));
    const grp = h('select', {'aria-label': 'Group'}, ...['a', 'b', 'c', 'd'].map(g => h('option', {value: g, selected: g === store.get('kf.group', 'a')}, 'Group ' + g.toUpperCase())));
    App.sheet(b => b.append(h('h3', {}, '🔨 ' + K.name + ' · 12 pads'),
      h('p', {class: 'lbl'}, 'Tap a pad to hear it, ↻ for the next take of that kind.'),
      h('div', {class: 'kfgrid'}, ...PLAN.map(([kind, label], i) => { const c = K.pick[i];
        return h('div', {class: 'kfpad' + (c ? '' : ' empty')},
          h('button', {class: 'kfplay', onclick: () => play(c)}, h('b', {}, PADS[i]), h('span', {}, c ? label : '—'), h('small', {}, c ? (c.x.length / K.rate).toFixed(2) + 's' : '')),
          h('button', {class: 'kfswap', onclick: () => swap(i), 'aria-label': 'Swap ' + label}, '↻')) })),
      h('div', {class: 'row'}, h('label', {class: 'lbl'}, 'Name ', nm)),
      h('div', {class: 'row'}, proj, grp),
      h('p', {class: 'lbl'}, 'Forge uploads the 12 sounds into free EP slots, then puts them on that group\'s pads in that project. The project is backed up to the vault first, and occupied slots are never overwritten.'),
      h('div', {class: 'row'}, h('button', {onclick: () => { K.name = nm.value || K.name; store.set('kf.proj', +proj.value); store.set('kf.group', grp.value); forge(+proj.value, grp.value) }}, '🔨 Forge to the EP'),
        h('button', {class: 'nf', onclick: () => { K.name = nm.value || K.name; saveOnly() }}, 'Save to Saved only'))));
  }
  async function toLib() {
    const ids = [];
    for (let i = 0; i < 12; i++) { const c = K.pick[i]; if (!c) { ids.push(null); continue }
      const pcm = await Lib.fromFloat(c.x, K.rate);
      ids.push(await Lib.add({name: (K.name + ' ' + PLAN[i][1]).slice(0, 20), pcm, src: 'forge', folder: 'Kit ' + K.name})) }
    return ids;
  }
  async function saveOnly() { App.closeSheet(); const ids = await toLib(); App.toast('Saved ' + ids.filter(Boolean).length + ' sounds to Saved') }
  async function forge(p, g) {
    App.closeSheet();
    const ids = await toLib(), real = ids.filter(Boolean);
    App.toast('Uploading ' + real.length + ' sounds to the EP…', 2000);
    await App.KO.uploadMany(real, 7, async plan => {          // bank 7 = "Yours", the user range
      const slotOf = new Map(plan.map(([id, slot]) => [id, slot]));
      if (slotOf.size < real.length) App.toast('Only ' + slotOf.size + ' of ' + real.length + ' fit in free slots', 3500);
      try { await assign(p, g, ids.map(id => id && slotOf.has(id) ? {slot: slotOf.get(id), frames: (Lib.list().find(s => s.id === id)?.dur || 0) * Lib.RATE} : null)); App.toast('🔨 Kit forged: project ' + p + ', group ' + g.toUpperCase(), 3500) }
      catch (e) { App.toast('Sounds are on the EP, but assigning pads failed: ' + (e.message || e), 5000) }
    });
  }
  /* write pads/{g}/p01..p12: slot + the whole playback region together (never the slot alone, see the format notes) */
  async function assign(p, g, pads, force) {
    const V = App.Vault, E = App.EPProject; let used = null;
    const back = await V.editProject(p, 'Kit Forge on group ' + g.toUpperCase(), async (tar, ms) => {
    const changes = {}; used = force || await E.order(p, tar);
    pads.forEach((d, i) => {
      if (!d) return;
      const name = 'pads/' + g + '/p' + String(E.tarPad(i, used) + 1).padStart(2, '0'), m = ms.find(x => x.name === name);
      const r = m && m.size >= 26 ? tar.slice(m.start, m.start + m.size) : new Uint8Array(26);
      const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
      r[0] = 0; dv.setUint16(1, d.slot, true);
      dv.setUint32(4, 0, true); dv.setUint32(8, Math.round(d.frames), true);
      dv.setFloat32(12, 120, true); r[16] = 100; r[17] = 0; r[19] = 0; r[20] = 255; r[21] = 0;
      r[22] = (i === 0 || i === 1) ? 1 : 0;                   // closed + open hat choke each other
      r[23] = 0; r[24] = 60; if (r.length > 26) r[26] = 0;
      changes[name] = r;
    });
    return changes;
    });
    // now there are 12 different sounds on those pads, the EP can tell us for sure which way round it counts them
    if (!force) { const now = await E.order(p, back, true); if (now !== used) await assign(p, g, pads, now) }
  }
  /** Dig: a record (or a stretch of it) → its drum stem → each kick, snare and hat sampled onto 12 pads */
  function fromBuffer(ab, name, o = {}) { const st = App.Clips?.stemInfo?.() || {}; start({ab, name}, o.stems !== false && !!(st.lib && st.model), o.mode || 'drums') }
  App.KitForge = {open, fromBuffer, get _state() { return K }};
  // entry points: KO II tab button and Saved
  setTimeout(() => {
    const row = $('kUp')?.parentNode; if (row) row.append(h('button', {class: 'nf', onclick: open}, '🔨 Kit Forge'));
  }, 0);
})();
