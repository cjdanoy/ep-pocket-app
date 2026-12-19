/* Mod matrix + MIDI learn.
   Sources: scroll wheel (in "mod wheel" mode), tilt, turn, 2 tempo-synced LFOs, random, 4 learned MIDI CCs, glitch.
   Destinations: master filter/res/high-pass/drive/volume/pan, the EP's FX knobs or any CC, glitch intensity,
   Euclid density and swing.
   MIDI learn: map any knob/key on a USB or Bluetooth controller (or the EP's own pads) to an action or a CC source. */
(() => {
  const {$, h, store, clamp, on} = App;
  const SRC = {off: 'Off', wheel: 'Mod wheel', tiltX: 'Tilt left/right', tiltY: 'Tilt fwd/back', turn: 'Turn (compass)', lfo1: 'LFO 1', lfo2: 'LFO 2', rand: 'Random (per beat)',
    cc1: 'MIDI CC A', cc2: 'MIDI CC B', cc3: 'MIDI CC C', cc4: 'MIDI CC D', glitch: 'Glitch held'};
  const DST = {cutoff: 'Master filter', res: 'Master resonance', hp: 'Master high-pass', drive: 'Master drive', vol: 'Master volume', pan: 'Master pan',
    epfx1: 'EP FX knob 1 (CC12)', epfx2: 'EP FX knob 2 (CC13)', epcc: 'EP: any CC', glitch: 'Glitch intensity', density: 'Euclid density', swing: 'Euclid swing'};
  const BASE = {cutoff: 1, res: 0, hp: 0, drive: 0, vol: 1, pan: 0.5, epfx1: 0.5, epfx2: 0.5, epcc: 0, glitch: 1, density: 0, swing: 0};
  const D = Object.assign({rows: Array.from({length: 6}, () => ({src: 'off', dst: 'cutoff', amt: 0.5})),
    lfo: [{rate: 1, shape: 'sine', sync: true}, {rate: 0.25, shape: 'tri', sync: true}], cc: [null, null, null, null], epcc: 74, learn: [], thru: true, epToBt: true, bridgeAuto: false}, store.get('mod', {}));
  const save = () => store.set('mod', D);
  const val = {wheel: 0.5, tiltX: 0.5, tiltY: 0.5, turn: 0.5, lfo1: 0, lfo2: 0, rand: 0.5, cc1: 0, cc2: 0, cc3: 0, cc4: 0, glitch: 0};

  /* ---------- sources ---------- */
  let rest = null;
  addEventListener('deviceorientation', e => {
    if (e.beta == null) return;
    if (!rest) rest = {b: e.beta, g: e.gamma, a: e.alpha};
    val.tiltX = clamp(0.5 + (e.gamma - rest.g) / 90, 0, 1);
    val.tiltY = clamp(0.5 + (e.beta - rest.b) / 90, 0, 1);
    if (e.alpha != null && rest.a != null) val.turn = clamp(0.5 + ((((e.alpha - rest.a) + 540) % 360) - 180) / 180, 0, 1);
  });
  on('tick', t => { if (t.n % 24 === 0) val.rand = Math.random() });
  on('glitch', a => { val.glitch = a ? 1 : 0 });
  const shape = (s, p) => s === 'sine' ? 0.5 + 0.5 * Math.sin(p * 2 * Math.PI) : s === 'tri' ? 1 - Math.abs(2 * (p % 1) - 1) : s === 'saw' ? p % 1 : s === 'square' ? (p % 1 < 0.5 ? 1 : 0) : 0.5;
  const t0 = performance.now();
  function lfo(i, now) {
    const L = D.lfo[i], beats = (now - t0) / (60000 / App.Clock.bpm);
    return shape(L.shape, L.sync ? beats / (4 * L.rate) : (now - t0) / 1000 * L.rate);
  }
  App.wheels.mod = d => { val.wheel = clamp(val.wheel + d * 0.04, 0, 1); App.toast('Mod wheel ' + Math.round(val.wheel * 100) + '%', 500) };

  /* ---------- apply ---------- */
  const last = {};
  function tick() {
    const now = performance.now();
    val.lfo1 = lfo(0, now); val.lfo2 = lfo(1, now);
    const sum = {};
    for (const r of D.rows) if (r.src !== 'off' && r.amt) sum[r.dst] = (sum[r.dst] || 0) + (val[r.src] - (['tiltX', 'tiltY', 'turn', 'wheel'].includes(r.src) ? 0.5 : 0)) * r.amt * (['tiltX', 'tiltY', 'turn', 'wheel'].includes(r.src) ? 2 : 1);
    for (const dst of Object.keys(DST)) {
      const used = D.rows.some(r => r.src !== 'off' && r.dst === dst && r.amt);
      if (!used && last[dst] === undefined) continue;
      const v = used ? clamp(BASE[dst] + (sum[dst] || 0), 0, 1) : BASE[dst];
      if (last[dst] !== undefined && Math.abs(last[dst] - v) < 0.004) continue;
      last[dst] = used ? v : undefined;
      apply(dst, v);
    }
  }
  function apply(dst, v) {
    const ch = App.Pads.settings.ch;
    if (['cutoff', 'res', 'hp', 'drive', 'vol', 'pan'].includes(dst)) App.Master.set(dst, dst === 'vol' ? v : v);
    else if (dst === 'epfx1') App.out && App.cc(12, Math.round(v * 127), ch);
    else if (dst === 'epfx2') App.out && App.cc(13, Math.round(v * 127), ch);
    else if (dst === 'epcc') App.out && App.cc(D.epcc, Math.round(v * 127), ch);
    else if (dst === 'glitch') App.Glitch?.setIntensity(v);
    else if (dst === 'density') App.Euclid.MOD.density = v * 2;      // 0..1 → +0..200%
    else if (dst === 'swing') App.Euclid.MOD.swing = v;
  }
  setInterval(tick, 33);

  /* ---------- MIDI learn ---------- */
  let learning = null;      // {target} waiting for the next message
  on('in', ([st, d1, d2], src) => {
    const type = (st & 0xF0) === 0xB0 ? 'cc' : 'note', ch = st & 15, isOn = (st & 0xF0) === 0x90 && d2 > 0;
    if (learning) {
      if (type === 'note' && !isOn) return;
      D.learn = D.learn.filter(b => !(b.type === type && b.ch === ch && b.num === d1));
      D.learn.push({type, ch, num: d1, target: learning.target}); save();
      App.toast('Learned ' + (type === 'cc' ? 'CC ' + d1 : 'note ' + d1) + ' (ch ' + (ch + 1) + ') → ' + label(learning.target), 2000);
      learning = null; draw(); return;
    }
    for (const b of D.learn) {
      if (b.type !== type || b.ch !== ch || b.num !== d1) continue;
      const [kind, arg] = b.target.split(':');
      if (kind === 'cc') { val['cc' + arg] = d2 / 127 }
      else if (kind === 'glitchhold') App.Glitch?.engage(type === 'cc' ? d2 > 63 : isOn);
      else if (type === 'cc' ? d2 > 63 : isOn) {
        if (kind === 'act') App.doSide(arg);
        else if (kind === 'scene') App.Scenes?.recall(+arg);
      }
      return;                                  // learned controls don't also play the EP
    }
    // WIDI-style thru: a controller plugged into (or paired with) the R1 plays the EP directly
    const o = App.out;
    if (D.thru && o && src && src !== 'ble' && src !== 'phone' && src !== o.id) App.send([st, d1, d2]);   // the phone link sends its own (__phoneMidi)
  });
  function targets() {
    return [['cc:1', 'Mod source: MIDI CC A'], ['cc:2', 'Mod source: MIDI CC B'], ['cc:3', 'Mod source: MIDI CC C'], ['cc:4', 'Mod source: MIDI CC D'], ['glitchhold', 'Glitch while held'],
      ...Object.entries(App.SIDE).filter(([k]) => k !== 'none' && k !== 'glitch').map(([k, v]) => ['act:' + k, v]),
      ...Array.from({length: 8}, (_, i) => ['scene:' + i, 'Scene ' + (i + 1)])];
  }
  const label = t => (targets().find(x => x[0] === t) || [t, t])[1];

  /* ---------- UI (More tab) ---------- */
  const box = h('div', {id: 'modBox'});
  $('t-more').append(h('h3', {}, 'Mod matrix'), box);
  function draw() {
    const sel = (opts, v, f) => { const s = h('select', {}, ...Object.entries(opts).map(([k, t]) => h('option', {value: k}, t))); s.value = v; s.onchange = () => f(s.value); return s };
    box.replaceChildren(
      h('p', {class: 'lbl'}, 'Each row sends a source to a destination. Amount can be negative. Set the scroll wheel to "Mod wheel" (R1 buttons) to use it as a source.'),
      ...D.rows.map((r, i) => h('div', {class: 'modrow'},
        sel(SRC, r.src, v => { r.src = v; save() }), sel(DST, r.dst, v => { r.dst = v; save() }),
        (() => { const x = h('input', {type: 'range', min: -100, max: 100, value: r.amt * 100, 'aria-label': 'Amount'}); x.oninput = () => { r.amt = x.value / 100; save() }; return x })())),
      h('div', {class: 'row'},
        h('label', {}, 'LFO 1', sel({sine: 'Sine', tri: 'Triangle', saw: 'Saw', square: 'Square'}, D.lfo[0].shape, v => { D.lfo[0].shape = v; save() })),
        h('label', {}, 'Speed', sel({0.25: '1 beat', 0.5: '2 beats', 1: '1 bar', 2: '2 bars', 4: '4 bars'}, D.lfo[0].rate, v => { D.lfo[0].rate = +v; save() }))),
      h('div', {class: 'row'},
        h('label', {}, 'LFO 2', sel({sine: 'Sine', tri: 'Triangle', saw: 'Saw', square: 'Square'}, D.lfo[1].shape, v => { D.lfo[1].shape = v; save() })),
        h('label', {}, 'Speed', sel({0.25: '1 beat', 0.5: '2 beats', 1: '1 bar', 2: '2 bars', 4: '4 bars'}, D.lfo[1].rate, v => { D.lfo[1].rate = +v; save() }))),
      h('label', {}, 'CC number for "EP: any CC"', (() => { const x = h('input', {type: 'number', min: 0, max: 127, value: D.epcc}); x.onchange = () => { D.epcc = clamp(+x.value | 0, 0, 127); save() }; return x })()),
      h('h3', {}, 'MIDI learn'),
      h('p', {class: 'lbl'}, 'Pick what to control, tap Learn, then move a knob or press a key on any connected controller (USB, Bluetooth, or the EP itself).'),
      (() => { const t = h('select', {}, ...targets().map(([k, v]) => h('option', {value: k}, v)));
        return h('div', {class: 'row'}, t, h('button', {class: 'nf' + (learning ? ' on' : ''), onclick: () => { learning = learning ? null : {target: t.value}; draw(); if (learning) App.toast('Move a knob or press a key…', 2500) }}, learning ? 'Waiting…' : 'Learn')) })(),
      ...D.learn.map((b, i) => h('div', {class: 'row'}, h('span', {class: 'lbl'}, (b.type === 'cc' ? 'CC ' : 'Note ') + b.num + ' · ch ' + (b.ch + 1) + ' → ' + label(b.target)),
        h('button', {class: 'nf', onclick: () => { D.learn.splice(i, 1); save(); draw() }}, '✕'))));
  }
  draw();

  /* ---------- Bluetooth controllers + bridge mode (the "hangs off the EP like a WIDI" bit) ---------- */
  const N = App.native;
  const cbox = h('div', {id: 'ctlBox'});
  ($('t-link') || $('t-more')).append(h('h3', {}, 'Bluetooth MIDI & controllers'), cbox);
  let found = [], scanning = false, note = '';
  window.__bt = (ev, x) => {
    if (ev === 'found') found = x;
    else if (ev === 'done') scanning = false;
    else if (ev === 'conn') { note = 'Connected to ' + x + '.'; App.toast(note) }
    else if (ev === 'err') note = 'Couldn\'t connect to ' + x + '. Wake it up and try again.';
    else if (ev === 'perm') { if (x) { const r = N.btScan(true); scanning = r === 'scanning'; note = scanning ? 'Scanning for 15 s… put the controller in pairing mode.' : r } else note = 'Bluetooth permission was not allowed.' }
    else if (ev === 'fail') { scanning = false; note = 'Scan failed (code ' + x + ').' }
    cdraw();
  };
  App.on('ports', () => cdraw());
  function bridge(on) {
    if (!N?.bridge) return App.toast('Bridge mode works in the R1 app');
    N.bridge(on, 'USB ↔ Bluetooth MIDI for the K.O. II');
    if (on) { const r = N.bleStart?.(); if (r && r !== 'on' && r !== 'starting' && r !== 'asking') App.toast(r, 3000) }
    setTimeout(cdraw, 400);
  }
  function cdraw() {
    const on = !!N?.bridgeOn?.();
    const bt = App.devices.filter(d => String(d.id).startsWith('bt:'));
    const ck = (txt, v, f) => { const c = h('input', {type: 'checkbox'}); c.checked = v; c.onchange = () => f(c.checked); return h('label', {class: 'chk'}, c, txt) };
    cbox.replaceChildren(
      h('p', {class: 'lbl'}, 'Connect Bluetooth MIDI gear here: keyboards and knob boxes play the EP, and synths or drum machines get played by the EP. MIDI goes both ways.'),
      h('div', {class: 'row'}, h('button', {class: 'nf' + (scanning ? ' on' : ''), onclick: () => {
        if (!N?.btScan) return App.toast('Bluetooth controllers work in the R1 app');
        if (scanning) { N.btScan(false); scanning = false; return cdraw() }
        const r = N.btScan(true); scanning = r === 'scanning'; note = r === 'asking' ? 'Allow Nearby devices, then scan again.' : r === 'scanning' ? 'Scanning for 15 s… put the controller in pairing mode.' : r; cdraw() }}, scanning ? 'Stop scan' : 'Scan for controllers')),
      note ? h('p', {class: 'lbl'}, note) : '',
      ...found.filter(f => !bt.some(d => d.id === 'bt:' + f.addr)).map(f => h('div', {class: 'row'}, h('span', {class: 'lbl'}, f.name), h('button', {class: 'nf', onclick: () => { note = N.btConnect(f.addr) === 'connecting' ? 'Connecting to ' + f.name + '…' : 'Couldn\'t start connecting'; cdraw() }}, 'Connect'))),
      ...bt.map(d => h('div', {class: 'row'}, h('span', {class: 'lbl'}, '● ' + d.name), h('button', {class: 'nf', onclick: () => N.btDisconnect(d.id)}, 'Disconnect'))),
      ck(' Controllers play the EP (MIDI thru)', D.thru, v => { D.thru = v; save() }),
      ck(' The EP plays connected Bluetooth devices (notes, CC, clock, start/stop)', D.epToBt, v => { D.epToBt = v; save(); N?.epToBt?.(v) }),
      h('div', {class: 'row'}, h('button', {class: 'nf' + (on ? ' on' : ''), onclick: () => bridge(!on)}, on ? 'Bridge mode: ON' : 'Bridge mode: off')),
      h('p', {class: 'lbl'}, 'Bridge mode turns the R1 into a WIDI-style dongle: it advertises Bluetooth MIDI for the iPad, keeps passing MIDI both ways with the screen off, and keeps the clock and generators running. Uses more battery.'),
      ck(' Start bridge mode when Eepy Pal opens', D.bridgeAuto, v => { D.bridgeAuto = v; save() }));
  }
  cdraw(); N?.epToBt?.(D.epToBt);
  if (D.bridgeAuto) setTimeout(() => bridge(true), 1500);
  App.Mod = {val, D};
})();
