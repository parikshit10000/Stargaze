// node vscode-extension/test/server.test.js
// Drives the companion's localhost routes without VS Code: live-server.js on
// its own, then extension.js itself with a stubbed `vscode` module.
'use strict';
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');
const { createLive, createHandler, STALE_MS } = require('../live-server');

let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else fails++; };

function request(port, method, route, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
        resolve({ code: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function listen(handler) {
  return new Promise(resolve => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const payload = (over = {}) => JSON.stringify({
  v: 1, session: 's1', cwd: 'C:\\work\\demo', seq: 1, phase: 'thinking', mood: 'neutral',
  contextPct: 12, tasks: null, helpers: [], filesChanged: 0, turnStartedAt: 1000, ...over,
});

async function partOne() {
  console.log('--- live-server.js routes');
  let clock = 1_000_000;
  const live = createLive({ now: () => clock });
  const calls = [];
  let sel = { text: '', at: 0 };
  const seenLive = [];
  const srv = await listen(createHandler({
    status: () => ({ playing: false, phase: 'idle', now: 1 }),
    words: n => (n === 2 ? '{"chunk":2,"words":[]}' : null),
    speakText: t => calls.push('speakText:' + t),
    speakTranscript: () => calls.push('speakTranscript'),
    stop: () => calls.push('stop'),
    tell: w => calls.push('tell:' + w),
    setSelection: t => { sel = { text: t, at: clock }; calls.push('setSelection:' + t); },
    selectionText: () => sel.text,
    live,
    liveConfig: () => ({ enabled: true, animations: false, dim: 30, flash: true }),
    onLive: (p, prev) => seenLive.push([p.seq, p.phase, prev && prev.phase]),
  }));
  const port = srv.address().port;
  const WEBVIEW = 'vscode-webview://0abc123';
  const get = q => request(port, 'GET', '/live' + (q || ''), undefined, { Origin: WEBVIEW });
  const post = b => request(port, 'POST', '/live', b, { 'Content-Type': 'application/json' });

  let r = await get();
  ok(r.code === 200 && r.json && r.json.state === null && r.json.events.length === 0 && r.json.lastId === 0,
    'GET /live before any post: state null, no events, lastId 0');
  ok(r.json.config && r.json.config.dim === 30 && r.json.config.animations === false && r.json.config.flash === true &&
     r.json.config.enabled === true, 'config is in the reply: ' + JSON.stringify(r.json.config));
  ok(r.json.now === clock, 'reply carries the server clock');
  ok(r.headers['access-control-allow-origin'] === WEBVIEW && /no-store/.test(r.headers['cache-control'] || ''),
    'GET /live from the panel webview: CORS for that origin, and no-store');

  r = await post(payload({ seq: 1, phase: 'thinking' }));
  ok(r.code === 204, 'POST /live with a good payload: 204');
  r = await get();
  ok(r.json.state && r.json.state.phase === 'thinking' && r.json.state.session === 's1', 'state is the payload just posted');
  ok(r.json.events.length === 0 && r.json.lastId === 0, 'a post without event adds no event');

  r = await post(payload({ seq: 3, phase: 'done', event: 'reply-done' }));
  ok(r.code === 204, 'post with an event: 204');
  r = await get('?since=0');
  ok(r.json.events.length === 1 && r.json.events[0].id === 1 && r.json.events[0].kind === 'reply-done' &&
     r.json.events[0].session === 's1' && r.json.events[0].at === clock && r.json.lastId === 1,
    'event pushed as {id:1, kind, at, session}: ' + JSON.stringify(r.json.events));
  r = await get('?since=1');
  ok(r.json.events.length === 0 && r.json.lastId === 1, 'since=1 returns no older events');

  // duplicate guard
  r = await post(payload({ seq: 3, phase: 'error', event: 'error' }));
  ok(r.code === 204, 'a repeated seq is answered 204 (quietly)');
  r = await get();
  ok(r.json.state.phase === 'done' && r.json.lastId === 1, 'and ignored: state and events unchanged');
  r = await post(payload({ seq: 2, phase: 'error' }));
  r = await get();
  ok(r.json.state.phase === 'done', 'an older seq from the same session is ignored');
  r = await post(payload({ session: 's2', seq: 1, phase: 'waiting', event: 'needs-you' }));
  r = await get('?since=1');
  ok(r.code === 200 && r.json.state.session === 's2' && r.json.state.phase === 'waiting' &&
     r.json.events.length === 1 && r.json.events[0].id === 2 && r.json.events[0].session === 's2',
    'another session: last writer wins, ids keep rising');
  r = await post(payload({ seq: 4, phase: 'working' }));
  r = await get();
  ok(r.json.state.session === 's1' && r.json.state.phase === 'working', 'the first session posts again and wins');

  // bad posts change nothing
  const before = JSON.stringify((await get()).json.state);
  r = await post('{not json');
  ok(r.code === 400, 'bad JSON: 400');
  r = await post(payload({ v: 2, seq: 99 }));
  ok(r.code === 400, 'v !== 1: 400');
  r = await post(payload({ seq: 'x' }));
  ok(r.code === 400, 'seq not a number: 400');
  r = await post(payload({ seq: 100, phase: 'dancing' }));
  ok(r.code === 400, 'unknown phase: 400');
  r = await post('[1,2]');
  ok(r.code === 400, 'array body: 400');
  r = await post(payload({ seq: 101, cwd: 'x'.repeat(61_000) }));
  ok(r.code === 413, 'body over 60 KB: 413');
  r = await get();
  ok(JSON.stringify(r.json.state) === before, 'state unchanged after bad posts');
  ok(seenLive.length === 4, 'onLive called once per accepted post: ' + JSON.stringify(seenLive));
  ok(seenLive[1][0] === 3 && seenLive[1][2] === 'thinking', 'onLive gets the previous state too');

  // ring buffer of 50
  for (let i = 0; i < 60; i++) await post(payload({ session: 'ring', seq: 10 + i, phase: 'working', event: 'task-done' }));
  r = await get('?since=0');
  ok(r.json.events.length === 50 && r.json.lastId === 62 && r.json.events[0].id === 13 && r.json.events[49].id === 62,
    'ring keeps the newest 50 events: ' + r.json.events.length + ' first ' + r.json.events[0].id);
  r = await get('?since=60');
  ok(r.json.events.map(e => e.id).join(',') === '61,62', 'since=60 returns only 61 and 62');
  r = await get('?since=999');
  ok(r.json.events.length === 0 && r.json.lastId === 62, 'since past lastId (server restarted): no events, lastId to resync');

  // a session that starts over at seq 1 is not a duplicate
  r = await post(payload({ session: 'ring', seq: 1, phase: 'idle' }));
  r = await get();
  ok(r.json.state.session === 'ring' && r.json.state.phase === 'idle', 'same session restarting at seq 1 is accepted');

  // staleness
  clock += STALE_MS - 1000;
  r = await get();
  ok(r.json.state !== null, 'state still there just under 30 minutes');
  clock += 2000;
  r = await get();
  ok(r.json.state === null && r.json.events.length > 0, 'state is null after 30 minutes without a post (events kept)');

  // existing routes untouched
  console.log('--- existing routes');
  r = await request(port, 'GET', '/status');
  ok(r.code === 200 && r.json.playing === false && r.json.phase === 'idle', '/status answers JSON');
  r = await request(port, 'GET', '/words?chunk=2');
  ok(r.code === 200 && r.json.chunk === 2, '/words?chunk=2 answers the chunk');
  r = await request(port, 'GET', '/words?chunk=5');
  ok(r.code === 404, '/words for a missing chunk: 404');
  r = await request(port, 'GET', '/words');
  ok(r.code === 404, '/words without chunk: 404');
  calls.length = 0;
  r = await request(port, 'POST', '/speak', 'Hello there');
  ok(r.code === 204 && calls[0] === 'speakText:Hello there', 'POST /speak with text speaks it');
  r = await request(port, 'POST', '/speak', '   ');
  ok(r.code === 204 && calls[1] === 'speakTranscript', 'POST /speak empty reads the transcript');
  r = await request(port, 'GET', '/speak');
  ok(calls[2] === 'speakTranscript', 'GET /speak reads the transcript');
  r = await request(port, 'POST', '/stop');
  ok(r.code === 204 && calls[3] === 'stop', '/stop stops');
  for (const w of ['pause', 'resume', 'toggle', 'back', 'forward']) await request(port, 'POST', '/' + w);
  ok(calls.slice(4).join(',') === 'tell:pause,tell:resume,tell:toggle,tell:back,tell:forward', 'pause/resume/toggle/back/forward tell the reader');
  r = await request(port, 'GET', '/speak-selection');
  ok(r.code === 410, '/speak-selection with nothing selected: 410');
  r = await request(port, 'POST', '/selection', 'picked words');
  ok(r.code === 204 && calls.includes('setSelection:picked words'), 'POST /selection stores it');
  r = await request(port, 'GET', '/speak-selection');
  ok(r.code === 204 && calls[calls.length - 1] === 'speakText:picked words', '/speak-selection speaks it');
  r = await request(port, 'GET', '/nope');
  ok(r.code === 404, 'unknown route: 404');
  r = await request(port, 'OPTIONS', '/live', undefined, { Origin: WEBVIEW });
  ok(r.code === 204 && /POST/.test(r.headers['access-control-allow-methods']), 'OPTIONS preflight from the webview: 204 with CORS');
  // A web page in a browser on this machine must not read or write /live.
  const EVIL = 'https://evil.example';
  r = await request(port, 'OPTIONS', '/live', undefined, { Origin: EVIL });
  ok(!r.headers['access-control-allow-origin'], 'preflight from a web page: no CORS, so the browser refuses');
  r = await request(port, 'GET', '/live', undefined, { Origin: EVIL });
  ok(!r.headers['access-control-allow-origin'], 'GET /live from a web page: no CORS header, the page cannot read it');
  const n0 = seenLive.length;
  r = await request(port, 'POST', '/live', payload({ session: 'evil', seq: 1, phase: 'waiting' }), { Origin: EVIL, 'Content-Type': 'text/plain' });
  ok(r.code === 403 && seenLive.length === n0, 'cross-origin text/plain POST (no preflight): 403, nothing changes');
  r = await request(port, 'POST', '/live', payload({ session: 'evil', seq: 2, phase: 'waiting' }), { 'Content-Type': 'text/plain' });
  ok(r.code === 403 && seenLive.length === n0, 'POST /live that is not application/json: 403');
  r = await request(port, 'POST', '/live', payload({ session: 'evil', seq: 3, phase: 'waiting' }), { Origin: 'null', 'Content-Type': 'application/json' });
  ok(r.code === 403 && seenLive.length === n0, 'POST /live from a file:// or sandboxed page (Origin null): 403');
  r = await request(port, 'GET', '/status', undefined, { Origin: EVIL });
  ok(r.headers['access-control-allow-origin'] === '*', 'the old read-aloud routes keep their CORS as before');
  r = await request(port, 'PUT', '/live', payload({ seq: 5000 }));
  ok(r.code === 405, 'PUT /live: 405');
  await new Promise(res => srv.close(res));
}

// ------------------------------------------------------------ extension.js itself
function stubVscode(settings) {
  const items = [];
  const commands = {};
  const executed = [];
  class ThemeColor { constructor(id) { this.id = id; } }
  const vscode = {
    __items: items, __commands: commands, __executed: executed,
    ThemeColor,
    StatusBarAlignment: { Left: 1, Right: 2 },
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { Notification: 15 },
    window: {
      state: { focused: true },
      createStatusBarItem(...args) {
        const it = { args, text: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
        items.push(it);
        return it;
      },
      registerWebviewViewProvider: () => ({ dispose() {} }),
      showInformationMessage: async () => undefined,
      showWarningMessage: async () => undefined,
      showErrorMessage: async () => undefined,
    },
    workspace: {
      workspaceFolders: [{ uri: { fsPath: 'C:\\work\\demo' } }],
      getConfiguration: () => ({
        get: k => settings[k],
        update: async (k, v) => { settings[k] = v; },
      }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    commands: {
      registerCommand: (id, fn) => { commands[id] = fn; return { dispose() {} }; },
      executeCommand: async id => { executed.push(id); if (id !== 'claude-vscode.focus') throw new Error('no'); },
    },
    extensions: { getExtension: () => undefined },
  };
  return vscode;
}

async function partTwo() {
  console.log('--- extension.js with a stubbed vscode');
  // A fake Claude Code that already carries the v6 marker, so activation
  // neither offers nor runs the patcher.
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-ext-'));
  fs.mkdirSync(path.join(fake, 'webview'));
  fs.writeFileSync(path.join(fake, 'webview', 'index.js'), 'x;\n/* claude-read-aloud composer v6 */');
  fs.writeFileSync(path.join(fake, 'extension.js'), '');
  process.env.CLAUDE_CODE_EXT_DIR = fake;
  // A free port, so a real editor on :48777 is never disturbed.
  const probe = await listen(() => {});
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  process.env.CRA_TEST_PORT = String(port);

  const settings = { composerButton: false, 'sky.enabled': true, 'sky.animations': true, 'sky.dim': 120,
    'notify.statusBar': true, 'notify.flashTaskbar': true };
  const vscode = stubVscode(settings);
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
  const ext = require('../extension.js');
  Module._load = load;
  const T = ext.__test;
  const flashes = [];
  T.setFlasher((o, done) => { flashes.push(o); if (done) done(0, 'flashed'); });
  const subs = [];
  ext.activate({ subscriptions: subs, globalState: { get: () => true, update: async () => {} } });
  await new Promise(r => setTimeout(r, 150));

  ok(T.port() === port, 'test port honoured (real :48777 left alone)');
  ok(fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8').includes("'claude-read-aloud composer v6'"),
    'extension.js marker is v6');
  let r = await request(port, 'GET', '/live');
  ok(r.code === 200 && r.json.state === null, 'server started for the live cues even without the patch');
  ok(r.json.config.dim === 80 && r.json.config.enabled === true && r.json.config.flash === true,
    'config read from settings, dim clamped to 80: ' + JSON.stringify(r.json.config));
  r = await request(port, 'GET', '/status');
  ok(r.code === 200 && typeof r.json.playing === 'boolean' && 'phase' in r.json, '/status still answers through extension.js');
  r = await request(port, 'GET', '/speak-selection');
  ok(r.code === 410, '/speak-selection still 410 with nothing selected');

  const live = T.liveItem();
  ok(live && !live.visible && live.command === 'claudeReadAloud.focusClaude', 'live status item exists, hidden, click focuses Claude');

  vscode.window.state.focused = false;
  const send = async over => request(port, 'POST', '/live', payload(over), { 'Content-Type': 'application/json' });
  await send({ seq: 1, phase: 'working', turnStartedAt: Date.now() - 134_000 });
  ok(!live.visible, 'working: hidden');
  await send({ seq: 2, phase: 'waiting', waitingFor: 'permission', event: 'needs-you' });
  ok(live.visible && live.text === '$(bell) Needs you' && live.backgroundColor && live.backgroundColor.id === 'statusBarItem.warningBackground',
    'waiting: "$(bell) Needs you" on the warning background');
  ok(/approve a step/.test(live.tooltip), 'tooltip says why: ' + live.tooltip);
  ok(process.platform !== 'win32' || (flashes.length === 1 && flashes[0].hint === 'demo'),
    'unfocused window: one taskbar flash, aimed at the session folder: ' + JSON.stringify(flashes));
  await send({ seq: 3, phase: 'waiting', waitingFor: 'permission' });
  ok(flashes.length === (process.platform === 'win32' ? 1 : 0), 'at most once per waiting spell');
  await send({ seq: 4, phase: 'working', turnStartedAt: Date.now() - 134_000 });
  ok(!live.visible, 'back to working: hidden');
  vscode.window.state.focused = true;
  await send({ seq: 5, phase: 'waiting', waitingFor: 'question' });
  ok(flashes.length === (process.platform === 'win32' ? 1 : 0), 'focused window: no flash');
  ok(/question/.test(live.tooltip), 'question tooltip');
  vscode.window.state.focused = false;
  await send({ seq: 6, phase: 'working', turnStartedAt: Date.now() - 134_000 });
  await send({ seq: 7, phase: 'waiting' });
  ok(flashes.length === (process.platform === 'win32' ? 2 : 0), 'a new waiting spell may flash again');
  await send({ seq: 8, phase: 'done', turnStartedAt: Date.now() - 134_000, event: 'reply-done' });
  ok(live.visible && live.text === '$(check) Done \u00b7 2:14' && !live.backgroundColor, 'done: "$(check) Done \u00b7 2:14": ' + live.text);
  await send({ seq: 9, phase: 'thinking' });
  ok(!live.visible, 'a new turn hides Done at once');
  settings['notify.statusBar'] = false;
  await send({ seq: 10, phase: 'waiting' });
  ok(!live.visible, 'notify.statusBar off: never shown');
  settings['notify.statusBar'] = true;

  // Two sessions (two Claude tabs, or two windows) share the server.
  await send({ seq: 11, phase: 'idle' });   // s1 (above) is still waiting: end that first
  ok(!live.visible, 's1 goes idle: hidden');
  vscode.window.state.focused = false;
  const f0 = flashes.length;
  await send({ session: 'A', seq: 1, phase: 'waiting', waitingFor: 'permission', event: 'needs-you' });
  for (let i = 0; i < 5; i++) {
    await send({ session: 'B', seq: 1 + i, phase: 'working' });
    ok(live.visible && live.text === '$(bell) Needs you', `round ${i + 1}: B working does not hide A's "Needs you"`);
    await send({ session: 'A', seq: 2 + i, phase: 'waiting', waitingFor: 'permission' });
  }
  ok(flashes.length - f0 === (process.platform === 'win32' ? 1 : 0),
    'A waiting while B works, 5 rounds: one flash in all: ' + (flashes.length - f0));
  await send({ session: 'A', seq: 20, phase: 'idle' });
  ok(!live.visible, 'A ends its wait (or its session ends): hidden');
  // Only one PowerShell flasher at a time.
  let pending = null;
  T.setFlasher((o, done) => { flashes.push(o); pending = done; });
  const f1 = flashes.length;
  await send({ session: 'C', seq: 1, phase: 'waiting' });
  await send({ session: 'D', seq: 1, phase: 'waiting' });
  ok(flashes.length - f1 === (process.platform === 'win32' ? 1 : 0), 'two sessions start waiting at once: one flasher runs');
  if (pending) pending(0, 'flashed');
  await send({ session: 'C', seq: 2, phase: 'idle' });
  await send({ session: 'D', seq: 2, phase: 'idle' });
  ok(!live.visible, 'nobody waits: hidden');
  T.setFlasher((o, done) => { flashes.push(o); if (done) done(0, 'flashed'); });

  ok(T.fmtClock(134_000) === '2:14' && T.fmtClock(5_000) === '0:05' && T.fmtClock(3_725_000) === '1:02:05', 'fmtClock');
  await vscode.__commands['claudeReadAloud.focusClaude']();
  ok(vscode.__executed[0] === 'claude-vscode.focus', 'focus command runs claude-vscode.focus');

  const html = T.panelHtml();
  ok(/id="skyOn"/.test(html) && /id="skyAnim"/.test(html) && /id="skyDim"[^>]*min="0" max="80"/.test(html) && />Background</.test(html),
    'side panel has the Background section: Sky, Animations, Dim 0-80');

  ext.deactivate();
  for (const s of subs) { try { s.dispose(); } catch { /* stub */ } }
  fs.rmSync(fake, { recursive: true, force: true });
}

(async () => {
  try {
    await partOne();
    await partTwo();
  } catch (e) {
    fails++;
    console.log('FAIL threw: ' + (e && e.stack || e));
  }
  console.log(fails ? `\n${fails} FAILED, ${passes} passed` : `\nall ${passes} passed`);
  process.exit(fails ? 1 : 0);
})();
