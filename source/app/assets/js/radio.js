/* Radio + Digs (Sounds tab).
   Radio: there's no FM tuner Android apps can use on the R1, so this tunes internet radio from the free
   radio-browser.info directory, laid out on an FM-style dial with static between stations. Everything you hear
   runs through EP Pocket's own audio, so "Grab" keeps the last few seconds as a sample.
   Digs: searches Discogs (needs your free personal token) for old records by style and year, and opens a
   release's videos in the built-in browser, where Clip grab can sample them. */
(() => {
  const {$, h, store, clamp, on} = App;
  const N = App.native;
  const via = u => N ? '/proxy?u=' + encodeURIComponent(u) : u;    // same-origin through the app, so it can be recorded
  const R = Object.assign({band: 'jazz', idx: 0, grab: 8, vol: 0.9}, store.get('radio', {}));
  const save = () => store.set('radio', {band: R.band, idx: R.idx, grab: R.grab, vol: R.vol});
  const BANDS = [['jazz', 'Jazz'], ['soul', 'Soul / funk'], ['disco', 'Disco'], ['hip hop', 'Hip hop'], ['reggae', 'Reggae / dub'], ['oldies', 'Oldies'],
    ['library music', 'Library'], ['ambient', 'Ambient'], ['classical', 'Classical'], ['latin', 'Latin'], ['world', 'World'], ['news', 'Talk / news'], ['', 'Anything']];

  const pane = h('div', {id: 'snRadio', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'radio'}, 'Radio'));

  /* ---------- audio ---------- */
  let audio = null, src = null, gain = null, tap = null, noise = null, stations = [], cur = null, loading = false;
  const RING_S = 30; let ring = null, ringPos = 0, ringRate = 48000, filled = 0;
  function chain() {
    const ctx = App.ac();
    if (audio) return ctx;
    audio = new Audio(); audio.crossOrigin = 'anonymous'; audio.preload = 'none';
    src = ctx.createMediaElementSource(audio);
    gain = ctx.createGain(); gain.gain.value = R.vol;
    tap = ctx.createScriptProcessor(4096, 2, 1);
    ringRate = ctx.sampleRate; ring = new Float32Array(ringRate * RING_S);
    tap.onaudioprocess = e => {
      const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
      for (let i = 0; i < a.length; i++) { ring[ringPos] = (a[i] + b[i]) * 0.5; ringPos = (ringPos + 1) % ring.length }
      filled = Math.min(ring.length, filled + a.length);
    };
    const sink = ctx.createGain(); sink.gain.value = 0;            // keeps the tap running without doubling the sound
    src.connect(gain); gain.connect(App.bus()); src.connect(tap); tap.connect(sink); sink.connect(ctx.destination);
    audio.addEventListener('playing', () => { stopNoise(); status('♪ ' + cur.name) });
    audio.addEventListener('error', () => { if (cur) { status('No signal from ' + cur.name + '. Try the next one.'); stopNoise() } });
    return ctx;
  }
  function startNoise() {
    const ctx = chain(); stopNoise();
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.12;
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.6;
    s.connect(f); f.connect(App.bus()); s.start(); noise = s;
  }
  function stopNoise() { try { noise?.stop() } catch {} noise = null }

  async function loadBand() {
    loading = true; status('Scanning the ' + (BANDS.find(b => b[0] === R.band)?.[1] || '') + ' band…'); draw();
    const q = new URLSearchParams({hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '80', is_https: 'true'});
    if (R.band) q.set('tag', R.band);
    try {
      const r = await fetch(via('https://all.api.radio-browser.info/json/stations/search?' + q));
      const all = await r.json();
      const seen = new Set();
      stations = all.filter(s => s.url_resolved && /mp3|aac|ogg/i.test(s.codec || 'mp3') && !seen.has(s.name.trim().toLowerCase()) && seen.add(s.name.trim().toLowerCase()))
        .slice(0, 60).map(s => ({name: s.name.trim().slice(0, 40), url: s.url_resolved, where: [s.state, s.countrycode].filter(Boolean).join(', '), tags: (s.tags || '').split(',').slice(0, 3).join(' · ')}));
      if (!stations.length) status('Nothing on this band right now.');
      else status(stations.length + ' stations. Drag the dial or tap ◀ ▶.');
    } catch { stations = []; status('Couldn\'t reach the radio directory. Check the Wi-Fi.') }
    loading = false; R.idx = clamp(R.idx, 0, Math.max(0, stations.length - 1)); draw();
  }
  let tuneT = 0;
  function tune(i, now) {
    if (!stations.length) return;
    R.idx = (i + stations.length) % stations.length; save(); draw();
    const ctx = chain(); ctx.resume?.();
    audio.pause(); startNoise(); status('…');
    clearTimeout(tuneT);
    tuneT = setTimeout(() => {
      cur = stations[R.idx]; filled = 0;
      audio.src = via(cur.url); audio.play().catch(() => status('Tap ▶ to start'));
      draw();
    }, now ? 0 : 450);
  }
  function stop() { clearTimeout(tuneT); stopNoise(); if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load() } cur = null; status('Off'); draw() }

  async function grab() {
    if (!cur || !ring || filled < ringRate) return App.toast('Let it play a moment first');
    const n = Math.min(filled, Math.round(R.grab * ringRate)), f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = ring[(ringPos - n + i + ring.length) % ring.length];
    let pk = 0; for (const v of f) pk = Math.max(pk, Math.abs(v)); if (pk > 0) for (let i = 0; i < n; i++) f[i] *= 0.95 / pk;
    const pcm = await App.Lib.fromFloat(f, ringRate);
    const id = await App.Lib.add({name: '📻 ' + cur.name, pcm, src: 'radio'});
    App.toast('Grabbed ' + R.grab + ' s → Saved', 1500);
    return id;
  }
  async function grabChop() { const id = await grab(); if (id == null) return; const s = await App.Lib.get(id); App.Chop?.open(s.pcm, App.Lib.RATE, s.name) }

  /* ---------- Discogs digs ---------- */
  const D = Object.assign({token: '', style: 'Soul', from: 1965, to: 1979, q: ''}, store.get('digs', {}));
  const dsave = () => store.set('digs', D);
  const STYLES = ['Soul', 'Funk', 'Jazz-Funk', 'Soul-Jazz', 'Library', 'Psychedelic Rock', 'Disco', 'Boogie', 'Bossa Nova', 'Samba', 'Afrobeat', 'Highlife', 'Dub', 'Roots Reggae', 'Gospel', 'Easy Listening', 'Score', 'Exotica', 'Breaks', 'Electro'];
  let results = [], rel = null, digMsg = '';
  async function dig(random) {
    if (!D.token) { digMsg = 'Add your Discogs token first (see below).'; return draw() }
    digMsg = 'Digging…'; draw();
    const q = new URLSearchParams({type: 'release', style: D.style, per_page: '30', token: D.token});
    if (D.q) q.set('q', D.q);
    let yr = 0;
    if (D.from && D.to) { const lo = Math.min(D.from, D.to), hi = Math.max(D.from, D.to); yr = lo + Math.floor(Math.random() * (hi - lo + 1)); q.set('year', yr) }  // one year of the range per dig
    try {
      let page = 1;
      if (random) {
        const first = await (await fetch(via('https://api.discogs.com/database/search?' + q + '&page=1'))).json();
        page = 1 + Math.floor(Math.random() * Math.min(first.pagination?.pages || 1, 60));
      }
      const j = await (await fetch(via('https://api.discogs.com/database/search?' + q + '&page=' + page))).json();
      if (j.message) throw new Error(j.message);
      results = j.results || [];
      if (random) results.sort(() => Math.random() - 0.5);
      digMsg = results.length ? results.length + ' records from ' + (yr || 'any year') + (random ? ', random crate' : '') + '. Dig again for another year.' : 'No records for ' + yr + '. Dig again.';
    } catch (e) { results = []; digMsg = /auth|token|401/i.test(e.message) ? 'Discogs didn\'t accept the token.' : 'Couldn\'t reach Discogs.' }
    rel = null; draw();
  }
  async function openRel(id) {
    digMsg = 'Opening…'; draw();
    try { rel = await (await fetch(via('https://api.discogs.com/releases/' + id + '?token=' + encodeURIComponent(D.token)))).json(); digMsg = '' }
    catch { digMsg = 'Couldn\'t open that record.' }
    draw();
  }

  /* ---------- UI ---------- */
  let msg = '';
  const status = t => { msg = t; const el = $('rdSt'); if (el) el.textContent = t };
  function dial() {
    const d = h('div', {class: 'rdial', id: 'rdDial'});
    const n = stations.length;
    for (let mhz = 88; mhz <= 108; mhz += 2) d.append(h('i', {style: `left:${(mhz - 87.5) / 20.5 * 100}%`}, String(mhz)));
    stations.forEach((s, i) => d.append(h('b', {class: i === R.idx ? 'on' : '', style: `left:${(i + 0.5) / Math.max(1, n) * 100}%`})));
    d.append(h('div', {class: 'needle', style: `left:${n ? (R.idx + 0.5) / n * 100 : 50}%`}));
    let drag = false;
    const pick = e => { const r = d.getBoundingClientRect(), p = App.localPt(e, d); const x = clamp((p ? p.x : e.clientX - r.left) / d.clientWidth, 0, 0.999); const i = Math.floor(x * n); if (i !== R.idx || !cur) { R.idx = i; d.querySelector('.needle').style.left = (i + 0.5) / n * 100 + '%'; $('rdName').textContent = freq(i) + '  ' + stations[i].name } return i };
    d.onpointerdown = e => { if (!n) return; drag = true; try { d.setPointerCapture(e.pointerId) } catch {} startNoise(); audio?.pause(); pick(e) };
    d.onpointermove = e => { if (drag) pick(e) };
    d.onpointerup = d.onpointercancel = e => { if (!drag) return; drag = false; tune(pick(e), true) };
    return d;
  }
  const freq = i => (87.5 + (i + 0.5) / Math.max(1, stations.length) * 20.5).toFixed(1);
  function draw() {
    const s = stations[R.idx];
    const bandSel = h('select', {}, ...BANDS.map(([v, t]) => h('option', {value: v}, t))); bandSel.value = R.band;
    bandSel.onchange = () => { R.band = bandSel.value; R.idx = 0; save(); stop(); loadBand() };
    const vol = h('input', {type: 'range', min: 0, max: 100, value: R.vol * 100, 'aria-label': 'Radio volume'}); vol.oninput = () => { R.vol = vol.value / 100; if (gain) gain.gain.value = R.vol; save() };
    const grabSel = h('select', {'aria-label': 'Grab length'}, ...[4, 8, 15, 30].map(v => h('option', {value: v}, v + ' s'))); grabSel.value = R.grab; grabSel.onchange = () => { R.grab = +grabSel.value; save() };
    const tok = h('input', {type: 'password', placeholder: 'Discogs personal token', value: D.token, autocomplete: 'off'}); tok.onchange = () => { D.token = tok.value.trim(); dsave() };
    const sty = h('select', {}, ...STYLES.map(v => h('option', {value: v}, v))); sty.value = D.style; sty.onchange = () => { D.style = sty.value; dsave() };
    const yf = h('input', {type: 'number', min: 1900, max: 2026, value: D.from, style: 'width:5.5em'}); yf.onchange = () => { D.from = +yf.value; dsave() };
    const yt = h('input', {type: 'number', min: 1900, max: 2026, value: D.to, style: 'width:5.5em'}); yt.onchange = () => { D.to = +yt.value; dsave() };
    const qq = h('input', {type: 'search', placeholder: 'Artist, label, words (optional)', value: D.q}); qq.onchange = () => { D.q = qq.value; dsave() };
    pane.replaceChildren(
      h('h3', {}, '📻 Radio'),
      h('label', {}, 'Band ', bandSel),
      h('div', {class: 'rdname', id: 'rdName'}, s ? freq(R.idx) + '  ' + s.name : loading ? '…' : '—'),
      h('div', {class: 'lbl'}, s ? [s.where, s.tags].filter(Boolean).join(' · ') : ''),
      dial(),
      h('div', {class: 'row'},
        h('button', {onclick: () => tune(R.idx - 1)}, '◀'),
        h('button', {class: cur ? 'on' : '', onclick: () => cur ? stop() : tune(R.idx, true)}, cur ? '■ Off' : '▶ On'),
        h('button', {onclick: () => tune(R.idx + 1)}, '▶'),
        h('button', {onclick: () => tune(Math.floor(Math.random() * stations.length))}, '🎲')),
      h('div', {class: 'row'}, h('button', {class: 'rsbtn', onclick: grab}, '⏺ Grab last'), grabSel, h('button', {onclick: grabChop}, 'Grab + Chop')),
      h('label', {}, 'Volume', vol),
      h('p', {class: 'lbl', id: 'rdSt'}, msg),
      h('p', {class: 'lbl'}, 'Internet radio laid out like an FM dial (the R1 has no FM tuner apps can use). Station list from radio-browser.info.'),
      h('h3', {}, '💿 Digs (Discogs)'),
      h('div', {class: 'row'}, sty, yf, '–', yt),
      qq,
      h('div', {class: 'row'}, h('button', {onclick: () => dig(false)}, 'Search'), h('button', {onclick: () => dig(true)}, '🎲 Random crate')),
      h('p', {class: 'lbl'}, digMsg),
      ...(rel ? [
        h('div', {class: 'digrel'}, h('b', {}, (rel.artists_sort || '') + ' – ' + (rel.title || '')), h('div', {class: 'lbl'}, [rel.year, rel.labels?.[0]?.name, rel.country, (rel.styles || []).join(', ')].filter(Boolean).join(' · '))),
        ...(rel.videos?.length ? rel.videos.slice(0, 10).map(v => h('div', {class: 'row'}, h('span', {class: 'lbl', style: 'flex:2'}, v.title), h('button', {onclick: () => N?.youtube ? N.youtube(v.uri) : open(v.uri, '_blank')}, 'Play'))) : [h('p', {class: 'lbl'}, 'No audio linked to this record on Discogs.')]),
        h('p', {class: 'lbl'}, 'Play opens it in the built-in browser. Use Clip grab (Clips) to sample it, then Chop.'),
        h('button', {onclick: () => { rel = null; draw() }}, '← Back to results')]
        : results.slice(0, 30).map(r => h('button', {class: 'digrow', onclick: () => openRel(r.id)}, h('span', {}, r.title), h('small', {}, [r.year, (r.label || [])[0], (r.format || []).slice(0, 2).join(' ')].filter(Boolean).join(' · '))))),
      h('details', {}, h('summary', {}, 'Discogs token'),
        h('p', {class: 'lbl'}, 'Make a free personal access token at discogs.com → Settings → Developers, and paste it here. It stays on the R1.'), tok)
    );
  }
  const show = () => { if (!stations.length && !loading) loadBand(); draw() };
  App.Radio = {show, stop, grab};
  draw();
})();
