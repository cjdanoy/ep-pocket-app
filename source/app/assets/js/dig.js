/* Dig (Sounds tab): find a record in Discogs' public database (by style and year, or a random crate), play it
   right here with a scrub bar, then sample a few seconds from wherever you are, or let Eepy Pal take a longer
   stretch and pick 9 one-bar sections for you. Audio comes from the videos Discogs links for that record.
   Sampling uses clip capture (Eepy Pal recording its own sound). */
(() => {
  const {$, h, store, clamp} = App;
  const N = App.native;
  const via = u => N ? '/proxy?u=' + encodeURIComponent(u) : u;
  const D = Object.assign({token: '', style: 'Soul', from: 1965, to: 1979, q: '', len: 4, autoLen: 60, src: 'ia', crate: 'Jazz'}, store.get('digs', {}));
  /* Internet Archive: free, no account. The Great 78 Project (1900s–50s shellac, digitized) and Netlabels
     (Creative Commons releases). Files come through the app, so sampling is instant and exact. */
  const CRATES = {Jazz: ['georgeblood', 'jazz'], Blues: ['georgeblood', 'blues'], Swing: ['georgeblood', 'swing'], 'Dance band': ['georgeblood', 'dance band'],
    Latin: ['georgeblood', 'latin'], Rumba: ['georgeblood', 'rumba'], Tango: ['georgeblood', 'tango'], Calypso: ['georgeblood', 'calypso'], Hawaiian: ['georgeblood', 'hawaiian'],
    Gospel: ['georgeblood', 'gospel'], Country: ['georgeblood', 'country'], Polka: ['georgeblood', 'polka'], Novelty: ['georgeblood', 'novelty'],
    'Netlabel: electronic': ['netlabels', 'electronic'], 'Netlabel: hip hop': ['netlabels', 'hip hop'], 'Netlabel: ambient': ['netlabels', 'ambient'],
    'Netlabel: experimental': ['netlabels', 'experimental'], 'Netlabel: dub': ['netlabels', 'dub']};
  const save = () => store.set('digs', D);
  /* ★ favorite records (both sources), to dig back into later */
  if (!Array.isArray(D.favs)) D.favs = [];
  const favKey = f => f.src + ':' + f.id, isFav = f => D.favs.some(x => favKey(x) === favKey(f));
  const toggleFav = f => { if (isFav(f)) D.favs = D.favs.filter(x => favKey(x) !== favKey(f)); else D.favs.unshift(Object.assign({at: Date.now()}, f)); save(); draw(); App.toast(isFav(f) ? '★ Saved to favorite records' : 'Removed from favorites', 1000) };
  const favBtn = f => h('button', {class: 'nf fav' + (isFav(f) ? ' on' : ''), 'aria-label': 'Favorite record', onclick: e => { e.stopPropagation(); toggleFav(f) }}, isFav(f) ? '★' : '☆');
  function favBox() {
    if (!D.favs.length) return '';
    const d = h('details', {class: 'ssec favsec', open: !!D.favOpen}, h('summary', {}, '★ Favorite records', h('span', {class: 'lbl'}, ' · ' + D.favs.length)),
      ...D.favs.map(f => h('div', {class: 'srow'},
        h('button', {class: 'digrow', onclick: () => { if (f.src === 'ia') { D.src = 'ia'; save(); iaOpen({id: f.id, title: f.title, who: f.who, year: f.year}) } else { D.src = 'discogs'; save(); openRel(f.id) } }},
          h('span', {}, f.title), h('small', {}, [f.who, f.year, f.src === 'ia' ? 'Archive' : 'Discogs'].filter(Boolean).join(' · '))),
        favBtn(f))));
    d.ontoggle = () => { D.favOpen = d.open; save() };
    return d;
  }
  const STYLES = ['Soul', 'Funk', 'Jazz-Funk', 'Soul-Jazz', 'Library', 'Psychedelic Rock', 'Disco', 'Boogie', 'Bossa Nova', 'Samba', 'Afrobeat', 'Highlife', 'Dub', 'Roots Reggae', 'Gospel', 'Easy Listening', 'Score', 'Exotica', 'Breaks', 'Electro', 'Fusion', 'Hard Bop', 'Modal', 'Cumbia', 'City Pop'];

  const pbox = h('div'), lbox = h('div');
  const pane = h('div', {id: 'snDig', hidden: true}, pbox, lbox);
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'dig'}, 'Dig'));

  let results = [], rel = null, msg = '', vid = null, player = null, ytReady = null, poll = 0, busy = null, year = 0;

  /* ---------- Discogs ---------- */
  async function dig(random) {
    if (!D.token) { msg = 'Add your Discogs token first (bottom of this page).'; return draw() }
    msg = 'Digging…'; draw();
    const q = new URLSearchParams({type: 'release', style: D.style, per_page: '40', token: D.token});
    if (D.q) q.set('q', D.q);
    const lo = Math.min(D.from, D.to), hi = Math.max(D.from, D.to); year = lo + Math.floor(Math.random() * (hi - lo + 1)); q.set('year', year);
    try {
      let page = 1;
      if (random) { const f = await (await fetch(via('https://api.discogs.com/database/search?' + q + '&page=1'))).json(); page = 1 + Math.floor(Math.random() * Math.min(f.pagination?.pages || 1, 40)) }
      const j = await (await fetch(via('https://api.discogs.com/database/search?' + q + '&page=' + page))).json();
      if (j.message) throw new Error(j.message);
      results = j.results || []; if (random) results.sort(() => Math.random() - 0.5);
      msg = results.length ? results.length + ' records from ' + year + '. Dig again for another year.' : 'Nothing for ' + year + '. Dig again.';
    } catch (e) { results = []; msg = /auth|token|401|invalid/i.test(e.message) ? 'Discogs didn\'t accept the token.' : 'Couldn\'t reach Discogs.' }
    rel = null; draw();
  }
  async function openRel(id) {
    msg = 'Opening…'; draw();
    try { rel = await (await fetch(via('https://api.discogs.com/releases/' + id + '?token=' + encodeURIComponent(D.token)))).json(); msg = '' } catch { msg = 'Couldn\'t open that record.' }
    draw();
  }
  const ytId = u => { try { const x = new URL(u); return x.hostname.includes('youtu.be') ? x.pathname.slice(1) : x.searchParams.get('v') } catch { return null } };

  /* ---------- player ---------- */
  function loadYT() {
    if (window.YT?.Player) return Promise.resolve();
    return ytReady ??= new Promise((ok, no) => {
      const prev = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = () => { prev?.(); ok() };
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { ytReady = null; no() }; document.head.append(s);
    });
  }
  async function play(v) {
    vid = v; delete pbox.dataset.v; draw(); pane.scrollIntoView?.();
    try { await loadYT() } catch { return fallback('YouTube didn\'t load') }
    try { player?.destroy() } catch {}
    player = new YT.Player('digYT', {videoId: ytId(v.uri), width: '100%', height: '100%', playerVars: {playsinline: 1, controls: 0, rel: 0, modestbranding: 1},
      events: {onReady: e => e.target.playVideo(), onError: () => fallback('This one won\'t play inside apps')}});
    clearInterval(poll); poll = setInterval(tickUI, 250);
  }
  function fallback(why) {
    msg = why + '. Opening it in the browser instead: use Clip grab there.'; draw();
    if (vid && N?.youtube) N.youtube(vid.uri);
  }
  const fmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function tickUI() {
    if (!player?.getDuration) return;
    const d = player.getDuration() || 0, t = player.getCurrentTime() || 0, sc = $('digScrub'), tm = $('digTime');
    if (sc && !sc.dragging) { sc.max = d; sc.value = t }
    if (tm) tm.textContent = fmt(t) + ' / ' + fmt(d) + (busy ? '  ● ' + busy.label : '');
    const pp = $('digPP'); if (pp) pp.textContent = player.getPlayerState?.() === 1 ? '❚❚' : '▶';
  }

  /* ---------- sampling (clip capture) ---------- */
  function ready() {
    if (!N?.clipState) { App.toast('Sampling works in the R1 app'); return false }
    const st = N.clipState();
    if (st === 'armed') return true;
    if (st === 'rec') { App.toast('Already recording'); return false }
    N.clipArm(true); App.toast(st === 'ready' ? 'Getting ready… tap again' : 'Allow capture once (only Eepy Pal\'s own sound), then tap again', 3000);
    return false;
  }
  async function capture(sec, kind) {
    if (!player?.getCurrentTime || busy || !ready()) return;
    const from = player.getCurrentTime(), dur = player.getDuration() || 0;
    sec = Math.max(1, Math.min(sec, dur ? dur - from : sec));
    busy = {kind, label: kind === 'auto' ? 'taking ' + Math.round(sec) + ' s for Auto 9' : 'sampling ' + sec + ' s', name: (rel?.artists_sort || 'dig').slice(0, 10) + ' ' + (rel?.year || '')};
    player.seekTo(from, true); player.playVideo();
    const t0 = performance.now(); while (player.getPlayerState() !== 1 && performance.now() - t0 < 5000) await new Promise(r => setTimeout(r, 100));
    N.clipToggle();
    busy.stopT = setTimeout(() => N.clipToggle(), sec * 1000 + 150);
    draw();
  }
  const prevClip = window.__clip;
  window.__clip = (ev, a, b) => {
    prevClip && prevClip(ev, a, b);
    if (!busy || (ev !== 'done' && ev !== 'error')) return;
    const job = busy; busy = null; clearTimeout(job.stopT); draw();
    if (ev !== 'done' || !a) return App.toast('Nothing was recorded');
    player?.pauseVideo?.();
    if (job.kind === 'auto') autoFrom(a, job.name);
    else { App.toast('Sampled → Clips', 1200); App.Sounds?.setView('clips'); App.Clips.edit(a) }
  };
  async function autoFrom(name, label) {
    try {
      const ab = await App.Clips.decode(name), L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L, m = new Float32Array(ab.length);
      for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
      App.Chop.auto9(m, ab.sampleRate, label.trim());
    } catch (e) { App.toast('Couldn\'t read the recording') }
  }

  /* ---------- Internet Archive (no token) ---------- */
  const IA = {items: [], item: null, tracks: [], buf: null, name: '', node: null, t0: 0, off: 0, playing: false, loading: false, match: {}};
  const zz = () => h('span', {class: 'zzz', 'aria-label': 'loading'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z'));
  async function iaDig(random) {
    const [col, subj] = CRATES[D.crate] || CRATES.Jazz;
    let q = 'collection:' + col + ' AND mediatype:audio';
    q += D.q ? ' AND (' + D.q.replace(/[():"]/g, ' ') + ')' : ' AND subject:"' + subj + '"';
    if (col === 'georgeblood') q += ' AND year:[' + Math.min(D.from, D.to) + ' TO ' + Math.max(D.from, D.to) + ']';
    const base = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent(q) + '&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=year&rows=40&output=json';
    IA.loading = true; msg = 'Digging…'; draw();
    try {
      let page = 1;
      if (random) { const f = await (await fetch(via(base + '&page=1'))).json(); page = 1 + Math.floor(Math.random() * Math.max(1, Math.min(Math.ceil((f.response?.numFound || 0) / 40), 200))) }
      const j = await (await fetch(via(base + '&page=' + page))).json();
      IA.items = (j.response?.docs || []).map(d => ({id: d.identifier, title: [].concat(d.title || d.identifier)[0], who: [].concat(d.creator || '')[0], year: d.year}));
      if (random) IA.items.sort(() => Math.random() - 0.5);
      msg = IA.items.length ? IA.items.length + ' records' + (j.response?.numFound ? ' (of ' + j.response.numFound + ')' : '') + '. Tap one.' : 'Nothing in this crate for those years. Widen the years.';
    } catch { IA.items = []; msg = 'Couldn\'t reach the Internet Archive. Check the Wi-Fi.' }
    IA.loading = false; IA.item = null; draw();
  }
  async function iaOpen(it) {
    IA.item = it; IA.tracks = []; IA.loading = true; msg = 'Opening…'; draw();
    try {
      const m = await (await fetch(via('https://archive.org/metadata/' + encodeURIComponent(it.id)))).json();
      IA.tracks = (m.files || []).filter(f => /\.mp3$/i.test(f.name) && !/_sample|64kb/i.test(f.name)).sort((a, b) => a.name.length - b.name.length).slice(0, 16)
        .map(f => ({name: f.name, title: f.title || f.name.replace(/\.mp3$/i, '').replace(/[_-]+/g, ' '), len: +f.length || 0}));
      msg = IA.tracks.length ? '' : 'No playable audio in this one.';
    } catch { msg = 'Couldn\'t open that record.' }
    IA.loading = false; draw();
  }
  async function iaLoad(t) {
    iaStop(); IA.buf = null; IA.loading = true; IA.name = (IA.item.who ? IA.item.who + ' – ' : '') + t.title; msg = 'Loading the record…'; draw();
    try {
      const r = await fetch(via('https://archive.org/download/' + encodeURIComponent(IA.item.id) + '/' + encodeURIComponent(t.name)));
      if (!r.ok) throw new Error(r.status);
      IA.buf = await App.ac().decodeAudioData(await r.arrayBuffer()); IA.off = 0; msg = ''; IA.match = {};
      setTimeout(() => { if (!IA.buf) return; const ab = iaSlice(0, Math.min(IA.buf.duration, 60)); Object.assign(IA.match, App.Match.analyze(mono(ab), ab.sampleRate)); draw() }, 50);
    } catch { msg = 'That file wouldn\'t load. Try another track.' }
    IA.loading = false; draw(); if (IA.buf) iaPlay();
  }
  const iaNow = () => IA.playing ? clamp(App.ac().currentTime - IA.t0, 0, IA.buf?.duration || 0) : IA.off;
  function iaPlay() {
    if (!IA.buf) return; iaStop(true);
    const ctx = App.ac(); ctx.resume?.();
    const n = ctx.createBufferSource(); n.buffer = IA.buf; n.connect(App.bus()); n.start(0, IA.off); IA.node = n; IA.t0 = ctx.currentTime - IA.off; IA.playing = true;
    n.onended = () => { if (IA.node === n) { IA.playing = false; IA.off = 0; App.NowPlaying?.clear('dig') } };
    App.NowPlaying?.set('dig', '💿 ' + (IA.name || 'record'), () => { iaStop(); draw() });
  }
  function iaStop(keep) { if (!keep) App.NowPlaying?.clear('dig'); if (IA.node) { IA.off = iaNow(); try { IA.node.stop() } catch {} IA.node = null } IA.playing = false; if (!keep) {} }
  function iaSlice(from, sec) {
    const b = IA.buf, sr = b.sampleRate, a = Math.floor(from * sr), n = Math.min(b.length - a, Math.round(sec * sr));
    const out = App.ac().createBuffer(b.numberOfChannels, Math.max(1, n), sr);
    for (let c = 0; c < b.numberOfChannels; c++) out.getChannelData(c).set(b.getChannelData(c).subarray(a, a + n));
    return out;
  }
  const mono = ab => { const L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L, m = new Float32Array(ab.length); for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2; return m };
  const short = () => IA.name.replace(/\s+/g, ' ').slice(0, 14);
  /** The sampled bit, stretched to the project tempo when "Stretch" is ticked (pitch stays). */
  function matched(ab) {
    if (!IA.match.match || !IA.match.bpm) return ab;
    const y = App.Match.toTempo(mono(ab), ab.sampleRate, IA.match.bpm, App.Clock.bpm), out = App.ac().createBuffer(1, y.length, ab.sampleRate);
    out.getChannelData(0).set(y); return out;
  }
  async function iaSample(sec) {
    const ab = matched(iaSlice(iaNow(), sec));
    if (N?.clipBegin) { const n = await App.Clips.fromBuffer(ab, short()); App.toast('Sampled ' + sec + ' s → Clips', 1200); App.Sounds?.setView('clips'); App.Clips.edit(n) }
    else { const id = await App.Lib.add({name: short(), pcm: await App.Lib.fromFloat(mono(ab), ab.sampleRate), src: 'dig'}); App.toast('Sampled → Saved', 1200); return id }
  }
  function iaAuto(sec) { const ab = matched(iaSlice(iaNow(), sec)); App.Chop.auto9(mono(ab), ab.sampleRate, short()) }
  async function iaWhole() {
    if (!N?.clipBegin) return App.toast('Works in the R1 app');
    const ab = iaSlice(0, Math.min(IA.buf.duration, 300)); App.toast('Saving the whole track to Clips…');
    const n = await App.Clips.fromBuffer(ab, short()); App.Sounds?.setView('clips'); App.Clips.split(n);
  }
  /* waveform you can scrub: tap or drag anywhere on it; the shaded part is what "Sample from here" takes */
  let peaks = null, peaksOf = null;
  function getPeaks() {
    if (peaksOf === IA.buf) return peaks;
    const b = IA.buf, n = 480, L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L, per = Math.max(1, Math.floor(b.length / n));
    peaks = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * per, e = Math.min(b.length, j + per); j < e; j += 4) m = Math.max(m, Math.abs(L[j] + R[j]) / 2); peaks[i] = m }
    let pk = 0; for (const v of peaks) pk = Math.max(pk, v); if (pk) for (let i = 0; i < n; i++) peaks[i] /= pk;
    peaksOf = IA.buf; return peaks;
  }
  function drawWave() {
    const cv = $('iaWave'); if (!cv || !IA.buf) return;
    const W = cv.width = cv.clientWidth * 2 || 600, H = cv.height = 140, g = cv.getContext('2d'), p = getPeaks(), dur = IA.buf.duration, t = iaNow();
    g.fillStyle = '#141414'; g.fillRect(0, 0, W, H);
    const x0 = t / dur * W, x1 = Math.min(W, (t + D.len) / dur * W);
    g.fillStyle = '#ff5a1f33'; g.fillRect(x0, 0, Math.max(2, x1 - x0), H);
    for (let i = 0; i < p.length; i++) { const x = i / p.length * W, hh = Math.max(1, p[i] * H * 0.46); g.fillStyle = x < x0 ? '#8c8a84' : '#e8e4d8'; g.fillRect(x, H / 2 - hh, Math.max(1, W / p.length - 1), hh * 2) }
    g.fillStyle = '#ff5a1f'; g.fillRect(x0 - 1, 0, 3, H);
  }
  setInterval(() => {
    if (D.src !== 'ia' || !IA.buf || pane.hidden || App.tab !== 'sounds') return;
    const tm = $('iaTime'), t = iaNow();
    drawWave();
    if (tm) tm.textContent = fmt(t) + ' / ' + fmt(IA.buf.duration);
    const pp = $('iaPP'); if (pp) pp.textContent = IA.playing ? '❚❚' : '▶';
  }, 200);
  function iaPlayer() {
    if (!IA.buf) return '';
    const sc = h('canvas', {id: 'iaWave', class: 'iawave', 'aria-label': 'Waveform: tap or drag to scrub'});
    let drag = false, lastSeek = 0;
    const seek = (e, force) => {
      const x = clamp(App.localPt(e, sc).x, 0, 1); IA.off = x * IA.buf.duration; drawWave();
      const t = performance.now(); if (IA.playing && (force || t - lastSeek > 70)) { lastSeek = t; iaPlay() }    // audible scrub
    };
    sc.onpointerdown = e => { drag = true; try { sc.setPointerCapture(e.pointerId) } catch {} seek(e, true) };
    sc.onpointermove = e => { if (drag) seek(e) };
    sc.onpointerup = sc.onpointercancel = e => { if (drag) { drag = false; seek(e, true) } };
    setTimeout(drawWave);
    const lenSel = h('select', {'aria-label': 'Sample length'}, ...[1, 2, 4, 8, 16].map(v => h('option', {value: v}, v + ' s'))); lenSel.value = D.len; lenSel.onchange = () => { D.len = +lenSel.value; save() };
    const autoSel = h('select', {'aria-label': 'Auto 9 length'}, ...[[30, '30 s'], [60, '60 s'], [180, '3 min'], [9999, 'Rest of track']].map(([v, t]) => h('option', {value: v}, t))); autoSel.value = D.autoLen; autoSel.onchange = () => { D.autoLen = +autoSel.value; save() };
    return h('div', {class: 'digplayer'},
      h('b', {class: 'lbl'}, IA.name), sc, h('div', {class: 'lbl', id: 'iaTime'}, ''),
      App.Match.panel(() => { const ab = iaSlice(0, Math.min(IA.buf.duration, 60)); return {x: mono(ab), rate: ab.sampleRate} }, IA.match),
      h('div', {class: 'row'},
        h('button', {onclick: () => { IA.off = Math.max(0, iaNow() - 5); if (IA.playing) iaPlay() }}, '−5'),
        h('button', {id: 'iaPP', onclick: () => IA.playing ? iaStop() : iaPlay()}, '▶'),
        h('button', {onclick: () => { IA.off = Math.min(IA.buf.duration - 0.1, iaNow() + 5); if (IA.playing) iaPlay() }}, '+5'),
        h('button', {onclick: () => { iaStop(); IA.buf = null; draw() }, 'aria-label': 'Close player'}, '✕')),
      h('div', {class: 'row'}, h('button', {class: 'rsbtn', onclick: () => iaSample(D.len)}, '⏺ Sample from here'), lenSel),
      h('div', {class: 'row'}, h('button', {onclick: () => iaAuto(D.autoLen)}, '✨ Auto 9 from here'), autoSel),
      h('div', {class: 'row'}, h('button', {onclick: iaWhole}, 'Whole track → split stems')),
      h('div', {class: 'row'}, h('button', {class: 'on', onclick: () => {
        // up to 3 minutes from the playhead → drum stem → kicks, snares, hats sampled onto 12 pads (Kit Forge)
        const from = Math.max(0, Math.min(iaNow(), IA.buf.duration - 5)), ab = iaSlice(from, Math.min(180, IA.buf.duration - from));
        App.KitForge?.fromBuffer(ab, IA.name, {mode: 'drums'});
      }}, '🔨 Drum kit from this record')),
      h('p', {class: 'lbl'}, 'Sampling is instant: it cuts straight from the record, no recording needed.'));
  }
  function iaUI() {
    const crate = h('select', {}, ...Object.keys(CRATES).map(v => h('option', {value: v}, v))); crate.value = D.crate; crate.onchange = () => { D.crate = crate.value; save(); draw() };
    const num = k => { const i = h('input', {type: 'number', min: 1890, max: 1965, value: D[k], style: 'width:5.2em'}); i.onchange = () => { D[k] = clamp(+i.value || 1930, 1890, 2026); save() }; return i };
    const qq = h('input', {type: 'search', placeholder: 'Artist, song, words (optional)', value: D.q}); qq.onchange = () => { D.q = qq.value; save() };
    const is78 = (CRATES[D.crate] || [])[0] === 'georgeblood';
    if (is78 && (D.from > 1965 || D.to > 1965)) { D.from = 1925; D.to = 1945 }
    return [
      h('div', {class: 'row'}, crate, ...(is78 ? [num('from'), '–', num('to')] : [])),
      qq,
      h('div', {class: 'row'}, h('button', {onclick: () => iaDig(false)}, 'Search'), h('button', {onclick: () => iaDig(true)}, '🎲 Random crate')),
      h('p', {class: 'lbl'}, IA.loading ? zz() : '', msg),
      ...(IA.item ? [
        h('div', {class: 'digrel row'}, h('div', {style: 'flex:1'}, h('b', {}, IA.item.title), h('div', {class: 'lbl'}, [IA.item.who, IA.item.year].filter(Boolean).join(' · '))), favBtn({src: 'ia', id: IA.item.id, title: IA.item.title, who: IA.item.who, year: IA.item.year})),
        ...IA.tracks.map(t => h('button', {class: 'digrow', onclick: () => iaLoad(t)}, h('span', {}, '▶ ' + t.title), h('small', {}, t.len ? fmt(t.len) : ''))),
        h('button', {onclick: () => { IA.item = null; draw() }}, '← Back to the crate')]
        : IA.items.map(it => h('button', {class: 'digrow', onclick: () => iaOpen(it)}, h('span', {}, it.title), h('small', {}, [it.who, it.year].filter(Boolean).join(' · '))))),
      h('p', {class: 'lbl'}, is78 ? 'From the Great 78 Project on the Internet Archive: digitized shellac records, 1900s–1950s.' : 'Creative Commons netlabel releases on the Internet Archive.')];
  }

  /* ---------- UI ---------- */
  function draw() {
    const srcSel = h('div', {class: 'seg'}, ...[['ia', 'Archive (free)'], ['discogs', 'Discogs (token)']].map(([v, t]) => h('button', {'aria-pressed': D.src === v, onclick: () => { D.src = v; save(); draw() }}, t)));
    if (D.src === 'ia') {
      if (vid) { try { player?.destroy() } catch {} player = null; vid = null; pbox.replaceChildren(); delete pbox.dataset.v }
      pbox.replaceChildren(iaPlayer());
      lbox.replaceChildren(favBox(), srcSel, ...iaUI());
      return;
    }
    if (IA.buf) { iaStop(); IA.buf = null; pbox.replaceChildren() }
    const sty = h('select', {}, ...STYLES.map(v => h('option', {value: v}, v))); sty.value = D.style; sty.onchange = () => { D.style = sty.value; save() };
    const num = (k) => { const i = h('input', {type: 'number', min: 1900, max: 2026, value: D[k], style: 'width:5.2em'}); i.onchange = () => { D[k] = clamp(+i.value || 1970, 1900, 2026); save() }; return i };
    const qq = h('input', {type: 'search', placeholder: 'Artist, label, words (optional)', value: D.q}); qq.onchange = () => { D.q = qq.value; save() };
    const tok = h('input', {type: 'password', placeholder: 'Discogs personal token', value: D.token, autocomplete: 'off'}); tok.onchange = () => { D.token = tok.value.trim(); save() };
    const lenSel = h('select', {'aria-label': 'Sample length'}, ...[2, 4, 8, 16].map(v => h('option', {value: v}, v + ' s'))); lenSel.value = D.len; lenSel.onchange = () => { D.len = +lenSel.value; save() };
    const autoSel = h('select', {'aria-label': 'Auto 9 length'}, ...[[30, '30 s'], [60, '60 s'], [180, '3 min'], [9999, 'Rest of track']].map(([v, t]) => h('option', {value: v}, t))); autoSel.value = D.autoLen; autoSel.onchange = () => { D.autoLen = +autoSel.value; save() };
    const sc = h('input', {type: 'range', id: 'digScrub', min: 0, max: 1, step: 0.1, value: 0, 'aria-label': 'Scrub'});
    sc.onpointerdown = () => { sc.dragging = true }; sc.oninput = () => player?.seekTo?.(+sc.value, true); sc.onchange = sc.onpointerup = () => { sc.dragging = false; player?.seekTo?.(+sc.value, true) };
    if (vid && !pbox.dataset.v) { pbox.dataset.v = vid.uri; pbox.replaceChildren(h('div', {class: 'digplayer'},
        h('div', {class: 'lbl'}, vid.title),
        h('div', {class: 'ytbox'}, h('div', {id: 'digYT'})),
        sc, h('div', {class: 'lbl', id: 'digTime'}, ''),
        h('div', {class: 'row'},
          h('button', {onclick: () => player?.seekTo?.(Math.max(0, player.getCurrentTime() - 5), true)}, '−5'),
          h('button', {id: 'digPP', onclick: () => player?.getPlayerState?.() === 1 ? player.pauseVideo() : player?.playVideo?.()}, '▶'),
          h('button', {onclick: () => player?.seekTo?.(player.getCurrentTime() + 5, true)}, '+5'),
          h('button', {onclick: () => { try { player?.destroy() } catch {} player = null; vid = null; clearInterval(poll); draw() }, 'aria-label': 'Close player'}, '✕')),
        h('div', {class: 'row'}, h('button', {class: 'rsbtn cap', onclick: () => capture(D.len, 'sample')}, '⏺ Sample from here'), lenSel),
        h('div', {class: 'row'}, h('button', {class: 'cap', onclick: () => capture(D.autoLen, 'auto')}, '✨ Auto 9 from here'), autoSel),
        h('p', {class: 'lbl', id: 'digHint'}, ''))) }
    if (!vid) { pbox.replaceChildren(); delete pbox.dataset.v }
    for (const b of pbox.querySelectorAll('.cap')) b.disabled = !!busy;
    const hint = $('digHint'); if (hint) hint.textContent = busy ? 'Recording… keep Eepy Pal open.' : 'Samples land in Clips (trim, prep, split stems). Auto 9 picks nine one-bar sections and opens them in the chopper.';
    lbox.replaceChildren(favBox(), srcSel,
      h('div', {class: 'row'}, sty, num('from'), '–', num('to')),
      qq,
      h('div', {class: 'row'}, h('button', {onclick: () => dig(false)}, 'Search'), h('button', {onclick: () => dig(true)}, '🎲 Random crate')),
      h('p', {class: 'lbl'}, msg),
      ...(rel ? [
        h('div', {class: 'digrel row'}, h('div', {style: 'flex:1'}, h('b', {}, (rel.artists_sort || '') + ' – ' + (rel.title || '')), h('div', {class: 'lbl'}, [rel.year, rel.labels?.[0]?.name, rel.country, (rel.styles || []).join(', ')].filter(Boolean).join(' · '))), favBtn({src: 'discogs', id: rel.id, title: (rel.artists_sort || '') + ' – ' + (rel.title || ''), year: rel.year})),
        ...(rel.videos?.length ? rel.videos.slice(0, 12).map(v => h('button', {class: 'digrow', onclick: () => play(v)}, h('span', {}, '▶ ' + v.title), h('small', {}, fmt(v.duration || 0))))
          : [h('p', {class: 'lbl'}, 'No audio linked to this record on Discogs. Try another.')]),
        h('button', {onclick: () => { rel = null; draw() }}, '← Back to the crate')]
        : results.slice(0, 40).map(r => h('button', {class: 'digrow', onclick: () => openRel(r.id)}, h('span', {}, r.title), h('small', {}, [r.year, (r.label || [])[0], (r.format || []).slice(0, 2).join(' ')].filter(Boolean).join(' · '))))),
      h('details', {open: !D.token}, h('summary', {}, 'Discogs token'),
        h('p', {class: 'lbl'}, 'Make a free personal access token at discogs.com → Settings → Developers and paste it here. It stays on the R1.'), tok));
  }
  App.Dig = {get busy() { return !!busy }, show: draw};
  draw();
})();
