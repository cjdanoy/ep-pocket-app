/* Resample: record the next 1/2/4/8 bars of whatever is playing, timed to the bar, then
   (optionally) split it into stems or chop it. Source: Eepy Pal's own output (Android playback
   capture) or, when Monitor is on, the K.O. II's USB audio. */
(() => {
  const {$, h, store, on} = App;
  const N = App.native;
  const R = Object.assign({bars: 2, stems: true}, store.get('resample', {}));
  const save = () => store.set('resample', {bars: R.bars, stems: R.stems});
  let run = null;   // {phase, src, startRel, tReq, barT, len}

  const row = h('div', {class: 'rsrow', id: 'rsRow'});
  const root = $('t-seq');
  const sc = $('scRow'); root.insertBefore(row, sc ? sc.nextSibling : root.children[1]);

  function draw() {
    row.replaceChildren(
      h('button', {class: 'rsbtn' + (run ? ' on' : ''), onclick: () => run ? cancel() : start()}, run ? (run.phase === 'wait' ? '… NEXT BAR' : '● REC ' + R.bars) : '⏺ RESAMPLE'),
      h('div', {class: 'seg'}, ...[1, 2, 4, 8].map(b => h('button', {'aria-pressed': R.bars === b, onclick: () => { R.bars = b; save(); draw() }}, b))),
      h('button', {class: 'nf' + (R.stems ? ' on' : ''), onclick: () => { R.stems = !R.stems; save(); draw() }, 'aria-label': 'Split into stems after'}, 'STEMS'));
  }
  function start() {
    if (!N?.clipState) return App.toast('Resampling works in the R1 app');
    const src = App.Clips?.monOn ? 'ep' : 'app';
    if (src === 'app' && N.clipState() === 'off') { N.clipArm(true); App.toast('Allow capture once, then tap Resample again', 3500); return }
    run = {phase: 'wait', src};
    if (!App.Seq.playing) App.Seq.play();
    draw();
  }
  function cancel() {
    if (run?.phase === 'rec') { if (run.src === 'ep') N.monRecStop(); else N.clipToggle() }
    run = null; draw(); App.toast('Resample cancelled');
  }
  App.onFirst('tick', t => {
    if (!run || !App.Seq.playing) return;
    const rel = t.n - App.Seq.startN; if (rel < 0) return;
    if (run.phase === 'wait' && rel % 96 === 90) {                // 6 ticks (a 1/16) before the bar: start a touch early
      run.phase = 'rec'; run.tReq = performance.now(); run.barT = run.tReq + t.delay + 6 * t.ms; run.startRel = rel + 6;
      run.len = R.bars * 96 * t.ms / 1000;
      if (run.src === 'ep') N.monRecStart(); else N.clipToggle();
      draw();
    } else if (run.phase === 'rec' && rel >= run.startRel + R.bars * 96 + 6) {
      run.phase = 'stop';
      setTimeout(() => {
        if (run.src === 'ep') { const name = N.monRecStop(); finish(name) }
        else N.clipToggle();                                       // the clip arrives through __clip('done')
      }, t.delay);
    }
  });
  on('transport', () => { if (run?.phase === 'rec' && !App.Seq.playing) cancel() });      // stopped mid-take: stop recording too
  const prevClip = window.__clip;
  window.__clip = (ev, a, b) => { prevClip && prevClip(ev, a, b); if (ev === 'done' && run?.phase === 'stop' && run.src === 'app') finish(a) };

  function finish(name) {
    const r = run; run = null; draw();
    if (!name) return App.toast('Nothing was recorded');
    let info = {}; try { info = JSON.parse(N.clipList()).find(c => c.name === name) || {} } catch {}
    const rate = info.rate || 48000;
    const a = Math.max(0, Math.round((r.barT - r.tReq) / 1000 * rate)), len = Math.round(r.len * rate);
    const cut = N.clipTrim(name, a, a + len, name.replace(/\.wav$/i, '') + '-rs');
    if (cut) N.clipDelete(name);
    const out = cut || name;
    App.toast('Resampled ' + R.bars + ' bar' + (R.bars > 1 ? 's' : '') + ' → ' + out, 2500);
    let st = {}; try { st = JSON.parse(N.stemState?.() || '{}') } catch {}
    if (R.stems && st.lib && st.model) { App.show('sounds'); App.Sounds?.setView('clips'); App.Clips.split(out) }
    else { App.show('sounds'); App.Sounds?.setView('clips'); App.Clips.edit(out) }
  }
  App.Resample = {start, cancel, setBars(n) { R.bars = n; save(); draw() }, get bars() { return R.bars }, get running() { return !!run }};
  draw();
})();
