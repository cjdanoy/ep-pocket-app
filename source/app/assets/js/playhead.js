/* Playhead: while a sound plays back, a line runs across its waveform (or its row) with a "▶ PLAYING 0:01.2 / 0:04.0"
   tag, so it's always clear something is playing and where it is. Goes away when the sound ends or is stopped. */
(() => {
  const {h} = App;
  const fmt = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
  let cur = null;
  function host(el) {
    if (el.tagName !== 'CANVAS') { if (getComputedStyle(el).position === 'static') el.style.position = 'relative'; return el }
    if (el.parentNode?.classList?.contains('phwrap')) return el.parentNode;
    const w = h('span', {class: 'phwrap'}); el.parentNode.insertBefore(w, el); w.append(el); return w;
  }
  /** follow(element, AudioBufferSourceNode, {x0, x1, dur, loop, tag}) — x0/x1: where the played part sits across the element (0..1) */
  function follow(el, src, o = {}) {
    stop();
    if (!el || !src) return;
    const ctx = App.ac(), t0 = ctx.currentTime, x0 = o.x0 ?? 0, x1 = o.x1 ?? 1;
    const dur = o.dur ?? (src.buffer ? src.buffer.duration / (src.playbackRate?.value || 1) : 1);
    const box = host(el), line = h('i', {class: 'phline'}), tag = o.tag === false ? null : h('b', {class: 'phtag'});
    box.append(line); if (tag) box.append(tag); box.classList.add('phon');
    const me = cur = {line, tag, box, raf: 0, src};
    const step = () => {
      if (cur !== me) return;
      let t = ctx.currentTime - t0; if (o.loop || src.loop) t = dur > 0 ? t % dur : 0;
      if (t > dur + 0.05 && !(o.loop || src.loop)) return stop();
      const f = Math.min(1, Math.max(0, t / Math.max(0.001, dur)));
      line.style.left = ((x0 + f * (x1 - x0)) * 100) + '%';
      if (tag) tag.textContent = '▶ PLAYING ' + fmt(Math.min(t, dur)) + ' / ' + fmt(dur);
      me.raf = requestAnimationFrame(step);
    };
    step();
    src.addEventListener?.('ended', () => { if (cur === me) stop() });
  }
  function stop() {
    if (!cur) return; cancelAnimationFrame(cur.raf); cur.line.remove(); cur.tag?.remove(); cur.box.classList.remove('phon'); cur = null;
  }
  App.Playhead = {follow, stop};
})();
