/* Eepy Pal core: MIDI in/out, clock, storage, screens. Every other file hangs off window.App. */
window.App = (() => {
  const VERSION = '2.35.1';
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem('epp.' + k); return v == null ? d : JSON.parse(v) } catch { return d } },
    set(k, v) { try { localStorage.setItem('epp.' + k, JSON.stringify(v)) } catch {} }
  };
  const subs = {};
  const on = (e, f) => (subs[e] = subs[e] || []).push(f);
  // Glitch can remap ticks (beat repeat, half-time) before the sequencers hear them.
  const emitTick = t => { const m = App.Glitch?.tickMap; if (m) { t = m(t); if (!t) return } emit('tick', t) };
  const onFirst = (e, f) => (subs[e] = subs[e] || []).unshift(f);   // runs before everyone else
  const emit = (e, x, y) => { for (const f of subs[e] || []) try { f(x, y) } catch (err) { console.error(e, err) } };
  const N = window.EPNative || null;
  const hex = a => Array.from(a, b => (b & 255).toString(16).padStart(2, '0')).join('');
  const unhex = s => { const a = new Uint8Array(s.length >> 1); for (let i = 0; i < a.length; i++) a[i] = parseInt(s.substr(i * 2, 2), 16); return a };

  /* ---------- toast + sheet + back ---------- */
  let tt;
  function toast(t, ms = 2200) { const e = $('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('show'), ms) }
  let sheetClose = null;
  function sheet(build, onClose) {
    const body = $('shBody'); body.replaceChildren();
    if (typeof build === 'string') body.innerHTML = build; else if (build instanceof Node) body.append(build); else build(body);
    $('sheet').hidden = false; sheetClose = onClose || null;
    return body;
  }
  function closeSheet() { if ($('sheet').hidden) return false; $('sheet').hidden = true; $('shBody').replaceChildren(); const f = sheetClose; sheetClose = null; f && f(); return true }
  const backs = [];
  /* one play/pause for everything: the sequencer (and the EP with it), or the DAW when it's open */
  function transport() {
    const daw = App.DAW, dawOpen = tab === 'link';
    if (App.Seq?.playing || daw?.playing) { if (App.Seq?.playing) App.Seq.play(); if (daw?.playing) daw.stop() }
    else if (dawOpen) daw.play(); else App.Seq?.play();
    setTimeout(drawPP, 60);
  }
  /* Start / Stop everyone: the R1 sequencer, the DAW, the EP, and Link peers, whatever the clock source */
  function everyone(on) {
    if (Clock.src === 'link') { Clock.play(on); if (!on) { App.Seq?.playing && App.Seq.play(); App.DAW?.playing && App.DAW.stop() } return }
    if (on) {
      if (Clock.src === 'ext') return toast('The EP sets the tempo: press play on the EP');
      if (!App.Seq?.playing) App.Seq?.play(); else Clock.epStart();
    } else {
      if (App.Seq?.playing) App.Seq.play(); if (App.DAW?.playing) App.DAW.stop();
      Clock.want('keep', false); if (Clock.src === 'int') Clock.epStop();
    }
    setTimeout(drawPP, 60);
  }
  function drawPP() { const b = $('rot'); if (!b) return; const on = !!(App.Seq?.playing || App.DAW?.playing); b.textContent = on ? '❚❚' : '▶'; b.classList.toggle('on', on); b.setAttribute('aria-label', on ? 'Pause' : 'Play') }
  window.__popOut = () => closeSheet();                                       // closes an open menu and nothing else (screen.js adds the dropdown list)
  window.__back = () => {
    if (closeSheet()) return;
    if (store.get('sideTap', 'back') === 'play') return transport();          // CONF: side button = play / pause
    while (backs.length) { const f = backs.pop(); if (f()) return }
    if (navKey(tab) !== 'play') return show('play');
    N?.minimize?.();
  };

  /* ---------- tabs ---------- */
  /* Eepy Pal 3: the same app built for big phone screens (its own install); the R1 build answers 'r1' */
  const BIG = (() => { try { return window.EPNative?.variant?.() === 'big' } catch { return false } })();
  if (BIG) document.documentElement.classList.add('big');
  const TABS = {chords: 'Chords', pads: 'Pads', seq: 'Seq', synth: 'Synth', sounds: 'Sounds', link: 'Link', ko: 'KO II', more: 'CONF'};
  const NAV = {play: 'Play', seq: 'Seq', synth: 'Synth', sounds: 'Sounds', link: 'Link', ko: 'KO II', more: 'CONF'};   // Chords + Pads share one Play tab
  const navKey = t => t === 'chords' || t === 'pads' ? 'play' : t;
  let tab = 'chords';
  const wheels = {}, shows = {};
  function show(t) {
    if (t === 'play') t = store.get('playView', 'chords');
    // Eepy Pal 3 (big screens): "Both" shows Chords and Pads together on the Play tab
    const both = t === 'both' && BIG; if (t === 'both') t = BIG ? 'chords' : 'chords';
    if (!TABS[t]) return;
    if (t === 'chords' || t === 'pads') { const v = both ? 'both' : t; store.set('playView', v); for (const b of document.querySelectorAll('.playsw button')) b.setAttribute('aria-pressed', b.dataset.p === v) }
    allOff('soft'); tab = t; store.set('tab', t);
    for (const k in TABS) $('t-' + k).hidden = k !== t && !(both && k === 'pads');
    document.body.classList.toggle('both', both);
    for (const b of $('nav').children) b.setAttribute('aria-pressed', b.dataset.t === navKey(t));
    shows[t]?.();
  }
  window.__wheel = d => {
    if (side.down && performance.now() - side.down > 8000) side.down = 0;     // a hold that never got its release
    if (side.down) { side.usedWheel = true; const hw = store.get('holdWheel', 'scenes'); lastWheel = hw; return hw === 'scenes' ? sceneWheel(d) : hw === 'screens' ? navTab(d) : volWheel(d) }           // side button held + wheel: change scenes (volume untouched)
    if (!$('sheet').hidden && wheels.sheet) return wheels.sheet(d);
    const wm = wheelMode();
    if (wm === 'mod' && $('sheet').hidden) return wheels.mod?.(d);
    if (wm === true && $('sheet').hidden) { lastWheel = 'screens'; return navTab(d) }
    lastWheel = wheels[tab] ? 'this screen' : 'nothing on this screen'; wheels[tab]?.(d);
  };
  let lastWheel = '';
  /** The wheel setting, tolerating the string forms an old build or a select may have stored. */
  function wheelMode() { const v = store.get('wheelNav', 'volume'); return v === 'true' || v == null ? true : v === 'false' ? false : v }
  // The wheel may also arrive as ordinary scroll events in the page (some Android builds): treat those the same.
  let wAcc = 0, wT = 0;
  addEventListener('wheel', e => {
    const wm = wheelMode(); if (wm === 'volume' && !side.down) return;
    if (e.target.closest?.('.stlist,.sh,#snDig,.eLanes')) return;
    e.preventDefault(); wAcc += e.deltaY; const t = performance.now();
    if (Math.abs(wAcc) >= 40 || t - wT > 250) { if (wAcc) __wheel(wAcc < 0 ? 1 : -1); wAcc = 0; wT = t }
  }, {passive: false});
  window.__wheelSeen = (what, src) => setTimeout(() => { const el = $('wheelSeen'); if (el) el.textContent = 'Last: ' + what + ' [' + src + '] → ' + (wheelMode() === 'volume' && /VOLUME/.test(what) && !side.down ? 'R1 volume' : lastWheel || '…') }, 80);
  /* Hold-and-slide dial: hold an element, then slide up/down without lifting to change a value. */
  function holdDial(el, cfg, holdMs = 380) {
    let t = 0, st = null;
    const ov = () => $('dial') || document.body.appendChild(h('div', {id: 'dial', hidden: true}));
    const paint = () => { const c = st.c, v = st.v, f = c.fmt || String;
      ov().replaceChildren(h('div', {class: 'dt'}, c.title), h('div', {class: 'dn'}, v + 1 <= c.max ? f(v + 1) : ''), h('div', {class: 'dv'}, f(v)), h('div', {class: 'dn'}, v - 1 >= c.min ? f(v - 1) : ''), h('div', {class: 'dh'}, 'slide up / down · let go to keep')) };
    el.addEventListener('pointerdown', e => {
      const tgt = cfg.match ? e.target.closest(cfg.match) : el; if (!tgt) return;
      const y0 = e.clientY, id = e.pointerId;
      clearTimeout(t);
      t = setTimeout(() => {
        const c = cfg.get(tgt); if (!c) return;
        // Size the steps so one sweep reaches the top (or bottom) of the range from wherever the finger is.
        const up = Math.max(1, c.max - c.value), dn = Math.max(1, c.value - c.min);
        st = {c, v: c.value, y0, id, last: c.value, su: clamp((y0 - 24) / up, 1.5, 22), sd: clamp((innerHeight - 24 - y0) / dn, 1.5, 22)}; ov().hidden = false; paint();
        try { navigator.vibrate?.(15) } catch {}
      }, holdMs);
      const mv = ev => {
        if (ev.pointerId !== id) return;
        if (!st) { if (Math.abs(ev.clientY - y0) > 10) clearTimeout(t); return }
        ev.preventDefault();
        const dy = y0 - ev.clientY, v = clamp(st.c.value + Math.round(dy > 0 ? dy / st.su : dy / st.sd), st.c.min, st.c.max);
        if (v !== st.v) { st.v = v; paint(); st.c.preview?.(v); try { navigator.vibrate?.(5) } catch {} }
      };
      const up = ev => {
        if (ev.pointerId !== id) return;
        clearTimeout(t); removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
        if (st) { ov().hidden = true; const s2 = st; st = null; ev.stopPropagation(); s2.c.set(s2.v); swallow = true; setTimeout(() => { swallow = false }, 50) }
      };
      addEventListener('pointermove', mv, {capture: true, passive: false}); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
    });
    el.addEventListener('click', e => { if (swallow) { e.stopPropagation(); e.preventDefault() } }, true);
  }
  let swallow = false;
  // R1 volume from inside the app (the wheel is busy switching screens): a small pill instead of Android's panel.
  let volT = 0;
  window.__volKey = d => volWheel(d);          // R1 volume keys: our own quiet volume, never the system panel
  function volWheel(d) {
    const r = N?.volume?.(d > 0 ? 1 : -1); if (!r) return;
    const [now, max] = r.split('/').map(Number), p = $('volPill') || document.body.appendChild(h('div', {id: 'volPill'}));
    p.replaceChildren(h('span', {}, 'VOL ' + now), h('b', {class: 'trk'}, h('i', {style: 'width:' + Math.round(now / max * 100) + '%'})));
    p.classList.add('show'); clearTimeout(volT); volT = setTimeout(() => p.classList.remove('show'), 900);
  }
  let scT = 0;
  function sceneWheel(d) { const now = performance.now(); if (now - scT < 150) return; scT = now; if (App.Scenes) App.Scenes.step(d > 0 ? 1 : -1); else toast('No scenes saved yet', 900) }
  const syncWheel = () => N?.wheelVolume?.(wheelMode() === 'volume');
  let navT = 0;
  function navTab(d) {
    const now = performance.now(); if (now - navT < 120) return; navT = now;
    const ks = Object.keys(NAV), i = ks.indexOf(navKey(tab));
    show(ks[(i + (d > 0 ? 1 : -1) + ks.length) % ks.length]);
    const b = $('nav').querySelector('[data-t="' + navKey(tab) + '"]');            // quiet cue: the tab blinks, no pop-up
    if (b) { b.classList.remove('blink'); void b.offsetWidth; b.classList.add('blink') }
  }
  /* ---------- the side button: press and hold each do whatever you pick in More ---------- */
  const SIDE = {play: 'Play / pause', seq: 'Start / stop the sequencer', link: 'Start / stop everyone (Link)', rec: 'Clip grab: record / stop', monrec: 'Monitor: record the K.O. II',
    next: 'Next screen', prev: 'Previous screen', wheelmode: 'Flip the wheel: screen control ↔ change screens', hold: 'Chord hold on / off', arp: 'Arp on / off',
    tap: 'Tap tempo', glitch: 'Glitch (while held)', resample: 'Resample: record the next bars', scenenext: 'Next scene', sceneprev: 'Previous scene', groove: 'Euclid: new random groove', mutate: 'Euclid: mutate every lane', panic: 'All notes off', none: 'Nothing'};
  const side = {down: 0, usedWheel: false, fired: false, longT: 0};
  // The R1's side button is BACK: holding it while turning the wheel changes scenes (a plain press still goes back).
  window.__side = ev => { if (ev === 'down') { side.down = performance.now(); side.usedWheel = false } else side.down = 0 };
  // On-screen stand-in for the side button: keep a finger on the bottom bar and turn the wheel to change scenes.
  // (With R1-Muse installed, Muse keeps the real side button, and holding it opens Muse.)
  { let navHeld = false, navT = 0;
    const nav = $('nav');
    nav.addEventListener('pointerdown', () => { navT = setTimeout(() => { navHeld = true; side.down = performance.now(); side.usedWheel = false }, 250) });
    const up = () => { clearTimeout(navT); if (navHeld) { navHeld = false; side.down = 0 } };
    nav.addEventListener('pointerup', up); nav.addEventListener('pointercancel', up); nav.addEventListener('pointerleave', up);
    nav.addEventListener('click', e => { if (side.usedWheel) { e.stopPropagation(); e.preventDefault(); side.usedWheel = false } }, true);
  }
  function doSide(a) {
    const say = t => toast(t, 900);
    switch (a) {
      case 'play': transport(); break;
      case 'seq': App.Seq?.play(); setTimeout(() => say(App.Seq?.playing ? '▶ Playing' : '■ Stopped'), 80); break;
      case 'link': { const on = !(Clock.run || App.Seq?.playing); everyone(on); say(on ? '▶ Start everyone' : '■ Stop everyone') } break;
      case 'rec': if (!N?.clipState) return say('Works in the R1 app'); { const st = N.clipState(); if (st === 'armed' || st === 'rec') N.clipToggle(); else N.clipArm(true) } break;
      case 'monrec': App.Clips?.monRec?.(); break;
      case 'next': navTab(1); break;
      case 'prev': navTab(-1); break;
      case 'wheelmode': { const order = ['volume', false, true], v = order[(order.indexOf(wheelMode()) + 1) % 3]; store.set('wheelNav', v); syncWheel(); say(v === 'volume' ? 'Wheel: R1 volume' : v ? 'Wheel: change screens' : 'Wheel: controls this screen'); emit('wheelmode', v) } break;
      case 'hold': $('cHold')?.click(); say('Hold ' + ($('cHold')?.classList.contains('on') ? 'on' : 'off')); break;
      case 'arp': $('cArp')?.click(); say('Arp ' + ($('cArp')?.classList.contains('on') ? 'on' : 'off')); break;
      case 'tap': $('tap')?.click(); say('Tap · ' + Clock.bpm + ' BPM'); break;
      case 'scenenext': App.Scenes?.step(1); break;
      case 'sceneprev': App.Scenes?.step(-1); break;
      case 'groove': App.Euclid?.generate(); break;
      case 'glitch': App.Glitch && App.Glitch.engage(!App.Glitch.active); break;
      case 'resample': App.Resample?.start(); break;
      case 'mutate': App.Euclid?.mutateAll?.(); say('Mutated'); break;
      case 'panic': panic(); say('All notes off'); break;
    }
  }
  addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range') return;
    const d = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (d) { e.preventDefault(); __wheel(d) }
  });

  /* ---------- MIDI ---------- */
  let access = null, out = null, webIn = [];
  const phoneHeld = new Set();                                              // notes a linked phone is holding: let go if it drops off
  const phoneOff = () => { for (const k of phoneHeld) send([0x80 | (k >> 7), k & 127, 0]); phoneHeld.clear() };
  const ports = () => access ? [...access.outputs.values()].filter(o => o.canSend !== false && !/wavetable|through/i.test(o.name) && o.state !== 'disconnected') : [];
  const isEP = n => /EP.?(133|40|1320)|K\.?O\.?.?II/i.test(n || '');
  function refresh() {
    const L = ports(), ep = L.find(o => isEP(o.name));
    if (!L.includes(out)) out = null;
    if (!out && ep) out = ep;
    if (!out && Clock.src === 'ext' && Clock.run) { Clock.run = false; emit('extstop') }      // the EP was unplugged mid-song
    const s = $('out');
    s.hidden = !L.length || (!!ep && out === ep);
    s.replaceChildren(new Option('Pick device', ''), ...L.map(o => new Option(o.name, o.id))); s.value = out ? out.id : '';
    $('conn').textContent = out ? '✓ ' + out.name : (L.length ? 'Pick your EP' : 'No EP found');
    $('conn').classList.toggle('ok', !!out);
    if (access && !N) for (const i of access.inputs.values()) i.onmidimessage = webMsg;
    emit('ports', out);
  }
  function webMsg(e) {
    const d = e.data;
    if (d[0] === 0xF0) return emit('sysex', d);
    if (d[0] >= 0xF8) return rt(d[0], e.timeStamp);
    if (d[0] === 0xF2) return __midiSPP(d[1] | d[2] << 7);
    if ((d[0] & 0xE0) === 0x80 || (d[0] & 0xF0) === 0xB0) emit('in', [d[0], d[1], d[2] || 0], e.target?.id);
  }
  if (N) {
    const acc = {outputs: new Map(), inputs: new Map()};
    window.__midiPorts = list => {
      const old = acc.outputs;
      acc.outputs = new Map(list.map(d => [d.id, Object.assign(old.get(d.id) || {id: d.id, name: d.name, state: 'connected'}, {canSend: d.canSend !== false})]));
      acc.all = list;
      refresh();
    };
    window.__midiIn = (a, b, c, id) => emit('in', [a, b, c], id);
    // MIDI from Eepy Pal on a phone (R1 link): play it on the EP. The phone's clock ticks are dropped, the R1 owns the clock.
    window.__phoneMidi = hx => {
      const m = unhex(hx);
      for (let i = 0; i < m.length;) {
        const st = m[i];
        if (st < 0x80) { i++; continue }
        let n = st >= 0xF8 ? 1 : st === 0xF0 ? (m.indexOf(0xF7, i) + 1 || m.length) - i : (st & 0xE0) === 0xC0 || st === 0xF1 || st === 0xF3 ? 2 : st === 0xF6 ? 1 : 3;
        const msg = m.slice(i, i + n); i += n;
        if (st >= 0xF8) continue;                        // clock/start/stop: the R1 runs the transport
        send(msg);
        if (msg.length === 3) {
          const k = (msg[0] & 15) * 128 + msg[1];
          if ((msg[0] & 0xF0) === 0x90 && msg[2]) phoneHeld.add(k); else if ((msg[0] & 0xE0) === 0x80) phoneHeld.delete(k);
          emit('in', [msg[0], msg[1], msg[2]], 'phone');
        }
      }
    };
    const nat = N.nanoMs ? N.nanoMs() - performance.now() : 0;                 // Android's clock vs the page's
    window.__midiRT = (b, at) => rt(b, at && N.nanoMs ? at - nat : at);

    window.__midiSx = (id, h) => emit('sysex', unhex(h));
    access = acc;
  }
  async function connect() {
    if (N) { try { window.__midiPorts(JSON.parse(N.list())) } catch {} return }
    if (!navigator.requestMIDIAccess) { $('conn').textContent = 'Needs Chrome'; return }
    try {
      if (!access) { access = await navigator.requestMIDIAccess({sysex: true}); access.onstatechange = refresh }
      refresh();
    } catch { $('conn').textContent = 'MIDI blocked: allow it' }
  }
  /** Send raw bytes to the EP. delay (ms) schedules it ahead for steady timing. */
  // Phone side: while linked to an R1, everything Eepy Pal plays goes to the R1 over Wi-Fi (and on to its K.O. II).
  let r1link = false;
  const LINKOUT = {id: 'r1link', name: 'R1 (Wi-Fi)'};
  /* ---------- activity tint: each bottom tab glows while MIDI (orange) or audio (green) is leaving through something in it.
     The section is read from the call stack (the outermost app file that started it), so a SEQ step that plays the synth
     lights SEQ and SYNTH; phone / input MIDI coming through lights LINK. ---------- */
  const SRC = {chords: 'play', pads: 'play', glitch: 'play', seq: 'seq', steplib: 'seq', gen: 'seq', gendrums: 'seq', euclid: 'seq', resample: 'seq', scenes: 'seq', playhead: 'seq',
    synth: 'synth', sounds: 'sounds', library: 'sounds', chop: 'sounds', chopinst: 'sounds', clips: 'sounds', dig: 'sounds', radio: 'sounds', looper: 'sounds', share: 'sounds', tuner: 'sounds',
    beats: 'sounds', match: 'sounds', vault: 'sounds', kitforge: 'sounds', epproject: 'ko', link: 'link', daw: 'link', mod: 'link', ko: 'ko', po32: 'ko', more: 'more', voice: 'more'};
  const PASS = new Set(['core', 'remote', 'screen', 'nowplaying']);           // UI plumbing: look past these to whoever asked
  const actT = {}, actHold = {};
  let actPaint = 0;
  function srcTab(fallback) {
    const st = new Error().stack || '', re = /\/js\/([a-z0-9]+)\.js/g; let m, last = null;
    while ((m = re.exec(st))) if (!PASS.has(m[1]) && SRC[m[1]]) last = SRC[m[1]];   // outermost frame wins
    return last || fallback;
  }
  function pulse(kind, tab, ms = 450) {
    const t = tab || srcTab(kind === 'midi' ? 'link' : null); if (!t) return;
    const k = t + ':' + kind, until = performance.now() + ms;
    if ((actT[k] || 0) >= until - 120) return;                            // already lit: skip the repaint
    actT[k] = until; paintAct(); clearTimeout(actPaint); actPaint = setTimeout(paintAct, ms + 20);
  }
  /** Something that keeps sounding (radio, a clip, Link audio): lit until turned off. */
  function actOn(tab, kind, on) { actHold[tab + ':' + kind] = !!on; paintAct() }
  function paintAct() {
    const nav = $('nav'); if (!nav || store.get('actTint') === false) { nav && nav.querySelectorAll('.actm,.acta').forEach(b => b.classList.remove('actm', 'acta')); return }
    const now = performance.now(); let soon = Infinity;
    for (const b of nav.children) {
      const t = b.dataset.t, lit = kind => Object.keys(actHold).some(k => actHold[k] && k.startsWith(t + ':' + kind)) || (actT[t + ':' + kind] || 0) > now;
      b.classList.toggle('actm', lit('midi')); b.classList.toggle('acta', lit('audio'));
      for (const kind of ['midi', 'audio']) { const u = actT[t + ':' + kind] || 0; if (u > now) soon = Math.min(soon, u) }
    }
    if (soon < Infinity) { clearTimeout(actPaint); actPaint = setTimeout(paintAct, soon - now + 20) }
  }
  function send(bytes, delay = 0) {
    if (bytes[0] < 0xF0) pulse('midi');
    if (r1link && N?.r1Midi) { const hx = hex(bytes); if (delay > 0.5) setTimeout(() => N.r1Midi(hx), delay); else N.r1Midi(hx); if (!out || out === LINKOUT) return true }
    if (!out || out === LINKOUT) return false;
    try {
      if (N) N.sendAt(out.id, hex(bytes), delay > 0.5 ? delay : 0);
      else out.send(bytes, delay > 0.5 ? performance.now() + delay : undefined);
      return true;
    } catch { refresh(); return false }
  }
  const held = new Map();
  const lights = new Set();
  function light(n, onn) { emit('light', [n, onn]) }
  function noteOn(id, n, vel, ch, delay = 0) {
    if (n < 0 || n > 127) return;
    noteOff(id, delay); held.set(id, [n, ch, performance.now() + delay]);
    send([0x90 | ch, n, clamp(vel | 0, 1, 127)], delay); if (!delay) light(n, true);
  }
  function noteOff(id, delay = 0) {
    const h = held.get(id); if (!h) return; held.delete(id);
    delay = Math.max(delay, h[2] - performance.now() + 2);              // a strummed note-on still waiting must not land after its note-off
    send([0x80 | h[1], h[0], 0], delay); light(h[0], false);
  }
  /** soft = a screen change or losing focus: a chord kept with Hold (and its arp) carries on. */
  function allOff(soft) { const keep = soft === 'soft' && App.Chord?.latched; for (const id of [...held.keys()]) if (!(keep && /^c\d+$/.test(id))) noteOff(id); emit('alloff', soft === 'soft') }
  /* EP OS 2.6: a pad with its own MIDI channel only listens on that channel, and plays by pitch (60 = as sampled).
     epch.js learns those pads from the project; everything that plays an EP pad asks here where to send it. */
  const epCh = new Map();                                                   // 'g:o' -> {ch, n}
  const epRoute = (g, o) => epCh.get(g + ':' + o) || {n: 36 + g * 12 + o, ch: App.Pads.settings.ch};
  /** One-shot note with a scheduled release (for the sequencer and strums). */
  function hit(n, vel, ch, delay, lenMs) {
    if (n < 0 || n > 127) return;
    send([0x90 | ch, n, clamp(vel | 0, 1, 127)], delay);
    send([0x80 | ch, n, 0], delay + Math.max(10, lenMs));
    setTimeout(() => light(n, true), delay); setTimeout(() => light(n, false), delay + Math.max(60, lenMs));
  }
  const cc = (c, v, ch) => send([0xB0 | ch, c, clamp(v | 0, 0, 127)]);
  function panic() {
    held.clear(); emit('alloff');
    for (let c = 0; c < 16; c++) { send([0xB0 | c, 64, 0]); send([0xB0 | c, 123, 0]) }
  }

  /* ---------- clock (24 PPQN) ---------- */
  const Clock = {
    bpm: store.get('bpm', 120), src: store.get('clockSrc', 'int'), sendOut: store.get('clockOut', false),
    run: false, n: 0, fn: 0, next: 0, users: new Set(), timer: 0, extBpm: 0, lastExt: 0, extOff: store.get('extOff', 0), audAt: 0,
    setBpm(b) {
      this.bpm = clamp(Math.round(b * 10) / 10, 40, 300); store.set('bpm', this.bpm);
      if (this.src === 'link' && N?.linkTempo) { N.linkTempo(this.bpm); this.link.bpm = this.bpm }
      emit('bpm', this.bpm);
    },
    /* ---- Ableton Link: tempo, beat grid and start/stop come from the Link session ---- */
    link: {on: false, timer: 0, last: null, peers: -1, bpm: 0, offset: store.get('linkOffset', 0)},
    ext() { return this.src === 'ext' || this.src === 'link' },
    linkOn() {
      if (!N?.linkStart || !linkUse('clock', true)) return false;
      const L = this.link; L.on = true; L.last = null; this.run = false;
      if (!this.sendOut) { this.sendOut = true; store.set('clockOut', true) }            // following Link means passing it on to the EP
      clearInterval(L.timer); L.timer = setInterval(() => this.linkLoop(), 20); this.linkLoop();
      return true;
    },
    linkOff() {
      const L = this.link; clearInterval(L.timer);
      if (L.on && this.run) { this.run = false; if (this.sendOut) send([0xFC]); emit('extstop') }
      L.on = false; linkUse('clock', false);
    },
    linkLoop() {
      let v; try { v = JSON.parse(N.linkClock(4)) } catch { return }
      if (!v.length || !(v[0] > 0)) return;
      const [tempo, beat, playing, startBeat, peers] = v, L = this.link;
      if (peers !== L.peers) { L.peers = peers; emit('linkpeers', peers) }
      if (!!playing !== L.playing) { L.playing = !!playing; emit('linkplay', L.playing) }
      if (Math.abs(tempo - L.bpm) > 0.01) { L.bpm = tempo; this.bpm = Math.round(tempo * 10) / 10; emit('bpm', this.bpm) }
      const tickMs = 60000 / tempo / 24, nowT = beat * 24, off = L.offset, lead = -off / tickMs;
      if (L.last == null || L.last < nowT - 48) L.last = Math.ceil(nowT + lead) - 1;   // first run or the app was paused
      if (playing && !this.run) {
        let st = Math.ceil((startBeat - 0.05) / 4) * 96;                                // next bar at/after the start
        if (st < nowT - 2) st = Math.ceil(nowT / 96) * 96;
        while (st <= L.last) st += 96;
        this.run = true; this.n = st;
        if (this.sendOut) send([0xFA], Math.max(0, (st - nowT) * tickMs + off - 1));
        emit('extstart');
      } else if (!playing && this.run) {
        this.run = false; if (this.sendOut) send([0xFC]); emit('extstop');
      }
      for (let k = L.last + 1; (k - nowT) * tickMs + off < 110; k++) {
        const delay = Math.max(0, (k - nowT) * tickMs + off);
        if (this.sendOut) send([0xF8], delay);
        if (!this.run || k >= this.n) this.n = k;
        emitTick({n: k, delay, ms: tickMs}); emit('clk', {n: k, delay, ms: tickMs, run: this.run});
        L.last = k;
      }
    },
    play(on) { if (this.src === 'link' && N?.linkPlay) N.linkPlay(on) },
    want(who, yes) {
      yes ? this.users.add(who) : this.users.delete(who);
      if (this.src !== 'int') return;
      if (this.users.size && !this.run) this.start(); else if (!this.users.size && this.run) this.halt();
    },
    /* The R1 keeps sending clock to the EP whenever it's the tempo master (so the EP always shows the R1's tempo and
       its own play button works); start/stop only go out when something actually starts or stops. */
    get free() { return this.src === 'int' && this.sendOut },
    tickOn() { if (this.ticking) return; this.ticking = true; this.next = performance.now() + 40; clearInterval(this.timer); this.timer = setInterval(() => this.loop(), 20); this.loop() },
    tickOff() { this.ticking = false; clearInterval(this.timer) },
    keep() { if (this.arming) return; if (this.free || this.tickUsers.size) this.tickOn(); else if (!this.run) this.tickOff() },
    tickUsers: new Set(),
    /* clock ticks without starting the transport (the arp): the EP is not started or stopped by this */
    wantTicks(who, yes) { yes ? this.tickUsers.add(who) : this.tickUsers.delete(who); if (this.src === 'int') this.keep() },
    start() {
      this.n = 0; this.run = true;
      this.arming = true; try { emit('clkstart') } finally { this.arming = false }        // a waiting arp gets ready before the first tick
      if (!this.ticking) this.tickOn();
      if (this.sendOut) send([0xFA], Math.max(0, this.next - performance.now() - 1));
    },
    restart() { if (this.src === 'int' && this.run) { const t = this.next; this.n = 0; if (this.sendOut) send([0xFA], Math.max(0, t - performance.now() - 1)) } },
    halt() { this.run = false; if (this.sendOut) send([0xFC]); if (!this.free && !this.tickUsers.size) this.tickOff() },
    /* the EP's own transport, from CONF (Start EP / Stop EP) */
    epStart() { if (this.src === 'link') { if (!this.sendOut) { this.sendOut = true; store.set('clockOut', true) } this.play(true); return true } if (this.src !== 'int') return false; if (!this.sendOut) { this.sendOut = true; store.set('clockOut', true) } this.tickOn(); send([0xFA], Math.max(0, this.next - performance.now() - 1)); return true },
    epStop() { if (this.src === 'link') this.play(false); else send([0xFC]) },
    loop() {
      if (this.src !== 'int') { this.tickOff(); return }
      const now = performance.now(), tick = 60000 / this.bpm / 24;
      if (this.next < now - 200) this.next = now;                        // the app was paused: don't burst
      while (this.next < now + 110) {
        const delay = Math.max(0, this.next - now);
        if (this.sendOut) send([0xF8], delay);
        emit('clk', {n: this.run ? this.n : this.fn, delay, ms: tick, run: this.run}); this.fn = (this.fn || 0) + 1;   // clock ticks for anyone (the arp), playing or not
        if (this.run) { emitTick({n: this.n, delay, ms: tick}); this.n++ }
        this.next += tick;
      }
    },
    tickMs() { return 60000 / (this.src === 'ext' && this.extBpm ? this.extBpm : this.src === 'link' && this.link.bpm ? this.link.bpm : this.bpm) / 24 }
  };
  const linkUsers = new Set();
  function linkUse(who, on) {
    if (who === 'audio' || who === 'cast' || who === 'share') actOn('link', 'audio:' + who, on);
    if (!N?.linkStart) return false;
    if (on) { if (!linkUsers.size && !N.linkStart()) return false; linkUsers.add(who); return true }
    linkUsers.delete(who); if (!linkUsers.size) N.linkStop(); return true;
  }
  setTimeout(() => { if (Clock.src === 'link' && !Clock.linkOn()) { Clock.src = 'int'; store.set('clockSrc', 'int') } }, 600);
  /* ---- following the EP's clock ----
     Every clock byte comes with the moment it reached the R1, however long the page took to get to it. From those we know
     the EP's tempo and where its grid is, so ticks go out a little AHEAD with the exact delay to land on the EP's beat
     (the native MIDI thread does the waiting), instead of reacting to each one late. The very first tick can't be known
     early, so it goes out the moment it arrives. */
  const X = {k: 0, at: [], per: 0};                                       // k = the tick the next clock byte is, at = recent [tick, time]
  const extT = n => { const A = X.at, m = Math.min(8, A.length); let s = 0; for (let i = A.length - m; i < A.length; i++) s += A[i][1] + (n - A[i][0]) * X.per; return s / m };
  /** How late this device's own sound comes out (0 when only MIDI plays): the synth and samples are started that much sooner. */
  const audioLag = () => { const c = ctx; return c ? clamp(((c.outputLatency || 0) + (c.baseLatency || 0)) * 1000, 0, 500) : 0 };
  let leadNow = 0;
  function lead(delay = 0) { if (Clock.src !== 'ext' || !inExt) return delay; Clock.audAt = performance.now(); return Math.max(0, delay - leadNow) }
  let inExt = false;
  function extTicks() {
    const now = performance.now(), lag = now - (Clock.audAt || -1e9) < 4000 ? audioLag() : 0, look = 45 + lag + Math.max(0, -Clock.extOff);
    if (Clock.n < X.k - 1 || Clock.n > X.k + 200) Clock.n = X.k - 1;       // switched to this clock mid-song
    leadNow = lag; inExt = true;
    try {
      for (let i = 0; i < 64 && (Clock.n < X.k || extT(Clock.n) + Clock.extOff < now + look); i++) {
        const raw = extT(Clock.n) + Clock.extOff - now, t = {n: Clock.n++, delay: Math.max(0, raw), late: Math.max(0, -raw), ms: X.per};
        emit('clk', Object.assign({run: Clock.run}, t)); emitTick(t);
      }
    } finally { inExt = false }
  }
  on('clocksrc', () => { X.k = Clock.n; X.at.length = 0; X.per = 0 });
  window.__midiSPP = v => { if (Clock.src === 'ext' && !Clock.run) X.spp = v * 6 };        // song position, in 1/16 notes
  function rt(b, at) {
    if (Clock.src !== 'ext') return;
    const now = performance.now(), t = at > now - 3000 && at <= now ? at : now;
    if (b === 0xF8) {
      const A = X.at, d = A.length ? t - A[A.length - 1][1] : 0;
      if (!X.per) X.per = 2500 / (store.get('extBpm', 0) || Clock.bpm);
      if (d > 250 || d < 0) A.length = 0;                                 // the clock paused: the grid starts over, the tempo is still the best guess
      A.push([X.k++, t]); if (A.length > 25) A.shift();
      if (A.length > 2) {
        const p = (t - A[0][1]) / (A.length - 1);
        if (p > 7 && p < 90) { if (A.length > 12 && Math.abs((t - A[A.length - 7][1]) / 6 - p) > p * 0.06) A.splice(0, A.length - 7);   // the tempo knob moved: forget the old speed
          X.per = (t - A[0][1]) / (A.length - 1) }
        Clock.extBpm = 2500 / X.per; if (X.k % 48 === 0) store.set('extBpm', Math.round(Clock.extBpm * 10) / 10);
      }
      Clock.lastExt = t; extTicks();
    } else if (b === 0xFA) { X.k = Clock.n = 0; X.spp = null; X.at.length = 0; Clock.run = true; emit('extstart') }
    else if (b === 0xFB) {                                                // "continue": from the song position it sent, or else from where it stopped
      X.k = Clock.n = X.spp ?? X.pos ?? 0; X.spp = null; X.at.length = 0; Clock.run = true; emit('extstart')
    }
    else if (b === 0xFC) { if (Clock.run) X.pos = X.k; X.spp = null; Clock.run = false; emit('extstop') }
  }

  /* ---------- audio ---------- */
  let ctx = null;
  /** All of Eepy Pal's own sound (synth, R1 pads) goes through this bus: master filter, glitch, mod matrix. */
  let busIn = null;
  function bus() {
    const c = ac();
    if (!busIn) { busIn = c.createGain(); if (!App.Master?.build?.(c, busIn)) busIn.connect(c.destination) }
    return busIn;
  }
  function ac() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive'});
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /* ---------- battery + rotation ---------- */
  function battery() {
    if (!N?.battery) return;
    try {
      const b = JSON.parse(N.battery());
      if (b.pct >= 0) { $('bat').textContent = (b.charging ? '⚡' : '') + b.pct + '%'; $('bat').classList.toggle('low', b.pct <= 20 && !b.charging) }
    } catch {}
  }

  /** Small helper to make elements: h('button', {class:'x', onclick}, 'text', child) */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v === true ? (k.startsWith('aria-') ? 'true' : '') : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
    return e;
  }

  /* ---------- rotation: ask Android first; if the system ignores it, rotate inside the app ---------- */
  let soft = store.get('rotSoft', false), softR = store.get('rotSoftR', 0);
  function applySoft() {
    const b = document.body, r = soft ? softR & 3 : 0;
    const de = document.documentElement;
    if (!r) { b.style.cssText = ''; de.classList.remove('softrot', 'land'); de.style.setProperty('--vh', innerHeight / 100 + 'px'); return }
    const W = innerWidth, H = innerHeight, side = r % 2 === 1;
    document.documentElement.classList.toggle('softrot', true);
    b.style.position = 'fixed'; b.style.left = '0'; b.style.top = '0';
    b.style.width = (side ? H : W) + 'px'; b.style.height = (side ? W : H) + 'px';
    b.style.transformOrigin = '0 0';
    b.style.transform = r === 1 ? `translate(${W}px,0) rotate(90deg)` : r === 2 ? `translate(${W}px,${H}px) rotate(180deg)` : `translate(0,${H}px) rotate(-90deg)`;
    document.documentElement.classList.toggle('land', side);
    de.style.setProperty('--vh', (side ? W : H) / 100 + 'px');
  }
  function rotate() {
    if (!N?.rotate) return toast('Rotation works in the R1 app');
    if (soft) { softR = (softR + 1) & 3; store.set('rotSoftR', softR); applySoft(); return }
    const r = N.rotate(), wantLand = r % 2 === 1;
    setTimeout(() => {
      if ((innerWidth > innerHeight) === wantLand) return;               // Android did it
      soft = true; softR = r; store.set('rotSoft', true); store.set('rotSoftR', softR);
      while (N.rotation() !== 0) N.rotate();                             // put the system request back to normal
      applySoft(); toast('Rotating inside the app (this R1 ignores Android rotation)', 3000);
    }, 1500);
  }
  /** Where a pointer is inside an element, 0..1 on the element's own axes, even when the app is rotated in software. */
  function localPt(ev, el) {
    const r = el.getBoundingClientRect(), fx = (ev.clientX - r.left) / r.width, fy = (ev.clientY - r.top) / r.height;
    const rot = soft ? softR & 3 : 0;
    const p = rot === 1 ? {x: fy, y: 1 - fx} : rot === 2 ? {x: 1 - fx, y: 1 - fy} : rot === 3 ? {x: 1 - fy, y: fx} : {x: fx, y: fy};
    return {x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y))};
  }
  function setRotMode(m) { soft = m === 'app'; store.set('rotSoft', soft); if (!soft) softR = 0; applySoft() }

  function boot() {
    if (!store.get('wheel214')) { store.set('wheelNav', 'volume'); store.set('holdWheel', 'scenes'); store.set('wheel214', 1); store.set('wheel211', 1) }   // 2.14: wheel = volume, hold side + wheel = scenes
    $('t-more').append(h('div', {class: 'exitrow'}, h('button', {class: 'exitb', onclick: () => { App.Seq?.playing && App.Seq.play(); App.DAW?.playing && App.DAW.stop(); N?.exitApp ? N.exitApp() : toast('Exit works in the R1 app') }}, '⏻ Exit Eepy Pal')));
    on('clocksrc', () => Clock.keep()); setTimeout(() => Clock.keep(), 300);
    if (!store.get('clk2152')) { if (Clock.src === 'link') { Clock.sendOut = true; store.set('clockOut', true) } store.set('clk2152', 1) }
    if (!store.get('clk214')) { if (Clock.src === 'int') { Clock.sendOut = true; store.set('clockOut', true) } store.set('clk214', 1) }   // 2.14: R1 play/stop and tempo drive the EP by default   // 2.11: the wheel switches screens by default
    syncWheel();
    $('ver').textContent = 'v' + VERSION;
    $('nav').innerHTML = Object.entries(NAV).map(([k, v]) => `<button data-t="${k}">${v}</button>`).join('');
    for (const id of ['t-chords', 't-pads']) $(id).prepend(h('div', {class: 'seg playsw'}, h('button', {'data-p': 'chords', onclick: () => show('chords')}, 'Chords'), h('button', {'data-p': 'pads', onclick: () => show('pads')}, 'Pads'), BIG ? h('button', {'data-p': 'both', onclick: () => show('both')}, 'Both') : ''));
    $('nav').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.t) };
    $('conn').onclick = connect;
    $('out').onchange = e => { allOff(); out = access?.outputs.get(e.target.value) || null; refresh() };
    $('sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet() };
    $('rot').onclick = transport; on('transport', () => setTimeout(drawPP, 0)); drawPP();
    applySoft();
    addEventListener('resize', () => applySoft());

    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, e => emit('up', e.pointerId));
    addEventListener('blur', () => allOff('soft'));
    document.addEventListener('visibilitychange', () => { if (document.hidden) allOff('soft') });
    emit('boot');
    if (N) connect(); else navigator.permissions?.query({name: 'midi', sysex: true}).then(p => p.state === 'granted' && connect()).catch(() => {});
    battery(); setInterval(battery, 30000);
    show(store.get('tab', 'chords'));
  }

  /* ---------- screen sleep: tell Android when the clock runs (it keeps the screen on only then), and Nap = black screen ---------- */
  let wasRun = null;
  setInterval(() => { const r = !!(Clock.run || App.Seq?.playing || App.DAW?.playing); if (r !== wasRun) { wasRun = r; N?.playing?.(r) } }, 1500);
  function nap() {
    if ($('nap')) return;
    const o = h('div', {id: 'nap'}, h('small', {}, 'zzz… tap to wake'));
    const wake = e => { e?.preventDefault?.(); e?.stopImmediatePropagation?.(); o.remove(); N?.nap?.(false); removeEventListener('keydown', wake, true); removeEventListener('wheel', wake, true); wasRun = null };
    o.addEventListener('pointerdown', wake);
    addEventListener('keydown', wake, true); addEventListener('wheel', wake, true);
    document.body.append(o); N?.nap?.(true);
  }
  return {VERSION, $, h, esc, clamp, store, on, emit, toast, sheet, closeSheet, nap, pulse, actOn, srcTab, backs, show, wheels, shows, lead,
    get tab() { return tab }, get out() { return out || (r1link ? LINKOUT : null) }, setR1Link(v) { r1link = !!v; emit('ports') }, get native() { return N }, get devices() { return access?.all || [] },
    epCh, epRoute, phoneOff, cap: null, send, noteOn, noteOff, allOff, hit, cc, panic, Clock, linkUse, bus, onFirst, localPt, SIDE, doSide, navTab, rotate, setRotMode, get rotSoft() { return soft }, ac, hex, unhex, boot, isEP, refresh, syncWheel, holdDial, volWheel, transport, everyone};
})();
