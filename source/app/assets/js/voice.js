/* Voice: say "Hi computer" to start taking commands and "Bye computer" to stop. Hands-free, nothing to hold.
   The R1 listens all the time while Voice is on, but it ignores everything until it hears "Hi computer". */
(() => {
  const {$, h, store, clamp, on} = App;
  const N = App.native;
  const V = Object.assign({on: false, idleMin: 5, feedback: true, engine: 'builtin'}, store.get('voice', {}));
  let dl = null;   // model download progress
  const save = () => store.set('voice', V);
  let mode = 'off', idleT = 0, heard = '', engine = '';

  /* ---------- words → numbers ---------- */
  const NUM = {zero: 0, oh: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100};
  function numIn(t) {
    const d = t.match(/\b(\d{1,3})\b/); if (d) return +d[1];
    let total = 0, cur = 0, any = false;
    for (const w of t.split(/[\s-]+/)) {
      if (!(w in NUM)) { if (any) break; continue }
      any = true; const v = NUM[w];
      if (v === 100) cur = (cur || 1) * 100; else cur += v;
    }
    total += cur; return any ? total : null;
  }
  const norm = t => ' ' + t.toLowerCase().replace(/[^a-z0-9#\s]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const WAKE = /\b(hi|hey|high|hai|hiya|okay|ok|hay|a) (comput\w*|compute her)/;
  const SLEEP = /\b(bye|by|buy|goodbye|good bye|bye bye) (comput\w*|compute her)/;

  /* ---------- commands ---------- */
  const NOTES = {c: 0, 'c sharp': 1, 'd flat': 1, d: 2, 'd sharp': 3, 'e flat': 3, e: 4, f: 5, 'f sharp': 6, 'g flat': 6, g: 7, 'g sharp': 8, 'a flat': 8, a: 9, 'a sharp': 10, 'b flat': 10, b: 11, see: 0, sea: 0, bee: 11, be: 11};
  const TABS = {chords: 'chords', chord: 'chords', pads: 'pads', pad: 'pads', sequencer: 'seq', seq: 'seq', steps: 'seq', synth: 'synth', sounds: 'sounds', sound: 'sounds', ko: 'ko', 'k o': 'ko', settings: 'more', more: 'more'};
  const say = t => { if (V.feedback) App.toast('🎙 ' + t, 1200) };
  const lane = role => App.Euclid?.S.lanes.find(l => l.role === role || (role === 'hat' && /hat/.test(l.role)) || (role === 'snare' && /snare|clap/.test(l.role)));
  const CMDS = [
    [/\b(panic|all notes off|shut up)\b/, () => { App.panic(); say('All notes off') }],
    [/\b(start everyone|play everyone|link play)\b/, () => App.doSide('link')],
    [/\b(next|forward) scene\b/, () => App.Scenes?.step(1)],
    [/\b(previous|last|back) scene\b/, () => App.Scenes?.step(-1)],
    [/\bscene\b/, t => { const n = numIn(t.split('scene')[1] || ''); if (n >= 1 && n <= 8) { App.Scenes?.recall(n - 1); say('Scene ' + n) } }],
    [/\b(tempo|bpm|beats per minute)\b/, t => { const n = numIn(t); if (n >= 40 && n <= 240) { App.Clock.setBpm(n); say(n + ' BPM') } }],
    [/\bfaster\b/, () => { App.Clock.setBpm(clamp(App.Clock.bpm + 5, 40, 240)); say(App.Clock.bpm + ' BPM') }],
    [/\bslower\b/, () => { App.Clock.setBpm(clamp(App.Clock.bpm - 5, 40, 240)); say(App.Clock.bpm + ' BPM') }],
    [/\b(glitch|stutter) (off|stop)|stop (glitch|glitching|stutter)|unglitch\b/, () => { App.Glitch?.engage(false); say('Glitch off') }],
    [/\b(glitch|stutter|freeze)\b/, () => { App.Glitch?.engage(true); say('Glitch on. Say "glitch off" to stop.') }],
    [/\b(show|open|go to)\b/, t => { const k = Object.keys(TABS).find(w => t.includes(' ' + w + ' ')); if (k) { App.show(TABS[k]); return } return false }],
    [/\b(stop|pause|halt)\b/, () => { if (App.Seq.playing) App.Seq.play(); say('■ Stop') }],
    [/\b(play|start)\b/, () => { if (!App.Seq.playing) App.Seq.play(); say('▶ Play') }],
    [/\b(new|random) (groove|beat|pattern)\b/, () => { App.Euclid?.generate(); say('New groove') }],
    [/\b(mutate|mutation|shake it up)\b/, () => { App.Euclid?.mutateAll(); say('Mutated') }],
    [/\b(unmute|un mute|bring back) (the )?(kick|snare|clap|hats?|hi hats?|perc|percussion|bass)\b/, t => muteLane(t, false)],
    [/\b(mute|kill|drop) (the )?(kick|snare|clap|hats?|hi hats?|perc|percussion|bass)\b/, t => muteLane(t, true)],
    [/\bresample\b/, t => { const n = numIn(t); if ([1, 2, 4, 8].includes(n)) store.set('resample', Object.assign(store.get('resample', {}), {bars: n})); App.Resample?.start(); say('Resampling the next ' + (n || store.get('resample', {}).bars || 2) + ' bars') }],
    [/\b(grab that|grab it|grab)\b/, () => App.Radio?.grab()],
    [/\b(record|recording)\b/, () => App.doSide('rec')],
    [/\b(key of|in the key of|change key to)\b/, t => {
      const m = t.match(/key (?:of|to) ([a-g]|see|sea|bee|be)( sharp| flat)?( major| minor| dorian| mixolydian| phrygian| lydian)?/);
      if (!m) return; const k = NOTES[(m[1] + (m[2] || '')).trim()]; const sc = m[3] ? m[3].trim()[0].toUpperCase() + m[3].trim().slice(1) : null;
      App.Chord.setKey(k, sc); say('Key: ' + App.Chord.NN[k] + (sc ? ' ' + sc : ''));
    }],
    [/\b(hold)\b/, () => { App.Chord.toggle('hold'); say('Hold ' + (App.Chord.settings.hold ? 'on' : 'off')) }],
    [/\b(arp|arpeggio|arpeggiator)\b/, () => { App.Chord.toggle('arp'); say('Arp ' + (App.Chord.settings.arp ? 'on' : 'off')) }],
    [/\b(gyro|tilt mode)\b/, () => App.Chord.toggle('gyro')],
    [/\b(what can i say|help|commands)\b/, () => help()]
  ];
  function muteLane(t, m) {
    const role = /kick/.test(t) ? 'kick' : /snare/.test(t) ? 'snare' : /clap/.test(t) ? 'clap' : /hat/.test(t) ? 'hat' : /bass/.test(t) ? 'bass' : 'perc';
    const l = lane(role); if (!l) return say('No ' + role + ' lane');
    l.mute = m; App.Euclid.apply(App.Euclid.snapshot()); say((m ? 'Muted ' : 'Unmuted ') + l.role);
  }
  function run(t) {
    for (const [re, f] of CMDS) if (re.test(t) && f(t) !== false) return true;
    return false;
  }

  /* ---------- the listen loop ---------- */
  function setMode(m) {
    mode = m; clearTimeout(idleT);
    if (m === 'listening') idleT = setTimeout(() => { if (mode === 'listening') { setMode('standby'); say('Stopped listening. Say "Hi computer" again.') } }, V.idleMin * 60000);
    badge(); if (App.tab === 'more') draw();
  }
  let lastAct = '', lastActT = 0;
  window.__voice = (ev, a, b, c) => {
    if (ev === 'state') {
      if (a === 'error') { V.on = false; save(); setMode('off'); App.toast(b === 'mic' ? 'Voice needs the microphone permission' : 'Voice stopped (' + b + ')', 2500) }
      else if (a === 'hearing') { badge(true); if (App.tab === 'more') { const e = $('vHeard'); if (e) e.textContent = '…hearing something' } }
      return;
    }
    if (ev === 'dl') {
      if (a === 'download') { dl = b; draw() }
      else if (a === 'ready') { dl = null; App.toast('Voice model ready'); draw(); start() }
      else { dl = null; App.toast('Voice model download failed: ' + c, 3000); draw() }
      return;
    }
    if (ev === 'started') { if (!ok(a)) return; engine = a; setMode('standby'); return }
    if (ev !== 'text' || mode === 'off') return;
    const alts = a.map(norm), fin = b;
    heard = alts[0].trim(); if (App.tab === 'more') { const e = $('vHeard'); if (e) e.textContent = '“' + heard + '”' }
    if (mode === 'standby') {
      if (fin && !alts.some(x => WAKE.test(x))) { dot.textContent = '○ heard “' + heard.slice(0, 18) + '”'; clearTimeout(dot.t); dot.t = setTimeout(() => badge(), 2500) }
      if (alts.some(x => WAKE.test(x))) { setMode('listening'); say('Hi! Listening. Say "Bye computer" to stop.'); try { navigator.vibrate?.(30) } catch {}
        const rest = alts[0].split(WAKE).pop(); if (fin && rest && rest.trim().length > 2) run(norm(rest)) }
      return;
    }
    if (alts.some(x => SLEEP.test(x))) { setMode('standby'); say('Bye! Say "Hi computer" when you need me.'); return }
    if (!fin) return;                                           // act on whole phrases only
    const now = performance.now(); if (alts[0] === lastAct && now - lastActT < 1200) return;
    for (const x of alts) if (run(x)) { lastAct = alts[0]; lastActT = now; setMode('listening'); return }
  };
  function info() { try { return JSON.parse(N?.voiceEngine?.() || '{}') } catch { return {} } }
  function ok(r) {
    if (r === 'nomodel') { V.on = false; save(); setMode('off'); draw(); App.toast('Download the voice model first (More → Voice)', 3000); return false }
    if (r === 'nolib' || r === 'none') { V.on = false; save(); setMode('off'); draw(); App.toast(r === 'none' ? 'No Android speech engine on this R1. Use the built-in one.' : 'The built-in voice engine isn\'t in this build', 3000); return false }
    return true;
  }
  function start() {
    if (!N?.voiceStart) return App.toast('Voice works in the R1 app');
    const r = N.voiceStart(V.engine);
    if (r === 'asking') { V.on = true; save(); App.toast('Allow the microphone, then Voice starts'); return }
    if (!ok(r)) return;
    engine = r; V.on = true; save(); setMode('standby');
  }
  function stop() { N?.voiceStop?.(); V.on = false; save(); setMode('off') }

  /* ---------- UI ---------- */
  const dot = h('span', {class: 'vdot', hidden: true, title: 'Voice'});
  $('ver')?.after(dot);
  function badge(pulse) {
    dot.hidden = mode === 'off';
    dot.className = 'vdot ' + mode + (pulse ? ' pulse' : '');
    dot.textContent = mode === 'listening' ? '● LISTENING' : mode === 'standby' ? '○ hi computer?' : '';
  }
  function help() {
    App.sheet(b => b.append(h('h3', {}, 'Say “Hi computer”, then…'),
      h('ul', {class: 'lbl'}, ...['play · stop · panic', 'scene 3 · next scene · previous scene', 'tempo 92 · faster · slower', 'glitch · glitch off',
        'new groove · mutate · mute the hats · unmute kick', 'resample 4 bars · record · grab (radio)', 'key of D minor · hold · arp · gyro',
        'show pads (chords, sequencer, synth, sounds, KO, settings)', 'start everyone (Ableton Link)', 'Bye computer: stop listening'].map(t => h('li', {}, t)))));
  }
  const box = h('div', {id: 'voiceBox'});
  $('t-more').append(h('h3', {}, 'Voice'), box);
  function draw() {
    const I = info();
    const engSel = h('div', {class: 'seg'}, ...[['builtin', 'Built-in (offline)'], ['android', 'Android\'s']].map(([v, t]) => h('button', {'aria-pressed': V.engine === v, onclick: () => { const was = V.on; if (was) stop(); V.engine = v; save(); draw(); if (was) start() }}, t)));
    const needModel = V.engine === 'builtin' && N && I.builtin && !I.model;
    box.replaceChildren(
      engSel,
      needModel ? h('div', {class: 'row'}, dl != null ? h('span', {class: 'lbl'}, h('span', {class: 'zzz'}, h('span', {class: 'bun'}, '🐇'), h('i', {}, 'z'), h('i', {}, 'z'), h('i', {}, 'z')), ' Downloading the voice model… ' + Math.round(dl * 100) + '%')
        : h('button', {onclick: () => { dl = 0; N.voiceDownload(); draw() }}, 'Download the voice model (78 MB, once)')) : '',
      V.engine === 'android' && N && !I.android ? h('p', {class: 'lbl bad'}, 'This R1 has no Android speech engine. Use Built-in.') : '',
      h('p', {class: 'lbl'}, 'Say “Hi computer” to start giving commands and “Bye computer” to stop. Nothing to hold down.'),
      h('div', {class: 'row'}, h('button', {class: V.on ? 'on' : '', onclick: () => V.on ? stop() : start()}, V.on ? 'Voice: ON' : 'Voice: off'), h('button', {onclick: help}, 'What can I say?')),
      h('p', {class: 'lbl'}, mode === 'listening' ? 'Listening for commands.' : mode === 'standby' ? 'Waiting for “Hi computer”.' : ''),
      h('p', {class: 'lbl', id: 'vHeard'}, heard ? '“' + heard + '”' : ''),
      h('p', {class: 'lbl'}, 'Works best with the EP turned down or on headphones: the R1\'s mic sits next to its speaker. While Voice is on the mic stays open, which uses more battery.'));
  }
  App.shows.more = (f => () => { f?.(); draw() })(App.shows.more);
  draw(); badge();
  if (V.on) setTimeout(start, 1200);
  App.Voice = {start, stop, get mode() { return mode }, run: t => run(norm(t))};
})();
