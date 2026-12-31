/* Tempo in the top bar, on every screen. Tap it for the tempo menu. */
(() => {
  const {$, h, on, Clock, sheet, closeSheet, wheels} = App;
  const N = App.native;
  const chip = h('button', {id: 'tempo', 'aria-label': 'Tempo'});
  $('conn').before(chip);
  const now = () => Clock.src === 'ext' ? Clock.extBpm || 0 : Clock.bpm;
  const show = v => v ? String(Math.round(v * 10) / 10) : '--';
  let last = '';
  function draw() {
    const v = Clock.src === 'ext' ? show(Math.round(now())) : show(now()), k = v + Clock.src; if (k === last) return; last = k;
    chip.replaceChildren(h('b', {}, v), h('small', {}, Clock.src === 'ext' ? 'EP' : Clock.src === 'link' ? 'LINK' : 'BPM'));
    const n = $('tpNow'); if (n) { n.textContent = v; const s = $('tpSl'); if (s && document.activeElement !== s) s.value = Math.round(now()) }
  }
  const set = v => { if (Clock.src !== 'ext') Clock.setBpm(v) };
  let taps = [];
  function tap() {
    const t = performance.now(); if (taps.length && t - taps[taps.length - 1] > 2000) taps = [];
    taps.push(t); if (taps.length > 8) taps.shift();
    if (taps.length >= 3) set(Math.round(60000 * (taps.length - 1) / (taps[taps.length - 1] - taps[0])));
  }
  function open() {
    taps = []; last = '';
    const by = d => h('button', {onclick: () => set(Clock.bpm + d)}, (d > 0 ? '+' : '−') + Math.abs(d));
    const off = h('input', {type: 'range', min: -300, max: 100, step: 5, value: Clock.extOff, 'aria-label': 'R1 timing against the EP'}), offLab = h('div', {class: 'lbl'});
    const offDraw = () => { offLab.textContent = 'R1 timing: ' + (Clock.extOff ? Math.abs(Clock.extOff) + ' ms ' + (Clock.extOff < 0 ? 'earlier' : 'later') : 'right on the EP') }; offDraw();
    off.oninput = () => { Clock.extOff = +off.value; App.store.set('extOff', Clock.extOff); offDraw() };
    sheet(b => {
      if (Clock.src === 'ext') return b.append(h('h3', {}, 'Tempo'), h('div', {id: 'tpNow', class: 'tpnow'}),
        h('p', {class: 'lbl'}, 'The EP sets the tempo right now, so change it on the EP. Or let the R1 set it:'),
        h('div', {class: 'row'}, h('button', {class: 'on', onclick: () => { document.querySelector('#t-more [data-s=int]')?.click(); open() }}, 'R1 sets the tempo')), offLab, off,
        h('p', {class: 'lbl'}, 'If the R1 still sounds behind the EP, slide this left while both play until they line up.'));
      const sl = h('input', {type: 'range', id: 'tpSl', min: 40, max: 220, step: 1, value: Math.round(Clock.bpm), 'aria-label': 'Tempo'}); sl.oninput = () => set(+sl.value);
      const tp = h('button', {class: 'tptap'}, 'Tap'); tp.addEventListener('pointerdown', tap);
      tp.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) tap() });
      b.append(h('h3', {}, 'Tempo'), h('div', {id: 'tpNow', class: 'tpnow'}), h('div', {class: 'row'}, by(-5), by(-1), by(1), by(5)), sl, h('div', {class: 'row'}, tp),
        h('p', {class: 'lbl'}, 'The wheel changes it too.' + (Clock.src === 'link' ? ' This moves everyone on Ableton Link.' : Clock.sendOut ? '' : ' The EP keeps its own tempo until you turn on "Send clock to the EP" in CONF.')));
    }, () => { delete wheels.sheet; N?.wheelVolume?.(App.store.get('wheelNav', 'volume') === 'volume') });
    wheels.sheet = d => { if ($('tpNow')) set(Clock.bpm + d) };
    N?.wheelVolume?.(false);                                              // while this menu is open the wheel is tempo, not volume
    draw();
  }
  chip.onclick = open;
  on('bpm', draw); on('clocksrc', () => { if ($('tpNow')) closeSheet(); draw() });
  setInterval(() => { if (Clock.src === 'ext') draw() }, 500);
  draw();
})();
