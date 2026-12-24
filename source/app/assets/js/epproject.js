/* KO II → Project: a whole EP project on screen (pads, patterns, scenes), pad settings you can change, and Seq → EP.
   - Pad settings are changed one pad at a time through the EP's own pad records ("metadata"), then read back, so the
     screen shows what the EP really kept. The project is backed up to the Vault before the first change.
   - Patterns and scenes are changed inside the project file by Vault.editProject (fresh copy, backup, write, read back).
   - The song list and project settings are left exactly as the EP wrote them: their layout isn't documented well enough to write. */
(() => {
  const {$, h, store, clamp, on} = App;
  const LAY = App.Pads.LAY, GR = ['a', 'b', 'c', 'd'], V = () => App.Vault, P = () => App.KO.proto;

  /* ---------- which way round the EP numbers its pads ----------
     Two orders are in use: pad records on the wire count from the top left (1 = "7"), while project files are said to count
     from the bottom left (p01 = "."). Rather than trust that, compare the two on this EP: the sound on each pad settles it. */
  const flip = i => (3 - Math.floor(i / 3)) * 3 + i % 3;
  const tarPad = (visual, order) => order === 'top' ? visual : flip(visual);      // place on screen (0 = "7") → number in the file (0-based)
  const vis = tarPad;                                                             // the same swap undoes itself
  const padFid = (p, g, visual) => 3200 + (p - 1) * 1000 + g * 100 + visual + 1;
  const rec = (tar, ms, g, n) => { const m = ms.find(x => x.name === 'pads/' + GR[g] + '/p' + String(n + 1).padStart(2, '0')); return m && m.size >= 26 ? tar.subarray(m.start, m.start + m.size) : null };
  const slotOf = r => r ? r[1] | r[2] << 8 : 0;
  async function order(p, tar, fresh) {
    const known = store.get('epPadOrder', null); if (known && !fresh) return known;
    const ms = V().members(tar); let top = 0, bottom = 0;
    for (let g = 0; g < 4 && !(Math.abs(top - bottom) > 2); g++) {
      const file = Array.from({length: 12}, (_, n) => slotOf(rec(tar, ms, g, n)));
      if (file.every((s, i) => s === file[flip(i)])) continue;                    // the same either way round: tells us nothing
      const live = await P().session(async () => { await P().init(); const a = []; for (let i = 0; i < 12; i++) a.push(+(await P().getMeta(padFid(p, g, i))).sym || 0); return a });
      for (let i = 0; i < 12; i++) { if (file[i] === file[flip(i)]) continue; if (live[i] === file[i]) top++; if (live[i] === file[flip(i)]) bottom++ }
    }
    if (top === bottom) return known || 'bottom';                                 // nothing to compare yet: the documented order, not remembered
    const o = top > bottom ? 'top' : 'bottom'; store.set('epPadOrder', o); return o;
  }

  /* ---------- OS 2.6: pads with their own MIDI channel ---------- */
  function learnChannels(tar, ord) {
    const ms = V().members(tar), raw = [], count = {};
    for (let g = 0; g < 4; g++) for (let i = 0; i < 12; i++) { const r = rec(tar, ms, g, tarPad(i, ord)); if (r) { raw.push([g, LAY[i][1], r[3], r[24]]); count[r[3]] = (count[r[3]] || 0) + 1 } }
    // "no channel" is whatever most pads have; channels count from 1 when that is 0, from 0 when it's a marker like 255
    const none = +Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0], map = {};
    if (raw.length) for (const [g, o, c, root] of raw) { const ch = c === none ? -1 : none === 0 ? c - 1 : c; if (ch >= 0 && ch < 16) map[g + ':' + o] = {ch, n: root || 60} }
    store.set('epPadCh', map); applyChannels();
  }
  function applyChannels() {
    App.epCh.clear(); if (!App.KO.osAtLeast(2, 6)) return;                         // before 2.6 those pads still answered the note map
    const all = Object.assign({}, store.get('epPadCh', {}), store.get('epPadChMine', {}));
    for (const k in all) if (all[k]) App.epCh.set(k, all[k]);
  }

  /* ---------- scenes: 99 six-byte chunks [A, B, C, D, beats, unit]; unused ones are 0 0 0 0 4 4 ---------- */
  function scenesOf(tar, ms = V().members(tar)) {
    const m = ms.find(x => x.name === 'scenes'); if (!m) return null;
    const b = tar.subarray(m.start, m.start + m.size), units = [1, 2, 4, 8, 16, 32];
    for (let at = 0; at <= 24 && at + 594 <= b.length; at++) {
      let n = 0, ok = true;
      for (let k = 0, open = true; k < 99 && ok; k++) {
        const c = b.subarray(at + k * 6, at + k * 6 + 6), set = c[0] || c[1] || c[2] || c[3];
        if (!c[4] || c[4] > 64 || !units.includes(c[5])) ok = false;
        else if (set) { if (!open || c[0] > 99 || c[1] > 99 || c[2] > 99 || c[3] > 99 || !(c[0] && c[1] && c[2] && c[3])) ok = false; else n++ }
        else open = false;
      }
      if (ok && n) return {at, n, list: Array.from({length: n}, (_, k) => [...b.subarray(at + k * 6, at + k * 6 + 4)]), sig: Array.from({length: n}, (_, k) => b[at + k * 6 + 4] + '/' + b[at + k * 6 + 5])};
    }
    return null;                                                                  // not laid out as expected: don't show, don't write
  }
  const patId = (g, n) => 'patterns/' + GR[g] + String(n).padStart(2, '0');
  /** Point scenes at other patterns. edits = [[scene, group, pattern]]. Every pattern a changed scene uses is made sure to exist. */
  function sceneChange(tar, ms, edits, adding = {}) {
    const sc = scenesOf(tar, ms); if (!sc) throw new Error('This project\'s scenes aren\'t laid out as expected, so they were left alone');
    const m = ms.find(x => x.name === 'scenes'), b = tar.slice(m.start, m.start + m.size), out = {};
    for (const [k, g, n] of edits) { if (k >= sc.n || n < 1 || n > 99) throw new Error('Scene ' + (k + 1) + ' isn\'t in this project any more'); b[sc.at + k * 6 + g] = n }
    for (const k of new Set(edits.map(e => e[0]))) for (let g = 0; g < 4; g++) { const id = patId(g, b[sc.at + k * 6 + g]); if (!adding[id] && !ms.some(x => x.name === id)) out[id] = Uint8Array.of(0, 1, 0, 0) }
    out.scenes = b; return out;
  }

  /* ================= the Project page ================= */
  const S = {p: 0, g: 0, tar: null, ms: [], ord: null, pads: {}, busy: false, edits: {}, safe: new Set(), read: false};
  const box = h('div', {id: 'kProject'}); $('t-ko').append(box);
  const say = (t, bad) => App.KO.msg(t, bad);
  const slots = () => App.KO.slots || [];
  const sname = id => id ? slots().find(s => s.id === id)?.name || 'slot ' + id : '';
  async function active() { return P().session(async () => { await P().init(); const a = +(await P().getMeta(P().PROJECTS)).active || 0; const p = Math.round((a - 3000) / 1000) + 1; return p >= 1 && p <= 9 && 3000 + (p - 1) * 1000 === a ? p : 0 }) }
  async function load(p) {
    if (S.busy) return; if (viaR1()) return; if (!App.out) return App.toast('Connect the K.O. II first');
    S.busy = true; S.read = true; draw();
    try {
      if (!App.KO.slots) { await App.KO.refresh(); if (!App.KO.slots) { S.busy = false; return draw() } }
      if (!p) p = S.p || await active() || 1;
      say('Reading project ' + p + '…');
      const tar = await V().readProject(p); S.p = p; S.tar = tar; S.ms = V().members(tar); S.pads = {}; S.edits = {};
      S.ord = await order(p, tar);
      if (await active() === p) learnChannels(tar, S.ord);
      await loadGroup(S.g); say('Project ' + p + '. Tap a pad to change it.');
    } catch (e) { S.tar = null; App.KO.fail(e) }
    S.busy = false; draw();
  }
  async function loadGroup(g) {
    if (S.pads[g]) return; const p = S.p;
    const a = await P().session(async () => { await P().init(); const a = []; for (let i = 0; i < 12; i++) a.push(await P().getMeta(padFid(p, g, i))); return a });
    if (S.p === p) S.pads[g] = a;
  }
  function draw() {
    if (box.hidden) return;
    const sel = h('select', {'aria-label': 'Project', disabled: S.busy}, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(p => h('option', {value: p, selected: p === (S.p || 1)}, 'Project ' + p)));
    sel.onchange = () => load(+sel.value);
    const kids = [h('div', {class: 'row'}, sel, h('button', {class: 'nf', 'aria-label': 'Read the project again', disabled: S.busy, onclick: () => load(S.read ? S.p : 0)}, S.busy ? '…' : S.tar ? '↻' : 'Read'), h('button', {class: 'nf', onclick: () => V().sheet()}, 'Vault'))];
    if (S.tar) {
      const pads = S.pads[S.g];
      kids.push(h('div', {class: 'seg'}, ...GR.map((g, i) => h('button', {'aria-pressed': String(i === S.g), onclick: async () => { S.g = i; draw(); if (!S.pads[i]) try { await loadGroup(i); draw() } catch (e) { App.KO.fail(e) } }}, g.toUpperCase()))),
        h('div', {class: 'epgrid'}, ...LAY.map(([t, o], i) => { const m = pads?.[i], id = +m?.sym || 0, ch = App.epCh.get(S.g + ':' + o);
          return h('button', {class: 'eppad' + (id ? '' : ' empty'), disabled: !m, onclick: () => padSheet(S.g, i)}, h('b', {}, t), h('span', {}, !m ? '…' : id ? sname(id) : 'empty'), ch ? h('small', {}, 'ch ' + (ch.ch + 1)) : '') })));
      const pats = S.ms.filter(m => /^patterns\/[a-d]\d\d$/.test(m.name)).map(m => ({id: m.name.slice(9), n: S.tar[m.start + 2], bars: S.tar[m.start + 1] || 1, more: (m.size - 4) / 8 > S.tar[m.start + 2]}));
      kids.push(h('h3', {}, 'Patterns · group ' + GR[S.g].toUpperCase()),
        h('div', {class: 'eppats'}, ...pats.filter(x => x.id[0] === GR[S.g]).map(x => h('button', {onclick: () => App.Beats.at(S.p, x.id)}, x.id.slice(1), h('small', {}, x.bars + (x.bars > 1 ? ' bars' : ' bar') + ' · ' + (x.more ? '255+' : x.n)))),
          h('button', {onclick: () => App.Seq && toEP()}, '+ from Seq')),
        h('p', {class: 'lbl'}, 'Tap a pattern to edit its hits.'));
      const sc = scenesOf(S.tar, S.ms);
      kids.push(h('h3', {}, 'Scenes'));
      if (!sc) kids.push(h('p', {class: 'lbl'}, 'This project\'s scenes aren\'t in a layout Eepy Pal knows, so they\'re left alone.'));
      else {
        const dirty = Object.keys(S.edits).length;
        kids.push(h('div', {class: 'epscenes'}, h('b', {}, ''), ...['A', 'B', 'C', 'D'].map(x => h('b', {}, x)),
          ...sc.list.flatMap((c, k) => [h('b', {title: sc.sig[k]}, 'S' + (k + 1)), ...c.map((n, g) => {
            const cur = S.edits[k + ':' + g] ?? n, have = pats.filter(x => x.id[0] === GR[g]).map(x => +x.id.slice(1)); if (!have.includes(cur)) have.unshift(cur);
            const s = h('select', {'aria-label': 'Scene ' + (k + 1) + ' group ' + GR[g].toUpperCase()}, ...have.map(v => h('option', {value: v, selected: v === cur}, String(v).padStart(2, '0'))));
            s.onchange = () => { if (+s.value === n) delete S.edits[k + ':' + g]; else S.edits[k + ':' + g] = +s.value; draw() }; return s })])),
          dirty ? h('div', {class: 'row'}, h('button', {class: 'on', disabled: S.busy, onclick: saveScenes}, 'Save scenes to the EP'), h('button', {class: 'nf', onclick: () => { S.edits = {}; draw() }}, 'Undo')) : '',
          h('p', {class: 'lbl'}, 'Pick which pattern each group plays in a scene. New scenes and the song order are still made on the EP.'));
      }
    } else if (!S.busy) kids.push(h('p', {class: 'lbl'}, 'See and change what\'s on every pad, the patterns and the scenes. Reading takes a few seconds and doesn\'t change anything.'));
    box.replaceChildren(...kids);
  }
  async function saveScenes() {
    const ed = Object.entries(S.edits).map(([k, v]) => [...k.split(':').map(Number), v]); if (!ed.length || S.busy) return;
    S.busy = true; draw();
    try { S.tar = await V().editProject(S.p, 'editing scenes', (tar, ms) => sceneChange(tar, ms, ed)); S.ms = V().members(S.tar); S.edits = {}; App.KO.prog(null); say('Scenes saved. Give the EP a few seconds before pressing play.') } catch (e) { App.KO.fail(e) }
    S.busy = false; draw();
  }

  /* ---------- one pad ---------- */
  const ROOT = n => App.Chord.NN[n % 12] + (Math.floor(n / 12) - 1);
  async function padSheet(g, i) {
    const p = S.p, fid = padFid(p, g, i), name = GR[g].toUpperCase() + ' pad ' + LAY[i][0], before = Object.assign({}, S.pads[g][i]);
    let m = Object.assign({}, before), changed = false, working = false;
    const chans = {};                                                              // sound slot → channels (stereo files hold two samples per frame)
    const learn = async () => { const id = +m.sym || 0; if (!id || chans[id]) return; try { chans[id] = +(await P().session(async () => { await P().init(); return P().getMeta(id) })).channels || 1; paint() } catch {} };
    const body = h('div'), st = h('p', {class: 'lbl', role: 'status'});
    /** Change settings on the EP, then show what it kept. */
    async function set(o) {
      if (working) return App.toast('Still saving the last change', 900);
      working = true; st.classList.remove('bad'); st.textContent = S.safe.has(p) ? 'Saving…' : 'Backing up project ' + p + ' first…';
      try {
        m = await V().queue(async () => {                                         // waits for any project write in progress, which would undo it
          if (!S.safe.has(p)) { await V().backup({name: 'Auto · before pad changes in project ' + p, sounds: false, kind: 'auto', projects: [p]}); S.safe.add(p) }
          return P().session(async () => { await P().init(); await V().setSmall(fid, o); return P().getMeta(fid) }, true);
        });
        S.pads[g][i] = m; changed = true;
        const lost = Object.keys(o).filter(k => typeof o[k] === 'number' ? !(Math.abs(+m[k] - o[k]) < 0.02) : m[k] !== o[k]);
        st.textContent = lost.length ? 'The EP didn\'t take that change, so it\'s back as it was.' : '✓ Saved on the EP'; st.classList.toggle('bad', !!lost.length);
      } catch (e) { st.textContent = e.message || String(e); st.classList.add('bad') }
      working = false; App.KO.prog(null); paint();
    }
    const num = (label, k, min, max, def, step = 1, fmt = String) => { const v = +(m[k] ?? def), o = h('output', {}, fmt(v)), r = h('input', {type: 'range', min, max, step, value: v}); r.oninput = () => { o.textContent = fmt(+r.value) }; r.onchange = () => set({[k]: +r.value}); return h('label', {}, label + ' ', o, r) };
    const pickOne = (label, k, opts, def) => h('div', {}, h('div', {class: 'lbl'}, label), h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': String((m[k] ?? def) === v), onclick: () => set({[k]: v})}, t))));
    function paint() {
      const id = +m.sym || 0, s = slots().find(x => x.id === id), k = g + ':' + LAY[i][1], ch = App.epCh.get(k);
      const len = s && chans[id] ? Math.floor(s.size / 2 / chans[id]) : 0, kids = [
        h('div', {class: 'row'}, h('button', {disabled: !id, onclick: () => { const r = App.epRoute(g, LAY[i][1]); App.hit(r.n, 110, r.ch, 0, 600) }}, '▶ Play the pad'), h('button', {onclick: () => pickSound()}, id ? String(id).padStart(3, '0') + ' ' + sname(id) : 'Pick a sound…')), st];
      if (id) {
        const max = Math.max(1, len), a = +(m['sound.loopstart'] ?? -1), z = +(m['sound.loopend'] ?? -1), sec = v => (v / 46875).toFixed(2) + ' s';
        kids.push(num('Volume', 'sound.amplitude', 0, 100, 100), num('Pitch', 'sound.pitch', -12, 12, 0, 0.1, v => (v > 0 ? '+' : '') + v.toFixed(1)), num('Pan', 'sound.pan', -16, 16, 0, 1, v => v ? (v < 0 ? 'L' : 'R') + Math.abs(v) : 'centre'),
          pickOne('Plays', 'sound.playmode', [['oneshot', 'Oneshot'], ['key', 'Key'], ['legato', 'Legato']], 'oneshot'),
          num('Attack', 'envelope.attack', 0, 255, 0), num('Release', 'envelope.release', 0, 255, 255),
          pickOne('Time stretch', 'time.mode', [['off', 'Off'], ['bpm', 'BPM'], ['bar', 'Bars']], 'off'),
          m['time.mode'] === 'bpm' ? h('label', {}, 'Sound\'s own BPM', (() => { const x = h('input', {type: 'number', min: 1, max: 200, step: 0.1, value: m['sound.bpm'] ?? 120}); x.onchange = () => set({'sound.bpm': clamp(+x.value || 120, 1, 200)}); return x })()) : '',
          num('Root note', 'sound.rootnote', 0, 127, 60, 1, ROOT));
        const from = h('input', {type: 'range', min: 0, max: max, value: a < 0 ? 0 : a}), to = h('input', {type: 'range', min: 0, max: max, value: z < 0 ? max : z}), fo = h('output', {}, sec(+from.value)), too = h('output', {}, sec(+to.value));
        from.oninput = () => { if (+from.value > +to.value - 200) from.value = Math.max(0, +to.value - 200); fo.textContent = sec(+from.value) }; to.oninput = () => { if (+to.value < +from.value + 200) to.value = Math.min(max, +from.value + 200); too.textContent = sec(+to.value) };
        from.onchange = () => set({'sound.loopstart': +from.value}); to.onchange = () => set({'sound.loopend': +to.value});
        if (len) kids.push(h('h3', {}, 'Trim'), h('label', {}, 'Start ', fo, from), h('label', {}, 'End ', too, to));
      }
      const chs = h('select', {}, h('option', {value: ''}, 'As read from the EP' + (ch && !store.get('epPadChMine', {})[k] ? ' (channel ' + (ch.ch + 1) + ')' : '')), h('option', {value: '-1'}, 'None (note map)'), ...Array.from({length: 16}, (_, c) => h('option', {value: c}, 'Channel ' + (c + 1))));
      const mine = store.get('epPadChMine', {}); chs.value = k in mine ? String(mine[k] ? mine[k].ch : -1) : '';
      chs.onchange = () => { const x = store.get('epPadChMine', {}); if (chs.value === '') delete x[k]; else x[k] = +chs.value < 0 ? null : {ch: +chs.value, n: +m['sound.rootnote'] || 60}; store.set('epPadChMine', x); applyChannels(); paint(); draw() };
      if (App.KO.osAtLeast(2, 6)) kids.push(h('h3', {}, 'MIDI channel'), h('p', {class: 'lbl'}, 'On OS ' + (store.get('epInfo', {}).os || '2.6') + ' a pad with its own channel only answers on that channel. Eepy Pal reads it from the EP; if this pad stays silent, set it here. This doesn\'t change the EP.'), chs,
        ch ? h('button', {onclick: () => { App.Chord.settings.ch = ch.ch; store.set('chords', App.Chord.settings); App.toast('Chords now play this pad (channel ' + (ch.ch + 1) + ')', 1600) }}, 'Play my chords on this pad') : '');
      kids.push(h('div', {class: 'row'}, h('button', {disabled: !changed, onclick: () => { const o = {}; for (const x in before) if (JSON.stringify(before[x]) !== JSON.stringify(m[x]) && /^(sym|sound\.|envelope\.|time\.)/.test(x)) o[x] = before[x]; Object.keys(o).length ? set(o) : App.toast('Nothing to undo', 900) }}, '↶ Undo my changes'), h('button', {onclick: () => App.closeSheet()}, 'Done')));
      body.replaceChildren(...kids); learn();
    }
    function pickSound() {
      const q = h('input', {placeholder: 'Search the sounds on the EP', 'aria-label': 'Search'}), list = h('div');
      const fill = () => { const t = q.value.toLowerCase(); list.replaceChildren(...slots().filter(s => !t || s.name.toLowerCase().includes(t) || String(s.id) === t).slice(0, 150).map(s => h('div', {class: 'row'},
        h('button', {class: 'hit', onclick: () => { paint(); set({sym: s.id}) }}, String(s.id).padStart(3, '0') + ' ' + s.name), h('button', {class: 'nf', 'aria-label': 'Hear ' + s.name, onclick: () => App.KO.playSlot(s.id).catch(e => App.toast(e.message, 2000))}, '▶')))) };
      q.oninput = fill; fill(); body.replaceChildren(h('div', {class: 'row'}, q, h('button', {class: 'nf', onclick: paint}, 'Back')), list);
    }
    App.sheet(b => b.append(h('h3', {}, 'Project ' + p + ' · ' + name), body), () => draw()); paint();
  }

  /* ================= Seq → EP ================= */
  /** Captured events → {group: pattern bytes}. dest says which pad plays chords / melody / cues. */
  function compile(cap, dest, ord) {
    const end = cap.bars * 384, by = {}, info = {r1: 0, cut: 0};
    for (const e of cap.ev) {
      if (e.r1) { info.r1++; continue }
      const d = e.g != null ? {g: e.g, o: e.o, n: 60} : Object.assign({n: e.n}, dest[e.src]); if (d.g == null) continue;
      const tick = Math.round(e.at / cap.stepMs * 24); if (tick >= end) { info.cut++; continue }
      const pad = tarPad(LAY.findIndex(x => x[1] === d.o), ord), dur = clamp(Math.round(e.len / cap.stepMs * 24), 1, 65535);
      (by[d.g] = by[d.g] || new Map()).set(tick + ':' + pad + ':' + d.n, {tick, pad, note: clamp(d.n, 0, 127), vel: clamp(Math.round(e.v), 1, 127), dur, flag: 0});
    }
    const out = {};
    for (const g in by) { const notes = [...by[g].values()]; if (notes.length > 255) throw new Error('Group ' + GR[g].toUpperCase() + ' has ' + notes.length + ' hits in ' + cap.bars + ' bars and an EP pattern sent from here holds 255. Use a shorter pattern' + (dest.euclid ? '' : ', or put chords and melody on another group')); out[g] = {bytes: App.Beats.encode({bars: cap.bars, auto: [], notes}), hits: notes.length} }
    return {groups: out, info};
  }
  // the phone link carries notes one way only, so files can't be read or written through it
  const viaR1 = () => { if (App.out?.id !== 'r1link') return false; App.toast('The K.O. II is on the R1: do this on the R1, or from Dream Deck. The phone link only carries notes and sound.', 4500); return true };
  function toEP() {
    if (viaR1()) return;
    if (!App.out) return App.toast('Connect the K.O. II first');
    if (!App.native?.vaultBegin) return App.toast('This works in the app, where the Vault can back up the EP first', 2500);
    if (V().busy) return App.toast('The EP is busy with something else');
    const euclid = App.Euclid.S.view === 'euclid', song = App.Seq.song, o = Object.assign({chords: '3:9', mel: '2:9', cues: '2:9', bars: 4}, store.get('seqToEP', {}));
    let what = 'this', tar = null, ms = [], ord = null, p = 0, start = 0, scene = -1, live = true, sending = false, st = 'Reading the EP…', bad = false, done = false;
    if (App.Seq.playing) App.Seq.stop();
    const body = h('div'), caps = () => {
      if (euclid) return [App.Euclid.capture(o.bars)];
      const list = what === 'song' ? [...new Set(song)] : [App.Seq.cur]; return list.map(i => App.Seq.capture(App.Seq.patternAt(i)));
    };
    let got = caps();                                                             // chance is rolled once here, so what you see is what gets sent
    const has = src => got.some(c => c.ev.some(e => e.src === src && !e.r1));
    const dest = () => { const d = {euclid}; for (const k of ['chords', 'mel', 'cues']) { const [g, x] = o[k].split(':').map(Number); d[k] = {g, o: x} } return d };
    const patsOf = g => ms.filter(m => m.name.startsWith('patterns/' + GR[g])).map(m => +m.name.slice(10));
    const firstFree = gs => { for (let n = 1; n + got.length <= 100; n++) if (gs.every(g => got.every((_, j) => !patsOf(g).includes(n + j)))) return n; return 1 };
    let made = null;
    function build() { try { made = got.map(c => compile(c, dest(), ord || 'bottom')); bad = false } catch (e) { made = null; st = e.message; bad = true } }
    const used = () => [...new Set((made || []).flatMap(m => Object.keys(m.groups).map(Number)))].sort();
    async function read(q) {
      sending = true; paint();
      try { p = q || await active() || 1; tar = await V().readProject(p); if (!tar.length) throw new Error('Project ' + p + ' has never been used. Open it on the EP first'); ms = V().members(tar); ord = await order(p, tar); scene = -1; build(); start = firstFree(used()); if (made) { st = ''; bad = false } } catch (e) { tar = null; st = e.message; bad = true }
      sending = false; if (live) paint();
    }
    function padPick(k, label) {
      const s = h('select', {}, ...GR.flatMap((g, gi) => LAY.map(([t, x], i) => { const r = tar && rec(tar, ms, gi, tarPad(i, ord)), id = slotOf(r); return h('option', {value: gi + ':' + x, selected: o[k] === gi + ':' + x}, g.toUpperCase() + ' ' + t + (id ? ' · ' + (sname(id)) : ' · empty')) })));
      s.onchange = () => { o[k] = s.value; store.set('seqToEP', o); build(); if (made) { st = ''; start = firstFree(used()) } paint() }; return h('label', {}, label, s);
    }
    async function send() {
      if (sending || !tar || !made) return; sending = true; st = 'Backing up project ' + p + ', then sending…'; bad = false; paint();
      try {
        tar = await V().editProject(p, 'Seq → EP', (now, nms) => {
          const ch = {}; made.forEach((m, j) => { for (const g in m.groups) ch[patId(+g, start + j)] = m.groups[g].bytes });
          if (scene >= 0 && made.length === 1) Object.assign(ch, sceneChange(now, nms, used().map(g => [scene, g, start]), ch));
          return ch;
        });
        ms = V().members(tar); done = true; App.KO.prog(null); if (S.p === p) { S.tar = tar; S.ms = ms }
        const nm = made.length > 1 ? 'patterns ' + start + '–' + (start + made.length - 1) : 'pattern ' + start;
        st = '✓ On the EP: ' + nm + ' in group' + (used().length > 1 ? 's ' : ' ') + used().map(g => GR[g].toUpperCase()).join(', ') + ' of project ' + p + '. ' + (scene >= 0 ? 'Go to scene ' + (scene + 1) + ' and press play.' : 'On the EP, hold each group button and press + or − to get to ' + start + ', then play.');
      } catch (e) { bad = true; st = e.wrote ? e.message : 'Not sent: ' + e.message + (/nothing/i.test(e.message) ? '.' : '. Nothing on the EP was changed.') }
      sending = false; if (live) paint(); else App.toast(st, 4000); draw();
    }
    function paint() {
      const us = used(), sc = tar && scenesOf(tar, ms), over = us.flatMap(g => got.map((_, j) => start + j).filter(n => patsOf(g).includes(n)).map(n => GR[g].toUpperCase() + String(n).padStart(2, '0')));
      const mk = (vals, cur, f, lab) => { const s = h('select', {disabled: sending}, ...vals.map(([v, t]) => h('option', {value: v, selected: String(v) === String(cur)}, t))); s.onchange = () => f(s.value); return h('label', {}, lab, s) };
      const again = () => { got = caps(); done = false; build(); if (made) { st = ''; start = firstFree(used()) } paint() };
      const skipped = (made || []).reduce((n, m) => n + m.info.r1, 0), rolls = got.length && (euclid || (what === 'song' ? [...new Set(song)] : [App.Seq.cur]).some(i => Object.values(App.Seq.patternAt(i).tracks).some(t => Object.values(t).some(x => x.c < 100))));
      const kids = [h('p', {class: 'lbl'}, euclid ? 'Writes this Euclid groove into a real EP pattern. No recording needed.' : 'Writes your steps, chords, melody and cues into real EP patterns. No recording needed.')];
      if (euclid) kids.push(mk([1, 2, 4, 8].map(b => [b, b + (b > 1 ? ' bars' : ' bar')]), o.bars, v => { o.bars = +v; store.set('seqToEP', o); again() }, 'How much'));
      else if (song.length > 1) kids.push(mk([['this', 'Pattern ' + (App.Seq.cur + 1)], ['song', 'Every pattern in the song (' + new Set(song).size + ')']], what, v => { what = v; scene = -1; again() }, 'Send'));
      if (tar) {
        kids.push(mk([1, 2, 3, 4, 5, 6, 7, 8, 9].map(x => [x, 'Project ' + x]), p, v => read(+v), 'Into'),
          mk(Array.from({length: 100 - got.length}, (_, i) => [i + 1, 'Pattern ' + (i + 1) + (us.some(g => patsOf(g).includes(i + 1)) ? ' (in use)' : '')]), start, v => { start = +v; done = false; paint() }, got.length > 1 ? 'Starting at' : 'As'));
        if (has('chords')) kids.push(padPick('chords', 'Chords play on')); if (has('mel')) kids.push(padPick('mel', 'Melody plays on')); if (got.some(c => c.ev.some(e => e.src === 'cues' && e.g == null && !e.r1))) kids.push(padPick('cues', 'Cue phrases play on'));
        if (sc && got.length === 1) kids.push(mk([[-1, 'Leave scenes alone'], ...sc.list.map((_, k) => [k, 'Put it in scene ' + (k + 1)])], scene, v => { scene = +v; done = false; paint() }, 'Scene'));
      }
      if (made) kids.push(h('p', {class: 'lbl'}, us.length ? made.map((m, j) => (made.length > 1 ? 'Pattern ' + (start + j) + ': ' : '') + Object.keys(m.groups).map(g => GR[g].toUpperCase() + ' ' + m.groups[g].hits + (m.groups[g].hits === 1 ? ' hit' : ' hits')).join(' · ') + ' · ' + got[j].bars + (got[j].bars > 1 ? ' bars' : ' bar')).join(' / ') : 'There\'s nothing here for the EP to play yet.', skipped ? ' R1 pad sounds stay on the R1 (' + skipped + ' hits left out).' : '', rolls ? ' Steps with chance are rolled once.' : ''));
      if (rolls) kids.push(h('button', {disabled: sending, onclick: again}, '🎲 Roll again'));
      if (over.length && !done) kids.push(h('p', {class: 'lbl bad'}, 'This replaces ' + over.slice(0, 8).join(', ') + (over.length > 8 ? '…' : '') + '. The old version goes in the Vault.'));
      if (st) kids.push(h('p', {class: 'lbl' + (bad ? ' bad' : ''), role: 'status'}, sending ? h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z')) : '', st));
      kids.push(h('div', {class: 'row'}, tar ? h('button', {class: 'on', id: 'seqSend', disabled: sending || !made || !us.length || done, onclick: send}, done ? 'Sent ✓' : 'Send to the EP') : h('button', {disabled: sending, onclick: () => read(p)}, 'Try again'), h('button', {class: 'nf', onclick: () => App.closeSheet()}, 'Close')));
      body.replaceChildren(...kids);
    }
    App.sheet(b => b.append(h('h3', {}, '→ EP: ' + (euclid ? 'Euclid groove' : 'send the sequence')), body), () => { live = false }); build(); if (made) st = 'Reading the EP…'; read(0);
  }

  on('epinfo', applyChannels); on('ports', () => { if (!App.out) { S.tar = null; S.pads = {}; S.safe.clear(); draw() } });
  App.EPProject = {order, tarPad, vis, scenesOf, compile, toEP, load, get state() { return S },
    show() { draw(); if (App.out && App.out.id !== 'r1link' && !S.tar && !S.busy && !S.read) load() }};
  applyChannels();
  App.KO.setView(App.KO.view);
  $('t-seq') && setTimeout(() => $('eView').append(h('button', {id: 'sToEP', title: 'Write this into a real EP pattern', onclick: e => { e.stopPropagation(); toEP() }}, '→ EP')), 0);     // SEQ, beside Steps / Euclid / Gen
})();
