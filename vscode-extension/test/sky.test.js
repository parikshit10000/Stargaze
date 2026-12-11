// jsdom checks for inject/sky.js. jsdom is not vendored:
//   NODE_PATH=<folder with node_modules/jsdom> node vscode-extension/test/sky.test.js
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'inject', 'sky.js'), 'utf8')
  .split('__SERVER__').join('http://127.0.0.1:48777');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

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
  const dom = new JSDOM(PAGE.replace('__THEME__', opts.theme || 'vscode-dark'), { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const t = { timers: new Set(), listeners: new Map(), ros: [], fetches: [] };
  const st = w.setTimeout.bind(w), ct = w.clearTimeout.bind(w), si = w.setInterval.bind(w), ci = w.clearInterval.bind(w);
  w.setTimeout = (fn, ms) => { const id = st(() => { t.timers.delete(id); fn(); }, ms); t.timers.add(id); return id; };
  w.clearTimeout = id => { t.timers.delete(id); ct(id); };
  w.setInterval = (fn, ms) => { const id = si(fn, ms); t.timers.add('i' + id); return id; };
  w.clearInterval = id => { t.timers.delete('i' + id); ci(id); };
  const key = (target, type, fn, o) => [target === w ? 'window' : target === w.document ? 'document' : 'other', type, !!(o === true || (o && o.capture))];
  const add = w.EventTarget.prototype.addEventListener, rem = w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener = function (type, fn, o) {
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
  // Layout: jsdom has none, so give the composer and strip real-looking boxes.
  w.innerHeight = 820; w.innerWidth = 420;
  t.formTop = 700;
  const rect = (top, h) => ({ top, bottom: top + h, left: 0, right: 420, width: 420, height: h, x: 0, y: top });
  w.Element.prototype.getClientRects = function () { return [1]; };
  const form = w.document.getElementById('composer');
  form.getBoundingClientRect = () => rect(t.formTop, 120);
  w.document.getElementById('strip').getBoundingClientRect = () => rect(t.formTop - 76, 70);
  // The server: a reply built from `t.state`, `t.config`, `t.events`.
  t.state = payload(); t.config = { enabled: true, animations: true, dim: 0, flash: true }; t.events = []; t.nextId = 1;
  t.emit = (kind, ageMs) => t.events.push({ id: t.nextId++, kind, at: Date.now() - (ageMs || 0), session: 's1' });
  w.fetch = (url) => {
    t.fetches.push(url);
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
    ok(op('.cra-milky') > 0 && op('.cra-milky') < 0.1 && op('.cra-warm') === 0, '70%: a faint Milky Way');
    p.t.state = payload({ contextPct: 90 }); await sleep(1100);
    ok(op('.cra-warm') > 0 && op('.cra-red') === 0, '90%: warm tint, not red');
    p.t.state = payload({ contextPct: 100 }); await sleep(1100);
    ok(op('.cra-red') === 1 && Math.abs(op('.cra-milky') - 0.28) < 0.001, '100%: red tint, Milky Way at .28');
    p.t.config = Object.assign({}, p.t.config, { dim: 50 }); await sleep(1100);
    ok(+p.$('#cra-sky').style.opacity === 0.5, 'dim 50 halves the layer');
    p.close();
  }

  // ---------------------------------------------------------------- layout
  {
    const p = boot(); await sleep(80);
    ok(p.$('#cra-sky').style.bottom === '120px', 'layer ends at the composer top: ' + p.$('#cra-sky').style.bottom);
    const ro = p.t.ros.find(r => r.on);
    ok(ro && ro.els[0] === p.$('#composer'), 'a ResizeObserver watches the composer');
    p.t.formTop = 600; ro.cb([]);
    ok(p.$('#cra-sky').style.bottom === '220px', 'composer grows -> layer bottom follows: ' + p.$('#cra-sky').style.bottom);
    p.$('#composer').remove(); await sleep(1100);
    ok(p.$('#cra-sky').style.bottom === '0px', 'no composer -> the sky covers the panel');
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
    ok(sky().dataset.floor === 'claude' && sky().dataset.glow === 'think' && sky().classList.contains('cra-breathe'),
      'thinking: light moves up to the strip, sky breathes');
    ok(p.$('#cra-sky .cra-floor').style.transform === 'translateY(-88px)', 'floor sits just above the strip: ' + p.$('#cra-sky .cra-floor').style.transform);
    p.t.state = payload({ phase: 'working' }); await sleep(1100);
    ok(sky().dataset.glow === 'work' && !sky().classList.contains('cra-breathe'), 'working: coral light, no breathing');
    await sleep(3000);
    ok(p.$$('#cra-sky .cra-streak').length === 1, 'working: a flow streak passes');
    p.t.state = payload({ phase: 'waiting', waitingFor: 'permission' }); await sleep(1100);
    ok(sky().dataset.floor === 'his' && sky().dataset.glow === 'wait' && sky().classList.contains('cra-wait'),
      'waiting: amber light at the floor, everything else held');
    ok(p.$$('#cra-sky .cra-streak').length === 0, 'waiting: streaks stop');
    p.t.state = payload({ phase: 'done', mood: 'bad' }); await sleep(1100);
    ok(sky().dataset.glow === 'warm' && p.$('#cra-sky .cra-mood').style.opacity === '0.85' && p.$('#cra-sky .cra-cool').style.opacity === '1',
      'mood bad: cooler and 15% dimmer');
    p.t.state = payload({ phase: 'done', mood: 'good' }); await sleep(1100);
    ok(p.$('#cra-sky .cra-mood').style.opacity === '1' && p.$('#cra-sky .cra-cool').style.opacity === '0', 'mood back: normal');
    p.close();
  }

  // ---------------------------------------------------------------- moments
  {
    const p = boot(); await sleep(80);
    const count = s => p.$$('#cra-sky ' + s).length;
    p.t.emit('reply-done'); await sleep(1100);
    ok(count('.cra-met.cra-shoot') === 1, 'reply-done: one shooting star');
    await sleep(1600);
    ok(count('.cra-met') === 0, 'and it is gone after it falls');
    ok(/since=1$/.test(p.t.fetches[p.t.fetches.length - 1]), 'polls with since=lastId: ' + p.t.fetches[p.t.fetches.length - 1]);
    await sleep(1100);
    ok(count('.cra-met') === 0, 'the same event never plays twice');
    p.t.emit('task-done'); await sleep(1050);
    ok(count('.cra-met.cra-spark') === 1 && count('.cra-met') === 1, 'task-done: one small spark');
    await sleep(1100);
    p.t.emit('tasks-done'); await sleep(1050);
    ok(count('.cra-met.cra-shower') === 10 && count('.cra-aurora') === 1, 'tasks-done: 10 meteors and an aurora');
    await sleep(5000);
    ok(count('.cra-met') === 0 && count('.cra-aurora') === 0, 'shower and aurora are gone afterwards');
    // The dim lasts 700 ms and the poll comes any time in the next second, so
    // watch for it instead of looking once (a single look was timing-flaky).
    p.t.emit('error');
    let sawErr = false;
    for (let i = 0; i < 30 && !sawErr; i++) {
      await sleep(50);
      sawErr = p.$('#cra-sky .cra-flash').classList.contains('cra-err') && p.$('#cra-sky .cra-errwash').classList.contains('cra-on');
    }
    ok(sawErr, 'error: one dim with a faint red wash');
    await sleep(800);
    ok(!p.$('#cra-sky .cra-flash').classList.contains('cra-err'), 'error dim ends by itself');
    p.t.emit('reply-done', 60000); await sleep(1100);
    ok(count('.cra-met') === 0, 'a stale event (a minute old) plays nothing');
    p.t.emit('helper-start'); p.t.emit('needs-you'); await sleep(1100);
    ok(count('.cra-met') === 0, 'events without a moment play nothing');
    p.close();
  }

  // ---------------------------------------------------------------- reduced motion / animations off
  {
    const p = boot({ reduce: true }); await sleep(80);
    p.t.state = payload({ phase: 'working' }); p.t.emit('reply-done'); p.t.emit('tasks-done'); await sleep(1100);
    ok(p.$('#cra-sky').classList.contains('cra-still') && p.$$('#cra-sky .cra-met,#cra-sky .cra-aurora').length === 0,
      'reduced motion: no meteors, no aurora');
    await sleep(3200);
    ok(p.$$('#cra-sky .cra-streak').length === 0, 'reduced motion: no streaks');
    p.t.state = payload({ phase: 'thinking', contextPct: 97 }); await sleep(1100);
    ok(!p.$('#cra-sky').classList.contains('cra-breathe') && +p.$('#cra-sky .cra-red').style.opacity > 0 && p.stars() === 266,
      'reduced motion: no breathing, but tints and stars stay');
    p.close();
    const q = boot(); await sleep(80);
    q.t.config = Object.assign({}, q.t.config, { animations: false }); q.t.emit('reply-done'); await sleep(1100);
    ok(q.$$('#cra-sky .cra-met').length === 0 && q.$('#cra-sky').classList.contains('cra-still'), 'animations:false: no meteors either');
    q.close();
  }

  // ---------------------------------------------------------------- constellations
  {
    const p = boot(); await sleep(80);
    const H = (id, status) => ({ id, role: 'explorer', status, tokens: 10 });
    p.t.state = payload({ phase: 'working', helpers: [H('a', 'running'), H('b', 'running'), H('c', 'running')] }); await sleep(1100);
    const cons = () => p.$$('#cra-sky .cra-con:not(.cra-gone)');
    ok(cons().length === 3 && cons().every(c => c.classList.contains('cra-run')), '3 running helpers: 3 pulsing constellations');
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
    p.t.emit('reply-done'); await sleep(1100); type();
    ok(p.$$('#cra-sky .cra-met').length === 0, 'typing: moments are dropped');
    await sleep(800); type(); await sleep(800);
    ok(sky.classList.contains('cra-touch'), 'still held while keys keep coming');
    await sleep(1000);
    ok(!sky.classList.contains('cra-touch') && sky.dataset.glow === 'work', 'resumes 1.5 s after the last keystroke');
    p.$('fieldset').setAttribute('data-recording', 'true'); await sleep(1100);
    ok(sky.classList.contains('cra-touch'), 'dictation (recording) holds it too');
    p.$('fieldset').removeAttribute('data-recording'); await sleep(2200);
    ok(!sky.classList.contains('cra-touch'), 'and lets go when dictation stops');
    p.w.document.dispatchEvent(new p.w.CustomEvent('cra:listening', { detail: true }));
    ok(sky.classList.contains('cra-touch'), 'a cra:listening event holds it');
    p.w.document.dispatchEvent(new p.w.CustomEvent('cra:listening', { detail: false })); await sleep(1700);
    ok(!sky.classList.contains('cra-touch'), 'cra:listening false lets go');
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

  // ---------------------------------------------------------------- an error switches it off cleanly
  {
    const p = boot(); await sleep(80);
    p.t.state = payload({ phase: 'working', helpers: [{ id: 'a', role: 'tester', status: 'running', tokens: 1 }] });
    p.t.emit('tasks-done'); await sleep(1100);
    const input = p.$('#input'); input.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    ok(p.t.timers.size > 0 && p.t.liveListeners() > 0, 'running: it has timers and listeners (' + p.t.timers.size + ', ' + p.t.liveListeners() + ')');
    p.t.poison = true; await sleep(1100);
    ok(!p.$('#cra-sky'), 'a thrown error removes the layer');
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
