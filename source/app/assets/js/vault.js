/* Vault: one-tap EP backups (projects + sounds), restore, "clear the beats", and a named history.
   Projects are written back whole, exactly as the EP gave them, then reloaded (the flow documented
   in kmorrill/ep-series-sysex, verified on OS 2.5.1). Every destructive step makes an automatic
   backup first; if that backup fails, nothing is written. */
(() => {
  const {$, h, clamp} = App;
  const N = App.native;
  const P = () => App.KO.proto;
  /** Is this file in the vault, whole? (An interrupted write used to leave a short file that counted as a backup.) */
  const haveFile = (path, size) => N.vaultSize ? N.vaultSize(path) === size : N.vaultExists(path);
  async function putSound(key, raw) {
    const path = `sounds/${key}.raw`; if (haveFile(path, raw.length)) return;
    await put(path, raw); if (N.vaultSize && N.vaultSize(path) !== raw.length) throw new Error('The backup copy didn\'t save completely. Is the R1 out of space?');
  }
  // everything the EP says about a sound (trim, envelope, play mode, root note…), except what it works out itself
  const keepMeta = m => { const o = Object.assign({}, m); delete o.crc; return o };
  const BASEKEYS = ['samplerate', 'channels', 'format', 'name'];
  async function writeMeta(fid, m) {
    const base = {}, full = {}; for (const k of BASEKEYS) if (m?.[k] != null) base[k] = full[k] = m[k];
    if (!Object.keys(base).length) return;
    await P().setMeta(fid, base);
    const rest = {}; for (const k of Object.keys(m)) if (!BASEKEYS.includes(k) && k !== 'crc' && m[k] != null) rest[k] = m[k];
    return setSmall(fid, rest);
  }
  /** Settings in pieces the EP accepts (it takes about 320 characters at once). If a piece is refused, try its settings one by one. Returns the refused ones. */
  async function setSmall(fid, o) {
    const lost = [], isDebug = e => /debug/i.test(e.constructor.name);
    let part = {};
    const flush = async () => {
      const ks = Object.keys(part); if (!ks.length) return; const now = part; part = {};
      try { await P().setMeta(fid, now) } catch (e) { if (isDebug(e)) throw e; if (ks.length === 1) return void lost.push(ks[0]); for (const k of ks) try { await P().setMeta(fid, {[k]: now[k]}) } catch (x) { if (isDebug(x)) throw x; lost.push(k) } }
    };
    for (const k in o) { if (JSON.stringify(Object.assign({}, part, {[k]: o[k]})).length > 280) await flush(); part[k] = o[k] }
    await flush(); return lost;
  }
  const refreshed = async () => { const l = await App.KO.refresh(); if (!l) throw new Error('Couldn\'t read the EP\'s sound list, so nothing was changed'); return l };
  const pfid = p => 3000 + (p - 1) * 1000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const msg = (t, bad) => App.KO.msg(t, bad), prog = f => App.KO.prog(f);

  /* ---------- native storage ---------- */
  async function put(path, bytes) {
    const tok = N.vaultBegin(path); if (!tok) throw new Error('Couldn\'t write ' + path);
    const CH = 48 * 1024 * 3;
    for (let i = 0; i < bytes.length || i === 0; i += CH) {
      let s = ''; const part = bytes.subarray(i, i + CH);
      for (let j = 0; j < part.length; j += 8192) s += String.fromCharCode.apply(null, part.subarray(j, j + 8192));
      if (part.length && !N.saveChunk(tok, btoa(s))) throw new Error('Writing ' + path + ' failed');
      if (!bytes.length) break;
      await sleep(0);
    }
    if (!N.saveEnd(tok)) throw new Error('Closing ' + path + ' failed');
  }
  const putJson = (path, o) => put(path, new TextEncoder().encode(JSON.stringify(o)));
  async function get(path) { const r = await fetch('/vault/' + path.split('/').map(encodeURIComponent).join('/')); if (!r.ok) throw new Error('Missing ' + path); return new Uint8Array(await r.arrayBuffer()) }
  const getJson = path => { try { return JSON.parse(N.vaultText(path) || 'null') } catch { return null } };

  /* ---------- the EP's stripped TAR dialect ---------- */
  function members(tar) {
    const out = []; let off = 0;
    while (off + 512 <= tar.length) {
      const hd = tar.subarray(off, off + 512); if (hd.every(b => !b)) break;
      const name = new TextDecoder().decode(hd.subarray(0, 100)).split('\0')[0];
      const sz = parseInt(new TextDecoder().decode(hd.subarray(124, 136)).split('\0')[0].trim() || '0', 8) || 0;
      const type = hd[156] ? String.fromCharCode(hd[156]) : '0';
      out.push({name, start: off + 512, size: sz, type});
      off += 512 + sz + ((512 - sz % 512) % 512);
    }
    return out;
  }
  /** A header in the EP's stripped dialect (null uid/gid/mtime/magic, unpadded octal size and checksum). */
  function header(name, size, type = '0') {
    const hd = new Uint8Array(512), enc = new TextEncoder(), put = (at, str) => hd.set(enc.encode(str), at);
    put(0, name); put(100, (type === '5' ? '0000755' : '0000644') + '\0');
    if (size > 0) put(124, size.toString(8));
    hd.fill(32, 148, 156); hd[156] = type.charCodeAt(0);
    let sum = 0; for (const b of hd) sum += b;
    const ck = sum.toString(8); put(148, ck); hd[148 + ck.length] = 0; for (let i = 149 + ck.length; i < 156; i++) hd[i] = 32;
    return hd;
  }
  /** Rebuild an archive with some members replaced or added ({name: Uint8Array}). Untouched members keep their exact bytes. */
  function rebuild(tar, changes) {
    const ms = members(tar), out = [], left = new Map(Object.entries(changes));
    const pad = n => new Uint8Array((512 - n % 512) % 512);
    const emit = (name, data, keepHeader) => { out.push(keepHeader || header(name, data.length)); out.push(data); out.push(pad(data.length)) };
    const addNewPatternsBefore = name => {                     // keep patterns in group/index order (a01, a02, b01, ...)
      for (const [n, d] of [...left].sort()) if (/^patterns\//.test(n) && (!name || n < name)) { emit(n, d); left.delete(n) }
    };
    for (const m of ms) {
      const hd = tar.subarray(m.start - 512, m.start);
      if (m.type === '5') { out.push(hd.slice()); continue }
      if (/^patterns\/[a-d]\d+$/.test(m.name)) addNewPatternsBefore(m.name);
      else if (m.name === 'scenes' || m.name === 'settings' || m.name === 'fx_settings') addNewPatternsBefore(null);
      if (left.has(m.name)) { emit(m.name, left.get(m.name)); left.delete(m.name) }
      else emit(m.name, tar.subarray(m.start, m.start + m.size), hd.slice());
    }
    addNewPatternsBefore(null);
    for (const [n, d] of left) emit(n, d);
    out.push(new Uint8Array(1024));
    const total = out.reduce((s, b) => s + b.length, 0), r = new Uint8Array(total); let o = 0;
    for (const b of out) { r.set(b, o); o += b.length }
    return r;
  }
  /** Empty every pattern member in place (same size, header kept as [0, bars, 0, 0]), so scenes still point at real members. */
  function clearPatterns(tar) {
    const t = tar.slice(); let n = 0;
    for (const m of members(t)) {
      if (m.type === '5' || !/^patterns\/[a-d]\d+$/.test(m.name) || m.size < 4) continue;
      const bars = t[m.start + 1] || 1;
      t.fill(0, m.start, m.start + m.size);
      t[m.start] = 0; t[m.start + 1] = bars; t[m.start + 2] = 0; t[m.start + 3] = 0;
      n++;
    }
    return {tar: t, cleared: n};
  }

  /* ---------- EP operations ---------- */
  const readProject = p => P().session(async () => { await P().init(); return P().readFile(pfid(p)) });
  async function writeProject(p, tar) {
    await P().session(async () => {
      await P().writeFile(pfid(p), tar, P().PROJECTS, String(p).padStart(2, '0'), 0x06, f => prog(f));
      await reload(p);
    }, true);
  }
  // reload the project so the EP actually plays what was written (switch away and back, keep group/pad)
  async function reload(p) {
    const fid = pfid(p), groupRoot = fid + 100, pr = P();
    await pr.init();
    const ag = (await pr.getMeta(groupRoot)).active, ap = ag ? (await pr.getMeta(ag)).active : null;
    const other = p === 1 ? pfid(2) : pfid(1);
    await pr.setMeta(pr.PROJECTS, {active: other}); await sleep(200);
    await pr.setMeta(pr.PROJECTS, {active: fid}); await sleep(100);
    if (ag > 0) await pr.setMeta(groupRoot, {active: ag});
    if (ap > 0) await pr.setMeta(ag, {active: ap});
  }
  const readSoundRaw = slot => P().session(async () => { await P().init(); const meta = await P().getMeta(slot); const raw = await P().readFile(slot); return {meta, raw} });

  /* ---------- backup ---------- */
  const fnv = b => { let x = 2166136261; for (let i = 0; i < b.length; i++) { x ^= b[i]; x = Math.imul(x, 16777619) } return (x >>> 0).toString(16) };
  let busy = false;
  async function backup({name, sounds = true, kind = 'manual', projects = [1, 2, 3, 4, 5, 6, 7, 8, 9]} = {}) {
    if (!N?.vaultBegin) throw new Error('The vault works in the R1 app');
    const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
    const meta = {id, name: name || 'Backup ' + new Date().toLocaleString(), created: Date.now(), kind, projects: [], sounds: []};
    const steps = projects.length + (sounds ? 1 : 0), tars = {}, missed = []; let done = 0;
    for (const p of projects) {
      msg('Backing up project ' + p + '…'); prog(done++ / steps);
      try { const tar = await readProject(p); tars[p] = tar; if (tar.length) { await put(`archives/${id}/P${p}.tar`, tar); meta.projects.push(p) } }
      catch (e) {
        if (kind === 'auto') throw new Error('Couldn\'t back up project ' + p + ' (' + (e.message || e) + '), so nothing on the EP was changed');     // a safety copy is all or nothing
        if (/debug/i.test(e.constructor.name)) throw e;
        missed.push(p);
      }
    }
    if (projects.length && missed.length === projects.length) throw new Error('None of the projects could be read, so no backup was made');
    if (sounds) {
      const list = await refreshed();
      let i = 0;
      for (const s of list) {
        msg('Backing up sound ' + (++i) + ' of ' + list.length + ' (slot ' + s.id + ')…'); prog((done + i / list.length) / steps);
        const m0 = await P().session(async () => { await P().init(); return P().getMeta(s.id) });
        // The EP keeps a CRC per sound: if we already hold that exact sound, skip the slow USB read.
        let key = m0.crc != null ? `${s.id}-${s.size}-c${m0.crc}` : null;
        if (!key || !haveFile(`sounds/${key}.raw`, s.size)) {
          const {raw} = await readSoundRaw(s.id);
          key = m0.crc != null ? `${s.id}-${raw.length}-c${m0.crc}` : `${s.id}-${raw.length}-h${fnv(raw)}`;
          await putSound(key, raw);
        }
        meta.sounds.push({slot: s.id, key, name: m0.name || s.name || '', size: s.size, meta: keepMeta(m0)});
      }
    }
    await putJson(`archives/${id}/meta.json`, meta);     // written last: an archive without it is incomplete
    prog(null);
    // handed back for the caller, not saved: the exact project bytes just backed up, and what couldn't be read
    Object.defineProperty(meta, 'tars', {value: tars}); Object.defineProperty(meta, 'missed', {value: missed});
    return meta;
  }
  function list() {
    let ids = []; try { ids = JSON.parse(N.vaultList('archives')) } catch {}
    return ids.map(d => getJson(`archives/${d.replace(/\/$/, '')}/meta.json`)).filter(Boolean).sort((a, b) => b.created - a.created);
  }

  /* ---------- restore and clear ---------- */
  // Anything that changes a project waits its turn here, start to finish, so one change can't overwrite another. Don't nest.
  let editing = Promise.resolve();
  function queue(fn) { const run = editing.then(fn); editing = run.catch(() => {}); return run }
  const restoreProjects = (meta, which) => queue(() => restoreNow(meta, which));
  async function restoreNow(meta, which) {
    msg('Safety copy of the projects you\'re replacing…');
    await backup({name: 'Auto · before restoring "' + meta.name + '"', sounds: false, kind: 'auto', projects: which});
    for (const p of which) {
      msg('Restoring project ' + p + '…');
      await writeProject(p, await get(`archives/${meta.id}/P${p}.tar`));
    }
    msg('Restored project' + (which.length > 1 ? 's ' : ' ') + which.join(', ') + '. Give the EP a few seconds before pressing play.');
  }
  async function restoreSounds(meta, slotsWanted) {
    const want = meta.sounds.filter(s => !slotsWanted || slotsWanted.includes(s.slot));
    const cur = await refreshed(), same = new Set();
    for (const s of want) {                                    // already there? same size and name isn't enough: compare the EP's checksum too
      const c = cur.find(c => c.id === s.slot); if (!c || c.size !== s.size) continue;
      const m = await P().session(async () => { await P().init(); return P().getMeta(s.slot) }), was = /-c([^-]+)$/.exec(s.key);
      if (was && m.crc != null && String(m.crc) === was[1] && (m.name || '') === (s.meta?.name || s.name || '')) same.add(s.slot);
    }
    const occupied = want.filter(s => cur.some(c => c.id === s.slot) && !same.has(s.slot));
    if (occupied.length) {
      msg('Safety copy of ' + occupied.length + ' sound' + (occupied.length > 1 ? 's' : '') + ' about to be replaced…');
      await backupSlots('Auto · sounds replaced by "' + meta.name + '"', occupied.map(s => s.slot));
    }
    let i = 0, skipped = 0, unset = 0;
    for (const s of want) {
      i++; prog(i / want.length);
      if (same.has(s.slot)) { skipped++; continue }
      msg('Restoring sound ' + i + ' of ' + want.length + ' → slot ' + s.slot + '…');
      const raw = await get(`sounds/${s.key}.raw`);
      if (raw.length !== +s.key.split('-')[1]) throw new Error('The backup copy of slot ' + s.slot + ' is incomplete, so it wasn\'t sent. ' + (i - 1 - skipped) + ' sounds were restored before it');
      await P().session(async () => {
        await P().writeFile(s.slot, raw, P().SOUNDS, String(s.slot).padStart(3, '0') + '.pcm', 0x05);
        if ((await writeMeta(s.slot, s.meta || {}))?.length) unset++;
      }, true);
    }
    prog(null); await App.KO.refresh(); App.KO.draw();
    msg('Restored ' + (want.length - skipped) + ' sound' + (want.length - skipped === 1 ? '' : 's') + (skipped ? ' (' + skipped + ' were already there)' : '') + '.' + (unset ? ' The EP refused some settings (trim, envelope…) on ' + unset + ' of them.' : ''));
  }
  async function backupSlots(name, slots) { const got = []; for (const slot of slots) got.push(Object.assign({slot}, await readSoundRaw(slot))); return keepSlots(name, got) }
  /** Keep sounds that were just read ({slot, meta, raw}), exactly as they are. */
  async function keepSlots(name, got) {
    const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
    const meta = {id, name, created: Date.now(), kind: 'auto', projects: [], sounds: []};
    for (const {slot, meta: m, raw} of got) {
      const key = m.crc != null ? `${slot}-${raw.length}-c${m.crc}` : `${slot}-${raw.length}-h${fnv(raw)}`;
      await putSound(key, raw);
      meta.sounds.push({slot, key, name: m.name || '', size: raw.length, meta: keepMeta(m)});
    }
    await putJson(`archives/${id}/meta.json`, meta);
    return meta;
  }
  /** Change a project on the EP, safely: back it up, change those very bytes (never an older copy), write, read back.
      change(tar, members) returns {member: bytes}. Returns the project as it now is on the EP. */
  const editProject = (p, why, change) => queue(() => editNow(p, why, change));
  async function editNow(p, why, change) {
    msg('Backing up project ' + p + '…');
    const safe = await backup({name: 'Auto · before ' + why + ' in project ' + p, sounds: false, kind: 'auto', projects: [p]}), tar = safe.tars[p];
    if (!tar?.length) throw new Error('Project ' + p + ' has never been used. Open it on the EP and play something in it first, then try again');
    const ch = await change(tar, members(tar)); if (!ch || !Object.keys(ch).length) return tar;
    msg('Writing project ' + p + '…');
    let back;
    try { await writeProject(p, rebuild(tar, ch)); back = await readProject(p) }
    catch (e) { e.message = (e.message || e) + '. The project may be half changed: the version from before is in the Vault ("' + safe.name + '")'; e.wrote = true; throw e }
    for (const n in ch) { const m = members(back).find(x => x.name === n), d = m && back.subarray(m.start, m.start + m.size);
      if (!d) { const e = new Error('The EP didn\'t keep ' + n + '. The version from before is in the Vault ("' + safe.name + '")'); e.wrote = true; throw e }
      const norm = b => { if (!n.startsWith('patterns/')) return String(b); const r = []; for (let i = 4; i + 8 <= b.length; i += 8) r.push(String(b.subarray(i, i + 8))); return b[1] + '|' + r.sort().join(';') };     // same events in another order is fine
      if (norm(d) !== norm(ch[n])) {
        if (n.startsWith('pads/')) { console.warn('the EP stored', n, 'in its own way'); continue }
        const e = new Error('The EP stored ' + n + ' differently from what was sent, so check it before you save over anything. The version from before is in the Vault ("' + safe.name + '")'); e.wrote = true; throw e;
      } }
    return back;
  }
  const clearBeats = which => queue(() => clearNow(which));
  async function clearNow(which) {
    msg('Safety copy first…');
    const safe = await backup({name: 'Auto · before clearing beats in ' + which.join(', '), sounds: false, kind: 'auto', projects: which});
    let total = 0;
    for (const p of which) {
      if (!safe.projects.includes(p)) continue;
      const tar = await get(`archives/${safe.id}/P${p}.tar`);
      const {tar: out, cleared} = clearPatterns(tar);
      if (!cleared) continue;
      msg('Clearing ' + cleared + ' patterns in project ' + p + '…');
      await writeProject(p, out); total += cleared;
    }
    msg(total ? 'Cleared ' + total + ' patterns. Sounds and pad setups are untouched. The old beats are in the vault.' : 'No patterns to clear.');
  }
  async function clearSounds() {
    msg('Full safety backup of every sound first (this can take a while)…');
    const safe = await backup({name: 'Auto · before clearing all sounds', sounds: true, kind: 'auto', projects: []});
    const cur = App.KO.slots || [];
    if (safe.sounds.length < cur.length) throw new Error('The backup is missing sounds, so nothing was deleted.');
    let i = 0;
    for (const s of cur) { msg('Deleting slot ' + s.id + ' (' + (++i) + ' of ' + cur.length + ')…'); prog(i / cur.length); await P().session(async () => { await P().init(); await P().deleteSlot(s.id) }, true) }
    prog(null); await App.KO.refresh(); App.KO.draw();
    msg('Deleted ' + cur.length + ' sounds. Everything is in the vault backup "' + safe.name + '".');
  }

  /* ---------- UI ---------- */
  const run = async (label, fn) => {
    if (busy) return App.toast('The vault is busy');
    busy = true; App.show('ko'); if (label !== 'project') App.KO.setView('sounds'); App.closeSheet();
    try { await fn() } catch (e) { App.KO.fail(e) } finally { busy = false; prog(null) }
  };
  const fmtDate = t => new Date(t).toLocaleString([], {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
  function confirmBtn(label, armedLabel, fn) {
    const b = h('button', {}, label);
    b.onclick = () => { if (!b.dataset.a) { b.dataset.a = 1; b.textContent = armedLabel; b.classList.add('arm'); return } fn() };
    return b;
  }
  function projPicker(avail, picked) {
    return h('div', {class: 'mini', style: 'grid-template-columns:repeat(9,1fr)'}, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(p => {
      const b = h('button', {disabled: !avail.includes(p), 'aria-pressed': picked.has(p)}, p);
      b.onclick = () => { picked.has(p) ? picked.delete(p) : picked.add(p); b.setAttribute('aria-pressed', picked.has(p)) };
      return b;
    }));
  }
  function sheet() {
    if (!N?.vaultBegin) return App.toast('The vault works in the R1 app');
    const all = list();
    let usage = {}; try { usage = JSON.parse(N.vaultUsage()) } catch {}
    const nm = h('input', {placeholder: 'Name (optional)', maxLength: 40, 'aria-label': 'Backup name'});
    const clearSet = new Set();
    App.sheet(b => b.append(
      h('h3', {}, 'Back up the EP'),
      nm,
      h('div', {class: 'row'},
        h('button', {onclick: () => run('backup', async () => { const m = await backup({name: nm.value || undefined, sounds: true}); msg('Saved "' + m.name + '": ' + m.projects.length + ' projects, ' + m.sounds.length + ' sounds.' + (m.missed.length ? ' Couldn\'t read project ' + m.missed.join(', ') + ': try again.' : ''), m.missed.length) })}, 'Everything'),
        h('button', {onclick: () => run('backup', async () => { const m = await backup({name: nm.value || undefined, sounds: false}); msg('Saved "' + m.name + '": ' + m.projects.length + ' projects.' + (m.missed.length ? ' Couldn\'t read project ' + m.missed.join(', ') + ': try again.' : ''), m.missed.length) })}, 'Just the beats')),
      h('p', {class: 'lbl'}, 'Beats are the 9 projects (patterns, scenes, pad setups): about a minute. Sounds go over USB slowly the first time; after that, only new or changed sounds are copied.'),
      h('h3', {}, 'Start fresh'),
      h('div', {class: 'lbl'}, 'Projects to clear:'), projPicker([1, 2, 3, 4, 5, 6, 7, 8, 9], clearSet),
      h('div', {class: 'row'},
        confirmBtn('Clear beats', 'Tap again: back up, then clear', () => { if (!clearSet.size) return App.toast('Pick projects first'); run('clear', () => clearBeats([...clearSet].sort())) }),
        confirmBtn('Clear ALL sounds', 'Tap again: full backup, then delete', () => run('clear', clearSounds))),
      h('p', {class: 'lbl'}, 'Clearing beats empties every pattern in the picked projects and keeps sounds and pads. Clearing sounds empties the sound library. Both make a backup first and stop if the backup fails.'),
      h('h3', {}, 'History (' + all.length + ')'),
      ...(all.length ? all.map(m => h('button', {class: 'hit', onclick: () => archiveSheet(m)},
        (m.kind === 'auto' ? '⟲ ' : '') + m.name, h('small', {}, fmtDate(m.created) + ' · ' + m.projects.length + ' projects · ' + m.sounds.length + ' sounds'))) : [h('p', {class: 'lbl'}, 'No backups yet.')]),
      h('p', {class: 'lbl'}, 'Vault size: ' + ((usage.bytes || 0) / 1048576).toFixed(1) + ' MB · ' + ((usage.free || 0) / 1073741824).toFixed(1) + ' GB free on the R1.')
    ));
  }
  /** Drop sound files no backup uses any more. If any backup can't be read, leave everything alone. */
  function tidy() {
    try {
      if (busy) return;
      const ids = JSON.parse(N.vaultList('archives')), used = new Set();
      for (const d of ids) { const m = getJson(`archives/${d.replace(/\/$/, '')}/meta.json`); if (!m) return; for (const s of m.sounds) used.add(s.key + '.raw') }
      for (const f of JSON.parse(N.vaultList('sounds'))) if (/\.raw$/.test(f) && !used.has(f)) N.vaultDelete('sounds/' + f);
    } catch {}
  }
  function archiveSheet(m) {
    const nm = h('input', {value: m.name, maxLength: 40, 'aria-label': 'Name'});
    nm.onchange = async () => { m.name = nm.value || m.name; await putJson(`archives/${m.id}/meta.json`, m); App.toast('Renamed') };
    const picked = new Set(m.projects);
    App.sheet(b => b.append(
      h('h3', {}, m.name), h('label', {}, 'Name', nm),
      h('p', {class: 'lbl'}, fmtDate(m.created) + ' · ' + (m.kind === 'auto' ? 'automatic safety copy' : 'backup')),
      m.projects.length ? h('div', {}, h('div', {class: 'lbl'}, 'Projects in this backup (tap to choose):'), projPicker(m.projects, picked),
        h('div', {class: 'row'}, confirmBtn('Restore picked projects', 'Tap again: replaces them on the EP', () => { if (!picked.size) return App.toast('Pick projects'); run('restore', () => restoreProjects(m, [...picked].sort())) }))) : '',
      m.sounds.length ? h('div', {class: 'row'},
        confirmBtn('Restore all ' + m.sounds.length + ' sounds', 'Tap again: changed slots get backed up first', () => run('restore', () => restoreSounds(m))),
        h('button', {onclick: () => soundsSheet(m)}, 'Browse sounds')) : '',
      h('div', {class: 'row'}, confirmBtn('Delete this backup', 'Tap again to delete', () => { N.vaultDelete('archives/' + m.id); tidy(); App.closeSheet(); sheet() }))
    ), () => {});
  }
  function soundsSheet(m) {
    const play = async s => {
      try {
        const raw = await get(`sounds/${s.key}.raw`), ch = s.meta?.channels || 1, rate = s.meta?.samplerate || 46875;
        const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1), fr = Math.floor(pcm.length / ch);
        const ctx = App.ac(), buf = ctx.createBuffer(ch, Math.max(1, fr), rate);
        for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < fr; i++) d[i] = pcm[i * ch + c] / 32768 }
        const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
      } catch (e) { App.toast('Couldn\'t play: ' + e.message) }
    };
    const toLib = async s => {
      const raw = await get(`sounds/${s.key}.raw`), ch = s.meta?.channels || 1, rate = s.meta?.samplerate || 46875;
      const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
      let out = pcm.slice();
      if (ch === 2 || rate !== App.Lib.RATE) { const fr = Math.floor(pcm.length / ch), f = new Float32Array(fr); for (let i = 0; i < fr; i++) { let x = 0; for (let c = 0; c < ch; c++) x += pcm[i * ch + c]; f[i] = x / ch / 32768 } out = await App.Lib.fromFloat(f, rate) }
      await App.Lib.add({name: s.name || ('slot ' + s.slot), pcm: out, src: 'vault'}); App.toast('In Sounds → Saved');
    };
    App.sheet(b => b.append(h('h3', {}, 'Sounds in "' + m.name + '"'),
      ...m.sounds.map(s => h('div', {class: 'row'},
        h('button', {class: 'hit', onclick: () => play(s)}, String(s.slot).padStart(3, '0') + ' ' + (s.name || ''), h('small', {}, (s.size / 1024).toFixed(0) + ' KB · ▶ play')),
        h('button', {class: 'nf', onclick: () => toLib(s)}, '+ Saved'),
        h('button', {class: 'nf', onclick: () => run('restore', () => restoreSounds(m, [s.slot]))}, '→ EP')))), () => {});
  }

  App.Vault = {editProject, queue, setSmall, keepSlots, get busy() { return busy }, run, sheet, backup, list, clearPatterns, members, restoreProjects, restoreSounds, clearBeats, rebuild, header, readProject, writeProject};
})();
