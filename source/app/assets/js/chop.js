/* Beat chopper: find the hits in a sound, slice it (by hits or equal parts), audition the slices
   on a 12-pad grid, then send them to the KO II (with the usual backup check) or the R1 pads. */
(() => {
  const {$, h, clamp} = App;
  const Lib = App.Lib;

  /** Onset strength per hop (positive change in log energy, high-passed a little). */
  function envelope(x, rate, hop = 256) {
    const n = Math.floor(x.length / hop), e = new Float32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let s = 0, d = 0;
      for (let j = 0; j < hop; j++) { const v = x[i * hop + j]; const hp = v - prev; prev = v; s += v * v; d += hp * hp }
      e[i] = Math.log10(1e-9 + s * 0.4 + d * 0.6);
    }
    const flux = new Float32Array(n);
    for (let i = 1; i < n; i++) flux[i] = Math.max(0, e[i] - e[i - 1]);
    return flux;
  }
  /** Hit positions (samples), strongest first then sorted by time. sens 0..1 */
  function findHits(x, rate, count = 12, sens = 0.5) {
    const hop = 256, f = envelope(x, rate, hop), n = f.length;
    if (!n) return [0];
    const win = 16, minGap = Math.round(0.06 * rate / hop), cands = [];
    for (let i = 1; i < n - 1; i++) {
      let mean = 0, c = 0; for (let k = Math.max(0, i - win); k < Math.min(n, i + win); k++) { mean += f[k]; c++ } mean /= c;
      const thr = mean * (1.2 + (1 - sens) * 2) + 0.02 + (1 - sens) * 0.15;
      if (f[i] > thr && f[i] >= f[i - 1] && f[i] >= f[i + 1]) cands.push([i, f[i]]);
    }
    cands.sort((a, b) => b[1] - a[1]);
    const picked = [];
    for (const [i] of cands) { if (picked.every(p => Math.abs(p - i) >= minGap)) picked.push(i); if (picked.length >= count) break }
    let pos = picked.map(i => Math.max(0, i * hop - hop)).sort((a, b) => a - b);
    // snap each start back to the nearest quiet point so slices don't click
    pos = pos.map(p => { let best = p, bv = 1e9; for (let k = Math.max(0, p - 384); k <= p; k += 8) { const v = Math.abs(x[k]); if (v < bv) { bv = v; best = k } } return best });
    if (!pos.length || pos[0] > rate * 0.03) pos.unshift(0);
    return pos.slice(0, count);
  }
  const equalCuts = (len, count) => Array.from({length: count}, (_, i) => Math.round(i * len / count));

  function slicesFrom(x, cuts) {
    return cuts.map((a, i) => {
      const b = i + 1 < cuts.length ? cuts[i + 1] : x.length;
      const s = x.slice(a, b), fade = Math.min(64, s.length >> 3);
      for (let k = 0; k < fade; k++) s[s.length - 1 - k] *= k / fade;   // tiny fade-out at the end
      return s;
    });
  }

  /** Open the chopper on a mono float signal at `rate`. */
  /** Auto-dig: find the tempo, then pick n bar-long sections that are loud, busy and different from each other.
      Returns {x, cuts, bpm}: the sections joined end to end, with a cut at each join. */
  function auto(x, rate, n = 9) {
    const hop = 512, f = envelope(x, rate, hop), fr = rate / hop;
    // tempo: autocorrelation of the onset curve, 70–160 BPM, mild preference for ~100
    let best = 0, bl = Math.round(fr * 60 / 100);
    for (let bpm = 70; bpm <= 160; bpm += 0.5) {
      const L = fr * 60 / bpm; let s = 0;
      for (let i = 0; i + L * 4 < f.length; i += 2) { const j = Math.round(i + L); s += f[i] * (f[j] + 0.5 * f[Math.round(i + 2 * L)]) }
      s *= 1 - Math.abs(Math.log2(bpm / 100)) * 0.15;
      if (s > best) { best = s; bl = L }
    }
    const beat = bl * hop, bpm = Math.round(60 * rate / beat);
    let barLen = Math.round(beat * 4); if (barLen > rate * 4.5) barLen = Math.round(beat * 2);
    // grid phase: the offset whose beats carry the most onset energy
    let ph = 0, pv = -1;
    for (let o = 0; o < bl; o++) { let s = 0; for (let i = o; i < f.length; i += bl) s += f[Math.round(i)] || 0; if (s > pv) { pv = s; ph = o } }
    const cands = [];
    for (let a = Math.round(ph * hop); a + barLen <= x.length; a += Math.round(beat)) {
      let e = 0, z = 0, on = 0; const st = 4;
      for (let k = a; k < a + barLen; k += st) { const v = x[k]; e += v * v; if (k > a && (x[k - st] < 0) !== (v < 0)) z++ }
      for (let k = Math.floor(a / hop); k < Math.floor((a + barLen) / hop); k++) on += f[k] || 0;
      const rms = Math.sqrt(e / (barLen / st));
      if (rms < 0.01) continue;
      cands.push({a, rms, bright: z / (barLen / st), busy: on / (barLen / hop)});
    }
    if (!cands.length) return {x, cuts: equalCuts(x.length, n), bpm};
    const mx = k => Math.max(...cands.map(c => c[k])) || 1;
    const M = {rms: mx('rms'), bright: mx('bright'), busy: mx('busy')};
    for (const c of cands) { c.v = [c.rms / M.rms, c.bright / M.bright, c.busy / M.busy]; c.score = c.v[0] * 0.5 + c.v[2] * 0.5 }
    const picked = [];
    for (const gap of [2, 1]) while (picked.length < n) {                       // spread them out; pack tighter if the track is short
      let bestC = null, bs = -1e9;
      for (const c of cands) {
        if (picked.some(p => Math.abs(p.a - c.a) < barLen * gap)) continue;
        const d = picked.length ? Math.min(...picked.map(p => Math.hypot(p.v[0] - c.v[0], p.v[1] - c.v[1], p.v[2] - c.v[2]))) : 1;
        const s = c.score + d * 0.8;                                              // reward being unlike the ones already picked
        if (s > bs) { bs = s; bestC = c }
      }
      if (!bestC) break; picked.push(bestC);
    }
    picked.sort((p, q) => p.a - q.a);
    const out = new Float32Array(picked.length * barLen), cuts = [];
    picked.forEach((p, i) => { cuts.push(i * barLen); out.set(x.subarray(p.a, p.a + barLen), i * barLen) });
    return {x: out, cuts, bpm};
  }

  function open(x, rate, name, opt = {}) {
    let mode = opt.cuts ? 'given' : 'hits', count = opt.cuts ? opt.cuts.length : 12, sens = 0.55, cuts = opt.cuts || findHits(x, rate, count, sens);
    const cv = h('canvas', {class: 'wave', width: 640, height: 200});
    const info = h('div', {class: 'lbl'});
    const grid = h('div', {class: 'grid', style: 'grid-template-columns:repeat(4,1fr)'});
    const bank = h('select', {'aria-label': 'Bank'}, ...[['7', 'Yours 600+'], ['1', 'Kick'], ['2', 'Snare'], ['3', 'Hat'], ['4', 'Perc'], ['5', 'Bass'], ['6', 'Melodic']].map(([v, t]) => h('option', {value: v}, t)));
    const nm = h('input', {value: (name || 'chop').slice(0, 14), maxLength: 14, 'aria-label': 'Slice name'});
    let src = null;
    const play = i => {
      try { src?.stop() } catch {}
      const a = cuts[i], b = i + 1 < cuts.length ? cuts[i + 1] : x.length;
      const ctx = App.ac(), buf = ctx.createBuffer(1, Math.max(1, b - a), rate); buf.getChannelData(0).set(x.subarray(a, b));
      src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start();
      App.Playhead.follow(cv, src, {x0: a / x.length, x1: b / x.length});
    };
    function redo() { cuts = mode === 'hits' ? findHits(x, rate, count, sens) : equalCuts(x.length, count); draw() }
    function draw() {
      const g = cv.getContext('2d'), W = cv.width, H = cv.height, per = Math.max(1, Math.floor(x.length / W));
      g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
      for (let px = 0; px < W; px++) {
        let mx = 0; for (let k = 0; k < per; k += 4) mx = Math.max(mx, Math.abs(x[px * per + k] || 0));
        const hh = Math.max(1, Math.round(mx * H * 0.48)); g.fillStyle = '#e8e4d8'; g.fillRect(px, H / 2 - hh, 1, hh * 2);
      }
      cuts.forEach((c, i) => { const px = c / x.length * W; g.fillStyle = i % 2 ? '#9ee6c9' : '#ff5a1f'; g.fillRect(px, 0, 3, H); g.font = '20px "Pocket Pixel", monospace'; g.fillText(String(i + 1), px + 5, 20) });
      info.textContent = cuts.length + ' slices · ' + (mode === 'given' ? (opt.label || 'picked for you') : mode === 'hits' ? 'found by hits, sensitivity ' + Math.round(sens * 100) + '%' : 'equal parts') + ' · tap a pad to hear it';
      grid.replaceChildren(...cuts.map((_, i) => h('button', {class: 'pad', onpointerdown: e => { e.preventDefault(); play(i) }}, String(i + 1))));
    }
    async function toLib() {
      const ids = [], sl = slicesFrom(x, cuts);
      for (let i = 0; i < sl.length; i++) ids.push(await Lib.add({name: (nm.value || 'chop') + ' ' + String(i + 1).padStart(2, '0'), pcm: await Lib.fromFloat(sl[i], rate), src: 'chop', folder: name || nm.value || 'chop'}));
      return ids;
    }
    /* Auto-splice: stitch the slices into a new 4-bar loop. Each eighth note takes the matching eighth of a slice,
       with the slice order reshuffled every bar (downbeats come from the busiest slice), so it grooves like a flip. */
    let splice = null;
    function makeSplice() {
      const sl = slicesFrom(x, cuts).filter(v => v.length > rate * 0.08); if (sl.length < 2) return App.toast('Need at least 2 slices');
      const bpm = opt.bpm || App.Clock.bpm, eighth = Math.round(rate * 30 / bpm), bars = 4, out = new Float32Array(eighth * 8 * bars);
      const energy = v => { let e = 0; for (let i = 0; i < Math.min(v.length, eighth); i += 4) e += v[i] * v[i]; return e };
      const lead = sl.indexOf(sl.slice().sort((a, b) => energy(b) - energy(a))[0]);
      for (let bar = 0; bar < bars; bar++) for (let k = 0; k < 8; k++) {
        const pick = k === 0 || (k === 4 && bar % 2) ? lead : Math.floor(Math.random() * sl.length), v = sl[pick];
        const from = (k * eighth) % Math.max(eighth, v.length - eighth), at = (bar * 8 + k) * eighth;
        for (let i = 0; i < eighth; i++) { const env = Math.min(1, i / 32, (eighth - i) / 64); out[at + i] = (v[from + i] || 0) * env }
      }
      splice = out; try { src?.stop() } catch {}
      const c = App.ac(), b = c.createBuffer(1, out.length, rate); b.getChannelData(0).set(out);
      src = c.createBufferSource(); src.buffer = b; src.loop = true; src.connect(App.bus()); src.start();
      App.Playhead.follow($('chSpSave').parentNode, src, {loop: true});
      App.toast('Splice playing (' + Math.round(bpm) + ' BPM, 4 bars). Splice again for another take.', 2500);
      $('chSpSave').hidden = false;
    }
    const seg = (opts, cur, set) => h('div', {class: 'seg'}, ...opts.map(([v, t]) => h('button', {'aria-pressed': cur() === v, onclick: e => { set(v); for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', b === e.currentTarget) }}, t)));
    App.sheet(b => b.append(
      h('h3', {}, 'Chop'), cv, info,
      seg([['hits', 'By hits'], ['equal', 'Equal parts']], () => mode, v => { mode = v; redo() }),
      seg([[4, '4'], [8, '8'], [12, '12'], [16, '16']], () => count, v => { count = v; redo() }),
      h('div', {class: 'sy-row'}, h('span', {class: 'sy-lab'}, 'Sensitivity'), (() => { const r = h('input', {type: 'range', min: 0, max: 100, value: sens * 100}); r.onchange = () => { sens = r.value / 100; if (mode === 'hits') redo() }; return r })(), h('b', {}, '')),
      grid,
      h('h3', {}, 'Splice'),
      h('div', {class: 'row'}, h('button', {class: 'rsbtn', onclick: makeSplice}, '✨ Auto-splice a loop'),
        h('button', {id: 'chSpSave', hidden: true, onclick: async () => { if (!splice) return; try { src?.stop() } catch {} await Lib.add({name: (nm.value || 'chop') + ' splice', pcm: await Lib.fromFloat(splice, rate), src: 'chop', folder: name || nm.value || 'chop'}); App.toast('Splice saved to Sounds → Saved') }}, 'Keep it')),
      h('p', {class: 'lbl'}, 'Or splice by hand: send the slices to the R1 pads or the KO II and play them.'),
      h('h3', {}, 'Send the slices'),
      h('div', {class: 'row'}, h('label', {}, 'Names', nm), h('label', {}, 'KO II bank', bank)),
      h('div', {class: 'row'},
        h('button', {onclick: async () => { const ids = await toLib(); App.closeSheet(); App.KO.uploadMany(ids, bank.value) }}, 'To the KO II'),
        h('button', {onclick: async () => {
          const ids = await toLib(); App.Pads.LAY.forEach(([, o], i) => { if (ids[i]) App.Pads.settings.r1[o] = ids[i] });
          App.store.set('pads', App.Pads.settings); App.Pads.redraw?.(); App.closeSheet(); App.toast('Slices on the R1 pads (Pads → R1)');
        }}, 'To R1 pads'),
        h('button', {onclick: async () => { await toLib(); App.closeSheet(); App.toast('Slices are in Sounds → Saved') }}, 'To Saved')),
      h('p', {class: 'lbl'}, 'KO II slices go into empty slots of that bank. If a slot turns out to be used, its sound is backed up first.')
    ), () => { try { src?.stop() } catch {} App.wheels.sheet = null });
    App.wheels.sheet = d => { if (mode === 'hits') { sens = clamp(sens + d * 0.05, 0, 1); redo() } else { count = clamp(count + d, 2, 16); redo() } };
    draw();
  }
  App.Chop = {open, findHits, slicesFrom, auto,
    /** Pick 9 sections of a sound and open them in the chopper. */
    auto9(x, rate, name) { App.toast('Digging for 9 sections…', 1200); setTimeout(() => { const r = auto(x, rate, 9); open(r.x, rate, name, {cuts: r.cuts, bpm: r.bpm, label: '9 sections at ~' + r.bpm + ' BPM, one bar each'}) }, 30) }};
})();
