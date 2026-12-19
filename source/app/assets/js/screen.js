/* Dream Deck (CONF): let a phone show and drive this Eepy Pal over Wi-Fi.
   Broadcast to Link (LINK tab): send what other apps on this device play as a Link Audio channel. */
(() => {
  const {$, h, store} = App;
  const N = App.native;
  if (!N) return;

  /* ---------- Dream Deck ---------- */
  const box = h('div', {id: 'scrBox'});
  const more = $('t-more');
  const anchor = [...more.children].find(e => e.tagName === 'H3' && /R1 buttons/.test(e.textContent));
  const head = h('h3', {}, '🌙 Dream Deck (on your phone)');
  if (anchor) { more.insertBefore(head, anchor); more.insertBefore(box, anchor) } else more.append(head, box);
  let S = {};
  const info = () => { try { S = JSON.parse(N.screenInfo?.() || '{}') } catch { S = {} } };
  function draw() {
    if (!N.screenInfo) return box.replaceChildren(h('p', {class: 'lbl'}, 'Needs the newest Eepy Pal.'));
    info();
    const phoneBox = S.phone && N.dreamDeck ? h('div', {},
      h('p', {class: 'lbl'}, 'Watch and play your R1 from this phone:'),
      h('div', {class: 'row'},
        h('button', {class: 'loopbig', onclick: () => { const r = N.dreamDeck('open'); if (r !== 'ok') App.toast(r, 3500) }}, '🌙 Open Dream Deck'),
        h('button', {onclick: () => { const r = N.dreamDeck('pin'); App.toast(r === 'asked' ? 'Tap "Add" to put Dream Deck on your home screen' : r, 3500) }}, '+ Home screen')),
      h('p', {class: 'lbl'}, 'Turning it on below is only for letting another phone watch THIS device.')) : '';
    box.replaceChildren(phoneBox,
      h('button', {class: 'loopbig' + (S.on ? ' on' : ''), onclick: () => { S = JSON.parse(N.screenSet(!S.on) || '{}'); draw() }}, S.on ? '🌙 Dream Deck is ON' : '🌙 Turn on Dream Deck'),
      S.on ? h('div', {},
        S.viewer ? h('p', {class: 'lbl'}, '👀 ' + S.viewer + ' is watching and can play this screen.') : '',
        h('div', {class: 'lbl'}, 'Code for a new phone'), h('div', {class: 'sharepin'}, S.pin || '----'),
        h('p', {class: 'lbl'}, 'Address: ' + (S.ip || 'not on Wi-Fi') + ' · R1 ' + (S.id || '')),
        h('p', {class: 'lbl'}, 'On the phone: install this same Eepy Pal, open the orange Dream Deck icon, tap this R1 and enter the code. After that it connects by itself.'),
        S.paired ? h('button', {onclick: () => { N.screenForget(); App.toast('Phones unpaired: they need the code again'); draw() }}, 'Unpair ' + S.paired + ' phone' + (S.paired > 1 ? 's' : '')) : '')
        : h('p', {class: 'lbl'}, 'Shows this screen on a phone, live, and lets the phone tap, slide, turn the wheel and press the side button. Same Wi-Fi only; a phone needs the code once.'));
  }
  window.__screen = name => { App.Remote?.use('deck', !!name); draw(); App.toast(name ? '📱 ' + name + ' connected' : '📱 Phone disconnected', 1800) };
  setInterval(() => { if (App.tab === 'more' && S.on) { const v = S.viewer, p = S.pin; info(); if (S.viewer !== v || S.pin !== p) draw() } }, 3000);
  draw();

  /* ---------- Broadcast to Link ---------- */
  const lk = $('t-link'); if (!lk) return;
  const bc = h('div', {id: 'castBox'});
  const dawHead = [...lk.children].find(e => e.tagName === 'H3' && /DAW/.test(e.textContent));
  const bHead = h('h3', {}, '📡 Broadcast this device');
  if (dawHead) { lk.insertBefore(bHead, dawHead); lk.insertBefore(bc, dawHead) } else lk.append(bHead, bc);
  const C = {on: false, st: '', lvl: 0, msg: ''};
  try { const i = JSON.parse(N.linkCastInfo?.() || '{}'); C.on = !!i.on; C.name = i.name; if (C.on) App.linkUse('cast', true) } catch {}
  let meter;
  function drawCast() {
    if (!N.linkCastSet || !N.linkAvailable?.()) return bc.replaceChildren(h('p', {class: 'lbl'}, 'Needs Link Audio in this build.'));
    const name = h('input', {value: C.name || 'Phone', maxLength: 40, 'aria-label': 'Channel name'});
    name.onchange = () => { C.name = name.value.trim() || 'Phone'; N.linkCastName(C.name) };
    meter = h('i');
    bc.replaceChildren(
      h('div', {class: 'row'},
        h('button', {class: C.on ? 'on' : '', onclick: () => toggle(name.value.trim())}, C.on ? '📡 Broadcasting' : '📡 Broadcast'),
        name),
      C.on ? h('div', {class: 'lkrow'}, h('b', {}, '↗'), h('span', {class: 'lbl'}, C.st === 'sending' ? 'Sending to Link' : 'On: waiting for someone to pick this channel'), h('div', {class: 'meter'}, meter)) : '',
      C.msg ? h('p', {class: 'lbl bad'}, C.msg) : '',
      h('p', {class: 'lbl'}, 'Sends what other apps on this device play (a synth, a drum app…) as a Link Audio channel. On the R1: LINK → turn on Link Audio → pick "' + (C.name || 'Phone') + '" as an input. Live 12.4+ sees it too. Android asks once to allow capture; apps that block capture send silence.'));
  }
  function toggle(n) {
    C.msg = '';
    if (C.on) { N.linkCastSet(false, n); C.on = false; App.linkUse('cast', false); return drawCast() }
    if (!App.linkUse('cast', true)) { C.msg = 'Link couldn\'t start'; return drawCast() }   // keeps Link alive while broadcasting
    const r = N.linkCastSet(true, n);
    if (r !== 'on' && r !== 'asking') App.linkUse('cast', false);
    if (r === 'on') C.on = true;
    else if (r === 'asking') C.msg = 'Allow capture in the box Android shows. It starts by itself after.';
    else C.msg = r;
    drawCast();
  }
  window.__linkCast = (st, lvl) => {
    if (st === 'sending' || st === 'on') {
      const was = C.on && C.st === st; C.on = true; C.st = st;
      if (meter && was) { meter.style.width = Math.min(100, Math.round(Math.sqrt(lvl) * 100)) + '%'; return }
      C.msg = '';
    } else if (st === 'off') C.on = false;
    else if (st === 'denied') { C.on = false; App.linkUse('cast', false); C.msg = 'Capture wasn\'t allowed, so there\'s nothing to send.' }
    else if (st === 'error') { C.on = false; App.linkUse('cast', false); C.msg = 'Broadcast stopped (Link was turned off or capture ended).' }
    else if (st.startsWith('error:')) { C.on = false; App.linkUse('cast', false); C.msg = st.slice(6) }
    drawCast();
    if (meter && st === 'sending') meter.style.width = Math.min(100, Math.round(Math.sqrt(lvl) * 100)) + '%';
  };
  drawCast();
})();
