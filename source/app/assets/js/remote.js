/* Remote (R1 side): while Sounds → Share is on, the phone page at the R1's address can run Eepy Pal.
   Every half second this pushes a snapshot (transport, tempo, scenes, what's playing) plus a list of settings the
   phone draws as controls; the phone sends back commands. Also: what arrives from the phone link (MIDI, sound). */
(() => {
  const {store, clamp} = App;
  const N = App.native;
  const C = () => App.Chord.settings, Pd = () => App.Pads.settings;
  const opt = o => Object.entries(o).map(([v, t]) => [v, t]);
  const NN = App.Chord.NN;
  const SC = () => App.Scenes?.song;

  /* Settings the phone shows. type: range | select | toggle | button. get() current value, set(v). */
  const S = [
    // master
    {id: 'bpm', sec: 'Master', label: 'Tempo', type: 'range', min: 40, max: 240, step: 1, get: () => Math.round(App.Clock.bpm), set: v => App.Clock.setBpm(+v)},
    {id: 'clock', sec: 'Master', label: 'Clock', type: 'select', opts: [['int', 'R1 sets the tempo'], ['ext', 'Follow the EP'], ['link', 'Ableton Link']], get: () => App.Clock.src, set: v => { const b = document.querySelector('#t-more [data-s="' + v + '"]'); if (b) b.click(); else { App.Clock.src = v; store.set('clockSrc', v) } }},
    {id: 'epmaster', sec: 'Master', label: 'The K.O. II is the master', type: 'toggle', get: () => !!App.EPMaster?.on, set: v => App.EPMaster?.set(!!v)},
    {id: 'vol', sec: 'Master', label: 'R1 volume', type: 'buttons', opts: [['-1', 'Vol −'], ['1', 'Vol +']], set: v => App.volWheel(+v)},
    {id: 'srec', sec: 'Master', label: '● Sequencer record', type: 'toggle', get: () => !!App.Seq?.rec, set: v => { if (App.Seq) App.Seq.rec = !!v }},
    {id: 'smute', sec: 'Master', label: '🔇 Mute sequencer (keeps time)', type: 'toggle', get: () => !!App.Seq?.muted, set: v => { if (App.Seq && !!App.Seq.muted !== !!v && App.Seq.playing) App.Seq.mute() }},
    {id: 'loop', sec: 'Master', label: 'Looper', type: 'buttons', opts: [['rec', '⏺ Rec / overdub'], ['undo', '↶ Undo'], ['clear', 'Clear']], set: v => v === 'rec' ? App.Looper?.rec() : v === 'undo' ? App.Looper?.undo() : App.Looper?.clear()},
    {id: 'everyone', sec: 'Master', label: 'Everyone (EP, Link, DAW)', type: 'buttons', opts: [['1', '▶ Start all'], ['0', '■ Stop all']], set: v => App.everyone(v === '1')},
    {id: 'panic', sec: 'Master', label: 'All notes off', type: 'button', set: () => App.panic()},
    // chords
    {id: 'key', sec: 'Chords', label: 'Key', type: 'select', opts: NN.map((n, i) => [String(i), n]), get: () => String(C().key), set: v => App.Chord.setKey(+v, null)},
    {id: 'scale', sec: 'Chords', label: 'Scale', type: 'select', opts: Object.keys(App.Chord.SCALES).map(k => [k, k]), get: () => C().scale, set: v => App.Chord.setKey(null, v)},
    {id: 'oct', sec: 'Chords', label: 'Octave', type: 'range', min: 1, max: 7, step: 1, get: () => C().oct, set: v => App.Chord.set('oct', +v)},
    {id: 'hold', sec: 'Chords', label: 'Hold', type: 'toggle', get: () => !!C().hold, set: v => { if (!!C().hold !== !!v) App.Chord.toggle('hold') }},
    {id: 'arp', sec: 'Chords', label: 'Arp', type: 'toggle', get: () => !!C().arp, set: v => { if (!!C().arp !== !!v) App.Chord.toggle('arp') }},
    {id: 'latch', sec: 'Chords', label: 'Latch quality buttons', type: 'toggle', get: () => C().qmode === 'toggle', set: v => App.Chord.setLatch(!!v)},
    {id: 'gyro', sec: 'Chords', label: 'Gyro', type: 'toggle', get: () => C().mFB === 'quality' || C().mLR === 'ext', set: v => { const on = C().mFB === 'quality' || C().mLR === 'ext'; if (on !== !!v) App.Chord.toggle('gyro') }},
    {id: 'strum', sec: 'Chords', label: 'Strum (ms)', type: 'range', min: 0, max: 120, step: 5, get: () => C().strum || 0, set: v => App.Chord.set('strum', +v)},
    {id: 'cvel', sec: 'Chords', label: 'Velocity', type: 'range', min: 1, max: 127, step: 1, get: () => C().vel, set: v => App.Chord.set('vel', +v)},
    {id: 'sound', sec: 'Chords', label: 'Sound', type: 'select', opts: [['ep', 'K.O. II'], ['synth', 'Built-in synth'], ['both', 'Both']], get: () => C().sound || 'ep', set: v => App.Chord.set('sound', v)},
    {id: 'cch', sec: 'Chords', label: 'MIDI channel', type: 'range', min: 1, max: 16, step: 1, get: () => (C().ch || 0) + 1, set: v => App.Chord.set('ch', +v - 1)},
    // pads
    {id: 'group', sec: 'Pads', label: 'Group', type: 'select', opts: [['0', 'A'], ['1', 'B'], ['2', 'C'], ['3', 'D']], get: () => String(Math.min(3, Pd().group)), set: v => { Pd().group = +v; store.set('pads', Pd()); App.Pads.redraw?.() }},
    {id: 'pch', sec: 'Pads', label: 'MIDI channel', type: 'range', min: 1, max: 16, step: 1, get: () => Pd().ch + 1, set: v => { Pd().ch = +v - 1; store.set('pads', Pd()); App.Pads.redraw?.() }},
    {id: 'pvel', sec: 'Pads', label: 'Velocity', type: 'range', min: 1, max: 127, step: 1, get: () => Pd().vel || 100, set: v => { Pd().vel = +v; store.set('pads', Pd()); App.Pads.redraw?.() }},
    // beats
    {id: 'groove', sec: 'Beats', label: 'Euclid', type: 'buttons', opts: [['gen', 'New groove'], ['mut', 'Mutate']], set: v => v === 'gen' ? App.Euclid?.generate() : App.Euclid?.mutateAll()},
    {id: 'density', sec: 'Beats', label: 'Density %', type: 'range', min: 0, max: 200, step: 5, get: () => App.Euclid?.S.density ?? 100, set: v => { App.Euclid.S.density = +v; App.Euclid.apply(App.Euclid.snapshot()) }},
    {id: 'swing', sec: 'Beats', label: 'Swing %', type: 'range', min: 0, max: 75, step: 1, get: () => App.Euclid?.S.swing ?? 0, set: v => { App.Euclid.S.swing = +v; App.Euclid.apply(App.Euclid.snapshot()) }},
    // fx
    {id: 'glitch', sec: 'FX', label: 'Glitch', type: 'toggle', get: () => !!App.Glitch?.active, set: v => App.Glitch?.engage(!!v)},
    {id: 'gint', sec: 'FX', label: 'Glitch amount', type: 'buttons', opts: [['-2', 'Less'], ['2', 'More']], set: v => App.Glitch?.wheel(+v)},
    // r1
    {id: 'wheel', sec: 'R1', label: 'Scroll wheel', type: 'select', opts: [['true', 'Switches screens'], ['volume', 'R1 volume'], ['false', 'Controls this screen'], ['mod', 'Mod wheel']], get: () => String(store.get('wheelNav', 'volume')), set: v => { store.set('wheelNav', v === 'true' ? true : v === 'false' ? false : v); App.syncWheel() }},
    {id: 'holdwheel', sec: 'R1', label: 'Hold + wheel', type: 'select', opts: [['volume', 'R1 volume'], ['screens', 'Switch screens'], ['scenes', 'Scenes']], get: () => store.get('holdWheel', 'scenes'), set: v => store.set('holdWheel', v)},
    {id: 'screen', sec: 'R1', label: 'R1 screen', type: 'select', opts: [['chords', 'Chords'], ['pads', 'Pads'], ['seq', 'Seq'], ['synth', 'Synth'], ['sounds', 'Sounds'], ['link', 'Link'], ['ko', 'KO II'], ['more', 'CONF']], get: () => App.tab, set: v => App.show(v)},
    {id: 'voice', sec: 'R1', label: 'Voice', type: 'toggle', get: () => App.Voice?.mode !== 'off' && !!App.Voice, set: v => v ? App.Voice?.start() : App.Voice?.stop()},
    {id: 'speaker', sec: 'R1', label: 'Also play on the R1 speaker', type: 'toggle', get: () => !!N?.speakerCopyOn?.(), set: v => App.Route?.speaker(!!v)},
  ];
  const schema = S.map(({id, sec, label, type, min, max, step, opts}) => ({id, sec, label, type, min, max, step, opts}));

  function snapshot() {
    const vals = {};
    for (const s of S) if (s.get) try { vals[s.id] = s.get() } catch {}
    const sc = SC(), scs = store.get('scenes', {}), slots = scs.slots || [];
    return {
      v: App.VERSION, t: Date.now(), playing: !!App.Seq?.playing, bpm: Math.round(App.Clock.bpm * 10) / 10, ext: App.Clock.extBpm ? Math.round(App.Clock.extBpm * 10) / 10 : null,
      ep: !!App.out, epName: App.out?.name || '', tab: App.tab,
      scenes: slots.map(Boolean), scene: scs.cur ?? -1, song: sc ? {on: sc.on, pos: sc.pos, n: (sc.list || []).length} : null,
      chord: App.Chord.playing || '', armed: App.Chord.armed || [], keyName: NN[C().key] + ' ' + C().scale, keys: NN, quals: App.Chord.QUALS,
      pads: App.Pads.LAY.map(([t]) => t), looper: document.querySelector('#snLoop .loopstate')?.textContent || '',
      phone: phoneState, vals, schema
    };
  }
  let timer = 0, phoneState = '';
  const users = new Set();                                     // Sounds → Share and/or a Dream Deck phone
  const use = (who, on) => { if (on) users.add(who); else users.delete(who); pushLoop(users.size > 0) };
  function pushLoop(on) { if (on && timer) return; clearInterval(timer); timer = 0; if (on) { const p = () => { try { N.remotePush(JSON.stringify(snapshot())) } catch {} }; p(); timer = setInterval(p, 500) } }

  window.__remote = json => {
    let c; try { c = JSON.parse(json) } catch { return }
    const s = S.find(x => x.id === c.id);
    switch (c.a) {
      case 'set': if (s?.set) s.set(c.v); break;
      case 'btn': if (s?.set) s.set(c.v); break;
      case 'play': App.Seq.play(); break;
      case 'tap': App.doSide('tap'); break;
      case 'tempo': App.Clock.setBpm(clamp(App.Clock.bpm + (+c.d || 0), 40, 240)); break;
      case 'scene': App.Scenes?.recall(+c.i); break;
      case 'sceneSave': App.Scenes?.save(+c.i); break;
      case 'sceneStep': App.Scenes?.step(+c.d); break;
      case 'song': App.Scenes?.song?.on ? App.Scenes.stopSong() : App.Scenes?.playSong(); break;
      case 'chord': App.Chord.press(+c.r, !!c.on); c.on ? rootsHeld.add(+c.r) : rootsHeld.delete(+c.r); break;
      case 'qual': App.Chord.qual(c.q, !!c.on); break;
      case 'pad': { const g = Math.min(3, Pd().group), off = App.Pads.LAY[+c.i]?.[1]; if (off == null) break; const rt = App.epRoute(g, off); c.on ? padsHeld.add(c.i) : padsHeld.delete(c.i);
        if (Pd().group === 4) { if (c.on) App.Pads.playLocal(off, Pd().vel || 100, 0) } else if (c.on) App.noteOn('remote' + c.i, rt.n, Pd().vel || 100, rt.ch); else App.noteOff('remote' + c.i); break }
    }
    setTimeout(() => { try { N.remotePush(JSON.stringify(snapshot())) } catch {} }, 60);
  };
  // whatever the phone was holding when it dropped off is let go, so nothing hangs on the EP
  const padsHeld = new Set(), rootsHeld = new Set();
  const letGo = () => { for (const i of padsHeld) App.noteOff('remote' + i); padsHeld.clear(); for (const r of rootsHeld) App.Chord.press(r, false); rootsHeld.clear(); App.phoneOff() };
  window.__shareStopped = () => { letGo(); use('share', false) };
  window.__phoneLink = st => { phoneState = st; letGo(); App.toast(st === 'connected' ? '📱 Phone linked: its MIDI and sound come in here' : '📱 Phone link closed', 1800) };
  App.Remote = {start: () => use('share', true), stop: () => use('share', false), use, snapshot};
})();
