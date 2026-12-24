/* KO II sample manager: list, play, copy, upload, rename and delete the EP-133's sounds over USB.
   Uses the EP's file protocol as reverse-engineered by the community (ep-series-sysex, MIT,
   capture-verified on EP-133 OS 2.5.1). TE doesn't publish it, so a future EP update could change it. */
(() => {
  const {$, h, store, clamp, on, emit} = App;
  const Lib = App.Lib;
  const SOUNDS = 1000, PROJECTS = 2000;
  const BANKS = [['All', 1, 999], ['Kick', 1, 99], ['Snare', 100, 199], ['Hat', 200, 299], ['Perc', 300, 399], ['Bass', 400, 499], ['Melodic', 500, 599], ['Yours', 600, 999]];

  /* ---------- protocol ---------- */
  class Debug extends Error {}
  const pack7 = raw => { const o = []; for (let i = 0; i < raw.length; i += 7) { const c = raw.slice(i, i + 7); let f = 0; c.forEach((b, k) => { if (b & 0x80) f |= 1 << k }); o.push(f, ...c.map(b => b & 0x7F)) } return o };
  const unpack7 = enc => { const r = []; let i = 0; while (i < enc.length) { const f = enc[i++]; for (let k = 0; k < 7 && i < enc.length; k++) { let b = enc[i++]; if (f & (1 << k)) b |= 0x80; r.push(b) } } return r };
  const u16 = v => [(v >> 8) & 255, v & 255], u32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const rd32 = (p, o) => ((p[o] << 24) >>> 0) + (p[o + 1] << 16) + (p[o + 2] << 8) + p[o + 3];
  const ascii = a => String.fromCharCode(...a.filter(b => b)).trim();
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let reqId = Math.floor(Math.random() * 4000), pending = null, lastDebug = -1e9, debugText = '';
  const product = () => /EP.?40\b/i.test(App.out?.name || '') ? 0x3C : 0x33;

  on('sysex', d => {
    d = Array.from(d);
    if (d[0] !== 0xF0 || d[1] !== 0 || d[2] !== 0x20 || d[3] !== 0x76 || d.length < 7) return;
    if (d[5] === 0x33) {                                     // firmware debug frame: stop everything
      lastDebug = performance.now(); debugText = ascii(d.slice(6, -1));
      if (pending) { const p = pending; pending = null; clearTimeout(p.t); p.no(new Debug(debugText)) }
      return;
    }
    if (d[5] !== 0x40 || d.length < 11 || (d[6] & 0x40)) return;
    if (pending) pending.heard = true;
    const id = ((d[6] & 0x1F) << 7) | d[7];
    if (!pending || id !== pending.id || d[8] !== pending.cmd) return;
    const status = d[9], payload = unpack7(d.slice(10, -1));
    const p = pending; pending = null; clearTimeout(p.t);
    if (status !== 0) p.no(new Error('The EP said: ' + (ascii(payload) || 'error ' + status)));
    else p.ok(payload);
  });
  function request(raw, timeout = 3000, cmd = 5) {
    return new Promise((ok, no) => {
      if (!App.out) return no(new Error('Connect the EP first'));
      const id = reqId = (reqId + 1) & 0x0FFF;
      const frame = [0xF0, 0, 0x20, 0x76, product(), 0x40, 0x60 | (id >> 7), id & 0x7F, cmd, ...pack7(raw), 0xF7];
      pending = {id, cmd, ok, no, t: setTimeout(() => {
        if (pending?.id !== id) return;
        pending = null;
        no(performance.now() - lastDebug < 3000 ? new Debug(debugText) : new Error('The EP didn\'t answer. Is it on and plugged in?'));
      }, timeout)};
      if (!App.send(frame)) { clearTimeout(pending.t); pending = null; no(new Error('Couldn\'t send to the EP')) }
    });
  }
  // one file session at a time: the EP's file system is single-threaded
  let chain = Promise.resolve(), busy = false;
  function session(fn, mutating) {
    const run = async () => {
      busy = true; draw();
      try {
        if (performance.now() - lastDebug < 5000) throw new Debug(debugText);
        if (mutating) { await sleep(1200); if (performance.now() - lastDebug < 3000) throw new Debug(debugText) }
        return await fn();
      } finally { busy = false; draw() }
    };
    const p = chain.then(run, run); chain = p.catch(() => {}); return p;
  }
  async function init() {
    const p = await request([1, 1, ...u32(4 * 1024 * 1024)]);
    const c = p.length >= 5 ? rd32(p, 1) : 0;
    return c > 0 ? c : 512;
  }
  async function listNodes(node) {
    const out = [];
    for (let page = 0; page < 200; page++) {
      const p = await request([4, ...u16(page), ...u16(node)]);
      if (p.length <= 2) break;
      if (((p[0] << 8) | p[1]) !== page) throw new Error('List page mismatch');
      let o = 2;
      while (o + 7 <= p.length) {
        const id = (p[o] << 8) | p[o + 1], flags = p[o + 2], size = rd32(p, o + 3);
        let e = o + 7; while (e < p.length && p[e] !== 0) e++;
        out.push({id, flags, size, name: ascii(p.slice(o + 7, e))}); o = e + 1;
      }
    }
    return out;
  }
  async function readFile(fid, prog) {
    const op = await request([3, 0, ...u16(fid), 0, 0, 0, 0]);
    if (op.length < 7) throw new Error('Unexpected reply opening the file');
    const size = rd32(op, 3), data = new Uint8Array(size);
    let got = 0;
    for (let page = 0; got < size; page++) {
      const p = await request([3, 1, ...u16(page)]);
      if (p.length < 2 || ((p[0] << 8) | p[1]) !== page) throw new Error('Read page mismatch');
      const part = p.slice(2, 2 + (size - got)); data.set(part, got); got += part.length;
      if (!part.length) throw new Error('The EP sent an empty page');
      prog && prog(got / size);
    }
    return data;
  }
  async function getMeta(fid) {
    let txt = '';
    for (let page = 0; page < 40; page++) {
      const p = await request([7, 2, ...u16(fid), ...u16(page)]);
      if (p.length < 2 || ((p[0] << 8) | p[1]) !== page) break;
      const body = p.slice(2), z = body.indexOf(0);
      txt += String.fromCharCode(...(z >= 0 ? body.slice(0, z) : body));
      if (z >= 0 || !body.length) break;
    }
    try { return JSON.parse(txt || '{}') } catch { return {} }
  }
  /** Who's plugged in: {product, os, sku}. GREET is read-only. The serial number it also sends is dropped. */
  let info = null;
  const greet = () => session(async () => {
    const o = {}; for (const kv of ascii(await request([], 1500, 1)).split(';')) { const i = kv.indexOf(':'); if (i > 0) o[kv.slice(0, i).trim()] = kv.slice(i + 1).trim() }
    info = {product: o.product || '', os: o.os_version || o.sw_version || '', sku: o.sku || ''};
    store.set('epInfo', info); emit('epinfo', info); return info;
  });
  /** true when the EP runs at least this OS (last one seen) */
  const osAtLeast = (a, b) => { const m = /^(\d+)\.(\d+)/.exec((info || store.get('epInfo', null))?.os || ''); return !!m && (+m[1] > a || (+m[1] === a && +m[2] >= b)) };

  /* ---------- memory: size from the EP itself; used = every sound on it ---------- */
  const MEM = {cap: 0, extra: 0};                    // extra = space the EP counts as used beyond the sounds
  async function readMem(list) {
    let m = {}; try { m = await getMeta(SOUNDS) } catch (e) { if (e instanceof Debug) throw e }
    const num = re => { for (const k in m) if (re.test(k) && +m[k] > 0) return +m[k]; return 0 };
    const used = list.reduce((s, x) => s + x.size, 0), sku = (info || store.get('epInfo', null))?.sku || '';
    MEM.cap = num(/max.*cap|capacity/i) || (/AS002$/.test(sku) ? 128 * 1048576 : /AS001$/.test(sku) ? 64 * 1048576 : 0);
    const free = num(/free/i); MEM.extra = MEM.cap && free ? Math.max(0, MEM.cap - free - used) : 0;
  }
  function mem() {
    if (!slots) return null;
    const used = slots.reduce((s, x) => s + x.size, 0) + MEM.extra;
    return {used, cap: MEM.cap, free: MEM.cap ? Math.max(0, MEM.cap - used) : null};
  }
  const mb = b => (b / 1048576).toFixed(b < 10485760 ? 2 : 1) + ' MB';
  /** Throws before anything is sent when the EP hasn't got the room. `replaces` = the slot being overwritten. */
  function roomFor(bytes, replaces) {
    const m = mem(); if (!m || m.free == null) return;
    const back = slots.find(x => x.id === replaces)?.size || 0;
    if (bytes > m.free + back) throw new Error('Not enough room on the EP: this needs ' + mb(bytes) + ' and ' + mb(m.free + back) + ' is free.');
  }
  const setMeta = (fid, obj) => request([7, 1, ...u16(fid), ...Array.from(new TextEncoder().encode(JSON.stringify(obj))), 0]);
  async function writeFile(fid, data, parent, name, flags, prog) {
    const chunk = await init();
    const avail = Math.max(0, chunk - 6) - 1 - 11, per = avail > 0 ? Math.max(1, avail - Math.floor(avail / 8)) : 433;
    const op = await request([2, 0, flags, ...u16(fid), ...u16(parent), ...u32(data.length), ...Array.from(new TextEncoder().encode(name)), 0], 15000);
    if (op.length >= 2 && ((op[0] << 8) | op[1]) !== fid) throw new Error('The EP opened a different slot');
    let page = 0;
    for (let o = 0; o < data.length; o += per, page++) {
      await request([2, 1, ...u16(page), ...data.subarray(o, o + per)], 15000);
      prog && prog(Math.min(1, (o + per) / data.length));
      await sleep(6);
    }
    await request([2, 1, ...u16(page)], 15000);       // empty page = end of file
    await sleep(50);
    await init();
  }

  /* ---------- operations ---------- */
  let slots = null;   // [{id, size, name}]
  const listSounds = () => session(async () => {
    await init();
    const L = (await listNodes(SOUNDS)).filter(n => n.id >= 1 && n.id <= 999);
    // the list carries file names; fetch the real sound names where it only has a number
    const need = L.filter(n => !n.name || /^\d{1,3}(\.pcm)?$/i.test(n.name));
    for (let i = 0; i < need.length; i++) {
      prog(i / need.length);
      try { const m = await getMeta(need[i].id); if (m.name) need[i].name = String(m.name) } catch (e) { if (e instanceof Debug) throw e }
    }
    await readMem(L);
    prog(null);
    return L;
  });
  const playSlot = slot => session(async () => { await init(); await request([5, 1, ...u16(slot)]) });
  const readRaw = (slot, prog) => session(async () => { await init(); const meta = await getMeta(slot); const raw = await readFile(slot, prog); return {slot, raw, meta} });
  async function slotToLib(slot, name, prog, have) {
    const {raw, meta} = have || await readRaw(slot, prog);
    let pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1).slice();
    const ch = meta.channels || 1, rate = meta.samplerate || Lib.RATE;
    if (ch === 2 || rate !== Lib.RATE) {
      const frames = Math.floor(pcm.length / ch), f = new Float32Array(frames);
      for (let i = 0; i < frames; i++) { let s = 0; for (let c = 0; c < ch; c++) s += pcm[i * ch + c]; f[i] = s / ch / 32768 }
      pcm = await Lib.fromFloat(f, rate);
    }
    const nm = name || ('KO ' + String(slot).padStart(3, '0') + ' ' + (meta.name || ''));
    return Lib.add({name: nm.trim(), pcm, src: 'ko'});
  }
  async function libToSlot(id, slot, prog) {
    const s = await Lib.get(id); if (!s) throw new Error('That sound is gone');
    if (s.pcm.length > 40 * Lib.RATE) throw new Error('Over 40 seconds. Trim it in Sounds → Saved first.');
    const bytes = new Uint8Array(s.pcm.buffer, s.pcm.byteOffset, s.pcm.byteLength);
    roomFor(bytes.length, slot);
    const name = s.name.replace(/[^\x20-\x7E]/g, '').slice(0, 20) || 'sound';
    await session(async () => {
      await writeFile(slot, bytes, SOUNDS, String(slot).padStart(3, '0') + '.pcm', 0x05, prog);
      await setMeta(slot, {samplerate: Lib.RATE, channels: 1, format: 's16', name});
    }, true);
  }
  const renameSlot = (slot, name) => session(async () => { await init(); await setMeta(slot, {name: name.replace(/[^\x20-\x7E]/g, '').slice(0, 20)}) }, true);
  const deleteSlot = slot => session(async () => { await init(); await request([6, ...u16(slot)], 10000) }, true);

  /* ---------- UI ---------- */
  const S = {bank: 0, empty: false, q: ''};
  const root = $('t-ko');
  root.append(
    h('div', {class: 'row'}, h('button', {id: 'kRead'}, 'Read sounds from the EP'), h('button', {id: 'kUp', class: 'nf'}, 'Upload'), h('button', {id: 'kVault', class: 'nf'}, 'Vault'), h('button', {id: 'kBeats', class: 'nf'}, 'Beats'), h('button', {id: 'kMore', class: 'nf', 'aria-label': 'More options'}, '…')),
    h('div', {class: 'prog', id: 'kProgW', hidden: true}, h('i', {id: 'kProg'})),
    h('div', {class: 'msg', id: 'kMsg'}, 'Manage the KO II\'s sounds over the USB cable.'),
    h('div', {class: 'seg scrollx', id: 'kBanks'}, BANKS.map((b, i) => h('button', {'data-b': i}, b[0]))),
    h('div', {class: 'row'}, h('input', {id: 'kQ', placeholder: 'Search names', 'aria-label': 'Search sounds'}), h('label', {class: 'nf row', style: 'margin:0'}, h('input', {type: 'checkbox', id: 'kEmpty'}), ' empty')),
    h('div', {id: 'kList'}),
    h('details', {}, h('summary', {}, 'Before you use this'),
      h('ul', {}, h('li', {}, 'Close the EP Sample Tool, Best Friend or any other sample app first. The EP can only talk to one of them at a time, and two at once can freeze it.'),
        h('li', {}, 'Before replacing or deleting a sound, Eepy Pal keeps an exact copy in the Vault (stereo, trim and all) and a playable one in Sounds → Saved.'),
        h('li', {}, 'If the EP freezes or shows an error, turn it off and on before trying again.'),
        h('li', {}, 'This uses a community-mapped version of TE\'s file protocol (verified on EP OS 2.5.1; sound transfer also reported working on 2.6). A future EP update could break it.')))
  );
  const msg = (t, bad) => { $('kMsg').textContent = t; $('kMsg').classList.toggle('bad', !!bad) };
  const prog = f => { $('kProgW').hidden = f == null; $('kProg').style.width = ((f || 0) * 100) + '%' };
  const dur = sz => (sz / 2 / Lib.RATE).toFixed(1) + ' s';
  function fail(e) {
    prog(null);
    if (e instanceof Debug) msg('The EP reported an internal error (' + (e.message || 'debug') + '). Stopped. Turn the EP off and on before trying again.', true);
    else msg(e.message || String(e), true);
  }
  /* ---------- the top of the tab: what's plugged in, how full it is, and which part of KO II you're on ---------- */
  const VIEWS = [['project', 'Project'], ['sounds', 'Sounds'], ['tonic', 'PO-32']];
  let view = store.get('koView', 'project');
  const head = h('div', {id: 'kHead'},
    h('button', {id: 'kMem', class: 'kmem', 'aria-label': 'EP memory', onclick: () => read()}),
    h('div', {class: 'seg', id: 'kView'}, ...VIEWS.map(([v, t]) => h('button', {'data-v': v, onclick: () => setKoView(v)}, t))));
  const soundsBox = h('div', {id: 'kSounds'});
  soundsBox.append(...root.childNodes); root.append(head, $('kProgW') || soundsBox.querySelector('#kProgW'), soundsBox.querySelector('#kMsg'), soundsBox);
  function setKoView(v) { view = v; store.set('koView', v); drawHead(); if (v === 'project') App.EPProject?.show() }
  function drawHead() {
    for (const b of $('kView').children) b.setAttribute('aria-pressed', String(b.dataset.v === view));
    soundsBox.hidden = view !== 'sounds'; for (const [id, v] of [['kProject', 'project'], ['kTonic', 'tonic']]) { const e = $(id); if (e) e.hidden = view !== v }
    const m = mem(), i = info || store.get('epInfo', null), on = App.out && App.out.id !== 'r1link', pct = m?.cap ? Math.min(100, m.used / m.cap * 100) : 0;
    $('kMem').replaceChildren(
      h('span', {class: 'row'}, h('b', {}, on ? i?.os ? 'EP OS ' + i.os : 'K.O. II' : App.out ? 'EP is on the R1' : 'No EP connected'),
        h('small', {}, !on ? '' : !m ? 'tap: memory' : m.free != null ? mb(m.free) + ' free' : mb(m.used) + ' used')),
      h('span', {class: 'kbar' + (pct > 90 ? ' full' : pct > 75 ? ' warn' : '')}, h('i', {style: 'width:' + pct.toFixed(1) + '%'})),
      m && view === 'sounds' ? h('small', {}, (m.cap ? mb(m.used) + ' of ' + Math.round(m.cap / 1048576) + ' MB used · room for about ' + Math.floor(m.free / 2 / Lib.RATE) + ' s of mono · ' : '') + slots.length + ' of 999 slots') : '');
  }
  function draw() {
    drawHead();
    for (const b of $('kBanks').children) b.setAttribute('aria-pressed', +b.dataset.b === S.bank);
    $('kRead').disabled = busy; $('kRead').textContent = busy ? 'Working…' : slots ? 'Refresh from the EP' : 'Read sounds from the EP';
    if (!slots) { $('kList').replaceChildren(); return }
    const [, lo, hi] = BANKS[S.bank], q = S.q.toLowerCase();
    const by = new Map(slots.map(s => [s.id, s]));
    const rows = [];
    for (let i = lo; i <= hi; i++) {
      const s = by.get(i);
      if (!s && (!S.empty || q)) continue;
      if (s && q && !s.name.toLowerCase().includes(q)) continue;
      rows.push(h('button', {class: 'slot' + (s ? '' : ' empty'), 'data-s': i}, h('b', {}, String(i).padStart(3, '0')), h('span', {}, s ? s.name || 'sound' : 'empty'), h('small', {}, s ? dur(s.size) : '')));
      if (rows.length > 400) break;
    }
    $('kList').replaceChildren(...(rows.length ? rows : [h('p', {class: 'dim'}, 'Nothing here.')]));
  }
  async function read() {
    if (App.out?.id === 'r1link') return msg('The K.O. II is plugged into the R1. Use KO II there, or through Dream Deck: the phone link only carries notes and sound.', true);
    msg('Reading the EP\'s sound list…');
    try { if (!info) await greet() } catch (e) { if (e instanceof Debug) { fail(e); return } }          // older OS may not say; carry on
    try { slots = await listSounds(); msg(slots.length + ' sounds on the EP.'); draw() } catch (e) { fail(e) }
  }
  $('kRead').onclick = read;
  $('kBanks').onclick = e => { const b = e.target.closest('button'); if (b) { S.bank = +b.dataset.b; draw() } };
  $('kQ').oninput = e => { S.q = e.target.value; draw() };
  $('kEmpty').onchange = e => { S.empty = e.target.checked; draw() };
  $('kList').onclick = e => { const b = e.target.closest('.slot'); if (b) open(+b.dataset.s) };
  $('kMore').onclick = backupSheet;
  $('kUp').onclick = () => batchSheet();
  $('kVault').onclick = () => App.Vault?.sheet();
  $('kBeats').onclick = () => App.Beats?.open();

  /** Copy a slot to the R1 first, so a replace or delete can be undone. */
  /** Before anything touches a slot: if the EP has a sound there, copy it to Sounds → Saved.
      If the copy fails, throw, so nothing gets written over it. */
  async function safety(slot) {
    const s = slots?.find(x => x.id === slot); if (!s) return false;
    msg('Slot ' + slot + ' has "' + s.name + '". Backing it up to the R1 first…');
    try {
      const r = await readRaw(slot, prog);
      if (App.Vault && App.native?.vaultBegin) await App.Vault.keepSlots('Auto · slot ' + slot + ' before it was replaced', [r]);
      await slotToLib(slot, 'Backup KO ' + String(slot).padStart(3, '0') + ' ' + s.name, prog, r);
    }
    catch (e) { prog(null); throw new Error('Couldn\'t back up slot ' + slot + ' (' + (e.message || e) + '), so nothing was written to it.') }
    prog(null); backedUp.push(slot); return true;
  }
  const backedUp = [];
  /** The one way sounds get written to the EP: always checks the slot, backs it up if used, then writes. */
  async function writeSafely(id, slot, onProg) {
    if (!slots) { await read(); if (!slots) throw new Error('Couldn\'t read the EP\'s sounds, so nothing was written.') }
    await safety(slot);
    await libToSlot(id, slot, onProg);
  }
  function open(slot) {
    const s = slots?.find(x => x.id === slot);
    const arm = (b, text, fn) => () => { if (!b.dataset.a) { b.dataset.a = 1; b.textContent = text; return } App.closeSheet(); fn() };
    App.sheet(b => {
      b.append(h('h3', {}, 'Slot ' + String(slot).padStart(3, '0') + (s ? ': ' + s.name : ' (empty)')));
      if (s) {
        const nm = h('input', {value: s.name, maxLength: 20, 'aria-label': 'Name on the EP'});
        const del = h('button', {}, 'Delete from the EP');
        del.onclick = arm(del, 'Tap again: back up, then delete', async () => {
          try { await safety(slot); msg('Deleting slot ' + slot + '…'); await deleteSlot(slot); slots = slots.filter(x => x.id !== slot); msg('Deleted. A copy is in Sounds → Saved.'); draw() } catch (e) { fail(e) }
        });
        b.append(
          h('p', {class: 'lbl'}, dur(s.size) + ' · ' + Math.round(s.size / 1024) + ' KB'),
          h('div', {class: 'row'}, h('button', {onclick: () => playSlot(slot).catch(fail)}, '▶ Play on the EP'),
            h('button', {onclick: async () => { App.closeSheet(); msg('Copying slot ' + slot + ' to the R1…'); try { await slotToLib(slot, null, prog); prog(null); msg('Copied. It\'s in Sounds → Saved.') } catch (e) { fail(e) } }}, 'Copy to the R1')),
          h('div', {class: 'row'}, nm, h('button', {class: 'nf', onclick: async () => {
            App.closeSheet();
            try { await renameSlot(slot, nm.value); s.name = nm.value.slice(0, 20); msg('Renamed.'); draw() } catch (e) { fail(e) }
          }}, 'Rename')),
          h('div', {class: 'row'}, h('button', {onclick: () => pickLib(slot)}, 'Replace with a saved sound…'), del)
        );
      } else {
        b.append(h('div', {class: 'row'}, h('button', {onclick: () => pickLib(slot)}, 'Put a saved sound here…')));
      }
    });
  }
  function pickLib(slot) {
    const L = Lib.list();
    App.sheet(b => b.append(
      h('h3', {}, 'Which sound goes into slot ' + slot + '?'),
      L.length ? '' : h('p', {class: 'dim'}, 'Nothing saved on the R1 yet. Record or save sounds in the Sounds tab.'),
      ...L.map(s => h('button', {class: 'hit', onclick: () => { App.closeSheet(); doUpload(s.id, slot) }}, s.name, h('small', {}, s.dur.toFixed(2) + ' s')))
    ));
  }
  let busyUp = false;
  async function doUpload(id, slot) {
    if (busyUp) return App.toast('An upload is already running');
    busyUp = true;
    try {
      slots = null; await read(); if (!slots) return;
      backedUp.length = 0;
      msg('Sending "' + Lib.name(id) + '" to slot ' + slot + '…');
      await writeSafely(id, slot, prog);
      prog(null);
      const s = await Lib.get(id);
      const entry = {id: slot, size: s.pcm.length * 2, name: s.name.slice(0, 20), flags: 0};
      if (slots) { slots = slots.filter(x => x.id !== slot); slots.push(entry); slots.sort((a, b) => a.id - b.id) }
      msg('Done. Slot ' + slot + ' is "' + entry.name + '".' + (backedUp.length ? ' The old sound is backed up in Sounds → Saved.' : ' It was empty, so nothing needed backing up.'));
      draw();
    } catch (e) { fail(e) } finally { busyUp = false }
  }
  /** From Sounds → Saved: choose a slot for this sound. */
  async function uploadFromLib(id) {
    App.show('ko'); setKoView('sounds');
    if (!slots) await read();
    if (!slots) return;
    const bi = guessBank(Lib.name(id));
    const inp = h('input', {type: 'number', min: 1, max: 999, value: freeIn(bi) || freeIn(7) || 600, inputmode: 'numeric'});
    const status = h('p', {class: 'lbl'});
    const upd = () => { const n = +inp.value, s = slots.find(x => x.id === n); status.textContent = s ? 'Slot ' + n + ' has "' + s.name + '". It will be backed up to the R1, then replaced.' : 'Slot ' + n + ' is empty.' };
    inp.oninput = upd; upd();
    const bankSeg = h('div', {class: 'seg scrollx'}, ...BANKS.slice(1).map((b, i) => h('button', {'aria-pressed': i + 1 === bi, onclick: e => {
      for (const x of bankSeg.children) x.setAttribute('aria-pressed', x === e.currentTarget);
      const f = freeIn(i + 1); if (f) { inp.value = f; upd() } else status.textContent = 'The ' + b[0] + ' bank is full.';
    }}, b[0])));
    App.sheet(b => b.append(
      h('h3', {}, 'Send "' + Lib.name(id) + '" to the KO II'),
      h('div', {class: 'lbl'}, 'Bank (picks its first empty slot)'), bankSeg,
      h('label', {}, 'Slot number (1–999)', inp), status,
      h('div', {class: 'row'}, h('button', {onclick: () => { const n = clamp(Math.round(+inp.value), 1, 999); App.closeSheet(); doUpload(id, n) }}, 'Send'))
    ));
  }

  /** First empty slot in a bank (index into BANKS), skipping slots in `taken`. */
  function freeIn(bi, taken = new Set()) {
    const [, lo, hi] = BANKS[bi]; const used = new Set((slots || []).map(s => s.id));
    for (let n = lo; n <= hi; n++) if (!used.has(n) && !taken.has(n)) return n;
    return 0;
  }
  /** Bank by name: kick/snare/hat/perc/bass words, else Yours. */
  function guessBank(name) {
    const n = (name || '').toLowerCase();
    if (/kick|bd\b|808 k|boom/.test(n)) return 1;
    if (/snare|sd\b|clap|rim/.test(n)) return 2;
    if (/hat|hh|cymbal|ride|crash|shaker/.test(n)) return 3;
    if (/perc|tom|conga|bongo|cowbell|zap|glitch|block/.test(n)) return 4;
    if (/bass|sub|reese|808\b/.test(n)) return 5;
    if (/pad|lead|key|piano|chord|synth|bell|pluck|brass|choir|vox|vocal/.test(n)) return 6;
    return 7;
  }
  /** Send many sounds: each to its bank (auto) or all to one bank, into empty slots. */
  async function uploadMany(ids, bankChoice = 'auto', after) {
    if (busyUp) return App.toast('An upload is already running');
    busyUp = true;
    try { await uploadManyInner(ids, bankChoice, after) } finally { busyUp = false }
  }
  async function uploadManyInner(ids, bankChoice, after) {
    App.show('ko'); setKoView('sounds');
    slots = null; await read(); if (!slots) return;            // fresh list so 'empty' really means empty
    const taken = new Set(), plan = [];
    for (const id of ids) {
      const bi = bankChoice === 'auto' ? guessBank(Lib.name(id)) : +bankChoice;
      const slot = freeIn(bi, taken) || freeIn(7, taken);
      if (!slot) { msg('No empty slots left for "' + Lib.name(id) + '".'); break }
      taken.add(slot); plan.push([id, slot]);
    }
    { const m = mem(); let need = 0; for (const [id] of plan) need += (Lib.list().find(x => x.id === id)?.dur || 0) * Lib.RATE * 2;
      if (m?.free != null && need > m.free) return msg('Not enough room on the EP: these need ' + mb(need) + ' and ' + mb(m.free) + ' is free. Nothing was sent.', true) }
    stopAll = false; backedUp.length = 0; const sent = [];
    for (let i = 0; i < plan.length; i++) {
      if (stopAll) break;
      const [id, slot] = plan[i];
      msg('Sending ' + (i + 1) + ' of ' + plan.length + ': "' + Lib.name(id) + '" → slot ' + slot + '…');
      try {
        await writeSafely(id, slot, f => prog((i + f) / plan.length));
        const sn = await Lib.get(id);
        slots = slots.filter(x => x.id !== slot); slots.push({id: slot, size: sn.pcm.length * 2, name: sn.name.slice(0, 20), flags: 0}); slots.sort((a, b) => a.id - b.id); sent.push(plan[i]);
      } catch (e) { fail(e); return }
    }
    prog(null); draw();
    msg((stopAll ? 'Stopped. ' : '') + 'Sent ' + sent.length + ' sound' + (sent.length === 1 ? '' : 's') + ': ' + sent.map(([, s]) => s).join(', ') + '.' + (backedUp.length ? ' Backed up first: ' + backedUp.join(', ') + ' (in Sounds → Saved).' : ' All were empty slots.'));
    if (stopAll) return;                                         // a stopped upload never goes on to change pads
    after && after(sent);
  }
  function batchSheet() {
    const list = Lib.list(), picked = new Set();
    const tally = () => { const need = list.filter(x => picked.has(x.id)).reduce((s, x) => s + x.dur * Lib.RATE * 2, 0), m = mem(); count.textContent = picked.size ? picked.size + ' picked · ' + mb(need) + (m?.free != null ? ' of ' + mb(m.free) + ' free' + (need > m.free ? ': too much' : '') : '') : 'Nothing picked' };
    const bank = h('select', {'aria-label': 'Bank'}, h('option', {value: 'auto'}, 'Auto (by name: kick → Kick, snare → Snare…)'), ...BANKS.slice(1).map((b, i) => h('option', {value: i + 1}, b[0] + ' (' + b[1] + '–' + b[2] + ')')));
    const count = h('div', {class: 'lbl'}, 'Nothing picked');
    App.sheet(b => b.append(
      h('h3', {}, 'Upload sounds to the KO II'),
      h('p', {class: 'lbl'}, 'Pick sounds from Saved. They go into empty slots, so nothing on the EP is replaced.'),
      h('label', {}, 'Into', bank),
      h('div', {class: 'row'}, h('button', {onclick: () => { list.forEach(x => picked.add(x.id)); b.querySelectorAll('input[type=checkbox]').forEach(c => c.checked = true); tally() }}, 'All'),
        h('button', {onclick: () => { picked.clear(); b.querySelectorAll('input[type=checkbox]').forEach(c => c.checked = false); count.textContent = 'Nothing picked' }}, 'None')),
      ...list.map(x => h('label', {class: 'row'}, h('span', {}, x.name + ' · ' + x.dur.toFixed(1) + ' s'), h('span', {class: 'nf'}, h('input', {type: 'checkbox', onchange: e => { e.target.checked ? picked.add(x.id) : picked.delete(x.id); tally() }})))),
      count,
      h('div', {class: 'row'}, h('button', {onclick: () => { if (!picked.size) return App.toast('Pick some sounds'); App.closeSheet(); uploadMany([...picked], bank.value) }}, 'Upload'))
    ));
  }

  let stopAll = false;
  function backupSheet() {
    App.sheet(b => b.append(
      h('h3', {}, 'Backup'),
      h('p', {class: 'lbl'}, 'Projects are small and quick. Sounds go across the USB MIDI link, so copying all of them can take a long time.'),
      h('div', {class: 'row'}, h('button', {onclick: () => { App.closeSheet(); backupProjects() }}, 'Save all 9 projects to Downloads')),
      h('div', {class: 'row'}, h('button', {onclick: () => { App.closeSheet(); copyAll(false) }}, 'Copy every sound in this bank to the R1')),
      h('div', {class: 'row'}, h('button', {onclick: () => { App.closeSheet(); copyAll(true) }}, 'Save every sound in this bank as .wav files')),
      h('div', {class: 'row'}, h('button', {onclick: () => { stopAll = true; App.closeSheet(); msg('Stopping after this sound…') }}, 'Stop a running backup'))
    ));
  }
  async function backupProjects() {
    const day = new Date(); const tag = day.getFullYear() + '-' + String(day.getMonth() + 1).padStart(2, '0') + '-' + String(day.getDate()).padStart(2, '0');
    try {
      for (let p = 1; p <= 9; p++) {
        msg('Reading project ' + p + ' of 9…'); prog((p - 1) / 9);
        const tar = await session(async () => { await init(); return readFile(3000 + (p - 1) * 1000) });
        await Lib.saveFile('KO backup ' + tag + ' project ' + p + '.tar', tar, 'application/x-tar');
      }
      prog(null); msg('Saved 9 project files to Downloads/Eepy Pal.');
    } catch (e) { fail(e) }
  }
  async function copyAll(asWav) {
    if (!slots) await read(); if (!slots) return;
    const [name, lo, hi] = BANKS[S.bank], list = slots.filter(s => s.id >= lo && s.id <= hi);
    stopAll = false;
    try {
      for (let i = 0; i < list.length && !stopAll; i++) {
        const s = list[i];
        msg(`${name}: ${i + 1} of ${list.length} (slot ${s.id})…`); prog(i / list.length);
        if (asWav) {
          const raw = await session(async () => { await init(); return readFile(s.id) });
          const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
          await Lib.saveFile('KO ' + String(s.id).padStart(3, '0') + ' ' + s.name.replace(/[^\w .-]/g, '_') + '.wav', Lib.toWav(pcm), 'audio/wav');
        } else await slotToLib(s.id);
      }
      prog(null); msg(stopAll ? 'Stopped.' : asWav ? 'Saved to Downloads/Eepy Pal. (Stereo sounds may play at the wrong speed as .wav.)' : 'Copied to Sounds → Saved.');
    } catch (e) { fail(e) }
  }

  App.KO = {greet, osAtLeast, mem, mb, playSlot, setView: setKoView, get view() { return view }, BANKS, uploadFromLib, uploadMany, batchSheet, guessBank, pack7, unpack7,
    // low-level file protocol, for the vault (backup / restore / clear)
    proto: {session, init, readFile, writeFile, getMeta, setMeta, listNodes, request, u16, SOUNDS, PROJECTS,
      deleteSlot: slot => request([6, ...u16(slot)], 10000)},
    get slots() { return slots }, refresh: async () => { slots = null; await read(); return slots }, msg, prog, fail, draw: () => draw()};
  App.shows.ko = () => { draw(); if (view === 'project') App.EPProject?.show() };
  on('ports', () => { if (!App.out) { slots = null; info = null; draw() } else if (App.tab === 'ko') drawHead() });
  draw();
})();
