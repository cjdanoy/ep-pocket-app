/* Radio (Sounds tab): internet radio from the free radio-browser.info directory, on an FM-style dial.
   The R1 has no FM tuner apps can use. Stations play through Eepy Pal's own audio when they allow it,
   so "Grab" keeps the last few seconds; otherwise they play directly and Grab uses clip capture. */
(() => {
  const {$, h, store, clamp} = App;
  const N = App.native;
  const via = u => N ? '/proxy?u=' + encodeURIComponent(u) : u;
  const R = Object.assign({band: 'jazz', idx: 0, grab: 8, vol: 0.9}, store.get('radio', {}));
  if (!Array.isArray(R.favs)) R.favs = [];
  const save = () => store.set('radio', {band: R.band, idx: R.idx, grab: R.grab, vol: R.vol, favs: R.favs});
  /* ★ favorite stations: a band of their own, so tuning back in is one tap */
  const isFav = s => !!s && R.favs.some(f => (f.uuid && f.uuid === s.uuid) || f.url === s.url);
  function toggleFav(s) {
    if (!s) return;
    if (isFav(s)) R.favs = R.favs.filter(f => !((f.uuid && f.uuid === s.uuid) || f.url === s.url)); else R.favs.unshift({name: s.name, url: s.url, uuid: s.uuid, where: s.where, tags: s.tags});
    save(); if (R.band === '★') { stations = R.favs.slice(); R.idx = clamp(R.idx, 0, Math.max(0, stations.length - 1)) }
    App.toast(isFav(s) ? '★ ' + s.name + ' saved' : 'Removed from favorite stations', 1100); draw();
  }
  const BANDS = [['jazz', 'Jazz'], ['soul', 'Soul / funk'], ['disco', 'Disco'], ['hip hop', 'Hip hop'], ['reggae', 'Reggae / dub'], ['oldies', 'Oldies'],
    ['★', '★ Favorites'], ['library music', 'Library'], ['ambient', 'Ambient'], ['classical', 'Classical'], ['latin', 'Latin'], ['world', 'World'], ['news', 'Talk / news'], ['', 'Anything']];

  const pane = h('div', {id: 'snRadio', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'radio'}, 'Radio'));

  /* ---------- audio: a recordable path (through the app) and a direct fallback ---------- */
  let audio = null, direct = null, gain = null, tap = null, noise = null, noiseT = 0, stations = [], cur = null, loading = false, how = '', dog = 0;
  const RING_S = 30; let ring = null, ringPos = 0, ringRate = 48000, filled = 0;
  function chain() {
    const ctx = App.ac();
    if (audio) return ctx;
    audio = new Audio(); audio.crossOrigin = 'anonymous'; audio.preload = 'none';
    const src = ctx.createMediaElementSource(audio);
    gain = ctx.createGain(); gain.gain.value = R.vol;
    tap = ctx.createScriptProcessor(4096, 2, 1);
    ringRate = ctx.sampleRate; ring = new Float32Array(ringRate * RING_S);
    tap.onaudioprocess = e => {
      const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
      for (let i = 0; i < a.length; i++) { ring[ringPos] = (a[i] + b[i]) * 0.5; ringPos = (ringPos + 1) % ring.length }
      filled = Math.min(ring.length, filled + a.length);
    };
    const sink = ctx.createGain(); sink.gain.value = 0;
    src.connect(gain); gain.connect(App.bus()); src.connect(tap); tap.connect(sink); sink.connect(ctx.destination);
    audio.addEventListener('playing', () => { if (!cur) return; how = 'app'; clearTimeout(dog); stopNoise(); status('♪ On air'); draw() });
    audio.addEventListener('error', () => { if (cur && how === 'trying') fallback() });
    direct = new Audio(); direct.preload = 'none';
    direct.addEventListener('playing', () => { if (!cur) return; how = 'direct'; clearTimeout(dog); stopNoise(); status('♪ On air (Grab uses clip capture for this one)'); draw() });
    direct.addEventListener('error', () => { if (cur && how === 'direct-try') { stopNoise(); status('No signal from ' + cur.name + '. Skipping…'); setTimeout(() => tune(R.idx + 1), 900) } });
    return ctx;
  }
  function fallback() {                                   // the station won't come through the app: play it directly
    killStream(); audio.pause(); how = 'direct-try'; direct.volume = R.vol;
    direct.src = cur.url; direct.play().catch(() => {});
    clearTimeout(dog); dog = setTimeout(() => { if (how === 'direct-try') { stopNoise(); status('No signal from ' + cur.name + '. Skipping…'); tune(R.idx + 1) } }, 8000);
  }
  function startNoise(ms = 700) {
    const ctx = chain(); stopNoise();
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.1;
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.6;
    s.connect(f); f.connect(App.bus()); s.start(); noise = s;
    clearTimeout(noiseT); if (ms) noiseT = setTimeout(stopNoise, ms);      // static is only a short tuning sound
  }
  function stopNoise() { clearTimeout(noiseT); try { noise?.stop() } catch {} noise = null }

  /* Pull the stream with fetch and feed it to the player chunk by chunk (Media Source). Every byte passes through
     Eepy Pal, so the last 30 s are always in memory for Grab. */
  let ms = null, abort = null;
  function killStream() { try { abort?.abort() } catch {} abort = null; if (ms) { try { URL.revokeObjectURL(audio.src) } catch {} ms = null } }
  async function streamIn(url) {
    killStream();
    if (!window.MediaSource) throw new Error('no MSE');
    const ctl = new AbortController(); abort = ctl;
    const r = await fetch(via(url), {signal: ctl.signal});
    if (!r.ok || !r.body) throw new Error('http ' + r.status);
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    const mime = /aac|aacp|adts|mp4a/.test(ct) ? 'audio/aac' : /ogg|opus|flac/.test(ct) ? '' : 'audio/mpeg';
    if (!mime || !MediaSource.isTypeSupported(mime)) { ctl.abort(); throw new Error('type ' + ct) }
    const m = new MediaSource(); ms = m;
    audio.src = URL.createObjectURL(m);
    await new Promise(ok => m.addEventListener('sourceopen', ok, {once: true}));
    const sb = m.addSourceBuffer(mime); sb.mode = 'sequence';
    const q = []; let first = true, trimT = 0;
    const pump = () => {
      if (sb.updating || !q.length || m.readyState !== 'open') return;
      const now = audio.currentTime;
      if (now - trimT > 30 && sb.buffered.length && now - sb.buffered.start(0) > 45) { trimT = now; try { sb.remove(0, now - 20); return } catch {} }
      try { sb.appendBuffer(q.shift()) } catch (e) { if (e.name === 'QuotaExceededError') q.length = 0 }
    };
    sb.addEventListener('updateend', () => { pump(); if (first && sb.buffered.length) { first = false; audio.play().catch(() => {}) } });
    const rd = r.body.getReader();
    (async () => { try { for (;;) { const {done, value} = await rd.read(); if (done || ctl.signal.aborted) break; q.push(value); pump() } } catch {} })();
  }

  async function loadBand() {
    if (R.band === '★') { stations = R.favs.slice(); loading = false; status(stations.length ? stations.length + ' favorite stations.' : 'No favorites yet: tune a station and tap ☆.'); R.idx = clamp(R.idx, 0, Math.max(0, stations.length - 1)); return draw() }
    loading = true; status('Scanning the band…'); draw();
    const q = new URLSearchParams({hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '100'});
    if (R.band) q.set('tag', R.band);
    try {
      const r = await fetch(via('https://all.api.radio-browser.info/json/stations/search?' + q));
      const all = await r.json(), seen = new Set();
      stations = all.filter(s => s.url_resolved && s.lastcheckok !== 0 && /mp3|aac|ogg|^$/i.test(s.codec || '') && !seen.has(s.name.trim().toLowerCase()) && seen.add(s.name.trim().toLowerCase()))
        .slice(0, 60).map(s => ({name: s.name.trim().slice(0, 40), url: s.url_resolved, uuid: s.stationuuid, where: [s.state, s.countrycode].filter(Boolean).join(', '), tags: (s.tags || '').split(',').slice(0, 3).join(' · ')}));
      status(stations.length ? stations.length + ' stations. Tap one, or use ◀ ▶.' : 'Nothing on this band right now.');
    } catch { stations = []; status('Couldn\'t reach the radio directory. Check the Wi-Fi.') }
    loading = false; R.idx = clamp(R.idx, 0, Math.max(0, stations.length - 1)); draw();
  }
  function tune(i) {
    if (!stations.length) return;
    R.idx = (i + stations.length) % stations.length; save();
    const ctx = chain(); ctx.resume?.();
    audio.pause(); direct.pause(); startNoise(); 
    cur = stations[R.idx]; filled = 0; how = 'trying'; status('Tuning ' + cur.name + '…'); draw();
    App.NowPlaying?.set('radio', '📻 ' + cur.name, () => stop());
    const me = cur;
    streamIn(cur.url).catch(() => {                        // stream through the app (recordable); if that can't work, let the player try
      if (cur !== me || how !== 'trying') return;
      audio.src = via(cur.url); audio.play().catch(() => fallback());
    });
    clearTimeout(dog); dog = setTimeout(() => { if (how === 'trying') fallback() }, 9000);
    if (cur.uuid) fetch(via('https://all.api.radio-browser.info/json/url/' + cur.uuid)).catch(() => {});   // counts the listen, as the directory asks
  }
  function stop() { App.NowPlaying?.clear('radio'); clearTimeout(dog); killStream(); stopNoise(); for (const a of [audio, direct]) if (a) { a.pause(); a.removeAttribute('src'); a.load() } cur = null; how = ''; status('Off'); draw() }

  async function grab() {
    if (!cur) return App.toast('Turn a station on first');
    if (how === 'direct') {
      // This station only plays outside the app, so record it live instead: tap the red REC bar (or Grab) to stop.
      if (!N?.clipState) return;
      const st = N.clipState();
      if (st === 'rec') { N.clipToggle(); return }
      if (st !== 'armed') { N.clipArm(true); return App.toast('This station can only be recorded live. Allow capture, then tap Grab again.', 3500) }
      N.clipToggle(); App.toast('● Recording live. Tap the red bar at the top to stop.', 2500); return;
    }
    if (!ring || filled < ringRate) return App.toast('Let it play a moment first');
    const n = Math.min(filled, Math.round(R.grab * ringRate)), f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = ring[(ringPos - n + i + ring.length) % ring.length];
    let pk = 0; for (const v of f) pk = Math.max(pk, Math.abs(v)); if (pk > 0) for (let i = 0; i < n; i++) f[i] *= 0.95 / pk;
    const pcm = await App.Lib.fromFloat(f, ringRate);
    const id = await App.Lib.add({name: '📻 ' + cur.name, pcm, src: 'radio'});
    App.toast('Grabbed ' + R.grab + ' s → Saved', 1500);
    return id;
  }
  async function grabChop() { const id = await grab(); if (id == null) return; const s = await App.Lib.get(id); const f = Float32Array.from(s.pcm, v => v / 32768); App.Chop?.open(f, App.Lib.RATE, s.name) }

  /* ---------- UI ---------- */
  let msg = '';
  const status = t => { msg = t; const el = $('rdSt'); if (el) { el.replaceChildren(); if (/…$/.test(t)) el.append(h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z')), ' '); el.append(t) } };
  const freq = i => (87.5 + (i + 0.5) / Math.max(1, stations.length) * 20.5).toFixed(1);
  function dial() {
    const d = h('div', {class: 'rdial'}), n = stations.length;
    for (let mhz = 88; mhz <= 108; mhz += 4) d.append(h('i', {style: `left:${(mhz - 87.5) / 20.5 * 100}%`}, String(mhz)));
    stations.forEach((s, i) => d.append(h('b', {class: i === R.idx ? 'on' : '', style: `left:${(i + 0.5) / Math.max(1, n) * 100}%`})));
    const nd = h('div', {class: 'needle', style: `left:${n ? (R.idx + 0.5) / n * 100 : 50}%`}); d.append(nd);
    let drag = false, at = R.idx;
    const pick = e => { const x = clamp(App.localPt(e, d).x, 0, 0.999); at = Math.floor(x * n); nd.style.left = (at + 0.5) / n * 100 + '%'; $('rdName').textContent = freq(at) + '  ' + stations[at].name };
    d.onpointerdown = e => { if (!n) return; drag = true; try { d.setPointerCapture(e.pointerId) } catch {} startNoise(0); pick(e) };
    d.onpointermove = e => { if (drag) pick(e) };
    d.onpointerup = d.onpointercancel = () => { if (!drag) return; drag = false; tune(at) };
    return d;
  }
  function draw() {
    const s = stations[R.idx];
    const bandSel = h('select', {}, ...BANDS.map(([v, t]) => h('option', {value: v}, t))); bandSel.value = R.band;
    bandSel.onchange = () => { R.band = bandSel.value; R.idx = 0; save(); stop(); loadBand() };
    const vol = h('input', {type: 'range', min: 0, max: 100, value: R.vol * 100, 'aria-label': 'Radio volume'}); vol.oninput = () => { R.vol = vol.value / 100; if (gain) gain.gain.value = R.vol; if (direct) direct.volume = R.vol; save() };
    const grabSel = h('select', {'aria-label': 'Grab length'}, ...[4, 8, 15, 30].map(v => h('option', {value: v}, v + ' s'))); grabSel.value = R.grab; grabSel.onchange = () => { R.grab = +grabSel.value; save() };
    pane.replaceChildren(
      h('label', {}, 'Band ', bandSel),
      h('div', {class: 'row'}, h('div', {class: 'rdname', id: 'rdName', style: 'flex:1'}, s ? freq(R.idx) + '  ' + s.name : loading ? '…' : '—'), s ? h('button', {class: 'nf fav' + (isFav(s) ? ' on' : ''), 'aria-label': 'Favorite station', onclick: () => toggleFav(s)}, isFav(s) ? '★' : '☆') : ''),
      h('div', {class: 'lbl'}, s ? [s.where, s.tags].filter(Boolean).join(' · ') : ''),
      dial(),
      h('div', {class: 'row'},
        h('button', {onclick: () => tune(R.idx - 1), 'aria-label': 'Previous station'}, '◀'),
        h('button', {class: cur ? 'on' : '', onclick: () => cur ? stop() : tune(R.idx)}, cur ? '■ Off' : '▶ On'),
        h('button', {onclick: () => tune(R.idx + 1), 'aria-label': 'Next station'}, '▶'),
        h('button', {onclick: () => tune(Math.floor(Math.random() * stations.length)), 'aria-label': 'Random station'}, '🎲')),
      h('div', {class: 'row'}, h('button', {class: 'rsbtn', onclick: grab}, '⏺ Grab last'), grabSel, h('button', {onclick: grabChop}, 'Grab + Chop')),
      h('label', {}, 'Volume', vol),
      h('p', {class: 'lbl', id: 'rdSt'}),
      N?.audioRoute?.() === 'usb' ? h('p', {class: 'lbl'}, '🔌 The sound is going into the K.O. II over USB, not the R1 speaker. Sample it on the EP from the USB input, or turn on CONF → Sound out → Also play on the R1 speaker.') : '',
      h('div', {class: 'stlist'}, ...stations.map((st, i) => h('button', {class: 'strow' + (i === R.idx && cur ? ' on' : ''), onclick: () => tune(i)}, h('span', {}, (isFav(st) ? '★ ' : '') + freq(i) + '  ' + st.name), h('small', {}, st.tags || st.where)))),
      h('p', {class: 'lbl'}, 'Internet radio laid out like an FM dial (the R1 has no FM tuner apps can use). Stations from radio-browser.info.'));
  }
  const show = () => { if (!stations.length && !loading) loadBand(); draw(); status(msg) };
  App.Radio = {show, stop, grab};
  draw();
})();
