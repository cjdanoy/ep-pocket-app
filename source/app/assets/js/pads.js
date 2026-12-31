/* Pads: the EP's 12 pads per group (A-D), the R1's own sampler pads, and the FX X/Y pad. */
(() => {
  const {$, h, store, clamp, on, emit} = App;
  // EP keypad layout top-left to bottom-right, with each pad's note offset in its group
  const LAY = [['7', 9], ['8', 10], ['9', 11], ['4', 6], ['5', 7], ['6', 8], ['1', 3], ['2', 4], ['3', 5], ['.', 0], ['0', 1], ['ENT', 2]];
  const GROUPS = ['A', 'B', 'C', 'D', 'R1'];
  const S = Object.assign({group: 0, vel: 100, ch: 0, view: 'pads', r1: Array(12).fill(null), roll: false, rollRate: 6, rollFinger: true, rollRamp: 'flat', padOut: 'ep'}, store.get('pads', {}));
  const save = () => store.set('pads', S);

  const root = $('t-pads');
  root.append(
    h('div', {class: 'seg', id: 'pView'}, h('button', {'data-v': 'pads'}, 'Pads'), h('button', {'data-v': 'fx'}, 'FX X/Y'), h('button', {'data-v': 'glitch'}, 'Glitch')),
    h('div', {id: 'pPads', class: 'padwrap'},
      h('div', {},
        h('div', {class: 'seg', id: 'pGroups'}, GROUPS.map((g, i) => h('button', {'data-g': i}, g))),
        h('div', {class: 'grid', id: 'pGrid', style: 'grid-template-columns:repeat(3,1fr)'})),
      h('div', {},
        h('label', {}, 'Velocity ', h('output', {id: 'pVelV'}), h('input', {type: 'range', id: 'pVel', min: 1, max: 127})),
        h('div', {class: 'row rollrow'}, h('button', {id: 'pRoll', class: 'nf'}, 'ROLL'), h('span', {class: 'lbl', id: 'pRollSt'}),
          h('button', {id: 'pRollMore', class: 'nf', 'aria-label': 'Roll options'}, '⋯')),
        h('div', {class: 'seg rollrates', id: 'pRollRate', role: 'group', 'aria-label': 'Roll speed'}),
        h('div', {class: 'lbl', id: 'pTip'}))),
    h('div', {id: 'pFx', hidden: true},
      h('div', {class: 'xy', id: 'xy'}, h('div', {class: 'dot', id: 'dot'})),
      h('div', {class: 'msg', id: 'xyv'}),
      h('p', {class: 'lbl'}, 'X and Y move the EP\'s two FX knobs (CC 12 and 13). The wheel moves X.'))
  );

  const isR1 = () => S.group === 4;
  const noteOf = off => 36 + S.group * 12 + off;
  function draw() {
    for (const b of $('pGroups').children) b.setAttribute('aria-pressed', +b.dataset.g === S.group);
    for (const b of $('pView').children) b.setAttribute('aria-pressed', b.dataset.v === S.view);
    $('pPads').hidden = S.view !== 'pads'; $('pFx').hidden = S.view !== 'fx'; const gl = $('pGlitch'); if (gl) { gl.hidden = S.view !== 'glitch'; if (!gl.hidden) App.Glitch?.draw() }
    $('pGrid').replaceChildren(...LAY.map(([t, o], i) => {
      if (!isR1()) return h('button', {class: 'pad', 'data-n': noteOf(o), 'data-o': o}, t);
      const id = S.r1[o], nm = id != null ? App.Lib?.name(id) : null;
      return h('button', {class: 'pad', 'data-o': o, 'data-l': 1}, t, h('small', {}, nm || 'hold to load'));
    }));
    $('pTip').textContent = isR1()
      ? 'R1 pads play your saved sounds from the R1 itself (into the EP over USB if it\'s plugged in). Hold a pad to load a sound.'
      : '';
    $('pTip').classList.toggle('chhold', !isR1());
    if (!isR1()) $('pTip').replaceChildren(h('span', {class: 'grip'}, '⣿'), h('b', {}, 'MIDI CH ' + (S.ch + 1)), h('small', {}, 'hold & slide ↕'));
  }
  // Hold the "Group A on MIDI channel 1" line and slide up/down to change the pads' channel
  App.holdDial($('pTip'), {get: () => isR1() ? null : {title: 'Pads · MIDI channel', value: S.ch + 1, min: 1, max: 16, fmt: v => 'ch ' + v,
    set: v => { S.ch = v - 1; save(); draw(); App.toast('Pads on MIDI channel ' + v, 1000) }}});
  function setVel(v) { S.vel = clamp(v, 1, 127); $('pVel').value = S.vel; $('pVelV').textContent = S.vel; save() }

  /** Play one of the R1's own sampler pads (offset 0-11). */
  const toKit = () => S.padOut !== 'ep' && App.Synth, toEP = () => S.padOut !== 'kit';
  function padHit(n, o, vel, delay, len) { if (toKit()) App.Synth.drumPad(o, vel, delay, len); if (toEP()) { const r = App.epRoute(S.group, o); App.hit(r.n, vel, r.ch, delay, len) } }
  function playLocal(o, vel, delay = 0) {
    if (App.cap) { App.cap.push({r1: true, o}); return }
    const id = S.r1[o]; if (id == null || !App.Lib) return;
    App.Lib.play(id, vel / 127, App.lead(delay));
    const b = $('pGrid').querySelector(`[data-o="${o}"][data-l]`);
    if (b) { setTimeout(() => b.classList.add('down'), delay); setTimeout(() => b.classList.remove('down'), delay + 120) }
  }

  /* ---------- Stutter roll: with ROLL on, a held pad repeats on the clock grid (1/8 … 1/32, triplets).
     Slide your finger up the pad for faster rolls when "finger sets speed" is on. ---------- */
  const RATES = [[12, '1/8'], [8, '1/8T'], [6, '1/16'], [4, '1/16T'], [3, '1/32']];
  const rolls = new Map();   // pointerId -> {n|o, rate, k, vel}
  function drawRoll() {
    $('pRoll').classList.toggle('on', S.roll);
    $('pRollSt').textContent = S.roll ? 'hold a pad' + (S.rollFinger ? ', slide ↕' : '') : 'off';
    $('pRollRate').replaceChildren(...RATES.map(([v, t]) => h('button', {'aria-pressed': String(S.rollRate === v), onclick: () => { S.rollRate = v; save(); drawRoll(); App.toast('Roll speed ' + t, 900) }}, t)));
  }
  // The picked speed is where a roll starts; with "slide" on, moving the finger up/down from where it landed goes faster/slower.
  function rateFrom() { return S.rollRate }
  const baseIdx = () => Math.max(0, RATES.findIndex(([v]) => v === S.rollRate));
  on('clk', t => {
    if (!rolls.size) return;
    for (const r of rolls.values()) {
      if (t.n % r.rate) continue;
      if (r.first) { r.first = false; if (performance.now() + t.delay - r.at < t.ms * r.rate * 0.5) continue }   // too close to the press, which was the first hit
      r.k++;
      const v = clamp(Math.round(S.rollRamp === 'up' ? r.vel * (0.45 + Math.min(1, r.k / 16) * 0.55) : S.rollRamp === 'down' ? r.vel * Math.max(0.2, 1 - r.k / 20) : r.vel), 1, 127);
      if (r.o != null) playLocal(r.o, v, t.delay);
      else padHit(r.n, r.n - 36 - S.group * 12, v, t.delay, t.ms * r.rate * 0.6);
    }
  });
  const rollStart = (id, r) => { rolls.set(id, Object.assign({k: 0, first: true, at: performance.now()}, r)); App.Clock.wantTicks('roll', true) };
  const rollEnd = id => { if (rolls.delete(id) && !rolls.size) { App.Clock.wantTicks('roll', false); drawRoll() } };
  $('pGrid').addEventListener('pointermove', e => { const r = rolls.get(e.pointerId); if (r && S.rollFinger) { if (r.y0 == null) { r.y0 = e.clientY; r.base = baseIdx() } const i = clamp(r.base + Math.round((r.y0 - e.clientY) / 22), 0, RATES.length - 1); if (RATES[i][0] !== r.rate) { r.rate = RATES[i][0]; $('pRollSt').textContent = RATES[i][1] } } });

  const ptr = new Map(); let longT = 0;
  $('pGrid').addEventListener('pointerdown', e => {
    const b = e.target.closest('.pad'); if (!b) return;
    e.preventDefault(); try { $('pGrid').setPointerCapture(e.pointerId) } catch {}
    const o = +b.dataset.o;
    if (isR1()) {
      clearTimeout(longT);
      longT = setTimeout(() => { if (rolls.has(e.pointerId)) return; ptr.delete(e.pointerId); pick(o) }, 550);
      ptr.set(e.pointerId, {local: o});
      if (S.r1[o] != null) { playLocal(o, S.vel); emit('rec', {kind: 'pad', g: 4, o, vel: S.vel}); if (S.roll) rollStart(e.pointerId, {o, rate: rateFrom(), vel: S.vel, y0: e.clientY, base: baseIdx()}) }
      return;
    }
    if (S.roll) {                                             // roll: short hits on the grid instead of one held note
      const n = +b.dataset.n, rate = rateFrom();
      padHit(n, o, S.vel, 0, App.Clock.tickMs() * rate * 0.6);
      ptr.set(e.pointerId, {roll: true}); rollStart(e.pointerId, {n, rate, vel: S.vel, y0: e.clientY, base: baseIdx()});
      emit('rec', {kind: 'pad', g: S.group, o, vel: S.vel});
      return;
    }
    if (toKit()) App.Synth.drumPad(o, S.vel, 0, 400);
    if (toEP()) { const r = App.epRoute(S.group, o); App.noteOn('p' + e.pointerId, r.n, S.vel, r.ch) }
    ptr.set(e.pointerId, {note: +b.dataset.n});
    emit('rec', {kind: 'pad', g: S.group, o, vel: S.vel});
  });
  on('up', id => {
    const p = ptr.get(id); if (!p) return;
    ptr.delete(id); clearTimeout(longT); rollEnd(id);
    if (p.note != null) App.noteOff('p' + id);
  });
  $('pGrid').addEventListener('contextmenu', e => e.preventDefault());
  on('light', ([n, onn]) => { const b = $('pGrid').querySelector(`[data-n="${n}"]`); if (b) b.classList.toggle('down', onn) });
  on('in', ([st, n, v]) => { if ((st & 0xE0) === 0x80) emit('light', [n, (st & 0xF0) === 0x90 && v > 0]) });

  function pick(o) {
    const L = App.Lib?.list() || [];
    App.sheet(b => b.append(
      h('h3', {}, 'Load a sound onto R1 pad ' + LAY.find(x => x[1] === o)[0]),
      L.length ? '' : h('p', {class: 'dim'}, 'Nothing saved yet. Record or download sounds in the Sounds tab.'),
      ...L.map(s => h('button', {class: 'hit', onclick: () => { S.r1[o] = s.id; save(); App.closeSheet(); draw() }}, s.name, h('small', {}, s.dur.toFixed(1) + ' s'))),
      S.r1[o] != null ? h('button', {class: 'hit', onclick: () => { S.r1[o] = null; save(); App.closeSheet(); draw() }}, 'Clear this pad') : ''
    ));
  }

  $('pGroups').onclick = e => { const b = e.target.closest('button'); if (b) { App.allOff(); S.group = +b.dataset.g; save(); draw() } };
  $('pView').onclick = e => { const b = e.target.closest('button'); if (b) { S.view = b.dataset.v; save(); draw() } };
  $('pVel').oninput = e => setVel(+e.target.value);
  $('pRoll').onclick = () => { S.roll = !S.roll; save(); drawRoll(); App.toast(S.roll ? 'ROLL on: hold a pad to stutter it on the beat' + (S.rollFinger ? ' (slide up = faster)' : '') : 'ROLL off', 1600) };
  $('pRollMore').onclick = () => App.sheet(b => b.append(h('h3', {}, 'Pads A–D play on'),
    h('div', {class: 'seg'}, ...[['ep', 'K.O. II'], ['kit', '🥁 Synth kit'], ['both', 'Both']].map(([v, t]) => h('button', {'aria-pressed': String(S.padOut === v), onclick: e => { S.padOut = v; save(); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)) }}, t))),
    h('p', {class: 'lbl'}, 'Synth kit = the kit picked (or built) in Synth → Play along with SEQ.'),
    h('h3', {}, 'Stutter roll'),
    (() => { const c = h('input', {type: 'checkbox'}); c.checked = S.rollFinger; c.onchange = () => { S.rollFinger = c.checked; save() }; return h('label', {class: 'chk'}, c, ' Slide while holding to change speed (up = faster, down = slower, starting from the speed you picked)') })(),
    h('label', {}, 'Velocity over the roll ', (() => { const s = h('select', {}, ...[['flat', 'Steady'], ['up', 'Build up'], ['down', 'Fade out']].map(([v, t]) => h('option', {value: v, selected: S.rollRamp === v}, t))); s.onchange = () => { S.rollRamp = s.value; save() }; return s })()),
    h('p', {class: 'lbl'}, 'Rolls lock to the clock (the R1, Link or the EP), so they always land on the beat.')));
  drawRoll();

  /* FX X/Y */
  let x = 64, y = 64;
  function fx(nx, ny) {
    nx = clamp(Math.round(nx), 0, 127); ny = clamp(Math.round(ny), 0, 127);
    if (nx !== x) App.cc(12, x = nx, S.ch); if (ny !== y) App.cc(13, y = ny, S.ch);
    $('dot').style.left = x / 1.27 + '%'; $('dot').style.top = 100 - y / 1.27 + '%'; $('xyv').textContent = `X ${x}   Y ${y}`;
  }
  const mv = e => { const p = App.localPt(e, $('xy')); fx(p.x * 127, (1 - p.y) * 127) };
  $('xy').onpointerdown = e => { try { $('xy').setPointerCapture(e.pointerId) } catch {} mv(e) };
  $('xy').onpointermove = e => { if (e.buttons) mv(e) };

  App.wheels.pads = d => { if (S.view === 'glitch') return App.Glitch?.wheel(d); if (S.view === 'fx') fx(x + d * 4, y); else { setVel(S.vel + d * 5); App.toast('Velocity ' + S.vel, 700) } };
  App.Pads = {LAY, GROUPS, settings: S, playLocal, redraw: draw};
  App.shows.pads = draw;
  on('libchange', () => { if (isR1()) draw() });
  setVel(S.vel); draw(); fx(64, 64);
})();
