/* 🔪 Chops as an instrument: any note source (Play's chord keys, SEQ's Mel/Chd tracks, Gen, the library)
   can play the slices in a Saved folder, e.g. a clip you chopped.
     In order  – each note picks a slice (C2 = slice 1, C#2 = slice 2 … wrapping round)
     Random    – every hit grabs a random slice
     Pitched   – one slice played up and down the keyboard (C4 = as recorded) */
(() => {
  const {store, clamp} = App;
  const C = Object.assign({folder: '', mode: 'order', slice: 0, seq: false}, store.get('chopinst', {}));
  const save = () => store.set('chopinst', C);
  const folders = () => { const f = new Map(); for (const s of App.Lib.list()) if (s.folder) f.set(s.folder, (f.get(s.folder) || 0) + 1); return [...f] };
  const ids = () => App.Lib.list().filter(s => C.folder === '★' ? s.fav : s.folder === C.folder).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true})).map(s => s.id);
  const live = new Map();                       // pitched mode: cut a slice when its note ends
  function hit(n, vel, delay = 0, lenMs = 0) {
    const L = ids(); if (!L.length) return;
    delay = App.lead(delay);
    const g = clamp(vel / 127, 0.05, 1.2);
    if (C.mode === 'pitched') {
      const id = L[clamp(C.slice, 0, L.length - 1)], rate = Math.pow(2, (n - 60) / 12);
      App.Lib.play(id, g, delay, 0, null, rate).then(src => { if (src && lenMs) { try { src.stop(App.ac().currentTime + (delay + lenMs) / 1000 + 0.03) } catch {} } });
      return;
    }
    const id = C.mode === 'random' ? L[Math.floor(Math.random() * L.length)] : L[((n - 36) % L.length + L.length) % L.length];
    App.Lib.play(id, g, delay);
  }
  App.ChopInst = {
    hit, folders, get count() { return ids().length },
    get folder() { return C.folder }, set folder(f) { C.folder = f || ''; save() },
    get mode() { return C.mode }, set mode(m) { C.mode = m; save() },
    get slice() { return C.slice }, set slice(i) { C.slice = i; save() },
    get seq() { return !!C.seq && !!C.folder }, set seq(v) { C.seq = !!v; save() },
    /** a folder picker + mode switch, used wherever chops can be chosen */
    picker() {
      const {h} = App;
      const fs = folders();
      const sel = h('select', {'aria-label': 'Chop folder'}, h('option', {value: ''}, fs.length ? '— pick a folder of chops —' : 'No folders yet: chop a clip first'),
        ...fs.map(([f, n]) => h('option', {value: f, selected: C.folder === f}, '📂 ' + f + ' · ' + n)),
        App.Lib.list().some(s => s.fav) ? h('option', {value: '★', selected: C.folder === '★'}, '★ Favorites') : '');
      sel.onchange = () => { C.folder = sel.value; save(); if (C.folder) [0, 2, 4].forEach((k, i) => setTimeout(() => hit(36 + k, 110), i * 220)) };
      const seg = h('div', {class: 'seg'}, ...[['order', 'In order'], ['random', 'Random'], ['pitched', 'Pitched']].map(([v, t]) => h('button', {'aria-pressed': String(C.mode === v), onclick: e => { C.mode = v; save(); for (const x of e.currentTarget.parentNode.children) x.setAttribute('aria-pressed', String(x === e.currentTarget)) }}, t)));
      return h('div', {class: 'chopick'}, sel, seg);
    }
  };
})();
