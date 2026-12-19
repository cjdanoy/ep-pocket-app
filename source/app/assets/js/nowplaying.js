/* Now playing: a small chip in the top bar while radio, a saved sound, a clip, a Dig record or a phrase
   preview is playing. Tap it to stop (the newest first; Dig pauses where it was). */
(() => {
  const {$, h} = App;
  const list = [];                                   // {id, label, stop}
  const chip = h('button', {id: 'npChip', class: 'npchip', hidden: true, 'aria-label': 'Stop what is playing'});
  $('rot').before(chip);
  function draw() {
    const t = list[list.length - 1];
    chip.hidden = !t;
    if (t) chip.textContent = '⏸ ' + t.label + (list.length > 1 ? ' +' + (list.length - 1) : '');
  }
  chip.onclick = () => { const t = list.pop(); draw(); try { t?.stop() } catch {} };
  App.NowPlaying = {
    set(id, label, stop) { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); list.push({id, label: String(label || '').slice(0, 16), stop}); draw() },
    clear(id) { const i = list.findIndex(x => x.id === id); if (i >= 0) { list.splice(i, 1); draw() } },
    get list() { return list.map(x => x.id) }
  };
})();
