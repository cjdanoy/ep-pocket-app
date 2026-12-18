/* Tempo + key matching: find a sound's BPM and key, and time-stretch it (pitch stays put) to the project tempo.
   Used by the clip editor, the Saved editor, Dig and the chopper. Everything runs on the R1, nothing leaves it. */
(() => {
  const {h, clamp} = App;
  const NN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  /* ---------- tempo: onset strength, then autocorrelation over 70–160 BPM ---------- */
  function onsets(x, rate, hop) {
    const n = Math.floor(x.length / hop), f = new Float32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let e = 0; for (let j = i * hop, k = j + hop; j < k; j += 2) e += x[j] * x[j];
      const l = Math.log(1e-6 + e); f[i] = Math.max(0, l - prev); prev = l;
    }
    return f;
  }
  function tempo(x, rate) {
    const hop = 512, f = onsets(x.length > rate * 90 ? x.subarray(0, rate * 90) : x, rate, hop), fr = rate / hop;
    if (f.length < fr * 3) return {bpm: 0, conf: 0};
    let best = 0, bpmBest = 0, sum = 0, cnt = 0;
    for (let bpm = 70; bpm <= 160; bpm += 0.25) {
      const L = fr * 60 / bpm; let s = 0;
      for (let i = 0; Math.round(i + 4 * L) < f.length; i++) s += f[i] * (f[Math.round(i + L)] + 0.5 * f[Math.round(i + 2 * L)] + 0.25 * f[Math.round(i + 4 * L)]);
      sum += s; cnt++;
      if (s > best) { best = s; bpmBest = bpm }
    }
    const conf = cnt ? clamp(best / (sum / cnt) - 1, 0, 1) : 0;
    return {bpm: Math.round(bpmBest * 10) / 10, conf};
  }

  /* ---------- key: chroma from an FFT, matched against major/minor profiles (Krumhansl) ---------- */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] } }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
          re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        } }
    }
  }
  const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) { const ma = a.reduce((s, v) => s + v) / 12, mb = b.reduce((s, v) => s + v) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2 } return n / Math.sqrt(da * db || 1) }
  function key(x, rate) {
    const dec = Math.max(1, Math.round(rate / 11025)), sr = rate / dec, N = 4096, chroma = new Float64Array(12);
    const y = new Float32Array(Math.floor(Math.min(x.length, rate * 60) / dec)); for (let i = 0; i < y.length; i++) { let s = 0; for (let k = 0; k < dec; k++) s += x[i * dec + k] || 0; y[i] = s / dec }
    const re = new Float64Array(N), im = new Float64Array(N), win = new Float64Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const binPc = new Int8Array(N / 2).fill(-1);
    for (let b = 1; b < N / 2; b++) { const fq = b * sr / N; if (fq < 55 || fq > 2000) continue; binPc[b] = ((Math.round(12 * Math.log2(fq / 440)) % 12) + 12 + 9) % 12 }
    let frames = 0;
    for (let s = 0; s + N <= y.length && frames < 400; s += N >> 1, frames++) {
      for (let i = 0; i < N; i++) { re[i] = y[s + i] * win[i]; im[i] = 0 }
      fft(re, im);
      for (let b = 1; b < N / 2; b++) if (binPc[b] >= 0) chroma[binPc[b]] += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    }
    if (!frames) return {key: null};
    let best = -2, out = null;
    for (let k = 0; k < 12; k++) {
      const rot = i => chroma[(i + k) % 12], c = Array.from({length: 12}, (_, i) => rot(i));
      const cm = corr(c, MAJ), cn = corr(c, MIN);
      if (cm > best) { best = cm; out = {root: k, scale: 'Major'} }
      if (cn > best) { best = cn; out = {root: k, scale: 'Minor'} }
    }
    return {key: out.root, scale: out.scale, conf: clamp(best, 0, 1), name: NN[out.root] + (out.scale === 'Minor' ? ' min' : ' maj')};
  }

  function analyze(x, rate) { return Object.assign({}, tempo(x, rate), key(x, rate)) }

  /* ---------- time-stretch (WSOLA): length changes, pitch doesn't ---------- */
  function stretch(x, rate, ratio) {                       // ratio > 1 = longer (slower)
    if (Math.abs(ratio - 1) < 0.002) return x.slice();
    const W = Math.round(rate * 0.046) & ~1, Hs = W >> 1, Ha = Hs / ratio, tol = Math.round(rate * 0.012);
    const n = Math.floor(x.length * ratio), y = new Float32Array(n + W), wsum = new Float32Array(n + W), win = new Float32Array(W);
    for (let i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W);
    let prevPos = 0;
    for (let o = 0, k = 0; o < n; o += Hs, k++) {
      let pos = Math.round(k * Ha);
      if (k > 0) {                                         // nudge to the spot that best continues the previous grain
        const want = prevPos + Hs; let bestD = 0, bestC = -Infinity;
        for (let d = -tol; d <= tol; d += 4) {
          const p = pos + d; if (p < 0 || p + W >= x.length) continue;
          let c = 0; for (let i = 0; i < Hs; i += 8) c += x[p + i] * (x[want + i] || 0);
          if (c > bestC) { bestC = c; bestD = d }
        }
        pos += bestD;
      }
      pos = clamp(pos, 0, Math.max(0, x.length - W - 1)); prevPos = pos;
      for (let i = 0; i < W; i++) { y[o + i] += (x[pos + i] || 0) * win[i]; wsum[o + i] += win[i] }
    }
    const out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = wsum[i] > 1e-3 ? y[i] / wsum[i] : 0;
    return out;
  }
  /** Stretch so a sound at `from` BPM plays at `to` BPM. */
  const toTempo = (x, rate, from, to) => from > 0 && to > 0 ? stretch(x, rate, from / to) : x.slice();

  /* ---------- a small panel the editors share ---------- */
  // get() returns {x, rate}; state is an object that keeps {bpm, key, scale, match} for that sound.
  function panel(get, state, onChange) {
    const box = h('div', {class: 'matchbox'});
    const draw = () => {
      const proj = App.Clock.bpm;
      box.replaceChildren(
        h('div', {class: 'row'},
          h('span', {class: 'lbl', style: 'flex:2'}, state.bpm ? 'Tempo ~' + state.bpm + ' BPM' + (state.conf < 0.15 ? ' (unsure)' : '') : 'Tempo: —', ' · ', state.name ? 'Key ' + state.name : 'Key: —'),
          h('button', {onclick: () => { const {x, rate} = get(); App.toast('Listening for tempo and key…', 900); setTimeout(() => { Object.assign(state, analyze(x, rate)); draw(); onChange?.() }, 30) }}, state.bpm ? 'Again' : 'Detect')),
        state.bpm ? h('div', {class: 'row'},
          h('button', {onclick: () => { state.bpm = Math.round(state.bpm * 2 * 10) / 10; draw(); onChange?.() }}, '×2'),
          h('button', {onclick: () => { state.bpm = Math.round(state.bpm / 2 * 10) / 10; draw(); onChange?.() }}, '÷2'),
          h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = !!state.match; c.onchange = () => { state.match = c.checked; onChange?.() }; return c })(), ' Stretch to ' + Math.round(proj) + ' BPM')) : '',
        state.name ? h('div', {class: 'row'}, h('button', {onclick: () => { App.Chord.setKey(state.key, state.scale); App.toast('Chords key: ' + state.name, 1200) }}, 'Set Chords to ' + state.name),
          h('button', {onclick: () => { App.Clock.setBpm(Math.round(state.bpm)); draw(); App.toast('Project tempo ' + Math.round(state.bpm), 1000); onChange?.() }}, 'Use its tempo')) : '');
    };
    draw();
    return box;
  }

  App.Match = {analyze, tempo, key, stretch, toTempo, panel, NN};
})();
