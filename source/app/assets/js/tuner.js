/* Tuner (Sounds → Tune): chromatic, from the R1's mic (or the EP / any USB input), with a needle in cents.
   Pitch by YIN on a 4096-sample window, so it reads bass strings down to about 30 Hz. */
(() => {
  const {$, h, store, clamp} = App;
  const NN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const T = Object.assign({a4: 440}, store.get('tuner', {}));
  const pane = h('div', {id: 'snTune', hidden: true});
  $('t-sounds').append(pane);
  $('snView').append(h('button', {'data-v': 'tune'}, 'Tune'));

  let stream = null, an = null, buf = null, raf = 0, last = null, smooth = null;
  async function start() {
    if (an) return true;
    const my = ++gen; let s;
    try { s = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}}) }
    catch (e) { msg('No microphone: ' + (e.message || e)); return false }
    if (my !== gen || an) { s.getTracks().forEach(t => t.stop()); return false }     // left the tuner while Android was asking
    stream = s;
    const ctx = App.ac(); ctx.resume?.();
    an = ctx.createAnalyser(); an.fftSize = 4096; buf = new Float32Array(an.fftSize);
    ctx.createMediaStreamSource(stream).connect(an);
    loop(); return true;
  }
  let gen = 0;
  function stop() { gen++; cancelAnimationFrame(raf); try { stream?.getTracks().forEach(t => t.stop()) } catch {} stream = an = null; smooth = null }

  function yin(x, sr) {
    let rms = 0; for (const v of x) rms += v * v; rms = Math.sqrt(rms / x.length); if (rms < 0.008) return null;
    const W = x.length >> 1, d = new Float32Array(W), minT = Math.floor(sr / 1400), maxT = Math.min(W - 1, Math.floor(sr / 28));
    for (let t = 1; t <= maxT; t++) { let s = 0; for (let i = 0; i < W; i++) { const q = x[i] - x[i + t]; s += q * q } d[t] = s }
    let run = 0; d[0] = 1; for (let t = 1; t <= maxT; t++) { run += d[t]; d[t] = d[t] * t / (run || 1) }
    let tau = -1; for (let t = minT; t <= maxT; t++) if (d[t] < 0.12) { while (t + 1 <= maxT && d[t + 1] < d[t]) t++; tau = t; break }
    if (tau < 0) return null;
    const a = d[tau - 1], b = d[tau], c = d[tau + 1] ?? b, den = a + c - 2 * b, shift = den ? (a - c) / (2 * den) : 0;
    return sr / (tau + shift);
  }
  function loop() {
    if (App.tab !== 'sounds' || pane.hidden) return stop();      // left the screen: let go of the mic
    raf = requestAnimationFrame(loop);
    if (!an) return;
    an.getFloatTimeDomainData(buf);
    const f = yin(buf, App.ac().sampleRate);
    if (f) { smooth = smooth && Math.abs(Math.log2(f / smooth)) < 0.05 ? smooth * 0.8 + f * 0.2 : f; last = performance.now() }
    paint(last && performance.now() - last < 600 ? smooth : null);
  }
  function paint(f) {
    const note = $('tnNote'), hz = $('tnHz'), nd = $('tnNeedle'), ct = $('tnCents'); if (!note) return;
    if (!f) { note.textContent = '—'; hz.textContent = 'play a note'; nd.style.left = '50%'; ct.textContent = ''; nd.className = 'tnneedle'; return }
    const m = 69 + 12 * Math.log2(f / T.a4), n = Math.round(m), cents = Math.round((m - n) * 100);
    note.textContent = NN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
    hz.textContent = f.toFixed(1) + ' Hz';
    nd.style.left = (50 + clamp(cents, -50, 50)) + '%';
    ct.textContent = (cents > 0 ? '+' : '') + cents + ' ¢';
    nd.className = 'tnneedle' + (Math.abs(cents) <= 3 ? ' ok' : Math.abs(cents) <= 12 ? ' near' : '');
  }
  const msg = t => { const e = $('tnMsg'); if (e) e.textContent = t };
  function draw() {
    const a4 = h('input', {type: 'number', min: 415, max: 466, value: T.a4, style: 'width:5em'}); a4.onchange = () => { T.a4 = clamp(+a4.value || 440, 415, 466); store.set('tuner', T) };
    pane.replaceChildren(
      h('div', {class: 'tnbox'}, h('div', {class: 'tnnote', id: 'tnNote'}, '—'), h('div', {class: 'lbl', id: 'tnHz'}, 'play a note'),
        h('div', {class: 'tnscale'}, h('i', {}), h('div', {class: 'tnneedle', id: 'tnNeedle'})), h('div', {class: 'tncents', id: 'tnCents'})),
      h('div', {class: 'row'}, h('label', {}, 'A4 = ', a4, ' Hz')),
      h('p', {class: 'lbl', id: 'tnMsg'}, 'Uses the R1\'s mic, or the EP when it\'s plugged in over USB (Android switches the input).'));
    start();
  }
  App.Tuner = {show: draw, stop};
})();
