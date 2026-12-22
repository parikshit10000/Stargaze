// jsdom checks for inject/sky.js. jsdom is a devDependency (npm install), or
//   NODE_PATH=<folder with node_modules/jsdom> node vscode-extension/test/sky.test.js
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch (e) {
  if (e && e.code !== 'MODULE_NOT_FOUND') throw e;
  console.log('SKIP: jsdom not installed. Run npm install.');
  process.exit(process.env.CI ? 1 : 0);
}
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'inject', 'sky.js'), 'utf8')
  .split('__SERVER__').join('http://127.0.0.1:48777');

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Look every 15 ms for up to `ms`: the first time `fn` holds, in ms after `from` (-1: never).
const watch = async (fn, ms, from) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return Date.now() - from; await sleep(15); }
  return -1;
};
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// ---- reading the sky's own CSS (jsdom's CSSOM)
// Style rules, with the ones inside @media opened up.
const cssRules = sheet => [...sheet.cssRules].flatMap(r => (r.media && r.cssRules ? [...r.cssRules] : [r])).filter(r => r.selectorText != null);
// The rules that reach this element (a selector jsdom cannot test counts as no match).
const reaching = (el, sheet) => cssRules(sheet).filter(r => { try { return el.matches(r.selectorText); } catch (e) { return false; } });
// Some jsdom versions keep only the `animation` shorthand: read the parts from it.
const anim = (style, prop) => {
  const own = style.getPropertyValue(prop);
  if (own) return own;
  const words = style.getPropertyValue('animation').trim().match(/[^\s(]+(?:\([^)]*\))?/g) || [];
  if (!words.length) return '';
  if (prop === 'animation-duration') return words.find(x => /^[\d.]+m?s$/.test(x)) || '';
  if (prop === 'animation-iteration-count') return words.includes('infinite') ? 'infinite' : '1';
  if (prop === 'animation-timing-function') return words.find(x => /^(ease|linear|cubic|steps)/.test(x)) || 'ease';
  if (prop === 'animation-direction') return words.find(x => /alternate|reverse/.test(x)) || 'normal';
  return words[0];
};
const secs = v => { const m = /^(-?[\d.]+)(m?s)$/.exec(String(v).trim()); return m ? +m[1] / (m[2] === 'ms' ? 1000 : 1) : NaN; };
// A breath's curve: slow at both ends and the same up as down, like a sine.
// CSS ease-in-out is cubic-bezier(.42,0,.58,1); a true sine is about (.37,0,.63,1).
const sineLike = c => {
  const b = c === 'ease-in-out' ? [0.42, 0, 0.58, 1] : ((/^cubic-bezier\(([^)]*)\)$/.exec(c) || [])[1] || '').split(',').map(Number);
  if (b.length !== 4 || b.some(n => !Number.isFinite(n))) return false;
  return Math.abs(b[1]) <= 0.05 && Math.abs(b[3] - 1) <= 0.05 && Math.abs(b[0] + b[2] - 1) <= 0.05 && b[0] >= 0.3;
};
// One loop as a breath: the time for a full rise and fall, its curve, and
// whether it ends where it starts (round-trip keyframes, or back and forth).
const breath = (r, sheet) => {
  const s = r.style, name = anim(s, 'animation-name');
  const kf = [...sheet.cssRules].find(k => k.name === name && k.cssRules);
  const keys = f => f.keyText.split(',').map(x => x.trim());
  const there = !!kf && [...kf.cssRules].some(f => keys(f).includes('0%') && keys(f).includes('100%'));
  const back = /alternate/.test(anim(s, 'animation-direction'));
  return { s: secs(anim(s, 'animation-duration')) * (back && !there ? 2 : 1), curve: anim(s, 'animation-timing-function'), smooth: there || back };
};

const PAGE = `<body class="__THEME__"><div id="root">
  <div class="messages"><div data-testid="assistant-message"><p>Hello there.</p></div></div>
  <img alt="Claude status: Working · 2:14" id="strip">
  <form id="composer"><fieldset class="inputContainer_x">
    <div role="textbox" aria-label="Message input" contenteditable="true" id="input"></div>
    <button type="button" aria-label="Voice dictation" class="micButton_x"></button>
  </fieldset></form></div></body>`;

function payload(over) {
  return Object.assign({ v: 1, session: 's1', cwd: 'C:/x', seq: 1, phase: 'idle', mood: 'neutral', contextPct: 10,
    tasks: null, helpers: [], filesChanged: 0, turnStartedAt: 1000 }, over || {});
}

// A fresh page with a fake companion server, fake ResizeObserver/matchMedia,
// and bookkeeping of every timer and listener the script makes.
function boot(opts) {
  opts = opts || {};
  let html = PAGE.replace('__THEME__', opts.theme || 'vscode-dark');
  if (opts.nonce) html = html.replace('<div id="root">', '<script nonce="' + opts.nonce + '"></script><div id="root">');
  if (opts.noForm) html = html.replace(/<form[\s\S]*<\/form>/, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  if (opts.sessionList) w.IS_SESSION_LIST_ONLY = true;
  const t = { timers: new Set(), listeners: new Map(), ros: [], fetches: [], fetchOpts: [] };
  const st = w.setTimeout.bind(w), ct = w.clearTimeout.bind(w), si = w.setInterval.bind(w), ci = w.clearInterval.bind(w);
  w.setTimeout = (fn, ms) => { const id = st(() => { t.timers.delete(id); fn(); }, ms); t.timers.add(id); return id; };
  w.clearTimeout = id => { t.timers.delete(id); ct(id); };
  w.setInterval = (fn, ms) => { const id = si(fn, ms); t.timers.add('i' + id); return id; };
  w.clearInterval = id => { t.timers.delete('i' + id); ci(id); };
  const key = (target, type, fn, o) => [target === w ? 'window' : target === w.document ? 'document' : 'other', type, !!(o === true || (o && o.capture))];
  const add = w.EventTarget.prototype.addEventListener, rem = w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener = function (type, fn, o) {
    // jsdom itself listens for these on the document; sky.js never does.
    if (this === w.document && /^mouse(over|out)$/.test(type)) return add.call(this, type, fn, o);
    const k = key(this, type, fn, o).join('|'); if (!t.listeners.has(k)) t.listeners.set(k, new Set());
    t.listeners.get(k).add(fn); return add.call(this, type, fn, o);
  };
  w.EventTarget.prototype.removeEventListener = function (type, fn, o) {
    const k = key(this, type, fn, o).join('|'); if (t.listeners.has(k)) t.listeners.get(k).delete(fn);
    return rem.call(this, type, fn, o);
  };
  t.liveListeners = () => [...t.listeners.values()].reduce((n, s) => n + s.size, 0);
  w.ResizeObserver = class { constructor(cb) { this.cb = cb; this.els = []; this.on = true; t.ros.push(this); }
    observe(el) { this.els.push(el); } disconnect() { this.on = false; this.els = []; } };
  const mq = new w.EventTarget(); mq.matches = !!opts.reduce;
  w.matchMedia = q => (/reduce/.test(q) ? mq : Object.assign(new w.EventTarget(), { matches: false }));
  // Canvas: jsdom has none, so a fake one that counts paints and keeps the pixels.
  t.paints = [];
  w.HTMLCanvasElement.prototype.getContext = opts.noCanvas ? () => null : function () {
    return { createImageData: (cw, ch) => ({ width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) }), putImageData: im => t.paints.push(im) };
  };
  // Layout: jsdom has none, so give the composer and strip real-looking boxes.
  w.innerHeight = 820; w.innerWidth = 420;
  t.formTop = 700;
  const rect = (top, h) => ({ top, bottom: top + h, left: 0, right: 420, width: 420, height: h, x: 0, y: top });
  w.Element.prototype.getClientRects = function () { return [1]; };
  const form = w.document.getElementById('composer');
  // t.formBox: optional left/right/width for the composer (default: full width).
  if (form) form.getBoundingClientRect = () => Object.assign(rect(t.formTop, 120), t.formBox || {});
  // t.stripTop: where the strip is (null = just above the composer).
  t.stripTop = null;
  w.document.getElementById('strip').getBoundingClientRect = () => rect(t.stripTop == null ? t.formTop - 76 : t.stripTop, 70);
  // The server: a reply built from `t.state`, `t.config`, `t.events`.
  t.state = payload(); t.config = { enabled: true, animations: true, dim: 0, flash: true }; t.events = []; t.nextId = 1;
  t.emit = (kind, ageMs, session) => t.events.push({ id: t.nextId++, kind, at: Date.now() - (ageMs || 0), session: session || 's1' });
  w.fetch = (url, o) => {
    t.fetches.push(url);
    t.fetchOpts.push(o || {});
    if (t.hang) return new Promise(() => {});              // a request that never comes back
    if (t.down) return Promise.reject(new Error('down'));
    const since = +String(url).split('since=')[1] || 0;
    let reply = { state: t.state, events: t.events.filter(e => e.id > since), lastId: t.nextId - 1, config: t.config, now: Date.now() };
    if (t.poison) reply = { get state() { throw new Error('boom'); }, events: [], lastId: 0, config: t.config, now: Date.now() };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(reply) });
  };
  w.eval(SRC);
  const $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
  const stars = () => { const el = $$('#cra-sky .cra-stars:not(.cra-out)').pop(); if (!el) return -1;
    const svg = decodeURIComponent(el.style.backgroundImage.replace(/^url\("data:image\/svg\+xml,/, '').replace(/"\)$/, ''));
    const g = svg.split('<g id="s">')[1].split('</g>')[0]; return (g.match(/<circle/g) || []).length; };
  return { w, t, $, $$, stars, mq, close: () => w.close() };
}

(async () => {
  // ---------------------------------------------------------------- theme
  {
    const p = boot({ theme: 'vscode-light' }); await sleep(80);
    ok(!p.$('#cra-sky') && p.t.fetches.length === 0, 'light theme: no layer, no polling');
    p.w.document.body.className = 'vscode-high-contrast'; await sleep(80);
    ok(!p.$('#cra-sky') && p.t.fetches.length === 0, 'high-contrast theme: still nothing');
    p.w.document.body.className = 'vscode-dark'; await sleep(120);
    ok(!!p.$('#cra-sky') && p.t.fetches.length >= 1, 'switching to a dark theme brings the sky');
    const sky = p.$('#cra-sky');
    ok(sky.getAttribute('aria-hidden') === 'true' && /pointer-events:none/.test(p.$('#cra-sky style').textContent.replace(/\s/g, '')),
      'layer is aria-hidden and click-through');
    p.w.document.body.className = 'vscode-light'; await sleep(80);
    const n = p.t.fetches.length; await sleep(1300);
    ok(!p.$('#cra-sky') && p.t.fetches.length === n, 'back to light: layer gone and polling stops');
    p.close();
  }

  // ---------------------------------------------------------------- stars + tints
  {
    const p = boot(); await sleep(80);
    ok(p.$('#cra-sky').dataset.stars === '40' && p.stars() === 40, 'contextPct null/10 -> 40 stars: ' + p.stars());
    const want = { 0: 14, 40: 118, 70: 196, 95: 261, 100: 274 };
    for (const pct of [0, 40, 70, 95, 100]) {
      p.t.state = payload({ contextPct: pct }); await sleep(1100);
      ok(p.stars() === want[pct] && p.$('#cra-sky').dataset.stars === String(want[pct]), `${pct}% -> ${want[pct]} stars (got ${p.stars()})`);
    }
    await sleep(1400);
    ok(p.$$('#cra-sky .cra-stars').length === 1, 'after the fade only one star picture is left');
    p.t.state = payload({ contextPct: 40 }); await sleep(1100);
    const op = s => +p.$('#cra-sky ' + s).style.opacity;
    ok(op('.cra-milky') === 0 && op('.cra-warm') === 0 && op('.cra-red') === 0, '40%: no Milky Way, no tints');
    p.t.state = payload({ contextPct: 70 }); await sleep(1100);
    ok(op('.cra-milky') > 0.1 && op('.cra-milky') < 0.2 && op('.cra-warm') === 0, '70%: a faint Milky Way');
    p.t.state = payload({ contextPct: 90 }); await sleep(1100);
    ok(op('.cra-warm') > 0 && op('.cra-red') === 0, '90%: warm tint, not red');
    p.t.state = payload({ contextPct: 100 }); await sleep(1100);
    ok(op('.cra-red') === 1 && Math.abs(op('.cra-milky') - 0.28) < 0.001, '100%: red tint, Milky Way at .28');
    p.t.config = Object.assign({}, p.t.config, { dim: 50 }); await sleep(1100);
    ok(+p.$('#cra-sky').style.opacity === 0.5, 'dim 50 halves the layer');
    ok(+p.$('#cra-deep').style.opacity === 0.5, 'and the deep navy under it');
    p.close();
  }

  // ---------------------------------------------------------------- the deep, the nebula, star sizes
  {
    const p = boot(); await sleep(80);
    const svg = () => decodeURIComponent(p.$$('#cra-sky .cra-stars:not(.cra-out)').pop().style.backgroundImage);
    const far = () => decodeURIComponent(p.$$('#cra-sky .cra-far:not(.cra-out)').pop().style.backgroundImage);
    const group = id => (id === 'f' ? far() : svg()).split('<g id="' + id + '">')[1].split('</g>')[0];
    const deep = p.$('#cra-deep'), css = p.$('#cra-sky style').textContent;
    ok(deep && deep.getAttribute('aria-hidden') === 'true' && /^path\(evenodd,/.test(deep.style.clipPath || '') && /#cra-deep\{[^}]*pointer-events:none[^}]*mix-blend-mode:difference/.test(css),
      'the deep: click-through, aria-hidden, cut out where the message box is (the context wheel is not under it)');
    ok(p.t.paints.length === 3, 'two cloud layers and the Milky Way are painted once: ' + p.t.paints.length);
    const [neb, blu, mil] = p.t.paints;
    const max = im => im.data.reduce((m, v, i) => (i % 4 === 3 ? m : Math.max(m, v)), 0);
    ok(max(neb) > 20 && max(neb) <= 80, 'nebula: there, and low contrast (brightest channel ' + max(neb) + ' of 255)');
    ok(max(mil) * 0.28 <= 70, 'Milky Way at its fullest adds at most 70 of 255 (' + Math.round(max(mil) * 0.28) + ')');
    // The worst spot of all layers together, under the panel's #ccc words (screen
    // blending lightens both): still readable, wherever the drift puts them.
    const peak = (im, add) => { const o = [0, 0, 0]; for (let i = 0; i < im.data.length; i += 4) for (let c = 0; c < 3; c++) o[c] = Math.max(o[c], add(im.data, i, c)); return o; };
    const pn = peak(neb, (d, i, c) => d[i + c]), pb = peak(blu, (d, i, c) => d[i + c] * d[i + 3] / 255), pm = peak(mil, (d, i, c) => d[i + c] * 0.28);
    const screen = (...v) => 255 * (1 - v.reduce((m, x) => m * (1 - x / 255), 1));
    const lum = v => { const f = v.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const back = [0, 1, 2].map(c => screen(pn[c], pb[c], pm[c])), word = back.map(v => screen(v, 190));
    const ratio = (lum(word) + 0.05) / (lum(back) + 0.05);
    ok(ratio >= 4.5, 'words on the brightest possible spot keep 4.5 to 1 contrast (' + ratio.toFixed(1) + ')');
    const s10 = group('s'), f10 = group('f');
    p.t.state = payload({ contextPct: 60 }); await sleep(1100);
    ok(p.t.paints.length === 3, 'a fuller chat does not repaint the clouds');
    ok(group('s').startsWith(s10), 'fuller chat: every old star stays exactly where it was');
    const dots = f => (f.match(/M/g) || []).length;
    ok(dots(group('f')) > dots(f10) && dots(f10) > 0, 'far stars grow with the fill too (' + dots(f10) + ' -> ' + dots(group('f')) + ')');
    const rs = [...group('s').matchAll(/ r="([\d.]+)"/g)].map(m => +m[1]);
    const big = rs.filter(r => r >= 1.2).length, small = rs.filter(r => r <= 0.95).length;
    ok(big > 0 && small > big * 5 && rs.length > big + small, 'three sizes, most of them small (' + small + ' small, ' + (rs.length - big - small) + ' medium, ' + big + ' bright)');
    ok((group('h').match(/<circle/g) || []).length === big, 'only the bright ones have a halo');
    ok(!/filter:blur/.test(css.replace(/#cra-sky \.cra-aurora\{[^}]*\}/, '')), 'no filter on anything that stays (only the 4 s aurora)');
    p.w.document.body.className = 'vscode-light'; await sleep(80);
    ok(!p.$('#cra-deep') && !p.$('#cra-sky'), 'light theme: the deep goes with the sky');
    p.close();
    const q = boot({ noCanvas: true }); await sleep(80);
    ok(!!q.$('#cra-sky') && q.stars() === 40, 'no canvas: the stars still show');
    q.close();
  }

  // ---------------------------------------------------------------- warm tint and Milky Way hold still
  // They are background: a one-time fade when the chat fills, never a loop.
  {
    const p = boot(); await sleep(80);
    p.t.state = payload({ contextPct: 90 }); await sleep(1100);
    const sheet = p.$('#cra-sky style').sheet;
    for (const [cls, what] of [['.cra-warm', 'warm tint'], ['.cra-milky', 'Milky Way']]) {
      const el = p.$('#cra-sky ' + cls);
      const hit = reaching(el, sheet);
      const moves = hit.map(r => anim(r.style, 'animation-name')).filter(n => n && n !== 'none');
      const fades = hit.map(r => r.style.getPropertyValue('transition-property') || r.style.getPropertyValue('transition').split(' ')[0]).filter(x => x && x !== 'none');
      ok(+el.style.opacity > 0 && moves.length === 0 && !el.style.animationName && fades.length > 0 && fades.every(x => x === 'opacity'),
        what + ': no loop, only a one-time fade (animation ' + (moves.join() || 'none') + ', fade ' + fades.join() + ')');
    }
    const look = () => p.$('#cra-sky .cra-warm').style.opacity + '/' + p.$('#cra-sky .cra-milky').style.opacity;
    const seen = new Set();
    for (let i = 0; i < 5; i++) { seen.add(look()); await sleep(300); }
    ok(seen.size === 1, 'warm tint and Milky Way keep one brightness while nothing changes (' + [...seen].join(', ') + ')');
    p.close();
  }

  // ---------------------------------------------------------------- layout
  {
    const p = boot(); await sleep(80);
    const front = () => p.$('#cra-sky .cra-front').style.bottom, cut = () => p.$('#cra-sky').style.clipPath || '';
    const look = () => p.$('#cra-sky .cra-stars').style.backgroundImage + p.$('#cra-sky .cra-far').style.backgroundImage;
    ok(!p.$('#cra-sky').style.bottom && front() === '120px', 'the sky fills the panel; the moments play above the composer: ' + front());
    const was = look(), cutWas = cut(), painted = p.t.paints.length;
    const ro = p.t.ros.find(r => r.on);
    ok(ro && ro.els[0] === p.$('#composer'), 'a ResizeObserver watches the composer');
    p.t.formTop = 600; ro.cb([]);
    ok(front() === '220px' && cut() !== cutWas && /^path\(evenodd,/.test(cut()), 'composer grows -> the cut-out follows it: ' + front());
    await sleep(700);
    ok(p.t.paints.length === painted && look() === was, 'composer grows -> no star or cloud moves, nothing is painted again');
    // The floor light follows the composer's box, not the window width.
    p.w.innerWidth = 1920;
    p.t.formBox = { left: 700, right: 1150, width: 450 };
    ro.cb([]);
    const fl = p.$('#cra-sky .cra-floor');
    const fw = parseFloat(fl.style.width), fx = parseFloat(fl.style.left);
    ok(fl.style.display !== 'none' && fw > 450 && fw <= Math.ceil(450 * 1.3) && fw < 1920 * 0.5,
      'floor light width follows the composer (<= 1.3x): ' + fl.style.width);
    ok(Math.abs(fx + fw / 2 - 925) <= 1, 'floor light is centred on the composer: left ' + fl.style.left);
    ok(fl.style.right === 'auto', 'floor light is not stretched to the right edge');
    // A docked side pane: the chat column (body here) ends at 1000 px.
    p.w.document.body.getBoundingClientRect = () => ({ top: 0, bottom: 820, left: 0, right: 1000, width: 1000, height: 820, x: 0, y: 0 });
    ro.cb([]);
    ok(parseFloat(fl.style.left) + parseFloat(fl.style.width) <= 1000 + 1 && Math.abs(parseFloat(fl.style.left) + parseFloat(fl.style.width) / 2 - 925) <= 1,
      'floor light stays inside the chat column, still centred: ' + fl.style.left + ' + ' + fl.style.width);
    ok(/\[data-floor="his"\] \.cra-floor\{[^}]*mask-image:linear-gradient/.test(p.$('#cra-sky style').textContent),
      'his-turn light fades out above the composer edge (no hard line)');
    p.$('#composer').remove(); await sleep(1100);
    ok(front() === '0px' && cut() === 'none', 'no composer -> the sky covers the panel');
    ok(p.$('#cra-sky .cra-floor').style.display === 'none', 'no composer -> no floor light (not a full-width band)');
    p.close();
  }

  // ---------------------------------------------------------------- config
  {
    const p = boot(); await sleep(80);
    p.t.config = Object.assign({}, p.t.config, { enabled: false }); await sleep(1100);
    ok(!p.$('#cra-sky'), 'enabled:false removes the layer');
    const n = p.t.fetches.length; await sleep(1500);
    ok(p.t.fetches.length === n, 'while off it polls slowly (5 s)');
    p.t.config = Object.assign({}, p.t.config, { enabled: true }); await sleep(4200);
    ok(!!p.$('#cra-sky'), 'enabled again -> the sky returns');
    p.close();
  }

  // ---------------------------------------------------------------- floor light, breathing, waiting
  {
    const p = boot(); await sleep(80);
    const sky = () => p.$('#cra-sky');
    ok(sky().dataset.floor === 'his' && sky().dataset.glow === 'warm', 'idle: warm floor light at the composer');
    p.t.state = payload({ phase: 'thinking' }); await sleep(1100);
    ok(sky().dataset.floor === 'claude' && sky().dataset.glow === 'think' && !sky().classList.contains('cra-breathe'),
      'thinking: light moves up to the strip, the sky does not breathe (the strip does)');
    // layer bottom 700, strip top 624: centre at 624 + 8 = 632, so 700 - 632 = 68 px up.
    ok(p.$('#cra-sky .cra-floor').style.transform === 'translateY(-68px)', 'floor centre sits on the strip top edge + 8 px: ' + p.$('#cra-sky .cra-floor').style.transform);
    p.t.state = payload({ phase: 'working' }); await sleep(1100);
    ok(sky().dataset.glow === 'work' && !sky().classList.contains('cra-breathe'), 'working: coral light, no breathing');
    await sleep(3000);
    ok(p.$$('#cra-sky .cra-streak').length === 1, 'working: a flow streak passes');
    p.t.state = payload({ phase: 'waiting', waitingFor: 'permission' }); await sleep(1100);
    ok(sky().dataset.floor === 'his' && sky().dataset.glow === 'wait' && sky().classList.contains('cra-wait'),
      'waiting: amber light at the floor, everything else held');
    const amber = p.w.getComputedStyle(p.$('#cra-sky .cra-g-wait'));
    ok(amber.opacity === '1' && (!amber.animationName || amber.animationName === 'none'),
      'waiting: the amber light shows, and holds steady (opacity ' + amber.opacity + ', animation ' + (amber.animationName || 'none') + ')');
    ok(p.$$('#cra-sky .cra-streak').length === 0, 'waiting: streaks stop');
    p.t.state = payload({ phase: 'done', mood: 'bad' }); await sleep(1100);
    ok(sky().dataset.glow === 'warm' && p.$('#cra-sky .cra-mood').style.opacity === '1' && p.$('#cra-sky .cra-cool').style.opacity === '0',
      'mood bad at Done: no cool wash (the crab has no droop there, so it would be colour alone)');
    p.t.state = payload({ phase: 'working', mood: 'bad' }); await sleep(1100);
    ok(p.$('#cra-sky .cra-mood').style.opacity === '0.85' && p.$('#cra-sky .cra-cool').style.opacity === '1',
      'mood bad while working: cooler and 15% dimmer, with the crab\'s droop');
    p.t.state = payload({ phase: 'done', mood: 'good' }); await sleep(1100);
    ok(p.$('#cra-sky .cra-mood').style.opacity === '1' && p.$('#cra-sky .cra-cool').style.opacity === '0', 'mood back: normal');
    p.close();
  }

  // ---------------------------------------------------------------- moments
  {
    const p = boot(); await sleep(80);
    const count = s => p.$$('#cra-sky ' + s).length;
    const lastAt = () => p.t.events[p.t.events.length - 1].at;
    // One cue at a time: every moment waits until 1.6 s after its event.
    p.t.emit('reply-done');
    ok(await watch(() => count('.cra-met') > 0, 3200, lastAt()) < 0, 'reply-done with the strip on screen: no meteor (the strip hops instead)');
    ok(/since=1$/.test(p.t.fetches[p.t.fetches.length - 1]), 'polls with since=lastId: ' + p.t.fetches[p.t.fetches.length - 1]);
    p.t.stripTop = 2000;                       // the strip is off screen now
    p.t.emit('reply-done');
    const seen = await watch(() => count('.cra-met.cra-shoot') === 1, 3200, lastAt());
    ok(seen >= 1595, 'reply-done, strip not on screen: one shooting star, not before 1.6 s after the event (' + seen + ' ms)');
    await sleep(1700);
    ok(count('.cra-met') === 0, 'and it is gone after it falls');
    await sleep(1100);
    ok(count('.cra-met') === 0, 'the same event never plays twice');
    p.t.emit('task-done');
    const spark = await watch(() => count('.cra-met.cra-spark') === 1 && count('.cra-met') === 1, 3200, lastAt());
    ok(spark >= 1595, 'task-done: one small spark, after the strip cue (' + spark + ' ms)');
    await sleep(1100);
    p.t.emit('tasks-done');
    const aur = await watch(() => count('.cra-aurora') === 1, 3200, lastAt());
    ok(aur >= 1595, 'tasks-done: the aurora comes after the strip cue (' + aur + ' ms)');
    ok(count('.cra-met.cra-shower') === 3 && count('.cra-met') === 3, 'tasks-done: exactly 3 meteors and an aurora (got ' + count('.cra-met') + ')');
    await sleep(5000);
    ok(count('.cra-met') === 0 && count('.cra-aurora') === 0, 'shower and aurora are gone afterwards');
    p.t.emit('error');
    const err = await watch(() => p.$('#cra-sky .cra-flash').classList.contains('cra-err') && p.$('#cra-sky .cra-errwash').classList.contains('cra-on'), 3200, lastAt());
    ok(err >= 1595, 'error: one dim with a faint red wash, after the strip cue (' + err + ' ms)');
    await sleep(800);
    ok(!p.$('#cra-sky .cra-flash').classList.contains('cra-err'), 'error dim ends by itself');
    p.t.emit('reply-done', 60000);
    ok(await watch(() => count('.cra-met') > 0, 2800, Date.now()) < 0, 'a stale event (a minute old) plays nothing');
    p.t.emit('helper-start'); p.t.emit('needs-you');
    ok(await watch(() => count('.cra-met') > 0, 2800, Date.now()) < 0, 'events without a moment play nothing');
    p.close();
  }

  // ---------------------------------------------------------------- meteors keep off the words
  {
    const p = boot(); await sleep(80);
    p.t.stripTop = 2000;                       // strip off screen, so reply-done may play
    const count = s => p.$$('#cra-sky ' + s).length;
    const words = p.$('[data-testid="assistant-message"] p');
    let looks = 0;
    p.w.document.elementsFromPoint = () => { looks++; return [words, p.$('#root'), p.w.document.body]; };
    p.t.emit('task-done'); p.t.emit('reply-done'); p.t.emit('tasks-done');
    let most = 0;
    const aur = await watch(() => { most = Math.max(most, count('.cra-met')); return count('.cra-aurora') === 1; }, 3500, Date.now());
    await sleep(300); most = Math.max(most, count('.cra-met'));
    ok(most === 0 && looks > 0, 'text everywhere: task-done, reply-done and tasks-done make no meteor (' + most + ' made, ' + looks + ' looks)');
    ok(aur > 0, 'the aurora still plays (it sits up top, soft and blurred)');
    await sleep(5000);
    p.w.document.elementsFromPoint = () => [];
    p.t.emit('task-done');
    ok(await watch(() => count('.cra-met.cra-spark') === 1, 3200, Date.now()) > 0, 'a clear sky: one meteor is made');
    p.close();
  }

  // ---------------------------------------------------------------- a chat full of text: gutter star, then a bloom
  {
    const p = boot(); await sleep(80);
    const count = s => p.$$('#cra-sky ' + s).length;
    const words = p.$('[data-testid="assistant-message"] p');
    const W = 420;
    // Text fills the column 24..396 px, top to bottom: every diagonal path crosses it.
    let gutters = true;
    p.w.document.elementsFromPoint = (x, y) => {
      if (gutters ? (x >= 24 && x <= W - 24) : !(y >= 300 && y <= 340 && x >= 100 && x <= 300)) return [words, p.$('#root'), p.w.document.body];
      return [p.$('#root'), p.w.document.body];
    };
    p.t.emit('task-done');
    const t0 = p.t.events[p.t.events.length - 1].at;
    const fell = await watch(() => count('.cra-met.cra-fall') === 1, 3200, t0);
    const star = p.$('#cra-sky .cra-met.cra-fall');
    ok(fell >= 1595 && count('.cra-met') === 1 && count('.cra-met.cra-spark') === 0,
      'every diagonal crosses text: task-done makes one falling star instead, after the strip cue (' + fell + ' ms)');
    ok(star && (star.style.left === '6px' || star.style.left === (W - 8) + 'px') && star.style.animationDuration === '900ms',
      'it drops down a side gutter (left ' + (star && star.style.left) + ', ' + (star && star.style.animationDuration) + ')');
    const css = p.$('#cra-sky style').textContent;
    ok(/@keyframes cra-fall-l\{0%\{transform:rotate\(265deg\)[^@]*translateX\(-140px\)/.test(css) && /rotate\(275deg\)/.test(css),
      'falling star: about 265/275 degrees, 140 px of travel');
    await sleep(1300);
    ok(count('.cra-met') === 0, 'and it is gone after it falls');
    gutters = false;                           // now the gutters hold text too; only a gap between messages is clear
    p.t.emit('task-done');
    const bl = await watch(() => count('.cra-bloom') === 1, 3200, Date.now());
    const b = p.$('#cra-sky .cra-bloom');
    const off = /translate3d\(([-\d.]+)px, ?([-\d.]+)px/.exec(b ? b.parentNode.style.transform : '') || [0, 0, 0];   // it drifts with the stars
    const bx = b ? parseFloat(b.style.left) + 6 + +off[1] : -1, by = b ? parseFloat(b.style.top) + 6 + +off[2] : -1;
    ok(bl > 0 && count('.cra-met') === 0, 'no clear path at all: a star blooms instead (' + bl + ' ms)');
    ok(bx >= 106 && bx <= 294 && by >= 306 && by <= 334, 'in the clear spot, its 12x12 box off the words (' + bx + ', ' + by + ')');
    ok(/@keyframes cra-bloom\{0%\{transform:scale\(\.6\)[^}]*\}50%\{transform:scale\(1\.4\)[^}]*\}100%\{transform:scale\(1\)/.test(css) &&
      /\.cra-bloom\{[^}]*animation:cra-bloom \.6s ease-out 1 both/.test(css), 'bloom: 0.6 -> 1.4 -> 1 over 600 ms, once');
    await sleep(1500);
    ok(count('.cra-bloom') === 1, 'and the star stays a little brighter');
    p.t.emit('task-done');
    await watch(() => false, 2200, Date.now());
    ok(count('.cra-bloom') === 1, 'another bloom replaces it: one at a time');
    p.t.state = payload({ phase: 'thinking', turnStartedAt: 9000 }); await sleep(1100);
    ok(count('.cra-bloom') === 0, 'a new turn: the star is ordinary again');
    p.w.document.elementsFromPoint = () => [words, p.$('#root'), p.w.document.body];
    p.t.emit('task-done');
    ok(await watch(() => count('.cra-met,.cra-bloom') > 0, 2600, Date.now()) < 0, 'text truly everywhere: nothing plays');
    p.close();
    const q = boot({ reduce: true }); await sleep(80);
    q.t.stripTop = 2000;
    q.w.document.elementsFromPoint = (x, y) => (x >= 24 && x <= W - 24 ? [q.$('[data-testid="assistant-message"] p')] : []);
    q.t.emit('task-done'); q.t.emit('reply-done');
    ok(await watch(() => q.$$('#cra-sky .cra-met,#cra-sky .cra-bloom').length > 0, 2600, Date.now()) < 0,
      'reduced motion: no falling star and no bloom either');
    q.close();
  }

  // ---------------------------------------------------------------- each panel follows its own session
  {
    const p = boot(); await sleep(80);
    const strip = p.$('#strip');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 82"><g id="cra-s-aaa"><text>Working</text></g></svg>';
    strip.setAttribute('src', 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    p.t.stripTop = 2000;                       // the strip is in the page but scrolled off: reply-done may play
    await sleep(1100);
    const last = () => p.t.fetches[p.t.fetches.length - 1];
    ok(/[?&]session=aaa(&|$)/.test(last()) && /since=\d+/.test(last()), 'the strip names session aaa: the poll asks for it: ' + last());
    // This fake server ignores the question (like an older companion): the sky checks for itself.
    p.t.state = payload({ session: 'bbb', phase: 'waiting', contextPct: 90 }); await sleep(1100);
    ok(p.$('#cra-sky').dataset.phase !== 'waiting' && p.stars() === 40, "another session's state is not this panel's picture");
    p.w.document.elementsFromPoint = () => [];
    p.t.emit('reply-done', 0, 'bbb');
    ok(await watch(() => p.$$('#cra-sky .cra-met').length > 0, 2800, Date.now()) < 0, 'an event from session bbb does not play here');
    p.t.state = payload({ session: 'aaa', phase: 'working', contextPct: 40 }); await sleep(1100);
    ok(p.$('#cra-sky').dataset.phase === 'working' && p.stars() === 118, "this panel's own session draws: " + p.$('#cra-sky').dataset.phase);
    p.t.emit('reply-done', 0, 'aaa');
    ok(await watch(() => p.$$('#cra-sky .cra-met.cra-shoot').length === 1, 3200, Date.now()) > 0, 'an event from aaa plays');
    // A redraw with no id (an older mod): every session, as before (never a stale sid).
    strip.setAttribute('src', 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    await sleep(1100);
    ok(!/session=/.test(last()), 'a strip picture with no id: no session in the poll: ' + last());
    // The id comes back: so does the session.
    strip.setAttribute('src', 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    await sleep(1100);
    ok(/session=aaa/.test(last()), 'the id is back: the poll asks for aaa again');
    // A new chat in this panel (after /clear): its strip is not up yet. The
    // sky must not keep asking for the chat that is gone.
    strip.remove();
    await sleep(1100);
    ok(!/session=/.test(last()), 'no strip on the page: no session in the poll (not the old one): ' + last());
    p.close();
    const q = boot(); await sleep(1100);
    ok(q.t.fetches.length > 0 && q.t.fetches.every(u => !/session=/.test(u)), 'a strip with no picture id: no session in the poll (every session, as before)');
    q.close();
  }

  // ---------------------------------------------------------------- reduced motion / animations off
  {
    const p = boot({ reduce: true }); await sleep(80);
    p.t.stripTop = 2000;                       // strip off screen: only reduced motion holds the meteor back
    p.t.state = payload({ phase: 'working' }); p.t.emit('reply-done'); p.t.emit('tasks-done');
    ok(await watch(() => p.$$('#cra-sky .cra-met,#cra-sky .cra-aurora').length > 0, 2600, Date.now()) < 0 &&
      p.$('#cra-sky').classList.contains('cra-still'), 'reduced motion: no meteors, no aurora');
    await sleep(1700);
    ok(p.$$('#cra-sky .cra-streak').length === 0, 'reduced motion: no streaks');
    p.t.state = payload({ phase: 'thinking', contextPct: 97 }); await sleep(1100);
    ok(!p.$('#cra-sky').classList.contains('cra-breathe') && +p.$('#cra-sky .cra-red').style.opacity > 0 && p.stars() === 266,
      'reduced motion: no breathing, but tints and stars stay');
    p.close();
    const q = boot(); await sleep(80);
    q.t.stripTop = 2000;
    q.t.config = Object.assign({}, q.t.config, { animations: false }); q.t.emit('reply-done');
    ok(await watch(() => q.$$('#cra-sky .cra-met').length > 0, 2600, Date.now()) < 0 && q.$('#cra-sky').classList.contains('cra-still'),
      'animations:false: no meteors either');
    q.close();
  }

  // ---------------------------------------------------------------- the drift
  {
    const at = p => ['.cra-far', '.cra-stars'].map(s => { const m = /translate3d\(([-\d.]+)px, ?([-\d.]+)px/.exec(p.$('#cra-sky ' + s).parentNode.style.transform); return m ? Math.hypot(+m[1], +m[2]) : 0; });
    const place = p => p.$$('#cra-sky .cra-drift,#cra-sky canvas').map(e => e.style.transform).join('|');
    const p = boot(), q = boot({ reduce: true }), r = boot(), v = boot();
    r.t.state = payload({ phase: 'working' }); v.t.state = payload({ phase: 'waiting' });
    await sleep(2500);
    const [far, near] = at(p);
    ok(near > far && far > 0, 'the sky drifts, near stars further than far ones (' + near.toFixed(1) + ' and ' + far.toFixed(1) + ' px in 2.5 s)');
    ok(near > 6 && near < 30, 'enough to see, and still slow');
    ok(at(r)[1] > near * 1.8, 'clearly faster while Claude works (' + at(r)[1].toFixed(1) + ' px)');
    ok(!place(q).replace(/\|/g, ''), 'reduced motion: no drift at all');
    ok(!place(v).replace(/\|/g, ''), 'Claude waits for you: the sky is at rest');
    const n = p.$$('#cra-sky .cra-glint').length;
    ok(n > 0 && n <= 9, 'a few bright stars can glint: ' + n);
    // Typing: it glides to a stop, and no clock is left running.
    const key = () => p.$('#input').dispatchEvent(new p.w.Event('input', { bubbles: true }));
    for (let i = 0; i < 4; i++) { key(); await sleep(1000); }
    const held = place(p), count = p.t.timers.size; key(); await sleep(600);
    ok(place(p) === held, 'typing: the sky comes to rest');
    await sleep(2500);
    ok(place(p) !== held && p.t.timers.size >= count, 'and drifts on afterwards');
    // Read aloud: the same, though Claude works.
    const b = r.w.document.createElement('button'); b.className = 'cra-btn cra-composer'; b.dataset.state = 'playing';
    r.$('#composer').appendChild(b); await sleep(2600);
    const quiet = place(r); await sleep(600);
    ok(place(r) === quiet, 'reading aloud: the drift comes to rest too');
    b.remove(); await sleep(2200);
    ok(place(r) !== quiet, 'and goes on when the reading ends');
    r.t.config = Object.assign({}, r.t.config, { animations: false }); await sleep(1200);
    const off = place(r); await sleep(500);
    ok(place(r) === off, 'Animations off: it stops at once');
    // The drift never shows the edge of a picture: the furthest any layer goes.
    const far2 = +(/var EDGE = (\d+)/.exec(SRC) || [])[1], room = +(/ROOM = (\d+)/.exec(SRC) || [])[1];
    ok(22 + 7 <= far2 && 52 + 9 <= room && /background-repeat:repeat-x/.test(p.$('#cra-sky style').textContent), 'pictures are wider than the furthest drift: no edge can show');
    [p, q, r, v].forEach(x => x.close());
  }

  // ---------------------------------------------------------------- the drift, long after
  {
    const p = boot(); await sleep(1500);
    const starts = () => [...(p.$('#cra-sky').style.clipPath || '').matchAll(/M/g)].length;
    ok(starts() === 2, 'one hole: the message box');
    const card = p.w.document.createElement('div'); card.className = 'permissionRequestContainer_x';
    card.getBoundingClientRect = () => ({ left: 10, right: 410, top: 400, bottom: 600, width: 400, height: 200, x: 10, y: 400 });
    p.w.document.body.appendChild(card); await sleep(1200);
    ok(starts() === 3, 'a card that asks him something is cut out of the sky too');
    card.getBoundingClientRect = () => ({ left: 10, right: 410, top: 500, bottom: 760, width: 400, height: 260, x: 10, y: 500 });
    await sleep(1200);
    ok(starts() === 2, 'a card over the message box: one hole around both, not two that cancel out');
    card.remove(); await sleep(1100);
    const x = () => +/translate3d\(([-\d.]+)px/.exec(p.$('#cra-sky .cra-stars').parentNode.style.transform)[1];
    // A theme change makes the sky again: the stars go on from where they were.
    const b = p.w.document.createElement('button'); b.className = 'cra-btn cra-composer'; b.dataset.state = 'playing';
    p.$('#composer').appendChild(b); await sleep(2400);
    const was = x();
    p.w.document.body.className = 'vscode-light'; await sleep(60); p.w.document.body.className = 'vscode-dark'; await sleep(200);
    ok(Math.abs(x() - was) < 0.1, 'a sky made again while it rests starts where it was (' + was + ' -> ' + x() + ')');
    p.close();
  }

  // ---------------------------------------------------------------- the Sessions list page
  {
    const p = boot({ sessionList: true, noForm: true }); await sleep(3000);
    ok(!p.$('#cra-sky') && p.t.fetches.length === 0, 'Sessions list page (IS_SESSION_LIST_ONLY): no sky, no fetch after 3 s');
    ok(p.t.liveListeners() === 0 && p.t.timers.size === 0, 'Sessions list page: no listeners, no timers');
    p.close();
  }

  // ---------------------------------------------------------------- a request that never comes back
  {
    const p = boot(); p.t.hang = true; await sleep(80);
    const first = p.t.fetchOpts[0];
    ok(p.t.fetches.length === 1 && first.signal && !first.signal.aborted, 'hung request: one fetch, with an abort signal');
    await sleep(3600);
    ok(p.t.fetches.length === 1, 'still the one fetch before 4 s');
    const t0 = Date.now();
    const again = await watch(() => p.t.fetches.length >= 2, 2400, t0 - 3680);
    ok(again > 0 && again <= 6000 && first.signal.aborted, 'after 4 s it is aborted and a second fetch follows within about 6 s (' + again + ' ms)');
    // A thrown error while a request hangs: the request is aborted too.
    const bad = p.$('#input');
    bad.closest = () => { throw new Error('boom'); };
    bad.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    const cur = p.t.fetchOpts[p.t.fetchOpts.length - 1];
    ok(cur.signal && cur.signal.aborted && p.t.timers.size === 0, 'switching itself off aborts the request in flight');
    p.close();
    const q = boot(); await sleep(5200);
    ok(q.t.fetches.length >= 4 && q.t.fetchOpts.every(o => o.signal && !o.signal.aborted) && q.t.timers.size <= 3,
      'normal replies: never aborted, no timeouts left over (' + q.t.fetches.length + ' fetches, ' + q.t.timers.size + ' timers)');
    q.close();
  }

  // ---------------------------------------------------------------- nonce and the calm stylesheet
  {
    const p = boot({ nonce: 'abc' }); await sleep(80);
    const st = p.$('#cra-sky style');
    ok(st.nonce === 'abc' && st.getAttribute('nonce') === 'abc', "the sky's style carries the panel's nonce: " + st.nonce);
    const css = st.textContent;
    ok(!/cra-amber/.test(css) && !/cra-breathe/.test(css), "stylesheet: no 'cra-amber' pulse and no 'cra-breathe' breathing");
    ok(/#cra-sky \.cra-g-think,#cra-sky \.cra-g-work\{[^}]*height:56px/.test(css), 'think/work floor light is 56 px tall');
    const alpha = name => +(css.match(new RegExp('\\.cra-g-' + name + '\\{background:radial-gradient\\(closest-side,rgba\\(\\d+,\\d+,\\d+,([\\d.]+)\\)')) || [])[1];
    ok(alpha('think') <= 0.2 && alpha('work') <= 0.2, 'think/work light peaks at alpha <= .2 (' + alpha('think') + ', ' + alpha('work') + ')');
    ok(/#cra-sky\[data-glow="wait"\] \.cra-g-wait\{opacity:1\}/.test(css) && alpha('wait') > 0.3, 'the amber light keeps its strength (' + alpha('wait') + ')');
    p.close();
    const q = boot(); await sleep(80);
    ok(!q.$('#cra-sky style').hasAttribute('nonce'), 'no nonce in the page: none added');
    q.close();
  }

  // ---------------------------------------------------------------- constellations
  {
    const p = boot(); await sleep(80);
    const H = (id, status) => ({ id, role: 'explorer', status, tokens: 10 });
    p.t.state = payload({ phase: 'working', helpers: [H('a', 'running'), H('b', 'running'), H('c', 'running')] }); await sleep(1100);
    const cons = () => p.$$('#cra-sky .cra-con:not(.cra-gone)');
    ok(cons().length === 3 && cons().every(c => c.classList.contains('cra-run')), '3 running helpers: 3 pulsing constellations');
    // The pulse is a breath: 3-4 s on a sine-like curve (DESIGN.md motion rules).
    const sheet = p.$('#cra-sky style').sheet;
    const loops = reaching(cons()[0], sheet).filter(r => anim(r.style, 'animation-iteration-count') === 'infinite');
    const pb = loops.length === 1 ? breath(loops[0], sheet) : { s: NaN, curve: '', smooth: false };
    ok(pb.s >= 3 && pb.s <= 4 && sineLike(pb.curve) && pb.smooth,
      'helper pulse: one slow breath every 3-4 s, slow at both ends (' + pb.s + ' s, ' + pb.curve + ')');
    const forever = cssRules(sheet).filter(r => anim(r.style, 'animation-iteration-count') === 'infinite')
      .map(r => anim(r.style, 'animation-name'));
    ok(forever.join() === 'cra-pulse', 'the helper pulse is the only endless loop in the sky: ' + forever.join());
    // One cue at a time: while the strip moves (working here) the stars hold a steady glow.
    const holds = () => reaching(cons()[0], sheet).some(r => anim(r.style, 'animation-name') === 'none' && /data-phase=/.test(r.selectorText));
    ok(holds(), 'helper stars hold still while the strip itself moves (working)');
    p.t.state = payload({ phase: 'idle', helpers: [H('a', 'running'), H('b', 'running'), H('c', 'running')] }); await sleep(1100);
    ok(cons()[0].classList.contains('cra-run') && !holds(), 'strip still, helper still running: its stars breathe (the one thing moving)');
    p.t.state = payload({ phase: 'working', helpers: [H('a', 'running'), H('b', 'running'), H('c', 'running')] }); await sleep(1100);
    const pts = cons().map(c => c.querySelectorAll('circle:not(.cra-halo)').length);
    ok(pts.every(n => n >= 4 && n <= 6), 'each has 4-6 stars: ' + pts);
    const d1 = p.$('#cra-sky .cra-con[data-helper="a"] path').getAttribute('d');
    p.t.state = payload({ phase: 'working', helpers: [H('a', 'done'), H('b', 'running'), H('c', 'failed')] }); await sleep(1100);
    const a = p.$('#cra-sky .cra-con[data-helper="a"]');
    ok(a.classList.contains('cra-done') && !a.classList.contains('cra-run') && a.querySelector('path').style.strokeDashoffset === '0',
      'done helper: lines draw in, it stays bright');
    ok(a.querySelector('path').getAttribute('d') === d1, 'same helper id -> same shape');
    ok(p.$('#cra-sky .cra-con[data-helper="c"]').classList.contains('cra-gone'), 'failed helper fades out');
    await sleep(1400);
    ok(!p.$('#cra-sky .cra-con[data-helper="c"]'), 'and is removed');
    const many = 'defghijk'.split('').map(x => H(x, 'running'));
    p.t.state = payload({ phase: 'working', helpers: [H('a', 'done'), H('b', 'running')].concat(many) }); await sleep(1100);
    ok(cons().length === 6, 'at most 6 constellations: ' + cons().length);
    p.t.state = payload({ phase: 'thinking', turnStartedAt: 5000, helpers: [H('a', 'done'), H('b', 'running')] }); await sleep(1100);
    ok(p.$('#cra-sky .cra-con[data-helper="a"]').classList.contains('cra-gone') && !!p.$('#cra-sky .cra-con[data-helper="b"]:not(.cra-gone)'),
      'a new turn clears the finished ones, running ones stay');
    p.close();
  }

  // ---------------------------------------------------------------- stop when touched
  {
    const p = boot(); await sleep(80);
    p.t.state = payload({ phase: 'working' }); await sleep(1100);
    const input = p.$('#input');
    const type = () => input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    type();
    const sky = p.$('#cra-sky');
    ok(sky.classList.contains('cra-touch') && sky.dataset.floor === 'his' && sky.dataset.glow === 'warm', 'typing: everything holds, his-turn light shows');
    p.t.stripTop = 2000;                       // strip off screen: only typing holds the meteor back
    p.t.emit('reply-done'); await sleep(1100); type();
    ok(await watch(() => p.$$('#cra-sky .cra-met').length > 0, 1000, Date.now()) < 0, 'typing: moments are dropped (even ones still waiting their 1.6 s)');
    type();
    await sleep(800); type(); await sleep(800);
    ok(sky.classList.contains('cra-touch'), 'still held while keys keep coming');
    await sleep(1000);
    ok(!sky.classList.contains('cra-touch') && sky.dataset.glow === 'work', 'resumes 1.5 s after the last keystroke');
    p.$('fieldset').setAttribute('data-recording', 'true'); await sleep(1100);
    ok(sky.classList.contains('cra-touch'), 'dictation (recording) holds it too');
    p.$('fieldset').removeAttribute('data-recording'); await sleep(2200);
    ok(!sky.classList.contains('cra-touch'), 'and lets go when dictation stops');
    const stopRec = p.w.document.createElement('button');
    stopRec.setAttribute('aria-label', 'Stop recording');
    p.$('fieldset').appendChild(stopRec); await sleep(1100);
    ok(sky.classList.contains('cra-touch'), 'the panel\'s "Stop recording" button (dictation on) holds it too');
    p.$('fieldset').removeChild(stopRec); await sleep(2200);
    ok(!sky.classList.contains('cra-touch'), 'and lets go when it goes');
    // (Built from parts, so a search of the repo for the old names finds nothing here either.)
    ok(!new RegExp('cra' + ':listening|__cra' + 'Listening').test(SRC), 'the old listening event and window flag are gone from sky.js');
    p.close();
  }

  // ---------------------------------------------------------------- failures
  {
    const p = boot(); await sleep(80);
    p.t.state = payload({ phase: 'working', contextPct: 70 }); await sleep(1100);
    p.t.down = true; await sleep(3200);
    ok(!!p.$('#cra-sky') && p.$('#cra-sky').dataset.stars === '196', 'server down: the last picture stays');
    p.t.down = false; await sleep(1200);
    ok(p.t.fetches.length >= 5, 'and polling carries on');
    p.close();
  }

  // ---------------------------------------------------------------- smooth changes (crossfade)
  {
    const SVG = t => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><text>' + t + '</text></svg>');
    const p = boot(); await sleep(80);
    const img = p.$('#strip');
    img.setAttribute('src', SVG('a')); await sleep(40);
    ok(p.$$('img.cra-xf').length === 0, 'crossfade: the first picture makes no ghost');
    img.setAttribute('alt', 'Claude status: Done · took 2:14.'); img.setAttribute('src', SVG('b'));
    await sleep(30);
    const gs = p.$$('img.cra-xf');
    ok(gs.length === 1, 'crossfade: a new state makes one ghost (' + gs.length + ')');
    const g = gs[0];
    ok(!!g && g.getAttribute('src') === SVG('a') && g.style.pointerEvents === 'none' && g.style.position === 'fixed' &&
      g.getAttribute('aria-hidden') === 'true' && g.getAttribute('alt') === '', 'crossfade: the ghost is the old picture, fixed, not clickable, hidden from readers');
    ok(!!g && g.style.opacity === '0' && /opacity/.test(g.style.transition) && !/height|width|top|left/.test(g.style.transition),
      'crossfade: it fades with opacity/transform only');
    ok(p.$$('img[alt^="Claude status:"]').length === 1, 'crossfade: the ghost is not taken for the strip');
    await sleep(400);
    ok(p.$$('img.cra-xf').length === 0, 'crossfade: the ghost is gone after the fade');
    ok(img.style.height === '' && img.style.width === '' && img.style.objectFit === '' && img.style.transition === '',
      'crossfade: the strip keeps its own styles afterwards');
    img.setAttribute('alt', 'Claude status: Done · took 2:15.'); img.setAttribute('src', SVG('c')); await sleep(30);
    ok(p.$$('img.cra-xf').length === 0, 'crossfade: a clock tick (same state) makes no ghost');
    const other = p.w.document.createElement('img'); other.alt = 'a photo'; other.setAttribute('src', SVG('x'));
    p.w.document.body.appendChild(other); await sleep(20);
    other.setAttribute('src', SVG('y')); await sleep(30);
    ok(p.$$('img.cra-xf').length === 0 && other.getAttribute('style') === null, 'crossfade: other images are untouched');
    p.close();
  }
  {
    const SVG = t => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><text>' + t + '</text></svg>');
    const p = boot({ reduce: true }); await sleep(80);
    const img = p.$('#strip');
    img.setAttribute('src', SVG('a')); await sleep(20);
    img.setAttribute('alt', 'Claude status: Needs you · approve a step'); img.setAttribute('src', SVG('b')); await sleep(30);
    ok(p.$$('img.cra-xf').length === 0 && img.getAttribute('style') === null, 'crossfade: reduced motion makes no ghost');
    p.close();
  }
  {
    const SVG = t => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><text>' + t + '</text></svg>');
    const p = boot(); p.t.config.animations = false; await sleep(1200);
    const img = p.$('#strip');
    img.setAttribute('src', SVG('a')); await sleep(20);
    img.setAttribute('alt', 'Claude status: Ready'); img.setAttribute('src', SVG('b')); await sleep(30);
    ok(p.$$('img.cra-xf').length === 0, 'crossfade: Animations off makes no ghost');
    p.close();
  }

  // ---------------------------------------------------------------- still while it reads aloud
  {
    const p = boot(); p.t.state = payload({ phase: 'working', contextPct: 10 }); await sleep(120);
    const b = p.w.document.createElement('button'); b.className = 'cra-btn cra-composer'; b.dataset.state = 'loading';
    p.$('#composer').appendChild(b); await sleep(30);
    const sky = p.$('#cra-sky'), paused = el => reaching(el, p.$('#cra-sky style').sheet).some(r => r.style.getPropertyValue('animation-play-state') === 'paused');
    ok(!paused(p.$('#cra-sky .cra-stars')), 'voice still loading: the sky is not held');
    b.dataset.state = 'playing'; await sleep(30);
    ok(paused(p.$('#cra-sky .cra-stars')), 'reading aloud: every sky animation is paused');
    p.t.state = payload({ phase: 'waiting', contextPct: 90 }); p.t.emit('tasks-done'); await sleep(2900);
    ok(p.stars() === 40 && sky.dataset.glow === 'work', 'and the picture stays as it was (' + p.stars() + ' stars, glow ' + sky.dataset.glow + ')');
    ok(!p.$('#cra-sky .cra-met') && !p.$('#cra-sky .cra-aurora') && !p.$('#cra-sky .cra-streak'), 'no meteor, aurora or streak while reading');
    b.dataset.state = 'paused'; await sleep(30);
    ok(!sky.classList.contains('cra-hold') && sky.dataset.glow === 'wait' && p.stars() === 248, 'reading paused: the sky moves on and catches up (' + p.stars() + ')');
    b.dataset.state = 'playing'; await sleep(30); b.remove(); await sleep(1200);
    ok(!sky.classList.contains('cra-hold'), 'the button gone: released at the next poll');
    p.close();
  }

  // ---------------------------------------------------------------- an error switches it off cleanly
  {
    const p = boot(); await sleep(80);
    p.t.state = payload({ phase: 'working', helpers: [{ id: 'a', role: 'tester', status: 'running', tokens: 1 }] });
    p.t.emit('tasks-done'); await sleep(1100);
    const input = p.$('#input'); input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    ok(p.t.timers.size > 0 && p.t.liveListeners() > 0, 'running: it has timers and listeners (' + p.t.timers.size + ', ' + p.t.liveListeners() + ')');
    p.t.poison = true; await sleep(1100);
    ok(!p.$('#cra-sky') && !p.$('#cra-deep'), 'a thrown error removes the layer');
    const n = p.t.fetches.length; await sleep(2200);
    ok(p.t.fetches.length === n, 'and polling stops');
    ok(p.t.timers.size === 0, 'no timers left: ' + p.t.timers.size);
    ok(p.t.liveListeners() === 0, 'no listeners left: ' + [...p.t.listeners].filter(([, s]) => s.size).map(([k]) => k));
    ok(p.t.ros.every(r => !r.on), 'observers disconnected');
    p.t.poison = false;
    p.w.document.body.className = 'vscode-light'; p.w.document.body.className = 'vscode-dark'; await sleep(1200);
    ok(!p.$('#cra-sky') && p.t.fetches.length === n, 'it does not come back by itself');
    p.close();
  }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
