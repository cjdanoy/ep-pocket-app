/* More: tempo and clock, MIDI channels, the iPad Bluetooth MIDI bridge, screen, about. */
(() => {
  const {$, h, store, clamp, on, emit, Clock} = App;
  const N = App.native;
  const B = Object.assign({route: 'direct'}, store.get('ble', {}));
  const chOpts = () => Array.from({length: 16}, (_, i) => h('option', {value: i}, 'Channel ' + (i + 1)));
  const root = $('t-more');

  const bpm = h('input', {type: 'number', min: 40, max: 300, step: 0.5, value: Clock.bpm, inputmode: 'decimal', 'aria-label': 'Tempo'});
  const src = h('div', {class: 'seg'}, h('button', {'data-s': 'int'}, 'R1 sets the tempo'), h('button', {'data-s': 'ext'}, 'Follow the EP'), h('button', {'data-s': 'link'}, 'Ableton Link'));
  const lkOff = h('input', {type: 'range', min: -100, max: 100, step: 1, value: Clock.link.offset, 'aria-label': 'Link offset'});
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
    h('div', {id: 'lkBox', hidden: true},
      h('div', {class: 'row'}, h('button', {onclick: () => App.everyone(true)}, '▶ Start everyone'), h('button', {onclick: () => App.everyone(false)}, '■ Stop everyone')),
      h('label', {}, h('span', {id: 'lkOffT'}), lkOff),
      h('details', {}, h('summary', {}, 'Syncing the iPad and the EP'),
        h('ol', {}, h('li', {}, 'Put the R1 and the iPad on the same Wi-Fi.'),
          h('li', {}, 'On the iPad, turn on Ableton Link in your app (AUM, Koala, Loopy Pro, Drambo, Live and so on) and turn on its Start/Stop sync if it has one.'),
          h('li', {}, 'Set the EP to receive clock (SHIFT + ERASE, code 101). Eepy Pal sends it the Link tempo as MIDI clock over USB.'),
          h('li', {}, 'Press play on the iPad, or Start everyone here: the EP starts on the next bar, locked to the iPad.'),
          h('li', {}, 'If the EP sounds late or early compared with the iPad, slide the offset until they line up.')))),
    h('div', {class: 'row'}, h('button', {onclick: () => { if (!Clock.epStart()) App.toast('The EP follows ' + (Clock.src === 'link' ? 'Link' : 'its own clock') + ' right now: use that to start it'); else App.toast('▶ EP started at ' + Math.round(Clock.bpm) + ' BPM (EP clock set to receive, code 101)', 2000) }}, 'Start EP'), h('button', {onclick: () => Clock.epStop()}, 'Stop EP'), h('button', {onclick: () => { App.panic(); App.toast('Stuck notes cleared') }}, 'Stop stuck notes')),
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
    h('label', {}, 'Scroll wheel (everywhere)', selStore('wheelNav', [[true, 'Switches screens'], ['volume', 'R1 volume'], [false, 'Controls this screen'], ['mod', 'Mod wheel (mod matrix)']], 'volume')),
    h('label', {}, 'Hold the side button (or a finger on the bottom bar) + wheel', selStore('holdWheel', [['scenes', 'Scenes'], ['volume', 'R1 volume'], ['screens', 'Switch screens']], 'scenes')),
    h('label', {}, 'Tap the side button', selStore('sideTap', [['back', 'Back'], ['play', 'Play / pause']], 'back')),
    h('div', {id: 'museBox'}),
    h('h3', {}, 'Sound out'), h('div', {id: 'routeBox'}),
    h('h3', {}, 'EP as master'), h('div', {id: 'epMasterBox'}),
    h('h3', {}, 'Home screen'),
    h('p', {class: 'lbl', id: 'homeSt'}, ''),
    h('div', {class: 'seg', id: 'homeSeg'},
      h('button', {'data-h': 'eepy', onclick: () => setHome('eepy')}, '🐰 Eepy Pal'),
      h('button', {'data-h': 'muse', onclick: () => setHome('muse')}, '🏠 R1-Muse')),
    h('div', {class: 'row'}, h('button', {onclick: () => { if (!N?.openApp?.('dev.cameronpak.muser1')) App.toast('R1-Muse isn\'t installed') }}, 'Open R1-Muse once')),
    h('p', {class: 'lbl'}, 'R1-Muse as home hands the R1 back to Muse (its screen sleep and launcher). To get back here: pull down the quick settings and tap the Eepy Pal tile (add it with the ✎ pencil the first time), or Settings > Apps > Eepy Pal > Open, then pick 🐰 Eepy Pal here.'),
    h('h3', {}, 'Screen sleep'),
    h('label', {}, 'Keep the screen on', (() => { const k = h('select', {}, h('option', {value: 'play'}, 'Only while the clock runs (sleeps otherwise)'), h('option', {value: 'always'}, 'Always'), h('option', {value: 'never'}, 'Never (normal Android timeout)'));
      k.value = N?.keepAwakeMode?.() || 'play'; k.onchange = () => N?.keepAwake?.(k.value); return k })()),
    h('div', {class: 'row'}, h('button', {onclick: () => App.nap()}, '😴 Nap now (black screen, tap to wake)')),
    (() => { const c = h('input', {type: 'checkbox'}); c.checked = App.store.get('actTint') !== false; c.onchange = () => { App.store.set('actTint', c.checked); App.pulse('midi', 'more', 1) }; return h('label', {class: 'chk'}, c, ' Light up the bottom tabs when MIDI (orange) or audio (green) goes out through them') })(),
    h('h3', {}, 'Screen'),
    h('div', {class: 'row'}, h('button', {onclick: () => App.rotate()}, '↻ Rotate 90°')),
    h('label', {}, 'Keyboard style', (() => { const k = h('select', {}, h('option', {value: 'tiles'}, 'Tiles (colour per note)'), h('option', {value: 'ring'}, 'Ring (circle of fifths)'), h('option', {value: 'piano'}, 'Piano')); k.value = App.Chord.settings.keys || 'tiles'; k.onchange = () => App.Chord.setKeys(k.value); return k })()),
    h('label', {}, 'How to rotate', (() => { const sl = h('select', {}, h('option', {value: 'system'}, 'Android rotates the screen'), h('option', {value: 'app'}, 'Rotate inside the app (always works)')); sl.value = App.rotSoft ? 'app' : 'system'; sl.onchange = () => App.setRotMode(sl.value); return sl })()),
    h('h3', {}, 'About'),
    h('p', {class: 'lbl'}, 'Eepy Pal ' + App.VERSION + '. KO II file transfer builds on the open-source ep-series-sysex protocol notes by Kevin Morrill (MIT license). The SP-1 pack format follows dombeef\'s te-sp-1-stem-packer-player (Apache-2.0). The Link build includes Ableton Link (GPLv2+). Not made by or affiliated with teenage engineering, rabbit or Ableton.')
  );



  function selStore(key, opts, def) {
    const sl = h('select', {}, ...opts.map(([v, t]) => h('option', {value: String(v)}, t)));
    sl.value = String(store.get(key, def));
    sl.onchange = () => { const v = sl.value === 'true' ? true : sl.value === 'false' ? false : sl.value; store.set(key, v); if (key === 'wheelNav') App.syncWheel() };
    on('wheelmode', v => { if (key === 'wheelNav') sl.value = String(v) });
    return sl;
  }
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
    $('lkBox').hidden = Clock.src !== 'link';
    $('lkOffT').textContent = 'EP timing offset: ' + (Clock.link.offset > 0 ? '+' : '') + Clock.link.offset + ' ms' + (Clock.link.offset < 0 ? ' (earlier)' : Clock.link.offset > 0 ? ' (later)' : '');
    $('clkTip').textContent = Clock.src === 'link'
      ? (Clock.link.peers > 0 ? 'Linked with ' + Clock.link.peers + ' other app' + (Clock.link.peers > 1 ? 's' : '') + ' at ' + Clock.bpm + ' BPM.' : 'Looking for Link apps on this Wi-Fi…') + (Clock.sendOut ? ' The EP follows as MIDI clock.' : ' Turn on "Send clock to the EP" so the EP follows.')
        + (Clock.link.peers > 0 ? (Clock.link.playing ? ' ▶ Link is playing.' : ' ■ Link is stopped. If pressing play on the iPhone doesn\'t change this, turn on Start/Stop sync in that app\'s Link settings, or press ▶ here (top right) to start everyone.') : '')
      : Clock.src === 'ext'
      ? 'Set the EP to send clock (SHIFT + ERASE, code 102). Press play on the EP and the sequencer and arp follow it.'
      : Clock.sendOut ? 'Set the EP to receive clock (SHIFT + ERASE, code 101). The sequencer\'s play button then starts the EP too.' : 'The sequencer and arp run at this tempo.';
  }
  src.onclick = e => {
    const b = e.target.closest('button'); if (!b || b.dataset.s === Clock.src) return;
    if (Clock.src === 'link') Clock.linkOff(); else if (Clock.src === 'ext') Clock.run = false; else if (Clock.run) Clock.halt();
    if (b.dataset.s === 'link') {
      Clock.src = 'link';
      if (!Clock.linkOn()) { Clock.src = 'int'; App.toast('Link isn\'t available in this build'); }
      else if (!Clock.sendOut) { Clock.sendOut = true; sendOut.checked = true; store.set('clockOut', true) }
    } else Clock.src = b.dataset.s;
    store.set('clockSrc', Clock.src); emit('clocksrc'); drawClock();
    if (Clock.src === 'int' && Clock.users.size && !Clock.run) Clock.start();
  };
  lkOff.oninput = () => { Clock.link.offset = +lkOff.value; store.set('linkOffset', Clock.link.offset); drawClock() };
  on('linkpeers', () => { if (App.tab === 'more') drawClock() });
  on('clocksrc', () => drawClock()); on('linkplay', () => drawClock());                          // e.g. "The K.O. II is the master" switched the clock
  on('bpm', () => { if (App.tab === 'more' && Clock.src === 'link') { bpm.value = Clock.bpm; drawClock() } });
  sendOut.onchange = () => { Clock.sendOut = sendOut.checked; store.set('clockOut', Clock.sendOut); Clock.keep(); drawClock() };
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
    if (((m[0] & 0xE0) === 0x80 || (m[0] & 0xF0) === 0xB0) && m.length >= 3) App.emit('in', [m[0], m[1], m[2]], 'ble');
    if (B.route === 'chords' && (m[0] & 0xE0) === 0x80 && m.length >= 3) App.Chord.external(m[1], m[2], (m[0] & 0xF0) === 0x90 && m[2] > 0);
  };

  function drawMuse() {
    const b = $('museBox'); if (!b) return;
    const st = N?.museSideState?.() || 'nonative';
    b.replaceChildren(
      st === 'noperm' ? h('div', {}, h('p', {class: 'lbl bad'}, 'Side button: R1-Muse keeps it, so holding it leaves Eepy Pal. To hand it to Eepy Pal while Eepy Pal is open, run this once on your Mac (R1 plugged in):'),
          h('pre', {class: 'lbl', style: 'white-space:pre-wrap;user-select:all'}, 'cd ~/Downloads/platform-tools && ./adb shell pm grant com.danoy.eppocket android.permission.WRITE_SECURE_SETTINGS'))
      : st === 'taken' ? h('p', {class: 'lbl'}, '✓ Side button is Eepy Pal\'s while it\'s open: hold + wheel works, a tap goes back. Muse gets it back the moment you leave.')
      : st === 'absent' ? h('p', {class: 'lbl'}, 'Side button: Muse\'s side-button service isn\'t on, so Eepy Pal already gets the button.')
      : st === 'off' ? h('p', {class: 'lbl'}, 'Side button: left with Muse (takeover is off).') : '',
      st === 'taken' || st === 'off' || st === 'absent' ? h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = st !== 'off'; c.onchange = () => { N.museTakeover(c.checked); setTimeout(drawMuse, 300) }; return c })(), ' Take the side button from Muse while Eepy Pal is open') : '',
      h('p', {class: 'lbl'}, 'Without the side button, keep a finger on the bottom bar and turn the wheel instead.'));
  }
  /* where Eepy Pal's sound is going, and the R1-speaker copy */
  function drawRoute() {
    const b = $('routeBox'); if (!b) return;
    const r = N?.audioRoute?.() || 'speaker', copy = !!N?.speakerCopyOn?.();
    b.replaceChildren(
      h('p', {class: 'lbl'}, r === 'missed' ? 'The K.O. II is plugged in, but Android is keeping the sound on the R1. Eepy Pal sends it to the EP directly (it needs the one-time capture permission).' : r === 'usb' ? 'Right now Eepy Pal\'s sound goes into the K.O. II over USB (that\'s what it samples), so the R1 speaker is quiet.'
        : r === 'bluetooth' ? 'Right now Eepy Pal\'s sound goes to Bluetooth.' : r === 'headphones' ? 'Right now Eepy Pal\'s sound goes to headphones.' : 'Right now Eepy Pal\'s sound comes out of the R1 speaker.'),
      h('p', {class: 'lbl', id: 'routeInfo'}),
      h('button', {onclick: () => report()}, '🔎 Audio report (where sound goes)'),
      h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = store.get('epKeepIn', true); c.onchange = () => { store.set('epKeepIn', c.checked); N?.epKeepIn?.(c.checked) }; return c })(), ' Keep the K.O. II\'s USB input open while it\'s plugged in (some USB gear needs this to accept audio)'),
      h('label', {class: 'chk'}, (() => { const c = h('input', {type: 'checkbox'}); c.checked = copy || store.get('spkCopyWanted', false); c.onchange = () => App.Route.speaker(c.checked); return c })(), ' Also play it on the R1 speaker'),
      h('p', {class: 'lbl'}, 'To sample it on the EP: pick the USB input when you sample (usb mono or usb stereo). The copy on the R1 speaker needs the one-time capture permission (the same one Clip grab uses).'));
  }
  async function report() {
    if (!N?.audioReport) return App.toast('Works in the R1 app');
    App.toast('Checking where sound goes and playing a short test tone into the EP… (4 s)', 3500);
    await new Promise(r => setTimeout(r, 50));
    const txt = 'Eepy Pal v' + App.VERSION + '\n' + N.audioReport();
    App.sheet(b => b.append(h('h3', {}, 'Audio report'), h('p', {class: 'lbl'}, 'Copy this and paste it to Claude.'),
      h('textarea', {style: 'width:100%;height:300px;font:10px ui-monospace,monospace', readonly: true}, txt),
      h('div', {class: 'row'}, h('button', {onclick: async () => { try { await navigator.clipboard.writeText(txt); App.toast('Copied') } catch { const ta = document.querySelector('#sheet textarea'); ta.select(); document.execCommand('copy'); App.toast('Copied') } }}, 'Copy'), h('button', {onclick: () => App.closeSheet()}, 'Done'))));
  }
  App.audioReport = report;
  App.Route = {
    speaker(on) { store.set('spkCopyWanted', on); const r = N?.speakerCopy?.(on); if (r === 'asking') App.toast('Allow capture once, and the R1 speaker copy starts', 2500); else if (r && r !== 'ok' && r !== 'off') App.toast(r, 2500); setTimeout(drawRoute, 500) },
    draw: drawRoute
  };
  window.__route = (r, info) => {
    if (r === 'info') { const el = $('routeInfo'); if (el) el.textContent = info; return }
    if (r === 'askusb') App.toast('The K.O. II is plugged in but Android kept the sound on the R1. Tap Start on the next popup and Eepy Pal sends it to the EP itself.', 5000);
    else if (r === 'usbfixed') App.toast('🔌 Sound now goes straight to the K.O. II', 2500);
    else if (r !== 'ok') App.toast('Sound out: ' + r, 2500);
    drawRoute();
  };
  function drawHome() {
    const hs = $('homeSt'); if (!hs) return;
    let i = {}; try { i = JSON.parse(N?.homeInfo?.() || '{}') } catch (e) {}
    const mine = i.current && /eppocket|eepypal/.test(i.current), want = i.eepy === false ? 'muse' : 'eepy';
    hs.textContent = mine ? 'Eepy Pal is the home screen.' : i.current === 'dev.cameronpak.muser1' ? 'R1-Muse is the home screen.' : i.current === 'ask' ? 'Android will ask which home to use next time you go home.' : 'Another app is the home screen.';
    document.querySelectorAll('#homeSeg button').forEach(b => b.classList.toggle('on', b.dataset.h === want));
  }
  function setHome(w) {
    if (!N?.homeSet) { App.toast('Needs the Android app'); return }
    if (w === 'muse') {
      let i = {}; try { i = JSON.parse(N.homeInfo() || '{}') } catch (e) {}
      if (!i.muse) { App.toast('R1-Muse isn\'t installed'); return }
      App.sheet(b => b.append(h('h3', {}, 'Make R1-Muse the home screen?'),
        h('p', {class: 'lbl'}, 'Eepy Pal stops being a home app and Muse opens. Come back with the Eepy Pal quick settings tile or Settings > Apps > Eepy Pal.'),
        h('div', {class: 'row'}, h('button', {class: 'on', onclick: () => { App.closeSheet(); N.homeSet('muse'); setTimeout(drawHome, 600) }}, 'Switch to Muse'), h('button', {onclick: () => App.closeSheet()}, 'Cancel'))));
      return;
    }
    N.homeSet('eepy'); App.toast('Eepy Pal is a home app again. If Android asks, pick Eepy Pal → Always.'); setTimeout(drawHome, 600);
  }
  App.shows.more = () => { drawMuse(); drawRoute(); App.EPMaster?.draw(); padCh.value = App.Pads.settings.ch; chordCh.value = App.Chord.settings.ch; bpm.value = Clock.bpm; drawClock(); drawHome() };
  App.wheels.more = d => { if (Clock.src !== 'ext') setBpm(Clock.bpm + d) };
  drawClock();
})();
