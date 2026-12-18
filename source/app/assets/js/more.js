/* More: tempo and clock, MIDI channels, the iPad Bluetooth MIDI bridge, screen, about. */
(() => {
  const {$, h, store, clamp, on, emit, Clock} = App;
  const N = App.native;
  const B = Object.assign({route: 'direct'}, store.get('ble', {}));
  const chOpts = () => Array.from({length: 16}, (_, i) => h('option', {value: i}, 'Channel ' + (i + 1)));
  const root = $('t-more');

  const bpm = h('input', {type: 'number', min: 40, max: 300, step: 0.5, value: Clock.bpm, inputmode: 'decimal', 'aria-label': 'Tempo'});
  const src = h('div', {class: 'seg'}, h('button', {'data-s': 'int'}, 'R1 sets the tempo'), h('button', {'data-s': 'ext'}, 'Follow the EP'));
  const sendOut = h('input', {type: 'checkbox', checked: Clock.sendOut});
  const padCh = h('select', {}, chOpts()), chordCh = h('select', {}, chOpts());
  const bleBtn = h('button', {}, 'Turn on Bluetooth MIDI'), bleSt = h('div', {class: 'msg'}, ''), bleAct = h('span', {class: 'dim'}, '');
  const route = h('select', {}, h('option', {value: 'direct'}, 'Straight to the EP'), h('option', {value: 'chords'}, 'Through the chord engine (WASDaug)'));
  route.value = B.route;

  root.append(
    h('h3', {}, 'Tempo and clock'),
    src,
    h('div', {class: 'row'}, h('button', {class: 'nf', onclick: () => setBpm(Clock.bpm - 1)}, '−'), bpm, h('button', {class: 'nf', onclick: () => setBpm(Clock.bpm + 1)}, '+'), h('button', {id: 'tap', class: 'nf'}, 'Tap')),
    h('label', {class: 'row'}, h('span', {}, 'Send clock to the EP so it follows the R1'), h('span', {class: 'nf'}, sendOut)),
    h('p', {class: 'lbl', id: 'clkTip'}),
    h('div', {class: 'row'}, h('button', {onclick: () => App.send([0xFA])}, 'Start EP'), h('button', {onclick: () => App.send([0xFC])}, 'Stop EP'), h('button', {onclick: () => { App.panic(); App.toast('Stuck notes cleared') }}, 'Stop stuck notes')),
    h('h3', {}, 'MIDI channels'),
    h('div', {class: 'row'}, h('label', {}, 'Pads and sequencer', padCh), h('label', {}, 'Chords', chordCh)),
    h('h3', {}, 'iPad → R1 → EP (Bluetooth MIDI)'),
    h('div', {class: 'row'}, bleBtn),
    bleSt,
    h('label', {}, 'What the iPad\'s notes do', route),
    h('div', {class: 'lbl'}, 'Activity: ', bleAct),
    h('details', {}, h('summary', {}, 'Connecting the iPad'),
      h('ol', {}, h('li', {}, 'Turn Bluetooth MIDI on here. The R1 shows up under its Bluetooth name.'),
        h('li', {}, 'On the iPad, open an app\'s Bluetooth MIDI screen, for example GarageBand → Settings → Advanced → Bluetooth MIDI Devices, AUM\'s Bluetooth MIDI button, or the free midimittr app.'),
        h('li', {}, 'Tap the R1 to connect. Anything the iPad sends now plays the EP, and the EP\'s notes and clock go back to the iPad.'),
        h('li', {}, 'Not every phone chip can act as a Bluetooth MIDI device. If the R1\'s can\'t, this will say so.'))),
    h('h3', {}, 'R1 buttons'),
    h('div', {class: 'row'}, h('button', {id: 'klog'}, 'Show button codes'), h('button', {id: 'rkey'}, 'Learn a record button')),
    h('div', {class: 'lbl', id: 'rkeyT'}),
    h('pre', {id: 'klogT', class: 'lbl', hidden: true, style: 'white-space:pre-wrap;max-height:30vh;overflow:auto;margin:4px 0'}),
    h('h3', {}, 'Screen'),
    h('div', {class: 'row'}, h('button', {onclick: () => N?.rotate ? N.rotate() : App.toast('Rotation works in the R1 app')}, 'Rotate 90°')),
    h('h3', {}, 'About'),
    h('p', {class: 'lbl'}, 'Rabbit Punch ' + App.VERSION + '. KO II file transfer builds on the open-source ep-series-sysex protocol notes by Kevin Morrill (MIT license). The SP-1 pack format follows dombeef\'s te-sp-1-stem-packer-player (Apache-2.0). The Link build includes Ableton Link (GPLv2+). Not made by or affiliated with teenage engineering, rabbit or Ableton.')
  );

  let klog = false; const klines = [];
  const drawKey = () => { const k = N?.recKey?.() || ''; $('rkeyT').textContent = k ? 'Record button: ' + k.replace('KEYCODE_', '') + ' ' : 'The scroll wheel records when clip grab is armed.'; if (k) $('rkeyT').append(h('button', {class: 'nf', onclick: () => { N.clearRecKey(); drawKey() }}, 'Clear')) };
  $('klog').onclick = () => {
    if (!N?.keyLog) return App.toast('Works in the R1 app');
    klog = !klog; N.keyLog(klog); $('klogT').hidden = !klog; $('klog').textContent = klog ? 'Stop showing codes' : 'Show button codes';
    if (klog) $('klogT').textContent = 'Press buttons and turn the wheel…';
  };
  window.__key = (t, kind, src) => { if (!klog) return; klines.unshift(t + '  [' + src + ']'); klines.length = Math.min(klines.length, 30); $('klogT').textContent = klines.join('\n') };
  $('rkey').onclick = () => { if (!N?.learnRecKey) return App.toast('Works in the R1 app'); N.learnRecKey(); $('rkeyT').textContent = 'Press the button you want to start and stop clips…' };
  window.__recKey = k => { App.toast('Record button: ' + k.replace('KEYCODE_', '')); drawKey() };
  drawKey();

  function setBpm(v) { Clock.setBpm(v); bpm.value = Clock.bpm }
  bpm.onchange = () => setBpm(+bpm.value || 120);
  let taps = [];
  $('tap').onclick = () => {
    const t = performance.now(); taps = taps.filter(x => t - x < 2500); taps.push(t);
    if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBpm(60000 / d) }
  };
  function drawClock() {
    for (const b of src.children) b.setAttribute('aria-pressed', b.dataset.s === Clock.src);
    bpm.disabled = Clock.src === 'ext'; sendOut.disabled = Clock.src === 'ext';
    $('clkTip').textContent = Clock.src === 'ext'
      ? 'Set the EP to send clock (SHIFT + ERASE, code 102). Press play on the EP and the sequencer and arp follow it.'
      : Clock.sendOut ? 'Set the EP to receive clock (SHIFT + ERASE, code 101). The sequencer\'s play button then starts the EP too.' : 'The sequencer and arp run at this tempo.';
  }
  src.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (Clock.run) Clock.halt(); Clock.src = b.dataset.s; store.set('clockSrc', Clock.src); emit('clocksrc'); drawClock() };
  sendOut.onchange = () => { Clock.sendOut = sendOut.checked; store.set('clockOut', Clock.sendOut); drawClock() };
  on('bpm', b => { if (document.activeElement !== bpm) bpm.value = b });

  padCh.onchange = () => { App.Pads.settings.ch = +padCh.value; store.set('pads', App.Pads.settings) };
  chordCh.onchange = () => { App.Chord.settings.ch = +chordCh.value; store.set('chords', App.Chord.settings) };

  /* ---------- Bluetooth MIDI bridge ---------- */
  let bleOn = false;
  const routeNow = () => N?.bleRoute?.(App.out ? App.out.id : '', B.route === 'chords');
  function bleState(s, d) {
    bleOn = s === 'waiting' || s === 'connected';
    bleBtn.textContent = bleOn ? 'Turn off Bluetooth MIDI' : 'Turn on Bluetooth MIDI';
    bleBtn.classList.toggle('on', s === 'connected');
    bleSt.classList.toggle('bad', s === 'error');
    bleSt.textContent = s === 'waiting' ? 'Waiting for the iPad. Look for "' + d + '" in its Bluetooth MIDI list.'
      : s === 'connected' ? 'Connected to ' + d + '.' : s === 'error' ? d : s === 'asking' ? 'Allow Nearby devices when Android asks.' : '';
  }
  window.__ble = bleState;
  bleBtn.onclick = () => {
    if (!N?.bleStart) return bleState('error', 'Bluetooth MIDI works in the R1 app.');
    if (bleOn) { N.bleStop(); return }
    routeNow();
    const r = N.bleStart();
    if (r === 'asking') bleState('asking', '');
    else if (r !== 'starting' && r !== 'on') bleState('error', r);
  };
  route.onchange = () => { B.route = route.value; store.set('ble', B); routeNow() };
  on('ports', routeNow);
  let actT = 0;
  window.__bleIn = hx => {
    const m = App.unhex(hx);
    bleAct.textContent = Array.from(m, b => b.toString(16).padStart(2, '0')).join(' ');
    clearTimeout(actT); actT = setTimeout(() => { bleAct.textContent = '' }, 800);
    if (B.route === 'chords' && (m[0] & 0xE0) === 0x80 && m.length >= 3) App.Chord.external(m[1], m[2], (m[0] & 0xF0) === 0x90 && m[2] > 0);
  };

  App.shows.more = () => { padCh.value = App.Pads.settings.ch; chordCh.value = App.Chord.settings.ch; bpm.value = Clock.bpm; drawClock() };
  App.wheels.more = d => { if (Clock.src === 'int') setBpm(Clock.bpm + d) };
  drawClock();
})();
