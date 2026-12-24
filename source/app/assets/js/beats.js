/* EP Beats: open a pattern from one of the K.O. II's projects, edit it on a step grid, send it back.
   Format (kmorrill/ep-series-sysex): pattern member = [0, bars, count, 0] + count x 8-byte records at 96 PPQN.
   Note record: tick u16, pad byte ((pad-1)*8), note (60 = as sampled), velocity, duration u16, flag (0).
   Records whose pad byte is 1..7 are fader automation: kept exactly as they are.
   Every write makes an automatic vault backup of that project first, and stops if the backup fails. */
(() => {
  const {$, h, store, clamp} = App;
  const STEP = 24, GROUPS = ['a', 'b', 'c', 'd'];
  const LAY = App.Pads.LAY;                                     // [label, note offset] in EP order: as laid out on the EP; EPProject.tarPad gives the pad's number in the file
  const B = Object.assign({proj: 1, group: 'a', pat: 'a01', pad: 9, page: 0, vel: 100}, store.get('beats', {}));
  const saveB = () => store.set('beats', {proj: B.proj, group: B.group, pat: B.pat, pad: B.pad, page: B.page, vel: B.vel});
  let seq = 0;                                                   // which load/send the screen belongs to
  let tar = null, from = '', order = null, pats = [], P = null, dirty = false, busy = false, prevT = 0, prevStep = -1;

  function decode(bytes) {
    if (!bytes || bytes.length < 4) return {bars: 1, notes: [], auto: []};
    const bars = bytes[1] || 1, n = bytes[2], notes = [], auto = [], tooBig = (bytes.length - 4) / 8 > n;      // more in there than the counter can say: look, don't touch
    for (let i = 0; i < n && 4 + i * 8 + 8 <= bytes.length; i++) {
      const r = bytes.subarray(4 + i * 8, 12 + i * 8), tick = r[0] | r[1] << 8;
      if (r[2] >= 1 && r[2] <= 7) auto.push({tick, raw: r.slice()});
      else notes.push({tick, pad: r[2] >> 3, note: r[3], vel: r[4], dur: r[5] | r[6] << 8, flag: r[7]});
    }
    return {bars, notes, auto, tooBig};
  }
  function encode(p) {
    const recs = [...p.auto.map(a => ({tick: a.tick, k: 0, raw: a.raw})),
      ...p.notes.map(e => ({tick: e.tick, k: 1, raw: Uint8Array.of(e.tick & 255, e.tick >> 8, e.pad << 3, e.note, clamp(e.vel, 1, 127), e.dur & 255, e.dur >> 8, e.flag || 0)}))]
      .sort((a, b) => a.tick - b.tick || a.k - b.k);
    if (recs.length > 255) throw new Error('A pattern holds at most 255 events');
    const out = new Uint8Array(4 + recs.length * 8);
    out.set([0, clamp(p.bars, 1, 99), recs.length, 0]);       // byte 0 MUST stay 0
    recs.forEach((r, i) => out.set(r.raw, 4 + i * 8));
    return out;
  }

  async function load() {
    if (!App.out) return App.toast('Connect the K.O. II first');
    const me = ++seq, p = B.proj;
    busy = true; draw('Reading project ' + p + ' from the K.O. II…');
    try {
      const t = await App.Vault.readProject(p), o = await App.EPProject.order(p, t);
      if (me !== seq) return;                                    // another project was opened meanwhile
      tar = t; order = o;
      pats = App.Vault.members(tar).filter(m => /^patterns\/[a-d]\d+$/.test(m.name)).map(m => m.name.slice(9));
      note = ''; open(pats.includes(B.pat) || /^[a-d]01$/.test(B.pat) ? B.pat : (pats[0] || 'a01'));
    } catch (e) { if (me !== seq) return; tar = null; note = 'Couldn\'t read the project: ' + (e.message || e) }
    busy = false; draw();
  }
  function open(id) {
    B.pat = id; B.group = id[0]; B.page = 0; saveB();
    const m = App.Vault.members(tar).find(x => x.name === 'patterns/' + id);
    const raw = m ? tar.subarray(m.start, m.start + m.size) : null; from = String(raw || '');
    P = m ? decode(raw) : {bars: 1, notes: [], auto: []};
    for (const e of P.notes) e.pad = App.EPProject.vis(e.pad, order);          // EP pad number → place on screen
    if (!P.notes.some(e => e.pad === B.pad) && P.notes.length) B.pad = P.notes[0].pad;       // start on a pad that plays something
    if (P.tooBig) note = 'This pattern has more than 255 events, more than Eepy Pal can safely write back. You can look and play, but not send.';
    P.isNew = !m; dirty = false; draw();
  }
  async function send() {
    if (!tar || !P || busy) return;
    if (P.tooBig) return App.toast('Too many events to send back safely', 2000);
    busy = true; draw('Backing up project ' + B.proj + ' first…');
    let kept = false;
    try {
      const name = 'patterns/' + B.pat, out = encode(Object.assign({}, P, {notes: P.notes.map(e => Object.assign({}, e, {pad: App.EPProject.tarPad(e.pad, order)}))}));
      const next = await App.Vault.editProject(B.proj, 'editing ' + B.pat.toUpperCase(), (now, ms) => {      // `now` = the project as it is on the EP this second
        const m = ms.find(x => x.name === name), cur = m ? String(now.subarray(m.start, m.start + m.size)) : '';
        if (cur !== from && !confirm(B.pat.toUpperCase() + ' changed on the EP since you opened it here. Replace it with this version?')) { kept = true; return {} }
        draw('Sending ' + B.pat.toUpperCase() + ' to the K.O. II…');
        return {[name]: out};
      });
      if (kept) { note = 'Not sent: the EP\'s version was kept. Re-read to see it.'; busy = false; return draw() }
      tar = next; from = String(out); dirty = false; P.isNew = false; if (!pats.includes(B.pat)) pats.push(B.pat);
      note = 'Sent. Give the EP a few seconds, then press play. The old version is in the vault.';
    } catch (e) { note = e.wrote ? 'Something went wrong while sending: ' + e.message + '.' : 'Not sent: ' + (e.message || e) + (/nothing/i.test(e.message || '') ? '.' : '. Nothing on the EP was changed.') }
    busy = false; draw();
  }

  /* ---------- editing ---------- */
  const hitsAt = (pad, s) => P.notes.filter(e => e.pad === pad && e.tick >= s * STEP && e.tick < (s + 1) * STEP);
  function toggle(s) {
    const hs = hitsAt(B.pad, s);
    if (busy) return App.toast('Sending… one moment', 900);
    if (hs.length) P.notes = P.notes.filter(e => !hs.includes(e));
    else {
      if (P.notes.length + P.auto.length >= 255) return App.toast('This pattern is full (255 events)');
      const like = P.notes.find(e => e.pad === B.pad);
      P.notes.push({tick: s * STEP, pad: B.pad, note: like ? like.note : 60, vel: B.vel, dur: like ? like.dur : STEP, flag: 0});
      preview(B.pad, B.vel);
    }
    dirty = true; draw();
  }
  function preview(pad, vel) {                                   // play the pad on the EP so you hear what you placed
    const off = LAY[pad]?.[1]; if (off == null || !App.out) return;
    const r = App.epRoute(GROUPS.indexOf(B.group), off); App.hit(r.n, vel, r.ch, 0, 120);
  }
  // Play the pattern from the R1 (through the EP's pads over MIDI), looping, to check it before sending.
  let playing = false, stopFn = null;
  function play() {
    if (playing) { stopFn?.(); return }
    if (!App.out) return App.toast('Connect the K.O. II first');
    playing = true; const len = P.bars * 16, g = GROUPS.indexOf(B.group);
    let s = 0;
    const tick = () => {
      if (!P) return;
      for (const e of P.notes) if (Math.floor(e.tick / STEP) === s) { const off = LAY[e.pad]?.[1]; if (off != null) { const r = App.epRoute(g, off); App.hit(r.n + (e.note - 60) * (r.n === 60 ? 1 : 0), e.vel, r.ch, 0, 90) } }
      prevStep = s; markPlay(); s = (s + 1) % len;
    };
    const ms = 60000 / App.Clock.bpm / 4; tick(); const iv = setInterval(tick, ms);
    stopFn = () => { clearInterval(iv); playing = false; prevStep = -1; markPlay(); draw() };
    draw();
  }
  const markPlay = () => { for (const b of document.querySelectorAll('#bGrid button')) b.classList.toggle('now', +b.dataset.s === prevStep) };

  /* ---------- UI ---------- */
  let note = '';
  function draw(msg) {
    if (msg != null) note = msg;
    const body = $('beatsBody'); if (!body) return;
    const projSel = h('select', {'aria-label': 'Project', disabled: busy}, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(p => h('option', {value: p}, 'Project ' + p))); projSel.value = B.proj;
    projSel.onchange = () => { if (dirty && !confirm('Drop your unsent changes?')) { projSel.value = B.proj; return } B.proj = +projSel.value; saveB(); tar = null; P = null; load() };
    const kids = [h('div', {class: 'row'}, projSel, h('button', {disabled: busy, onclick: load}, tar ? 'Re-read' : 'Read from EP')), h('p', {class: 'lbl'}, busy ? h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z')) : '', note)];
    if (tar && P) {
      const grpPats = g => [...new Set([...pats.filter(x => x[0] === g), g + '01'])].sort();
      const patSel = h('select', {'aria-label': 'Pattern', disabled: busy}, ...GROUPS.flatMap(g => grpPats(g).map(id => h('option', {value: id}, id.toUpperCase() + (pats.includes(id) ? '' : ' (new)')))));
      patSel.value = B.pat; patSel.onchange = () => { if (dirty && !confirm('Drop your unsent changes?')) { patSel.value = B.pat; return } open(patSel.value) };
      const newPat = () => { const g = B.group, used = pats.filter(x => x[0] === g).map(x => +x.slice(1)), n = Math.min(99, (used.length ? Math.max(...used) : 0) + 1); open(g + String(n).padStart(2, '0')); P.isNew = true; dirty = true; draw() };
      const barsSel = h('select', {'aria-label': 'Bars', disabled: busy}, ...[1, 2, 4, 8].map(b => h('option', {value: b}, b + (b > 1 ? ' bars' : ' bar')))); barsSel.value = [1, 2, 4, 8].includes(P.bars) ? P.bars : 1;
      barsSel.onchange = () => { const b = +barsSel.value; const cut = P.notes.filter(e => e.tick >= b * 16 * STEP).length; if (cut && !confirm('Shorter pattern drops ' + cut + ' hits past bar ' + b + '. OK?')) { barsSel.value = P.bars; return } P.bars = b; P.notes = P.notes.filter(e => e.tick < b * 16 * STEP); B.page = Math.min(B.page, b - 1); dirty = true; draw() };
      const pages = P.bars, base = B.page * 16;
      const padGrid = h('div', {class: 'bpads'}, ...LAY.map(([t], i) => {
        const n = P.notes.filter(e => e.pad === i).length;
        return h('button', {class: (B.pad === i ? 'on ' : '') + (n ? 'has' : ''), onclick: () => { B.pad = i; saveB(); preview(i, B.vel); draw() }}, t, n ? h('small', {}, String(n)) : '');
      }));
      const grid = h('div', {class: 'bgrid', id: 'bGrid'}, ...Array.from({length: 16}, (_, j) => {
        const s = base + j, hs = hitsAt(B.pad, s), v = hs.length ? Math.max(...hs.map(e => e.vel)) : 0;
        return h('button', {'data-s': s, class: (hs.length ? 'hit ' : '') + (j % 4 === 0 ? 'beat' : ''), style: hs.length ? '--v:' + (v / 127).toFixed(2) : '', onclick: () => toggle(s)}, hs.length > 1 ? String(hs.length) : '');
      }));
      App.holdDial(grid, {match: 'button.hit', get: b => { const s = +b.dataset.s, hs = hitsAt(B.pad, s); if (!hs.length || busy) return null;
        return {title: 'Step ' + (s + 1) + ' · velocity', value: hs[0].vel, min: 1, max: 127, preview: v => preview(B.pad, v), set: v => { for (const e of hs) e.vel = v; B.vel = v; saveB(); dirty = true; draw() }} }});
      kids.push(
        h('div', {class: 'row'}, patSel, barsSel, h('button', {disabled: busy, onclick: newPat}, '+ New')),
        padGrid,
        pages > 1 ? h('div', {class: 'seg'}, ...Array.from({length: pages}, (_, i) => h('button', {'aria-pressed': B.page === i, onclick: () => { B.page = i; saveB(); draw() }}, 'Bar ' + (i + 1)))) : '',
        grid,
        h('p', {class: 'lbl'}, 'Pad ' + LAY[B.pad][0] + ' · tap a step to add or remove a hit · hold a hit and slide for velocity' + (P.auto.length ? ' · ' + P.auto.length + ' fader moves kept as they are' : '')),
        h('div', {class: 'row'},
          h('button', {onclick: play}, playing ? '■ Stop' : '▶ Play on EP'),
          h('button', {disabled: busy, onclick: () => { P.notes = P.notes.filter(e => e.pad !== B.pad); dirty = true; draw() }}, 'Clear pad'),
          h('button', {class: 'rsbtn', disabled: busy || !dirty, onclick: send}, dirty ? 'Send to EP' : 'Sent ✓')),
        h('p', {class: 'lbl'}, (P.isNew ? 'New pattern. ' : '') + P.notes.length + ' hits in ' + B.pat.toUpperCase() + '. Sending backs up the project first.'));
    }
    body.replaceChildren(...kids);
  }
  function sheetOpen() {
    App.sheet(b => b.append(h('h3', {}, 'EP Beats'), h('div', {id: 'beatsBody'})), () => { stopFn?.() });
    if (busy) return draw(); if (dirty) { note = 'You have unsent changes here.'; draw() } else { tar = null; P = null; draw(); if (App.out) load() }   // always start from what's on the EP now
  }
  App.Beats = {open: sheetOpen, at(proj, id) { if (busy && P) return App.toast('Still sending the last pattern…', 1500); if (dirty && !confirm('Drop your unsent changes?')) return; dirty = false; B.proj = proj; B.pat = id; B.group = id[0]; saveB(); sheetOpen() }, decode, encode};
})();
