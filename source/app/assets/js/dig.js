/* Dig (Sounds tab): find a record in Discogs' public database (by style and year, or a random crate), play it
   right here with a scrub bar, then sample a few seconds from wherever you are, or let EP Pocket take a longer
   stretch and pick 9 one-bar sections for you. Audio comes from the videos Discogs links for that record.
   Sampling uses clip capture (EP Pocket recording its own sound). */
(() => {
  const {$, h, store, clamp} = App;
  const N = App.native;
  const via = u => N ? '/proxy?u=' + encodeURIComponent(u) : u;
  const D = Object.assign({token: '', style: 'Soul', from: 1965, to: 1979, q: '', len: 4, autoLen: 60}, store.get('digs', {}));
  const save = () => store.set('digs', D);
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
    N.clipArm(true); App.toast(st === 'ready' ? 'Getting ready… tap again' : 'Allow capture once (only EP Pocket\'s own sound), then tap again', 3000);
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

  /* ---------- UI ---------- */
  function draw() {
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
    const hint = $('digHint'); if (hint) hint.textContent = busy ? 'Recording… keep EP Pocket open.' : 'Samples land in Clips (trim, prep, split stems). Auto 9 picks nine one-bar sections and opens them in the chopper.';
    lbox.replaceChildren(
      h('div', {class: 'row'}, sty, num('from'), '–', num('to')),
      qq,
      h('div', {class: 'row'}, h('button', {onclick: () => dig(false)}, 'Search'), h('button', {onclick: () => dig(true)}, '🎲 Random crate')),
      h('p', {class: 'lbl'}, msg),
      ...(rel ? [
        h('div', {class: 'digrel'}, h('b', {}, (rel.artists_sort || '') + ' – ' + (rel.title || '')), h('div', {class: 'lbl'}, [rel.year, rel.labels?.[0]?.name, rel.country, (rel.styles || []).join(', ')].filter(Boolean).join(' · '))),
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
