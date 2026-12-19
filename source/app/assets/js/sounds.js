/* Sounds: find (YouTube, links, free sounds, files), saved sounds with a trim editor, and a recorder. */
(() => {
  const {$, h, store, clamp, on, emit} = App;
  const Lib = App.Lib, N = App.native;
  const fmt = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
  const S = {view: store.get('sounds.view', 'find')};
  const root = $('t-sounds');
  root.append(
    h('div', {class: 'seg', id: 'snView'}, h('button', {'data-v': 'find'}, 'Find'), h('button', {'data-v': 'saved'}, 'Saved'), h('button', {'data-v': 'clips'}, 'Clips'), h('button', {'data-v': 'rec'}, 'Record')),
    h('div', {id: 'snFind'}),
    h('div', {id: 'snSaved', hidden: true}),
    h('div', {id: 'snRec', hidden: true})
  );
  function setView(v) {
    S.view = v; store.set('sounds.view', v);
    for (const b of $('snView').children) { b.setAttribute('aria-pressed', b.dataset.v === v); if (b.dataset.v === v && !$('t-sounds').hidden) { const r = $('snView'); r.scrollLeft = Math.max(0, Math.min(r.scrollLeft, b.offsetLeft - r.offsetLeft - 8), b.offsetLeft - r.offsetLeft + b.offsetWidth - r.clientWidth + 8) } }   // the picked view stays in sight (the row scrolls)
    $('snFind').hidden = v !== 'find'; $('snSaved').hidden = v !== 'saved'; $('snRec').hidden = v !== 'rec';
    const c = $('snClips'); if (c) c.hidden = v !== 'clips';
    const rd = $('snRadio'); if (rd) rd.hidden = v !== 'radio';
    const dg = $('snDig'); if (dg) dg.hidden = v !== 'dig';
    const lp = $('snLoop'); if (lp) lp.hidden = v !== 'loop'; if (v === 'loop') App.Looper?.show();
    const sh = $('snShare'); if (sh) sh.hidden = v !== 'share'; if (v === 'share') App.Share?.show(); else App.Share?.stop();
    const tn = $('snTune'); if (tn) tn.hidden = v !== 'tune'; if (v === 'tune') App.Tuner?.show(); else App.Tuner?.stop();
    if (v === 'radio') App.Radio?.show();
    if (v === 'saved') drawSaved();
    if (v === 'clips') App.Clips?.show();
  }
  $('snView').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.v) };

  /* ================= FIND (player) ================= */
  $('snFind').append(
    h('form', {id: 'go', class: 'row'}, h('input', {id: 'q', placeholder: 'YouTube link, sound link or search', autocomplete: 'off', 'aria-label': 'Link or search'}), h('button', {class: 'nf'}, 'Go')),
    h('div', {id: 'screen', class: 'screen', hidden: true}), h('audio', {id: 'au', hidden: true, controls: true}),
    h('div', {id: 'msg', class: 'msg', role: 'status'}, 'Paste a YouTube link to start.'),
    h('div', {id: 'ctl', hidden: true},
      h('div', {class: 'row'}, h('button', {id: 'play'}, 'Play / pause'), h('button', {'data-seek': -5}, '−5s'), h('button', {'data-seek': -1}, '−1s'), h('button', {'data-seek': 1}, '+1s'), h('button', {'data-seek': 5}, '+5s')),
      h('div', {class: 'row'}, h('button', {id: 'mark'}, 'Mark start'), h('button', {id: 'cue'}, 'Play from 0:00.0')),
      h('div', {class: 'row', id: 'rates'}),
      h('div', {class: 'row'}, h('button', {id: 'keep', hidden: true}, 'Save to R1'))),
    h('div', {id: 'hits'}),
    h('div', {class: 'row'}, N ? h('button', {id: 'browse'}, 'Browse YouTube') : null, h('button', {id: 'file'}, 'Open a sound file'), h('input', {id: 'pick', type: 'file', accept: 'audio/*,video/*', hidden: true})),
    h('details', {}, h('summary', {}, 'How to sample it into the EP-133'),
      h('ol', {}, h('li', {}, 'The EP needs OS 2.5 and has to be the R1\'s sound output (it is once it\'s plugged in over USB).'),
        h('li', {}, 'On the EP, press SAMPLE and pick an empty pad.'), h('li', {}, 'Press − or + until the source is USB.'),
        h('li', {}, 'Hold the pad, tap "Play from" here, and let go of the pad when you have it.'),
        h('li', {}, 'Non-YouTube sounds can also be saved to the R1 and sent straight into a KO II slot from the KO II tab.')))
  );
  let mode = null, yt = null, ytReady = null, start = 0, blob = null, job = 0, cur = null;
  const au = $('au');
  const say = (t, bad) => { $('msg').textContent = t; $('msg').classList.toggle('bad', !!bad) };
  const P = {
    now: () => mode === 'yt' ? yt?.getCurrentTime?.() || 0 : au.currentTime,
    seek(t) { t = Math.max(0, t); if (mode === 'yt') yt?.seekTo?.(t, true); else au.currentTime = t },
    play() { if (mode === 'yt') yt?.playVideo?.(); else au.play().catch(() => {}) },
    toggle() { if (mode === 'yt') { yt?.getPlayerState?.() === 1 ? yt.pauseVideo() : yt?.playVideo?.() } else au.paused ? P.play() : au.pause() },
    rate(r) { if (mode === 'yt') yt?.setPlaybackRate?.(r); else { au.preservesPitch = false; au.defaultPlaybackRate = au.playbackRate = r } }
  };
  function ytId(s) {
    let u; try { u = new URL(/^https?:/i.test(s) ? s : 'https://' + s) } catch { return null }
    const host = u.hostname.replace(/^(www|m|music)\./, ''); let id = null;
    if (host === 'youtu.be') id = u.pathname.split('/')[1];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/) || [])[1];
    else return null;
    if (!/^[\w-]{11}$/.test(id || '')) return {bad: 1};
    const t = u.searchParams.get('t') || u.searchParams.get('start') || '', m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    return {id, t: m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0};
  }
  function loadYT() { return ytReady ??= new Promise((ok, no) => { window.onYouTubeIframeAPIReady = ok; const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { ytReady = null; s.remove(); no() }; document.head.append(s) }) }
  const ERR = {2: 'That YouTube link looks wrong.', 5: 'YouTube couldn’t play this one here.', 100: 'That video is private or was removed.', 101: 'embed', 150: 'embed', 153: 'YouTube refused to play here.'};
  function reset(m) {
    job++; mode = m; au.pause(); cur = null;
    if (m !== 'yt') { try { yt?.destroy?.() } catch {} yt = null; $('screen').replaceChildren() } else au.removeAttribute('src');
    if (blob) { URL.revokeObjectURL(blob); blob = null }
    $('screen').hidden = m !== 'yt'; au.hidden = m !== 'au'; $('ctl').hidden = !m; $('hits').replaceChildren(); $('keep').hidden = m !== 'au';
    setStart(0); rates(1); return job;
  }
  function setStart(t) { start = t; $('cue').textContent = 'Play from ' + fmt(t) }
  async function playYT({id, t}) {
    const j = reset('yt'); setStart(t); say('Loading from YouTube…');
    try { await loadYT() } catch { if (j === job) say('Couldn’t reach YouTube. Check the connection.', 1); return }
    if (j !== job) return; try { yt?.destroy?.() } catch {}
    const d = document.createElement('div'); $('screen').replaceChildren(d);
    yt = new YT.Player(d, {width: '100%', height: '100%', videoId: id, playerVars: {playsinline: 1, rel: 0, start: Math.floor(t), origin: location.origin}, events: {
      onReady: e => { if (j !== job) return; say(e.target.getVideoData?.().title || 'Ready. Press play.'); e.target.playVideo() },
      onError: e => {
        if (j !== job) return; const m = ERR[e.data] || 'YouTube error ' + e.data; if (m !== 'embed') return say(m, 1);
        say('The owner blocks playing this outside YouTube. ', 1);
        $('msg').append(h('a', {href: 'https://www.youtube.com/watch?v=' + id, target: '_blank', rel: 'noopener'}, 'Play it on YouTube'), '; the EP can sample that too.');
      }}});
  }
  function playAudio(url, name, isBlob, file) {
    reset('au'); if (isBlob) blob = url; au.src = url; say(name); P.play();
    cur = {url, name, file};
  }
  au.onerror = () => { if (mode === 'au' && au.getAttribute('src')) say('That link isn’t a playable sound file.', 1) };
  async function search(q) {
    const j = reset(null); say('Searching free sounds…');
    const a = h('a', {href: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q), target: '_blank', rel: 'noopener', class: 'hit'}, 'Search YouTube for “' + q + '”' + (N ? '' : ', then paste the link here'));
    try {
      const r = await fetch('https://api.openverse.org/v1/audio/?page_size=15&q=' + encodeURIComponent(q)); if (!r.ok) throw 0;
      const d = await r.json(); if (j !== job) return;
      const L = d.results || [];
      say(L.length ? 'Tap a sound to play it. Free sounds can be saved to the R1.' : 'No free sounds found.');
      $('hits').replaceChildren(a, ...L.map(s => h('button', {class: 'hit', onclick: () => playAudio(s.url, s.title || 'Untitled')}, s.title || 'Untitled',
        h('small', {}, [s.duration ? fmt(s.duration / 1000) : '', s.creator, s.license?.toUpperCase()].filter(Boolean).join(', ')))));
    } catch { if (j === job) { say('Free sound search isn’t answering right now.', 1); $('hits').replaceChildren(a) } }
  }
  const dec = s => { try { return decodeURIComponent(s) } catch { return s } };
  function go(s) {
    s = s.trim(); if (!s) return;
    const link = (s.match(/https?:\/\/\S+/) || [])[0] || s, v = /youtu/i.test(link) ? ytId(link) : null;
    if (v?.bad) return say('That YouTube link has no video in it. Use a link to one video.', 1);
    if (v) return playYT(v);
    if (/^https?:\/\//i.test(link)) return playAudio(link, dec(link.split('/').pop().split('?')[0] || link));
    search(s);
  }
  $('go').onsubmit = e => { e.preventDefault(); $('q').blur(); go($('q').value) };
  $('q').onfocus = e => e.target.select();
  $('file').onclick = () => $('pick').click();
  $('pick').onchange = e => { const f = e.target.files[0]; if (f) playAudio(URL.createObjectURL(f), f.name, true, f); e.target.value = '' };
  $('play').onclick = P.toggle; $('mark').onclick = () => setStart(P.now()); $('cue').onclick = () => { P.seek(start); P.play() };
  $('ctl').addEventListener('click', e => { const s = e.target.dataset.seek; if (s) P.seek(P.now() + +s) });
  $('rates').innerHTML = [.5, .75, 1, 1.5, 2].map(r => `<button data-r="${r}">${r}×</button>`).join('');
  function rates(r) { for (const b of $('rates').children) b.setAttribute('aria-pressed', +b.dataset.r === r) }
  $('rates').onclick = e => { const r = +e.target.dataset.r; if (r) { P.rate(r); rates(r) } };
  $('keep').onclick = async () => {
    if (!cur) return;
    const c = cur, j = job; say('Saving to the R1…');
    try {
      let bytes;
      if (c.file) bytes = await c.file.arrayBuffer();
      else {
        const url = N ? '/proxy?u=' + encodeURIComponent(c.url) : c.url;
        const r = await fetch(url); if (!r.ok) throw new Error('download failed');
        bytes = await r.arrayBuffer();
      }
      const pcm = await Lib.fromBytes(bytes);
      const id = await Lib.add({name: c.name.replace(/\.[a-z0-9]{2,4}$/i, ''), pcm, src: c.file ? 'file' : c.url});
      if (j === job) say('Saved (' + (pcm.length / Lib.RATE).toFixed(1) + ' s). It\'s in Saved.');
      App.toast('Saved to the R1');
      return id;
    } catch (e) { if (j === job) say('Couldn’t save that one: ' + (e.message || 'unknown error'), 1) }
  };
  const openYT = u => { if (!N) return false; au.pause(); yt?.pauseVideo?.(); N.youtube(u); return true };
  addEventListener('click', e => { const a = e.target.closest('a[target=_blank]'); if (a && openYT(a.href)) e.preventDefault() });
  if (N) $('browse').onclick = () => openYT('https://m.youtube.com/');
  window.__open = s => { App.show('sounds'); setView('find'); $('q').value = s; go(s) };

  /* ================= SAVED (library + editor) ================= */
  /* Saved: sections by where a sound came from (EP-133 first), folders inside (chops under their original clip,
     Kit Forge kits), every sound its own row with its date, and ★ favorites on top. */
  const SECT = [
    ['ko', '📥 From the EP-133', ['ko', 'vault']], ['rec', '🎙 Recordings', ['rec', 'loop']], ['chop', '✂ Chops', ['chop']],
    ['forge', '🔨 Kit Forge', ['forge']], ['clip', '🎬 Clips', ['clip']], ['dig', '💿 Dig', ['dig']], ['radio', '📻 Radio', ['radio']],
    ['link', '🔗 Link + DAW', ['link', 'daw']], ['synth', '🎹 Synth', ['synth']], ['other', '📁 Files + other', null]];
  const SV = Object.assign({open: {ko: true}, favOnly: false, fopen: {}}, App.store.get('savedView', {}));
  const saveSV = () => App.store.set('savedView', SV);
  const when = t => { const d = new Date(t); return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' ' + d.toTimeString().slice(0, 5) };
  function srow(s) {
    return h('div', {class: 'srow scard'},
      h('button', {class: 'pl' + (prev.id === s.id ? ' on' : ''), 'data-id': s.id, 'aria-label': 'Play ' + s.name, onclick: e => preview(s.id, e.currentTarget)}, prev.id === s.id ? '■' : '▶'),
      h('button', {class: 'hit', onclick: () => { stopPrev(); edit(s.id) }}, s.name, h('small', {}, s.dur.toFixed(2) + ' s · ' + when(s.created) + (s.src === 'ko' ? ' · taken from the EP' : s.src === 'vault' ? ' · from a backup' : ''))),
      h('button', {class: 'fav' + (s.fav ? ' on' : ''), 'aria-label': s.fav ? 'Unfavorite' : 'Favorite', onclick: () => Lib.update(s.id, {fav: !s.fav})}, s.fav ? '★' : '☆'));
  }
  function drawSaved() {
    const L = Lib.list().filter(s => !SV.favOnly || s.fav);
    const known = new Set(SECT.flatMap(x => x[2] || []));
    const section = ([key, title, srcs]) => {
      const items = L.filter(s => srcs ? srcs.includes(s.src) : !known.has(s.src)); if (!items.length) return '';
      const loose = items.filter(s => !s.folder), folders = new Map();
      for (const s of items) if (s.folder) { if (!folders.has(s.folder)) folders.set(s.folder, []); folders.get(s.folder).push(s) }
      const d = h('details', {class: 'ssec', open: !!SV.open[key]},
        h('summary', {}, title, h('span', {class: 'lbl'}, ' · ' + items.length)),
        ...[...folders].map(([f, arr]) => { const fd = h('details', {class: 'sfold', open: !!SV.fopen[f]}, h('summary', {}, '📂 ' + f, h('span', {class: 'lbl'}, ' · ' + arr.length + ' · ' + when(arr[arr.length - 1].created))), h('button', {class: 'nf chopuse' + (App.ChopInst?.folder === f ? ' on' : ''), onclick: () => { App.ChopInst.folder = f; App.toast('🔪 "' + f + '" is the chop instrument: pick 🔪 Chops in SEQ → Gen / 📚, or Chords → ⚙ → Chords play on', 3200); drawSaved() }}, App.ChopInst?.folder === f ? '🔪 Playing from MIDI' : '🔪 Play from MIDI'),
          ...arr.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true})).map(srow));
          fd.ontoggle = () => { if (fd.open) SV.fopen[f] = 1; else delete SV.fopen[f]; saveSV() }; return fd }),
        ...loose.map(srow));
      d.ontoggle = () => { SV.open[key] = d.open; saveSV() };
      return d;
    };
    const favs = Lib.list().filter(s => s.fav);
    $('snSaved').replaceChildren(
      h('div', {class: 'row'}, h('button', {onclick: () => $('pick2').click()}, 'Add a sound file'), h('input', {id: 'pick2', type: 'file', accept: 'audio/*,video/*', hidden: true, onchange: importFile}),
        h('button', {class: 'nf' + (SV.favOnly ? ' on' : ''), onclick: () => { SV.favOnly = !SV.favOnly; saveSV(); drawSaved() }}, SV.favOnly ? '★ only' : '☆ all')),
      L.length ? '' : h('p', {class: 'dim'}, SV.favOnly ? 'No favorites yet: tap ☆ on a sound.' : 'Nothing saved yet. Record something, or save a sound from Find.'),
      !SV.favOnly && favs.length ? (() => { const d = h('details', {class: 'ssec favsec', open: SV.open.fav !== false}, h('summary', {}, '★ Favorites', h('span', {class: 'lbl'}, ' · ' + favs.length)), ...favs.map(srow)); d.ontoggle = () => { SV.open.fav = d.open; saveSV() }; return d })() : '',
      ...SECT.map(section));
  }
  /* ▶ on each saved sound: tap to hear it, tap again (or another one) to stop */
  const prev = {id: null, src: null};
  function stopPrev() {
    App.NowPlaying?.clear('saved');
    if (prev.src) App.Playhead.stop();
    try { prev.src?.stop() } catch {}
    const b = prev.id && document.querySelector('#snSaved .pl[data-id="' + prev.id + '"]'); if (b) { b.textContent = '▶'; b.classList.remove('on') }
    prev.id = null; prev.src = null;
  }
  async function preview(id, btn) {
    const same = prev.id === id; stopPrev(); if (same) return;
    prev.id = id; btn.textContent = '■'; btn.classList.add('on');
    const src = await Lib.play(id); if (!src || prev.id !== id) { if (src) try { src.stop() } catch {} ; if (prev.id === id) stopPrev(); return }
    prev.src = src; src.onended = () => { if (prev.src === src) stopPrev() };
    App.NowPlaying?.set('saved', '▶ ' + (Lib.list().find(x => x.id === id)?.name || 'sound'), () => stopPrev());
    App.Playhead.follow(btn.parentNode, src, {tag: false});
  }
  async function importFile(e) {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    App.toast('Adding ' + f.name + '…');
    try { const pcm = await Lib.fromBytes(await f.arrayBuffer()); await Lib.add({name: f.name.replace(/\.[a-z0-9]{2,4}$/i, ''), pcm, src: 'file'}) }
    catch { App.toast('That file couldn\'t be read as audio') }
  }
  on('libchange', () => { if (!$('snSaved').hidden) drawSaved() });

  let E = null;   // editor state
  async function edit(id) {
    const s = await Lib.get(id); if (!s) return;
    E = {id, name: s.name, pcm: s.pcm, a: 0, b: s.pcm.length, h: 'b', undo: null, src: null, match: {}};
    const cv = h('canvas', {class: 'wave', width: 640, height: 220});
    const info = h('div', {class: 'lbl'});
    const nm = h('input', {value: s.name, maxLength: 40, 'aria-label': 'Name'});
    nm.onchange = () => { Lib.update(id, {name: nm.value || 'Sound'}); E.name = nm.value };
    const hb = h('button', {}, ''), conf = {};
    const btn = (t, f, key) => { const b = h('button', {onclick: f}, t); if (key) conf[key] = b; return b };
    App.sheet(b => b.append(
      h('div', {class: 'row'}, nm),
      cv, info,
      h('div', {class: 'row'}, btn('▶ Play', playSel), hb, btn('Trim to this', () => apply('trim'))),
      h('div', {class: 'row'}, btn('Normalize', () => apply('norm')), btn('Reverse', () => apply('rev')), btn('Fade in', () => apply('fin')), btn('Fade out', () => apply('fout'))),
      h('div', {class: 'lbl'}, 'Loop length at ' + App.Clock.bpm + ' BPM:'),
      h('div', {class: 'row'}, ...[1, 2, 4, 8].map(n => btn(n + (n === 1 ? ' beat' : ''), () => { E.b = clamp(E.a + Math.round(n * 60 / App.Clock.bpm * Lib.RATE), E.a + 1, E.pcm.length); drawWave() })),
        btn('0-cross', () => { const P = E.pcm, z = q => { for (let d = 0; d < 2000; d++) for (const r of [q + d, q - d]) if (r > 0 && r < P.length && (P[r - 1] <= 0) !== (P[r] <= 0)) return r; return q }; E.a = z(E.a); E.b = Math.max(E.a + 1, z(E.b)); drawWave() })),
      App.Match.panel(() => ({x: Float32Array.from(E.pcm, v => v / 32768), rate: Lib.RATE}), E.match, () => { if (E.match.match) { E.match.match = false; apply('stretch'); App.toast('Stretched to ' + App.Clock.bpm + ' BPM (Undo puts it back)', 1600) } }),
      h('div', {class: 'row'}, btn('Effects…', fxSheet), btn('Chop…', () => { const p = E.pcm.subarray(E.a, E.b), f = new Float32Array(p.length); for (let i = 0; i < p.length; i++) f[i] = p[i] / 32768; const nm = E.name; App.closeSheet(); App.Chop.open(f, Lib.RATE, nm) }), btn('Undo', () => apply('undo'), 'undo')),
      h('h3', {}, 'Use it'),
      h('div', {class: 'row'}, btn('Send to a KO II slot', () => { App.closeSheet(); App.KO.uploadFromLib(id) }), btn('Load onto an R1 pad', loadPad)),
      h('div', {class: 'row'}, btn('Play into the EP', playSel), btn('Save .wav to Downloads', saveWav)),
      h('div', {class: 'row'}, btn('Delete', () => { if (!conf.del.dataset.armed) { conf.del.dataset.armed = 1; conf.del.textContent = 'Tap again to delete'; return } Lib.remove(id); App.closeSheet() }, 'del'))
    ), () => { stopSel(); E = null; App.wheels.sheet = null });
    const setH = () => { hb.textContent = E.h === 'a' ? 'Wheel: start' : 'Wheel: end'; drawWave() };
    hb.onclick = () => { E.h = E.h === 'a' ? 'b' : 'a'; setH() };
    E.cv = cv; E.info = info; setH();
    const pos = ev => clamp(Math.round(App.localPt(ev, cv).x * E.pcm.length), 0, E.pcm.length);
    cv.onpointerdown = ev => { try { cv.setPointerCapture(ev.pointerId) } catch {} const p = pos(ev); E.h = Math.abs(p - E.a) < Math.abs(p - E.b) ? 'a' : 'b'; move(p); setH() };
    cv.onpointermove = ev => { if (ev.buttons) move(pos(ev)) };
    App.wheels.sheet = d => { if (!E) return; const step = Math.max(1, Math.round(Lib.RATE * 0.005)); move((E.h === 'a' ? E.a : E.b) + d * step) };
  }
  function move(p) {
    if (E.h === 'a') E.a = clamp(p, 0, E.b - 1); else E.b = clamp(p, E.a + 1, E.pcm.length);
    drawWave();
  }
  function drawWave() {
    const {cv, pcm, a, b} = E, g = cv.getContext('2d'), W = cv.width, H = cv.height;
    g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3a2016'; g.fillRect(a / pcm.length * W, 0, (b - a) / pcm.length * W, H);
    g.strokeStyle = '#e4e0d2'; g.beginPath();
    const per = Math.max(1, Math.floor(pcm.length / W));
    for (let x = 0; x < W; x++) {
      let mn = 0, mx = 0; const o = x * per;
      for (let i = 0; i < per && o + i < pcm.length; i += Math.max(1, per >> 6)) { const v = pcm[o + i]; if (v < mn) mn = v; if (v > mx) mx = v }
      g.moveTo(x + .5, H / 2 - mx / 32768 * H / 2); g.lineTo(x + .5, H / 2 - mn / 32768 * H / 2 + 1);
    }
    g.stroke();
    g.fillStyle = '#ff5a1f'; for (const [p, k] of [[a, 'a'], [b, 'b']]) g.fillRect(p / pcm.length * W - (E.h === k ? 2 : 1), 0, E.h === k ? 4 : 2, H);
    E.info.textContent = `Start ${(a / Lib.RATE).toFixed(3)} s · end ${(b / Lib.RATE).toFixed(3)} s · ${((b - a) / Lib.RATE).toFixed(2)} s selected`
      + ((b - a) / Lib.RATE > 40 ? ' (KO II slots hold up to 40 s mono)' : '');
  }
  async function playSel() { stopSel(); E.src = await Lib.play(E.id, 1, 0, E.a, E.b); const n = E.pcm.length || 1; App.Playhead.follow(E.cv, E.src, {x0: E.a / n, x1: E.b / n, dur: (E.b - E.a) / Lib.RATE}) }
  function stopSel() { try { E?.src?.stop() } catch {} }
  async function apply(op) {
    stopSel();
    let p = E.pcm;
    if (op === 'undo') { if (!E.undo) return App.toast('Nothing to undo'); p = E.undo; E.undo = null; if (E.undoBpm != null) { E.match.bpm = E.undoBpm; E.undoBpm = null } }
    else {
      E.undo = p; p = p.slice(); E.undoBpm = null;
      const a = E.a, b = E.b;
      if (op === 'trim') { p = p.slice(a, b) }
      else if (op === 'norm') { let m = 1; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(p[i])); const k = 32767 / m; for (let i = a; i < b; i++) p[i] = clamp(Math.round(p[i] * k), -32768, 32767) }
      else if (op === 'rev') { p.subarray(a, b).reverse() }
      else if (op === 'stretch') {                                 // whole sound to the project tempo, pitch kept
        const f = Float32Array.from(p, v => v / 32768), y = App.Match.toTempo(f, Lib.RATE, E.match.bpm, App.Clock.bpm);
        p = Int16Array.from(y, v => clamp(Math.round(v * 32767), -32768, 32767)); E.undoBpm = E.match.bpm; E.match.bpm = App.Clock.bpm;
      }
      else if (op === 'fin' || op === 'fout') { const n = b - a; for (let i = 0; i < n; i++) { const f = op === 'fin' ? i / n : 1 - i / n; p[a + i] = Math.round(p[a + i] * f) } }
    }
    E.pcm = p; if (op === 'trim' || op === 'undo' || op === 'stretch') { E.a = 0; E.b = p.length }
    E.a = Math.min(E.a, p.length - 1); E.b = Math.min(E.b, p.length);
    await Lib.update(E.id, {pcm: p}); drawWave();
  }
  /* ---- effects: pitch, filters, drive, compression, lo-fi, delay, reverb (rendered offline) ---- */
  const FX0 = {pitch: 0, lowcut: 20, highcut: 20000, drive: 0, comp: 0, rate: 46875, bits: 16, delay: 0, dtime: 0.25, rev: 0, size: 1.5, gain: 0};
  let FXS = Object.assign({}, FX0);
  async function fxRender(pcm, o) {
    const R = Lib.RATE, rate = Math.pow(2, o.pitch / 12);
    const tail = (o.rev > 0 ? o.size : 0) + (o.delay > 0 ? o.dtime * 5 : 0);
    const len = Math.ceil(pcm.length / rate + tail * R);
    const ctx = new OfflineAudioContext(1, Math.max(1, len), R);
    const b = ctx.createBuffer(1, Math.max(1, pcm.length), R), d = b.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) d[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    let x = src;
    const add = n => { x.connect(n); x = n };
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = o.lowcut; add(hp);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.min(o.highcut, R / 2 - 100); add(lp);
    if (o.drive > 0) {
      const w = ctx.createWaveShaper(), n = 1024, c = new Float32Array(n), k = 1 + o.drive * 30;
      for (let i = 0; i < n; i++) { const v = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * v) / Math.tanh(k) }
      w.curve = c; w.oversample = '2x'; add(w);
    }
    if (o.comp > 0) {
      const c = ctx.createDynamicsCompressor(); c.threshold.value = -6 - o.comp * 34; c.ratio.value = 2 + o.comp * 10; c.attack.value = 0.005; c.release.value = 0.15; c.knee.value = 6; add(c);
    }
    const g = ctx.createGain(); g.gain.value = Math.pow(10, o.gain / 20); add(g);
    const mix = ctx.createGain(); x.connect(mix);
    if (o.delay > 0) {
      const dl = ctx.createDelay(2), fb = ctx.createGain(), wet = ctx.createGain();
      dl.delayTime.value = o.dtime; fb.gain.value = 0.4; wet.gain.value = o.delay;
      x.connect(dl); dl.connect(fb).connect(dl); dl.connect(wet).connect(mix);
    }
    if (o.rev > 0) {
      const cv = ctx.createConvolver(), wet = ctx.createGain(), n = Math.floor(R * o.size), ir = ctx.createBuffer(2, n, R);
      for (let c = 0; c < 2; c++) { const dd = ir.getChannelData(c); for (let i = 0; i < n; i++) dd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.5) }
      cv.buffer = ir; wet.gain.value = o.rev * 0.6; x.connect(cv).connect(wet).connect(mix);
    }
    mix.connect(ctx.destination); src.start();
    const out = (await ctx.startRendering()).getChannelData(0);
    // lo-fi: sample-and-hold to a lower rate, then fewer bits
    const hold = Math.max(1, R / o.rate), steps = Math.pow(2, o.bits - 1);
    const res = new Int16Array(out.length);
    let held = 0;
    for (let i = 0; i < out.length; i++) {
      if (hold <= 1 || i % hold < 1) held = out[i];
      let v = Math.max(-1, Math.min(1, held));
      if (o.bits < 16) v = Math.round(v * steps) / steps;
      res[i] = Math.round(v * 32767);
    }
    let end = res.length; while (end > 100 && Math.abs(res[end - 1]) < 8) end--;
    return res.slice(0, end);
  }
  function fxSheet() {
    stopSel();
    const id = E.id, base = E.pcm;
    const rows = [
      ['pitch', 'Pitch', -24, 24, 1, v => (v > 0 ? '+' : '') + v + ' st'], ['lowcut', 'Low cut', 20, 2000, 'log', v => Math.round(v) + ' Hz'],
      ['highcut', 'High cut', 500, 20000, 'log', v => v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz'], ['drive', 'Drive', 0, 1, .01, v => Math.round(v * 100) + '%'],
      ['comp', 'Compress', 0, 1, .01, v => Math.round(v * 100) + '%'], ['gain', 'Gain', -12, 12, .5, v => (v > 0 ? '+' : '') + v + ' dB'],
      ['rate', 'Sample rate', 4000, 46875, 'log', v => (v / 1000).toFixed(1) + ' kHz'], ['bits', 'Bits', 3, 16, 1, v => v + '-bit'],
      ['delay', 'Delay', 0, 1, .01, v => Math.round(v * 100) + '%'], ['dtime', 'Delay time', .03, 1, 'log', v => Math.round(v * 1000) + ' ms'],
      ['rev', 'Reverb', 0, 1, .01, v => Math.round(v * 100) + '%'], ['size', 'Reverb size', .2, 5, .1, v => v.toFixed(1) + ' s']];
    const to = (d, v) => d[4] === 'log' ? Math.log(v / d[2]) / Math.log(d[3] / d[2]) * 1000 : v;
    const from = (d, x) => d[4] === 'log' ? d[2] * Math.pow(d[3] / d[2], x / 1000) : +x;
    let src = null, busy = false;
    const msg = h('div', {class: 'msg'});
    const preview = async () => {
      if (busy) return; busy = true; msg.textContent = 'Rendering…';
      try { const p = await fxRender(base, FXS); try { src?.stop() } catch {} const ctx = App.ac(), b = ctx.createBuffer(1, p.length, Lib.RATE), d = b.getChannelData(0); for (let i = 0; i < p.length; i++) d[i] = p[i] / 32768; src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination); src.start(); msg.textContent = ''; App.Playhead.follow(msg, src) }
      catch (e) { msg.textContent = 'Failed: ' + (e.message || e) }
      busy = false;
    };
    App.sheet(b => b.append(h('h3', {}, 'Effects'),
      ...rows.map(d => { const out = h('b', {}, d[5](FXS[d[0]])); const r = h('input', {type: 'range', min: d[4] === 'log' ? 0 : d[2], max: d[4] === 'log' ? 1000 : d[3], step: d[4] === 'log' ? 1 : d[4], value: to(d, FXS[d[0]])});
        r.oninput = () => { FXS[d[0]] = from(d, +r.value); out.textContent = d[5](FXS[d[0]]) }; return h('div', {class: 'sy-row'}, h('span', {class: 'sy-lab'}, d[1]), r, out) }),
      msg,
      h('div', {class: 'row'}, h('button', {onclick: preview}, '▶ Preview'), h('button', {onclick: () => { FXS = Object.assign({}, FX0); App.closeSheet(); fxSheet() }}, 'Reset')),
      h('div', {class: 'row'}, h('button', {onclick: async () => {
        msg.textContent = 'Applying…';
        try { const p = await fxRender(base, FXS); await Lib.update(id, {pcm: p}); try { src?.stop() } catch {} App.closeSheet(); App.toast('Effects applied. Undo is in the editor.'); edit(id).then(() => { if (E) E.undo = base }) }
        catch (e) { msg.textContent = 'Failed: ' + (e.message || e) }
      }}, 'Apply to the sound'))), () => { try { src?.stop() } catch {} });
  }
  async function saveWav() {
    try { const where = await Lib.saveFile(E.name.replace(/[^\w .-]/g, '_') + '.wav', Lib.toWav(E.pcm.subarray(E.a, E.b)), 'audio/wav'); App.toast('Saved to ' + where, 3000) }
    catch (e) { App.toast('Couldn\'t save: ' + e.message) }
  }
  function loadPad() {
    const id = E.id;
    App.sheet(b => b.append(h('h3', {}, 'Which R1 pad?'),
      h('div', {class: 'grid', style: 'grid-template-columns:repeat(3,1fr)'}, App.Pads.LAY.map(([t, o]) => h('button', {class: 'pad', onclick: () => {
        App.Pads.settings.r1[o] = id; App.store.set('pads', App.Pads.settings); App.closeSheet(); App.toast('On R1 pad ' + t + ' (Pads → R1)'); App.Pads.redraw();
      }}, t)))));
  }

  /* ================= RECORD ================= */
  const R = {on: false, chunks: [], len: 0, stream: null, node: null, srcN: null, rate: 48000, t0: 0, timer: 0};
  $('snRec').append(
    h('button', {id: 'recBtn', class: 'recbtn', style: 'width:100%'}, '● Record'),
    h('div', {class: 'meter', style: 'margin:8px 0'}, h('i', {id: 'recLvl'})),
    h('div', {class: 'msg', id: 'recMsg'}, 'Records from the R1\'s mic (up to 60 seconds) and saves it to Saved.'),
    h('details', {}, h('summary', {}, 'Tips'), h('ul', {},
      h('li', {}, 'With the EP plugged in over USB, Android may record from the EP\'s USB audio instead of the mic. That\'s a quick way to grab sounds off the EP.'),
      h('li', {}, 'Trim, normalize and fade in Saved, then send it to a KO II slot.')))
  );
  async function recStart() {
    try {
      const ctx = App.ac();
      R.stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
      R.srcN = ctx.createMediaStreamSource(R.stream);
      R.node = ctx.createScriptProcessor(4096, 1, 1);
      R.chunks = []; R.len = 0; R.rate = ctx.sampleRate; R.on = true; R.t0 = performance.now();
      const mute = ctx.createGain(); mute.gain.value = 0;
      R.node.onaudioprocess = ev => {
        if (!R.on) return;
        const d = ev.inputBuffer.getChannelData(0); R.chunks.push(new Float32Array(d)); R.len += d.length;
        let pk = 0; for (let i = 0; i < d.length; i += 16) pk = Math.max(pk, Math.abs(d[i]));
        $('recLvl').style.width = Math.min(100, pk * 110) + '%';
        if (R.len / R.rate >= 60) recStop();
      };
      R.srcN.connect(R.node); R.node.connect(mute).connect(ctx.destination);
      $('recBtn').textContent = '■ Stop'; $('recBtn').classList.add('on');
      R.timer = setInterval(() => { $('recMsg').textContent = 'Recording ' + ((performance.now() - R.t0) / 1000).toFixed(1) + ' s' }, 200);
    } catch (e) {
      $('recMsg').textContent = 'Couldn\'t open the mic. Allow microphone access for Eepy Pal and try again.';
      $('recMsg').classList.add('bad');
    }
  }
  async function recStop() {
    if (!R.on) return; R.on = false; clearInterval(R.timer);
    try { R.srcN.disconnect(); R.node.disconnect() } catch {}
    R.stream?.getTracks().forEach(t => t.stop());
    $('recBtn').textContent = '● Record'; $('recBtn').classList.remove('on'); $('recLvl').style.width = '0';
    const f = new Float32Array(R.len); let o = 0; for (const c of R.chunks) { f.set(c, o); o += c.length }
    R.chunks = [];
    if (R.len < R.rate * 0.05) { $('recMsg').textContent = 'Too short to save.'; return }
    $('recMsg').textContent = 'Saving…';
    const pcm = await Lib.fromFloat(f, R.rate);
    const n = Lib.list().filter(s => s.src === 'rec').length + 1;
    const id = await Lib.add({name: 'Rec ' + n, pcm, src: 'rec'});
    $('recMsg').classList.remove('bad');
    $('recMsg').textContent = 'Saved as Rec ' + n + ' (' + (pcm.length / Lib.RATE).toFixed(1) + ' s).';
    edit(id);
  }
  $('recBtn').onclick = () => R.on ? recStop() : recStart();

  App.wheels.sounds = d => { if (S.view === 'find' && mode) P.seek(P.now() + d) };
  App.shows.sounds = () => setView(S.view);
  App.Sounds = {setView};
  setView(S.view);
})();
