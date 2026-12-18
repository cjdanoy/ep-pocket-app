/* Vault: one-tap EP backups (projects + sounds), restore, "clear the beats", and a named history.
   Projects are written back whole, exactly as the EP gave them, then reloaded (the flow documented
   in kmorrill/ep-series-sysex, verified on OS 2.5.1). Every destructive step makes an automatic
   backup first; if that backup fails, nothing is written. */
(() => {
  const {$, h, clamp} = App;
  const N = App.native;
  const P = () => App.KO.proto;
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
    const steps = projects.length + (sounds ? 1 : 0); let done = 0;
    for (const p of projects) {
      msg('Backing up project ' + p + '…'); prog(done++ / steps);
      try { const tar = await readProject(p); if (tar.length) { await put(`archives/${id}/P${p}.tar`, tar); meta.projects.push(p) } }
      catch (e) { if (kind !== 'auto') console.warn('project', p, e) }
    }
    if (sounds) {
      const list = (await App.KO.refresh()) || [];
      let i = 0;
      for (const s of list) {
        msg('Backing up sound ' + (++i) + ' of ' + list.length + ' (slot ' + s.id + ')…'); prog((done + i / list.length) / steps);
        const m0 = await P().session(async () => { await P().init(); return P().getMeta(s.id) });
        // The EP keeps a CRC per sound: if we already hold that exact sound, skip the slow USB read.
        let key = m0.crc != null ? `${s.id}-${s.size}-c${m0.crc}` : null;
        if (!key || !N.vaultExists(`sounds/${key}.raw`)) {
          const {raw} = await readSoundRaw(s.id);
          key = m0.crc != null ? `${s.id}-${raw.length}-c${m0.crc}` : `${s.id}-${raw.length}-h${fnv(raw)}`;
          if (!N.vaultExists(`sounds/${key}.raw`)) await put(`sounds/${key}.raw`, raw);
        }
        meta.sounds.push({slot: s.id, key, name: m0.name || s.name || '', size: s.size, meta: {samplerate: m0.samplerate, channels: m0.channels, format: m0.format, name: m0.name}});
      }
    }
    await putJson(`archives/${id}/meta.json`, meta);     // written last: an archive without it is incomplete
    prog(null);
    return meta;
  }
  function list() {
    let ids = []; try { ids = JSON.parse(N.vaultList('archives')) } catch {}
    return ids.map(d => getJson(`archives/${d.replace(/\/$/, '')}/meta.json`)).filter(Boolean).sort((a, b) => b.created - a.created);
  }

  /* ---------- restore and clear ---------- */
  async function restoreProjects(meta, which) {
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
    const cur = (await App.KO.refresh()) || [];
    const occupied = want.filter(s => cur.some(c => c.id === s.slot && !(c.size === s.size && (c.name || '') === (s.name || '').slice(0, 20))));
    if (occupied.length) {
      msg('Safety copy of ' + occupied.length + ' sound' + (occupied.length > 1 ? 's' : '') + ' about to be replaced…');
      await backupSlots('Auto · sounds replaced by "' + meta.name + '"', occupied.map(s => s.slot));
    }
    let i = 0, skipped = 0;
    for (const s of want) {
      i++; prog(i / want.length);
      if (cur.some(c => c.id === s.slot && c.size === s.size && (c.name || '') === (s.name || '').slice(0, 20))) { skipped++; continue }
      msg('Restoring sound ' + i + ' of ' + want.length + ' → slot ' + s.slot + '…');
      const raw = await get(`sounds/${s.key}.raw`);
      await P().session(async () => {
        await P().writeFile(s.slot, raw, P().SOUNDS, String(s.slot).padStart(3, '0') + '.pcm', 0x05);
        const m = {}; for (const k of ['samplerate', 'channels', 'format', 'name']) if (s.meta?.[k] != null) m[k] = s.meta[k];
        if (Object.keys(m).length) await P().setMeta(s.slot, m);
      }, true);
    }
    prog(null); await App.KO.refresh(); App.KO.draw();
    msg('Restored ' + (want.length - skipped) + ' sound' + (want.length - skipped === 1 ? '' : 's') + (skipped ? ' (' + skipped + ' were already there)' : '') + '.');
  }
  async function backupSlots(name, slots) {
    const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6);
    const meta = {id, name, created: Date.now(), kind: 'auto', projects: [], sounds: []};
    for (const slot of slots) {
      const {meta: m, raw} = await readSoundRaw(slot);
      const key = m.crc != null ? `${slot}-${raw.length}-c${m.crc}` : `${slot}-${raw.length}-h${fnv(raw)}`;
      if (!N.vaultExists(`sounds/${key}.raw`)) await put(`sounds/${key}.raw`, raw);
      meta.sounds.push({slot, key, name: m.name || '', size: raw.length, meta: {samplerate: m.samplerate, channels: m.channels, format: m.format, name: m.name}});
    }
    await putJson(`archives/${id}/meta.json`, meta);
    return meta;
  }
  async function clearBeats(which) {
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
    busy = true; App.show('ko'); App.closeSheet();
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
        h('button', {onclick: () => run('backup', async () => { const m = await backup({name: nm.value || undefined, sounds: true}); msg('Saved "' + m.name + '": ' + m.projects.length + ' projects, ' + m.sounds.length + ' sounds.') })}, 'Everything'),
        h('button', {onclick: () => run('backup', async () => { const m = await backup({name: nm.value || undefined, sounds: false}); msg('Saved "' + m.name + '": ' + m.projects.length + ' projects.') })}, 'Just the beats')),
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
      h('div', {class: 'row'}, confirmBtn('Delete this backup', 'Tap again to delete', () => { N.vaultDelete('archives/' + m.id); App.closeSheet(); sheet() }))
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

  App.Vault = {sheet, backup, list, clearPatterns, members, restoreProjects, restoreSounds, clearBeats, rebuild, header, readProject, writeProject};
})();
