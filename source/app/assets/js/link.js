/* LINK tab: everything wireless in one place.
   Clock: who sets the tempo (the R1, Ableton Link, or the EP), Link peers and play/stop.
   Link Audio inputs: up to 4 channels from Live, Move, Note or the LinkEffekt plug-in, heard live (monitor) and
   each landing on a DAW track with its own FX. Below: the DAW, and Bluetooth MIDI. */
(() => {
  const {$, h, store, on} = App;
  const N = App.native, Clock = App.Clock;
  const root = $('t-link');
  const L = {on: false, mon: store.get('link.mon', true), out: (() => { if (!store.get('lkout218')) { store.set('lkout218', 1); store.set('link.out', 'both') } return store.get('link.out', 'both') })(), slots: store.get('link.slots', [null, null, null, null]), names: ['', '', '', ''], cs: [], timer: 0};
  const clockBox = h('div'), audioBox = h('div'), dawBox = h('div', {id: 'lkDaw'});
  root.append(h('h3', {}, 'Clock'), clockBox, h('h3', {}, 'Link Audio inputs'), audioBox, h('h3', {}, 'DAW'), dawBox);

  /* ---------- clock ---------- */
  function drawClock() {
    const src = Clock.src, lk = Clock.link || {};
    const seg = h('div', {class: 'seg'}, ...[['int', 'R1 sets it'], ['link', 'Ableton Link'], ['ext', 'EP sets it']].map(([v, t]) =>
      h('button', {'aria-pressed': String(src === v), onclick: () => { document.querySelector('#t-more [data-s="' + v + '"]')?.click(); setTimeout(drawClock, 50) }}, t)));
    const st = src === 'link'
      ? (lk.peers > 0 ? `${lk.peers} Link peer${lk.peers > 1 ? 's' : ''} · ${Math.round(Clock.bpm * 10) / 10} BPM · ${lk.playing ? '▶ playing' : '■ stopped'}` : 'Looking for Link apps on this Wi-Fi…')
      : src === 'ext' ? 'The EP sets the tempo (EP clock out: system code 102).' : `${Math.round(Clock.bpm)} BPM from the R1. The EP follows (EP clock in: system code 101).`;
    clockBox.replaceChildren(seg, h('p', {class: 'lbl'}, st),
      h('div', {class: 'row'}, h('button', {onclick: () => { App.everyone(true); setTimeout(drawClock, 300) }}, '▶ Start everyone'),
        h('button', {onclick: () => { App.everyone(false); setTimeout(drawClock, 300) }}, '■ Stop everyone')),
      src === 'link' && lk.peers > 0 && !lk.playing ? h('p', {class: 'lbl'}, 'Pressing play on the other device does nothing? Turn on Start Stop Sync in its Link settings.') : '');
  }
  on('clocksrc', drawClock); on('linkplay', drawClock); on('linkpeers', drawClock); on('bpm', () => { if (App.tab === 'link') drawClock() });

  /* ---------- Link Audio inputs ---------- */
  const meters = [];
  function drawAudio() {
    if (!N?.linkAvailable) return audioBox.replaceChildren(h('p', {class: 'lbl'}, 'Link Audio works in the R1 app.'));
    if (!N.linkAvailable()) return audioBox.replaceChildren(h('p', {class: 'lbl'}, 'This build doesn\'t include Link Audio.'));
    const outSel = h('select', {'aria-label': 'Hear Link Audio on'}, ...[['both', 'Hear: K.O. II + R1 speaker'], ['usb', 'Hear: K.O. II only'], ['speaker', 'Hear: R1 speaker only'], ['auto', 'Hear: wherever Android sends it']].map(([v, t]) => h('option', {value: v, selected: L.out === v}, t)));
    outSel.onchange = () => { L.out = outSel.value; store.set('link.out', L.out); N.linkMonitorOut?.(L.out) };
    meters.length = 0;
    const rows = [0, 1, 2, 3].map(i => {
      const sel = h('select', {'aria-label': 'Input ' + (i + 1) + ' channel'}, h('option', {value: ''}, '— off —'),
        ...L.cs.map(c => h('option', {value: c.id, selected: L.slots[i] === c.id}, (c.peer ? c.peer + ' · ' : '') + (c.name || 'Channel'))));
      if (L.slots[i] && !L.cs.some(c => c.id === L.slots[i])) sel.append(h('option', {value: L.slots[i], selected: true}, '(waiting for it…)'));
      sel.onchange = () => setSlot(i, sel.value || null);
      const m = h('i'); meters[i] = m;
      return h('div', {class: 'lkrow'}, h('b', {}, String(i + 1)), sel, h('div', {class: 'meter'}, m));
    });
    audioBox.replaceChildren(
      h('div', {class: 'row'}, h('button', {class: L.on ? 'on' : '', onclick: () => L.on ? stop() : start()}, L.on ? 'Link Audio on' : 'Turn on Link Audio'),
        h('button', {class: L.mon ? 'on' : '', onclick: () => { L.mon = !L.mon; store.set('link.mon', L.mon); N.linkMonitor(L.mon); drawAudio() }}, L.mon ? '🎧 Monitor ON' : '🎧 Monitor OFF')),
      L.on ? h('div', {}, outSel, h('p', {class: 'lbl', id: 'lkRoute'}, L.route || 'Sound path: shows once audio arrives'), ...rows,
        h('p', {class: 'lbl', id: 'lkSt'}, L.cs.length ? 'Pick up to 4 channels. You hear them live; record them on the DAW tracks below.' : 'No channels shared yet. In Live: Settings → Link → Link Audio on (Live 12.4+); every track and the Main output show up here. On iPhone or iPad: the LinkEffekt plug-in in AUM.'))
        : h('p', {class: 'lbl'}, 'Streams audio from Live, Move, Note or LinkEffekt on the same Wi-Fi. Turning it on also sets the clock to follow Link.'));
  }
  function start() {
    if (!App.linkUse('audio', true)) return App.toast('Link Audio couldn\'t start');
    L.on = true; N.linkMonitor(L.mon); N.linkMonitorOut?.(L.out);
    if (Clock.src !== 'link') document.querySelector('#t-more [data-s="link"]')?.click();
    App.DAWFx?.all();
    L.slots.forEach((id, i) => { if (id) N.linkListenSlot?.(i, id) });
    clearInterval(L.timer); L.timer = setInterval(poll, 1000); poll(); drawAudio(); drawClock();
  }
  function stop() {
    for (let i = 0; i < 4; i++) N.linkListenSlot?.(i, '');
    App.linkUse('audio', false); L.on = false; clearInterval(L.timer); drawAudio();
  }
  function setSlot(i, id) {
    L.slots[i] = id; store.set('link.slots', L.slots);
    const ok = N.linkListenSlot?.(i, id || '');
    const c = L.cs.find(x => x.id === id);
    if (id && ok) { App.DAWFx?.send(i); App.DAW?.setName(i, c?.name || 'Input ' + (i + 1)); App.toast((L.mon ? '🎧 Hearing ' : 'Input ' + (i + 1) + ': ') + (c?.name || 'channel')) }
    else if (id) App.toast('Couldn\'t connect to that channel');
  }
  function poll() {
    let cs = []; try { cs = JSON.parse(N.linkChannels()) } catch {}
    const key = cs.map(c => c.id + c.name).join();
    if (key !== L.key) {
      L.key = key; L.cs = cs;
      L.slots.forEach((id, i) => { const c = cs.find(x => x.id === id); if (c) { N.linkListenSlot?.(i, id); App.DAW?.setName(i, c.name) } });   // a channel that came back
      if (App.tab === 'link') drawAudio();
    }
  }
  window.__link = (ev, a, b, c, d) => {
    if (ev === 'lvl') { const pk = Array.isArray(a) ? a : [a]; pk.forEach((p, i) => { const m = meters[i]; if (m) m.style.width = p < 0 ? '0' : Math.min(100, Math.sqrt(p / 32768) * 100) + '%' }) }
    else if (ev === 'rec') App.toast(b || 'Link recording stopped');
    else if (ev === 'route') { L.route = a; const el = $('lkRoute'); if (el) el.textContent = a; if (/won't/.test(a)) App.toast(a, 4000) }
  };
  App.LinkIn = {get listening() { return L.on && L.slots.some(Boolean) }, slotOn: i => L.on && !!L.slots[i], slotName: i => L.cs.find(c => c.id === L.slots[i])?.name || ''};

  App.shows.link = () => { drawClock(); drawAudio(); App.DAW?.show() };
  App.wheels.link = d => { if (Clock.src === 'int') Clock.setBpm(Clock.bpm + d) };
})();
