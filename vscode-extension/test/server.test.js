// node vscode-extension/test/server.test.js
// Drives the companion's localhost routes without VS Code: live-server.js on
// its own (including the lock that keeps web pages out of every route), then
// extension.js itself with a stubbed `vscode` module (port take-over, patch
// marker hash, status bar, taskbar flash), then find-plugin.js with fake files.
'use strict';
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const Module = require('module');
const { spawnSync } = require('child_process');
const { createLive, createHandler, sid, STALE_MS } = require('../live-server');
const { findReader, compareVersions, NOT_FOUND } = require('../find-plugin');

let fails = 0, passes = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (c) passes++; else fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
    onLive: (p, ...rest) => seenLive.push([p.seq, p.phase, rest.length]),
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
  ok(seenLive[1][0] === 3 && seenLive[1][2] === 0, 'onLive gets the payload alone (no unused prev)');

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
  ok(r.code === 403 && !r.headers['access-control-allow-origin'], 'GET /status from a web page: 403, no CORS header');
  r = await request(port, 'PUT', '/live', payload({ seq: 5000 }));
  ok(r.code === 405, 'PUT /live: 405');

  // Every route is locked to the panel and local programs. A web page must not
  // spend paid voice credits (/speak) or read a reply word by word (/words).
  console.log('--- every route is locked to the panel');
  calls.length = 0;
  r = await request(port, 'POST', '/speak', 'Say this on my bill', { Origin: EVIL, 'Content-Type': 'text/plain' });
  ok(r.code === 403 && calls.length === 0, 'web page text/plain POST /speak: 403, speakText not called');
  r = await request(port, 'OPTIONS', '/speak', undefined, { Origin: EVIL });
  ok(r.code === 403 && !r.headers['access-control-allow-origin'], 'preflight to /speak from a web page: 403, no CORS');
  r = await request(port, 'GET', '/words?chunk=2', undefined, { Origin: EVIL });
  ok(r.code === 403 && !r.text, 'GET /words?chunk=2 from a web page: 403, no words');
  r = await request(port, 'GET', '/words?chunk=0', undefined, { Origin: 'http://localhost:3000' });
  ok(r.code === 403, 'GET /words?chunk=0 from a local dev page (http://localhost): 403');
  r = await request(port, 'GET', '/speak-selection', undefined, { Origin: 'file://' });
  ok(r.code === 403, 'GET /speak-selection from a file:// page: 403');
  r = await request(port, 'GET', '/stop', undefined, { 'Sec-Fetch-Mode': 'no-cors' });
  ok(r.code === 403 && calls.length === 0, 'GET /stop as an <img> (Sec-Fetch-Mode no-cors, no Origin): 403, nothing stops');
  r = await request(port, 'POST', '/speak', 'form text', { 'Sec-Fetch-Mode': 'navigate', 'Content-Type': 'text/plain' });
  ok(r.code === 403 && calls.length === 0, 'POST /speak from a <form> (Sec-Fetch-Mode navigate): 403');
  r = await request(port, 'GET', '/live', undefined, { Host: `attacker.example:${port}` });
  ok(r.code === 403 && !r.json, 'GET /live with Host attacker.example (DNS rebinding): 403');
  r = await request(port, 'GET', '/status', undefined, { Host: `127.0.0.1:${port + 1}` });
  ok(r.code === 403, 'Host naming another port: 403');
  r = await request(port, 'GET', '/status', undefined, { Host: '127.0.0.1' });
  ok(r.code === 403, 'Host with no port (port 80): 403');
  for (const host of [`localhost:${port}`, `[::1]:${port}`, `LOCALHOST:${port}`]) {
    r = await request(port, 'GET', '/status', undefined, { Host: host });
    ok(r.code === 200, `Host ${host}: allowed`);
  }
  r = await request(port, 'OPTIONS', '/speak', undefined, { Origin: WEBVIEW, 'Sec-Fetch-Mode': 'cors' });
  ok(r.code === 204 && r.headers['access-control-allow-origin'] === WEBVIEW, 'preflight to /speak from the panel: 204 with CORS for it');
  r = await request(port, 'POST', '/speak', 'From the panel', { Origin: WEBVIEW, 'Sec-Fetch-Mode': 'cors', 'Content-Type': 'text/plain' });
  ok(r.code === 204 && calls[0] === 'speakText:From the panel' && r.headers['access-control-allow-origin'] === WEBVIEW,
    'POST /speak from the panel (vscode-webview, mode cors): 204, speaks, CORS for that origin');
  r = await request(port, 'GET', '/status', undefined, { Origin: WEBVIEW, 'Sec-Fetch-Mode': 'cors' });
  ok(r.code === 200 && r.json && r.headers['access-control-allow-origin'] === WEBVIEW && /Origin/.test(r.headers.vary || ''),
    'GET /status from the panel: 200, ACAO is the panel origin (not *), Vary: Origin');
  r = await request(port, 'GET', '/status', undefined, { Origin: 'vscode-file://vscode-app' });
  ok(r.code === 200 && !r.headers['access-control-allow-origin'], 'an origin that is neither web nor the panel: answered, no CORS');
  r = await request(port, 'GET', '/status', undefined, { 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' });
  ok(r.code === 200, 'same-origin fetch (no Origin, mode cors, right Host): 200');
  r = await request(port, 'POST', '/live', payload({ session: 'tool', seq: 1, phase: 'idle' }), { 'Content-Type': 'application/json' });
  ok(r.code === 204, 'a local program (no Origin, no Sec-Fetch-Mode) still posts /live: 204');
  const big = 'x'.repeat(70_000);
  r = await request(port, 'POST', '/speak', big, { 'Content-Type': 'text/plain' }).catch(e => ({ code: 'error ' + e.code }));
  ok(r.code === 413 && !calls.includes('speakText:' + big), 'a 70 KB body: 413, not spoken: ' + r.code);
  r = await request(port, 'POST', '/selection', 'y'.repeat(2_000_000), { 'Content-Type': 'text/plain' }).catch(e => ({ code: 'error ' + e.code }));
  ok(r.code === 413 || /^error/.test(r.code), 'a 2 MB body: refused early (' + r.code + ')');
  r = await request(port, 'GET', '/status');
  ok(r.code === 200, 'the server still answers after the big bodies');
  await new Promise(res => srv.close(res));
}

// ------------------------------------------------------------ extension.js itself
function stubVscode(settings) {
  const items = [];
  const commands = {};
  const executed = [];
  class ThemeColor { constructor(id) { this.id = id; } }
  const vscode = {
    __items: items, __commands: commands, __executed: executed, __warnings: [], __onConfig: null,
    __infos: [], __status: [], __output: [],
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
      showInformationMessage: async (...a) => { vscode.__infos.push(a[0]); return undefined; },
      setStatusBarMessage: (text) => { vscode.__status.push(text); return { dispose() {} }; },
      createOutputChannel: () => ({ appendLine: l => vscode.__output.push(l), dispose() {} }),
      showWarningMessage: async (...a) => { vscode.__warnings.push(a[0]); return undefined; },
      showErrorMessage: async (...a) => { vscode.__warnings.push(a[0]); return undefined; },
    },
    workspace: {
      workspaceFolders: [{ uri: { fsPath: 'C:\\work\\demo' } }],
      getConfiguration: () => ({
        get: k => settings[k],
        update: async (k, v) => { settings[k] = v; },
      }),
      onDidChangeConfiguration: fn => { vscode.__onConfig = fn; return { dispose() {} }; },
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
  // A fake Claude Code (its marker is written below, once the hash is known).
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-ext-'));
  fs.mkdirSync(path.join(fake, 'webview'));
  const fakeWv = path.join(fake, 'webview', 'index.js');
  fs.writeFileSync(fakeWv, 'x;\n');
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

  // Another window holds the port. This one stands down quietly and tries
  // again now and then, so it takes over when that window closes.
  const blocker = http.createServer((q, s) => { s.writeHead(418); s.end(); });
  await new Promise(r => blocker.listen(port, '127.0.0.1', r));
  T.setRetryDelay(300);
  ext.activate({ subscriptions: subs, globalState: { get: () => true, update: async () => {} } });
  await sleep(150);
  ok(!T.serverUp() && T.retryTimer() && T.retryTimer().hasRef() === false,
    'port held by another window: this one stands down, a quiet (unref\'d) retry waits');
  let r = await request(port, 'GET', '/live');
  ok(r.code === 418, 'the other window answers meanwhile');
  await sleep(400);
  ok(!T.serverUp() && T.retryTimer(), 'still held: the retry is armed again');
  blocker.close();
  blocker.closeAllConnections();
  const t0 = Date.now();
  do { await sleep(50); r = await request(port, 'GET', '/live').catch(() => ({ code: 0 })); } while (r.code !== 200 && Date.now() - t0 < 1500);
  ok(r.code === 200 && r.json && r.json.state === null && T.serverUp() && !T.retryTimer(),
    `the other window closes: this one takes the port over within ${Date.now() - t0} ms`);
  ok(vscode.__warnings.length === 0, 'and said nothing while it waited: ' + JSON.stringify(vscode.__warnings));

  ok(T.port() === port, 'test port honoured (real :48777 left alone)');
  ok(fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8').includes("'claude-read-aloud composer v7'"),
    'extension.js marker is v7');
  r = await request(port, 'GET', '/live');
  ok(r.code === 200 && r.json.state === null, 'server started for the live cues even without the patch');

  // The patch marker carries a hash of the inject files; the JS and the
  // Python sides must agree on it.
  console.log('--- patch marker hash');
  const h = T.injectHash();
  ok(/^[0-9a-f]{12}$/.test(h || '') && h === T.computeInjectHash(path.join(__dirname, '..')),
    'activation computed the inject hash: ' + h);
  const pyHash = dir => {
    const code = 'import importlib.util,sys,pathlib;s=importlib.util.spec_from_file_location("p",sys.argv[1]);' +
      'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);print(m.inject_hash(pathlib.Path(sys.argv[2])))';
    const out = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
      ['-c', code, path.join(__dirname, '..', 'patch-composer-button.py'), dir], { encoding: 'utf8' });
    return out.status === 0 ? out.stdout.trim() : null;
  };
  const injDir = path.join(__dirname, '..', 'inject');
  const py = pyHash(injDir);
  if (py === null) console.log('(python not found: cross-check skipped)');
  else ok(py === h, `JS hash equals the patcher's hash for the same inject folder: ${h} / ${py}`);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-inject-'));
  fs.mkdirSync(path.join(other, 'inject'));
  fs.copyFileSync(path.join(injDir, 'buttons.js'), path.join(other, 'inject', 'buttons.js'));
  const skyBytes = fs.readFileSync(path.join(injDir, 'sky.js'));
  skyBytes[skyBytes.indexOf(0x20)] = 0x09;
  fs.writeFileSync(path.join(other, 'inject', 'sky.js'), skyBytes);
  const h2 = T.computeInjectHash(other);
  ok(h2 && h2 !== h, 'one changed byte in sky.js gives another hash: ' + h2);
  if (py !== null) ok(pyHash(path.join(other, 'inject')) === h2, 'and the patcher agrees on that one too');
  ok(T.computeInjectHash(path.join(other, 'nothing-here')) === null, 'no inject files: no hash (quietly)');
  fs.rmSync(other, { recursive: true, force: true });
  fs.writeFileSync(fakeWv, `x;\n/* claude-read-aloud composer v7 ${h} */`);
  ok(T.patchIsApplied() === true, 'patchIsApplied: true when the panel carries this hash');
  fs.writeFileSync(fakeWv, 'x;\n/* claude-read-aloud composer v7 0123456789ab */');
  ok(T.patchIsApplied() === false, 'patchIsApplied: false for another hash (new sky or buttons code must go in)');
  fs.writeFileSync(fakeWv, 'x;\n/* claude-read-aloud composer v7 */');
  ok(T.patchIsApplied() === false, 'patchIsApplied: false for the v7 marker from before the hash');
  ok(T.patchIsApplied(true) === true, 'but some version is there, so the first-run offer is not shown again');
  T.setInjectHash(null);
  ok(T.patchIsApplied() === true, 'inject files unreadable: falls back to the v7 prefix check');
  T.setInjectHash(h);
  fs.writeFileSync(fakeWv, `x;\n/* claude-read-aloud composer v7 ${h} */`);
  // Start-up with the patch already in (e.g. applied by hand just before the
  // reload): nothing runs, nothing is shown. A reload is asked for only when
  // the patcher really changed the files.
  {
    const runs = [];
    T.setPatcherRunner((args, done) => { runs.push(args); done(0, '  csp     : already widened\n  webview : already injected'); });
    const infos0 = vscode.__infos.length;
    ok(await T.ensurePatched() === 'already' && runs.length === 0 && vscode.__infos.length === infos0,
      'ensurePatched: patch already matches, so the patcher is not run and no reload toast shows');
    fs.writeFileSync(fakeWv, 'x;\n/* claude-read-aloud composer v7 0123456789ab */');
    ok(await T.ensurePatched() === 'unchanged' && runs.length === 1 && vscode.__infos.length === infos0,
      'ensurePatched: the patcher ran but wrote nothing, so no reload toast either');
    T.setPatcherRunner((args, done) => {
      fs.writeFileSync(fakeWv, `x;\n/* claude-read-aloud composer v7 ${h} */ /* changed */`);
      done(0, '  webview : buttons and sky injected');
    });
    ok(await T.ensurePatched() === 'changed' && vscode.__infos.length === infos0 + 1 &&
       /Reload to see them/.test(vscode.__infos[vscode.__infos.length - 1]),
      'ensurePatched: the patcher changed the files, so one reload toast shows');
    T.setPatcherRunner((args, done) => done(1, 'boom'));
    fs.writeFileSync(fakeWv, 'x;\n/* claude-read-aloud composer v7 0123456789ab */');
    const warn0 = vscode.__warnings.length;
    ok(await T.ensurePatched() === 'failed' && vscode.__infos.length === infos0 + 1 && vscode.__warnings.length === warn0 + 1,
      'ensurePatched: a failed patch warns once and asks for no reload');
    fs.writeFileSync(fakeWv, `x;\n/* claude-read-aloud composer v7 ${h} */`);
  }
  const extSrc = fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8');
  ok(extSrc.includes("'Read-aloud panel extras updated. Reload to see them.'"), 'the re-apply message is the plain one');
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
  await send({ seq: 51, phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?' });
  ok(live.visible && live.text === '$(bell) Needs you' && live.tooltip.split('\n')[0] === 'Needs you \u00b7 OK to edit extension.js?',
    'waitingText goes in the tooltip: ' + JSON.stringify(live.tooltip));
  ok(/OK to edit extension\.js\?/.test(live.accessibilityInformation.label), 'and in the screen-reader label');
  await send({ seq: 52, phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to run:\n\u0007 ' + 'very long words '.repeat(20) });
  ok(!/[\u0000-\u001f]/.test(live.tooltip.split('\n')[0]) && live.tooltip.split('\n')[0].length <= 132 && /\u2026$/.test(live.tooltip.split('\n')[0]),
    'waitingText is one plain line, cut at a word with \u2026');
  await send({ seq: 53, phase: 'waiting', waitingFor: 'question', waitingText: '   ' });
  ok(/question/.test(live.tooltip), 'blank waitingText: today\'s tooltip');
  vscode.window.state.focused = false;
  await send({ seq: 60, phase: 'working', turnStartedAt: Date.now() - 134_000 });
  await send({ seq: 61, phase: 'waiting' });
  ok(flashes.length === (process.platform === 'win32' ? 2 : 0), 'a new waiting spell may flash again');
  await send({ seq: 62, phase: 'done', turnStartedAt: Date.now() - 134_000, event: 'reply-done' });
  ok(live.visible && live.text === '$(check) Done \u00b7 2:14' && !live.backgroundColor, 'done: "$(check) Done \u00b7 2:14": ' + live.text);
  await send({ seq: 63, phase: 'thinking' });
  ok(!live.visible, 'a new turn hides Done at once');
  settings['notify.statusBar'] = false;
  await send({ seq: 64, phase: 'waiting' });
  ok(!live.visible, 'notify.statusBar off: never shown');
  settings['notify.statusBar'] = true;

  // Two sessions (two Claude tabs, or two windows) share the server.
  await send({ seq: 65, phase: 'idle' });   // s1 (above) is still waiting: end that first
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

  // "This window" means inside one of its folders, not a folder whose name
  // starts the same way.
  console.log('--- which window a session is in');
  const savedFolders = vscode.workspace.workspaceFolders;
  vscode.workspace.workspaceFolders = [{ uri: { fsPath: 'C:\\work\\app' } }];
  if (process.platform === 'win32') {
    ok(T.isThisWindow('C:\\work\\app') && T.isThisWindow('c:\\WORK\\App\\sub') && T.isThisWindow('C:/work/app/sub/deeper'),
      'isThisWindow: the folder itself and folders inside it (any case on Windows)');
    ok(!T.isThisWindow('C:\\work\\app-v2') && !T.isThisWindow('C:\\work\\elsewhere') && !T.isThisWindow('C:\\work') &&
       !T.isThisWindow('D:\\work\\app'), 'isThisWindow: a sibling (app-v2), another folder, the parent, another drive: no');
  } else {
    vscode.workspace.workspaceFolders = [{ uri: { fsPath: '/work/app' } }];
    ok(T.isThisWindow('/work/app/sub') && !T.isThisWindow('/work/app-v2') && !T.isThisWindow('/work/App'),
      'isThisWindow: inside yes, sibling no, case kept on Linux');
    vscode.workspace.workspaceFolders = [{ uri: { fsPath: 'C:\\work\\app' } }];
  }
  vscode.window.state.focused = true;
  const fx = flashes.length;
  await send({ session: 'v2', seq: 1, phase: 'waiting', cwd: 'C:\\work\\app-v2' });
  await send({ session: 'far', seq: 1, phase: 'waiting', cwd: 'C:\\work\\elsewhere' });
  await send({ session: 'sub', seq: 1, phase: 'waiting', cwd: 'C:\\work\\app\\sub' });
  const hinted = flashes.slice(fx).map(f => f.hint);
  ok(process.platform !== 'win32' || hinted.join(',') === 'app-v2,elsewhere',
    'focused on C:\\work\\app: sessions in app-v2 and elsewhere flash, app\\sub does not: ' + JSON.stringify(hinted));
  for (const k of ['v2', 'far', 'sub']) await send({ session: k, seq: 2, phase: 'idle' });
  vscode.workspace.workspaceFolders = savedFolders;

  // The real flasher, dry: it compiles its C# and finds a window, but never
  // flashes. A PowerShell or compile error shows up here.
  if (process.platform === 'win32') {
    const tf = Date.now();
    const [code, out] = await new Promise(res => T.flashTaskbar({ dry: true }, (c, o) => res([c, o])));
    const took = Date.now() - tf;
    ok(/^(no-window|in-front|would-flash )/.test(out || '') && took < 15_000,
      `dry taskbar flash runs clean in ${took} ms: ${JSON.stringify((out || '').slice(0, 120))} (exit ${code})`);
  }

  ok(T.fmtClock(134_000) === '2:14' && T.fmtClock(5_000) === '0:05' && T.fmtClock(3_725_000) === '1:02:05', 'fmtClock');
  await vscode.__commands['claudeReadAloud.focusClaude']();
  ok(vscode.__executed[0] === 'claude-vscode.focus', 'focus command runs claude-vscode.focus');

  const html = T.panelHtml();
  ok(/id="skyOn"/.test(html) && /id="skyAnim"/.test(html) && /id="skyDim"[^>]*min="0" max="80"/.test(html) && />Background</.test(html),
    'side panel has the Background section: Sky, Animations, Dim 0-80');

  ok(!/'tools'/.test(extSrc), "extension.js has no ~/tools search root");

  ext.deactivate();
  ok(!T.serverUp() && !T.retryTimer(), 'deactivate: server closed, no retry pending');
  // Port held again, a settings change asks for the server: a retry is armed.
  // deactivate must clear it, and nothing may come back afterwards.
  const blocker2 = http.createServer((q, s) => { s.writeHead(418); s.end(); });
  await new Promise(r => blocker2.listen(port, '127.0.0.1', r));
  vscode.__onConfig({ affectsConfiguration: k => k.startsWith('claudeReadAloud.notify') });
  await sleep(150);
  ok(T.retryTimer() && !T.serverUp(), 'a retry is armed while another window holds the port');
  ext.deactivate();
  ok(!T.retryTimer(), 'deactivate clears the pending retry');
  blocker2.close();
  blocker2.closeAllConnections();
  await sleep(700);
  r = await request(port, 'GET', '/live').catch(e => ({ code: e.code }));
  ok(!T.serverUp() && r.code !== 200, 'after deactivate nothing takes the port back: ' + r.code);
  for (const s of subs) { try { s.dispose(); } catch { /* stub */ } }
  const timers = process.getActiveResourcesInfo().filter(x => x === 'Timeout');
  ok(timers.length === 0, 'no timer left running after deactivate and dispose: ' + timers.length);
  fs.rmSync(fake, { recursive: true, force: true });
}

// ------------------------------------------------------------ find-plugin.js
function fakeFs(files) {
  // files: { 'a/b/c.json': {...} | true }. Paths use '/', turned into this OS's.
  const map = new Map(Object.entries(files).map(([k, v]) => [path.join(...k.split('/')), v]));
  return {
    readJson: f => { const v = map.get(path.normalize(f)); return v && v !== true ? JSON.parse(JSON.stringify(v)) : null; },
    exists: f => map.has(path.normalize(f)),
    listDirs: d => {
      const pre = path.normalize(d) + path.sep;
      const out = new Set();
      for (const k of map.keys()) if (k.startsWith(pre)) out.add(k.slice(pre.length).split(path.sep)[0]);
      // Only folders: an entry with something below it.
      return [...out].filter(n => [...map.keys()].some(k => k.startsWith(pre + n + path.sep)));
    },
  };
}

function partThree() {
  console.log('--- find-plugin.js');
  const C = path.join('X:', 'cfg');                // a made-up config dir
  const man = (v, name = 'read-aloud') => ({ name, version: v });
  const reader = (root, v, name) => ({
    [`${root}/scripts/speak.py`]: true,
    [`${root}/.claude-plugin/plugin.json`]: man(v, name),
  });
  const cache = v => `X:/cfg/plugins/cache/claude-read-aloud/read-aloud/${v}`;
  const installed = (...list) => ({ version: 2, plugins: { 'read-aloud@claude-read-aloud': list } });
  const at = (v, lastUpdated = '2026-12-01T00:00:00.000Z') => ({ scope: 'user', installPath: path.join(...cache(v).split('/')), version: v, lastUpdated });

  // 1. A local-folder marketplace wins over a cached install.
  let f = fakeFs({
    'X:/cfg/plugins/known_marketplaces.json': { 'claude-read-aloud': {
      source: { source: 'directory', path: path.join('X:', 'dev', 'claude-read-aloud') },
      installLocation: path.join('X:', 'dev', 'claude-read-aloud') } },
    'X:/cfg/plugins/installed_plugins.json': installed(at('0.4.0')),
    ...reader('X:/dev/claude-read-aloud', '0.4.0'),
    ...reader(cache('0.4.0'), '0.4.0'),
  });
  ok(findReader({ configDir: C, ...f }) === path.join('X:', 'dev', 'claude-read-aloud', 'scripts', 'speak.py'),
    'a directory marketplace wins over a cached 0.4.0');

  // 2. A github marketplace: the installed version, compared as numbers.
  f = fakeFs({
    'X:/cfg/plugins/known_marketplaces.json': { 'claude-read-aloud': { source: { source: 'github', repo: 'someone/claude-read-aloud' },
      installLocation: path.join('X:', 'cfg', 'plugins', 'marketplaces', 'claude-read-aloud') } },
    'X:/cfg/plugins/installed_plugins.json': installed(at('0.9.0', '2026-12-10T00:00:00.000Z'), at('0.10.0', '2026-11-01T00:00:00.000Z')),
    ...reader('X:/cfg/plugins/marketplaces/claude-read-aloud', '0.11.0'),
    ...reader(cache('0.9.0'), '0.9.0'),
    ...reader(cache('0.10.0'), '0.10.0'),
  });
  ok(findReader({ configDir: C, ...f }) === path.join(...cache('0.10.0').split('/'), 'scripts', 'speak.py'),
    'github source: installed 0.10.0 beats 0.9.0 (numbers, not letters), marketplaces/ copy not used');
  ok(compareVersions('0.10.0', '0.9.0') > 0 && compareVersions('1.0', '1.0.0') === 0 && compareVersions('abc123', '0.0.1') < 0,
    'compareVersions: 0.10.0 > 0.9.0, 1.0 = 1.0.0, a hash is lowest');
  f = fakeFs({
    'X:/cfg/plugins/installed_plugins.json': installed(at('0.4.0', '2026-01-01T00:00:00.000Z'),
      { ...at('0.4.0', '2026-12-01T00:00:00.000Z'), installPath: path.join('X:', 'cfg', 'plugins', 'cache', 'x', 'newer') }),
    ...reader(cache('0.4.0'), '0.4.0'),
    ...reader('X:/cfg/plugins/cache/x/newer', '0.4.0'),
  });
  ok(findReader({ configDir: C, ...f }) === path.join('X:', 'cfg', 'plugins', 'cache', 'x', 'newer', 'scripts', 'speak.py'),
    'same version: the later lastUpdated wins');
  f = fakeFs({
    'X:/cfg/plugins/installed_plugins.json': installed(at('0.5.0'), at('0.4.0')),
    ...reader(cache('0.5.0'), '0.5.0', 'not-read-aloud'),
    ...reader(cache('0.4.0'), '0.4.0'),
  });
  ok(findReader({ configDir: C, ...f }) === path.join(...cache('0.4.0').split('/'), 'scripts', 'speak.py'),
    'a candidate whose plugin.json is not read-aloud is skipped');

  // 3. No JSON at all: the walk of plugins/, skipping marketplaces/.
  f = fakeFs({
    ...reader(cache('0.3.0'), '0.3.0'),
    ...reader(cache('0.10.0'), '0.10.0'),
    ...reader('X:/cfg/plugins/marketplaces/claude-read-aloud', '9.9.9'),
    ...reader('X:/cfg/plugins/cache/other/node_modules/read-aloud', '9.9.9'),
  });
  ok(findReader({ configDir: C, ...f }) === path.join(...cache('0.10.0').split('/'), 'scripts', 'speak.py'),
    'no JSON: the walk finds the highest cached version, not marketplaces/ or node_modules/');
  ok(findReader({ configDir: C, ...f, limit: 2 }) === null, 'the walk stops at its limit');

  // 4. Nothing anywhere.
  ok(findReader({ configDir: C, ...fakeFs({}) }) === null, 'nothing installed: null');
  ok(/Install the voice: claude plugin install read-aloud@claude-read-aloud/.test(NOT_FOUND), 'not-found message says how to install');

  // The real file system, in a temp config dir (and nothing is written there).
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-cfg-'));
  const root = path.join(tmpCfg, 'plugins', 'cache', 'claude-read-aloud', 'read-aloud', '0.4.0');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, '.claude-plugin'));
  fs.writeFileSync(path.join(root, 'scripts', 'speak.py'), '');
  fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), '{"name":"read-aloud","version":"0.4.0"}');
  fs.writeFileSync(path.join(tmpCfg, 'plugins', 'installed_plugins.json'), '{not json');
  ok(findReader({ configDir: tmpCfg }) === path.join(root, 'scripts', 'speak.py'), 'real files: a broken JSON falls through to the walk');
  fs.rmSync(tmpCfg, { recursive: true, force: true });
}

// ------------------------------------------------------------ one sky per session
async function partSessions() {
  console.log('--- each panel asks for its own session');
  let clock = 5_000_000;
  const live = createLive({ now: () => clock });
  const srv = await listen(createHandler({
    status: () => ({}), words: () => null, speakText() {}, speakTranscript() {}, stop() {}, tell() {},
    setSelection() {}, selectionText: () => '', live, liveConfig: () => ({ enabled: true, animations: true, dim: 0, flash: true }),
  }));
  const port = srv.address().port;
  const get = q => request(port, 'GET', '/live' + q, undefined, { Origin: 'vscode-webview://x' });
  const post = b => request(port, 'POST', '/live', b, { 'Content-Type': 'application/json' });
  const A = 'aaaaaaaa-1111-2222-3333-444444444444', B = 'bbbbbbbb-1111-2222-3333-444444444444';
  await post(payload({ session: A, seq: 1, phase: 'working', event: 'task-done' }));
  await post(payload({ session: B, seq: 1, phase: 'waiting', event: 'needs-you' }));
  await post(payload({ session: A, seq: 2, phase: 'done', event: 'reply-done' }));
  await post(payload({ session: B, seq: 2, phase: 'waiting' }));
  let r = await get('?since=0&session=' + A);
  ok(r.code === 200 && r.json.state && r.json.state.session === A && r.json.state.phase === 'done',
    '?session=A: A\'s own state, though B posted last');
  ok(r.json.events.map(e => e.kind).join(',') === 'task-done,reply-done' && r.json.events.every(e => e.session === A) && r.json.lastId === 3,
    '?session=A: only A\'s events, lastId still the global one: ' + JSON.stringify(r.json.events.map(e => e.id)));
  r = await get('?since=0&session=' + B);
  ok(r.json.state.session === B && r.json.state.phase === 'waiting' && r.json.events.length === 1 && r.json.events[0].kind === 'needs-you',
    '?session=B: B\'s state and only B\'s event');
  r = await get('?since=1&session=' + A);
  ok(r.json.events.length === 1 && r.json.events[0].id === 3, 'since still counts with a session: ' + r.json.events.map(e => e.id));
  r = await get('?since=0');
  ok(r.json.state.session === B && r.json.events.length === 3 && r.json.lastId === 3,
    'no session param: today\'s reply (last writer wins, every event)');
  r = await get('?since=0&session=nobody');
  ok(r.json.state === null && r.json.events.length === 0 && r.json.lastId === 3, 'an unknown session: state null, no events');
  r = await get('?since=0&session=' + encodeURIComponent('<a b="' + A + '">'));
  ok(r.json.state === null || r.json.state.session !== A, 'odd characters are dropped, never matched loosely');
  r = await get('?since=0&session=');
  ok(r.json.state.session === B && r.json.events.length === 3, 'an empty session param: today\'s reply');
  // A session id with odd characters is matched by its sid (letters, digits, dashes, at most 40).
  await post(payload({ session: 'C:/x y/' + 'z'.repeat(50), seq: 1, phase: 'thinking', event: 'error' }));
  r = await get('?since=0&session=' + sid('C:/x y/' + 'z'.repeat(50)));
  ok(r.json.state && r.json.state.phase === 'thinking' && r.json.events.length === 1 && sid('C:/x y/zz') === 'Cxyzz' &&
     sid('C:/x y/' + 'z'.repeat(50)).length === 40, 'sid(): letters, digits, dashes, cut at 40, and the strip\'s id finds it');
  // Stale: the same 30 minutes as today, per session.
  clock += STALE_MS - 1000;
  await post(payload({ session: B, seq: 3, phase: 'idle' }));
  clock += 2000;
  r = await get('?since=0&session=' + A);
  ok(r.json.state === null, 'A quiet for 30 minutes: its state is null');
  r = await get('?since=0&session=' + B);
  ok(r.json.state && r.json.state.phase === 'idle', 'B posted lately: still there');
  // At most 64 sessions are kept: the oldest goes first.
  for (let i = 0; i < 70; i++) await post(payload({ session: 'many-' + i, seq: 1, phase: 'working' }));
  r = await get('?since=0&session=many-0');
  const r69 = await get('?since=0&session=many-69');
  ok(r.json.state === null && r69.json.state && r69.json.state.session === 'many-69', 'capped at 64 sessions: the oldest is dropped');
  const res = live.post(payload({ session: 'p', seq: 1, phase: 'idle' }), 10);
  ok(res.code === 204 && !('prev' in res), 'post() result has no unused prev');
  await new Promise(res2 => srv.close(res2));
}

// ------------------------------------------------------------ a second window, no Python, an old holder
// A fresh copy of extension.js with its own vscode stub (another window).
// TEMP/TMP point at a scratch folder first, so its pid and state files are
// its own and no real reading is ever stopped.
function loadExt(settings, port) {
  process.env.CRA_TEST_PORT = String(port);
  const vscode = stubVscode(settings);
  delete require.cache[require.resolve('../extension.js')];
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
  try {
    const ext = require('../extension.js');
    const subs = [];
    return { ext, vscode, T: ext.__test, subs,
      activate() { ext.activate({ subscriptions: subs, globalState: { get: () => true, update: async () => {} } }); },
      close() { ext.deactivate(); for (const s of subs) { try { s.dispose(); } catch { /* stub */ } } } };
  } finally { Module._load = load; }
}

async function freePort() {
  const probe = await listen(() => {});
  const port = probe.address().port;
  await new Promise(r => probe.close(r));
  return port;
}

async function partWindows() {
  console.log('--- a second window, no Python, an older window holding the port');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-win-'));
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = tmp;
  // A stand-in reader: node itself as "python", a script that writes what it is given.
  const heard = path.join(tmp, 'heard.txt');
  const reader = path.join(tmp, 'reader.js');
  fs.writeFileSync(reader, `let t='';process.stdin.on('data',d=>t+=d);process.stdin.on('end',()=>require('fs').writeFileSync(${JSON.stringify(heard)},t));`);
  const port = await freePort();
  const base = { composerButton: false, 'notify.statusBar': true, 'notify.flashTaskbar': false, python: process.execPath, script: reader };
  const A = loadExt({ ...base }, port);
  A.activate();
  await sleep(150);
  ok(A.T.serverUp(), 'window A holds the port');
  const B = loadExt({ ...base }, port);
  B.T.setRetryDelay(60_000);
  B.activate();
  await sleep(400);
  ok(!B.T.serverUp(), 'window B finds the port taken');
  ok(B.vscode.__status.length === 0, 'A answers /live: B shows no "reload" hint: ' + JSON.stringify(B.vscode.__status));
  let r = await request(port, 'POST', '/selection', 'words from the panel', { 'Content-Type': 'text/plain' });
  ok(r.code === 204, 'the panel posts its selection to the window holding the port (A)');
  const spoken = await B.T.speakSelection();
  const t0 = Date.now();
  while (!fs.existsSync(heard) && Date.now() - t0 < 5000) await sleep(50);
  ok(spoken === true && fs.existsSync(heard) && fs.readFileSync(heard, 'utf8') === 'words from the panel',
    'right-click "Read aloud" in window B: A reads the text');
  ok(!B.vscode.__infos.some(m => /Nothing to read/.test(m)), 'and B shows no message');
  await request(port, 'POST', '/selection', '', { 'Content-Type': 'text/plain' });
  const none = await B.T.speakSelection();
  ok(none === false && B.vscode.__infos.filter(m => /Nothing to read/.test(m)).length === 1,
    'nothing selected: B shows today\'s message');
  A.close();
  await sleep(100);
  const gone = await B.T.speakSelection();
  ok(gone === false && B.vscode.__infos.filter(m => /Nothing to read/.test(m)).length === 2,
    'no window answers at all: today\'s message, no error');
  B.close();

  // No Python at all: one plain message, and nothing thrown.
  const C = loadExt({ ...base, 'notify.statusBar': false, python: 'cra-no-such-python-9z' }, port);
  C.activate();
  let thrown = 0;
  const onThrow = () => { thrown++; };
  process.on('uncaughtException', onThrow);
  C.T.speakText('Hello there');
  await sleep(400);
  C.T.speakText('Hello again');
  await sleep(400);
  process.removeListener('uncaughtException', onThrow);
  const said = C.vscode.__warnings.filter(m => /Python was not found/.test(m));
  ok(thrown === 0, 'no Python: nothing thrown (no uncaught exception)');
  ok(said.length === 1 && said[0] === C.T.PY_MISSING && C.vscode.__warnings.length === 1,
    'no Python: exactly one plain message, even after two clicks: ' + JSON.stringify(C.vscode.__warnings));
  C.close();
  if (process.platform === 'win32') {
    // Windows' own "python" that only points at the Microsoft Store exits 9009.
    const stub = path.join(tmp, 'store-stub.js');
    fs.writeFileSync(stub, "process.stderr.write('Python was not found; run without arguments to install from the Microsoft Store\\n');process.exit(9009);");
    const S = loadExt({ ...base, 'notify.statusBar': false, script: stub }, port);
    S.activate();
    S.T.speakText('Hello there');
    await sleep(600);
    S.T.speakText('Hello again');
    await sleep(600);
    ok(S.vscode.__warnings.length === 1 && S.vscode.__warnings[0] === S.T.PY_MISSING,
      'the Microsoft Store stub (exit 9009) counts as no Python: one plain message: ' + JSON.stringify(S.vscode.__warnings));
    S.close();
  }

  // After an update, an older build may still hold the port: it has no /live.
  const oldPort = await freePort();
  const old = http.createServer((q, s) => { s.writeHead(404); s.end(); });
  await new Promise(res => old.listen(oldPort, '127.0.0.1', res));
  const D = loadExt({ ...base }, oldPort);
  D.T.setRetryDelay(100);
  D.activate();
  const t1 = Date.now();
  while (!D.vscode.__status.length && Date.now() - t1 < 3000) await sleep(30);
  await sleep(500);                            // a few retries hit the port again meanwhile
  ok(D.vscode.__status.length === 1 && D.vscode.__status[0] === 'Read aloud: reload your other windows to finish the update',
    'an older window holds the port (404 on /live): one quiet status-bar hint: ' + JSON.stringify(D.vscode.__status));
  ok(D.vscode.__output.some(l => /older build/.test(l)) && D.vscode.__warnings.length === 0 && D.vscode.__infos.length === 0,
    'it is in the output channel too, and there is no popup');
  D.close();
  old.close(); old.closeAllConnections();

  // Status bar "Done" uses the mod's own measure, like the strip.
  const E = loadExt({ ...base, 'notify.flashTaskbar': false }, await freePort());
  E.activate();
  await sleep(150);
  const item = E.T.liveItem();
  E.T.onLive(JSON.parse(payload({ session: 'e', seq: 1, phase: 'done', lastTurnMs: 134_600, turnStartedAt: Date.now() - 999_000 })));
  ok(item.visible && item.text === '$(check) Done \u00b7 2:14', 'lastTurnMs 134600: "Done \u00b7 2:14" (rounded down, as the strip): ' + item.text);
  E.T.onLive(JSON.parse(payload({ session: 'e', seq: 2, phase: 'thinking' })));
  E.T.onLive(JSON.parse(payload({ session: 'e', seq: 3, phase: 'done', lastTurnMs: 59_500 })));
  ok(item.text === '$(check) Done \u00b7 0:59', 'lastTurnMs 59500: "0:59": ' + item.text);
  E.T.onLive(JSON.parse(payload({ session: 'e', seq: 4, phase: 'thinking' })));
  E.T.onLive(JSON.parse(payload({ session: 'e', seq: 5, phase: 'done', turnStartedAt: Date.now() - 134_000 })));
  ok(item.text === '$(check) Done \u00b7 2:14', 'no lastTurnMs (an older mod): counted from the turn start as before');
  ok(E.T.fmtClock(134_600) === '2:14' && E.T.fmtClock(59_999) === '0:59' && E.T.fmtClock(3_725_900) === '1:02:05', 'fmtClock rounds down');
  E.close();

  Object.assign(process.env, saved);
  for (const k of Object.keys(saved)) if (saved[k] === undefined) delete process.env[k];
  fs.rmSync(tmp, { recursive: true, force: true });
}

// -------------------------------------------- Claude Code updates mid-session, Stop and the queue, the panel
async function partUpdate() {
  console.log('--- a Claude Code update mid-session, Stop and the queue, the side panel');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-upd-'));
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR,
    CLAUDE_CODE_EXT_DIR: process.env.CLAUDE_CODE_EXT_DIR };
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = tmp;    // never the real reading or queue
  delete process.env.CLAUDE_CODE_EXT_DIR;
  const extensions = path.join(tmp, 'extensions');
  const claude = v => {
    const d = path.join(extensions, `anthropic.claude-code-${v}-win32-x64`);
    fs.mkdirSync(path.join(d, 'webview'), { recursive: true });
    fs.writeFileSync(path.join(d, 'webview', 'index.js'), 'stock;');
    fs.writeFileSync(path.join(d, 'extension.js'), '');
    return d;
  };
  const own = claude('1.0.0');
  // A stand-in speak.py (node is the "python"): --get-config answers, anything else reads stdin.
  const reader = path.join(tmp, 'reader.js');
  fs.writeFileSync(reader, "if(process.argv.includes('--get-config'))process.stdout.write(JSON.stringify({voice:'v',provider:'system',speed:1,keys:{}}));" +
    "else process.stdin.resume();");
  const settings = { composerButton: true, 'notify.statusBar': true, 'notify.flashTaskbar': false, python: process.execPath, script: reader };
  const E = loadExt(settings, await freePort());
  const { vscode, T } = E;
  let changed = null, provider = null;
  // The editor keeps naming the OLD copy until it reloads, as VS Code and Cursor do.
  vscode.extensions.getExtension = () => ({ extensionPath: own });
  vscode.extensions.onDidChange = fn => { changed = fn; return { dispose() {} }; };
  vscode.window.registerWebviewViewProvider = (id, p) => { provider = p; return { dispose() {} }; };
  const runs = [];
  let exit = 0;
  T.setPatcherRunner((args, done) => {
    const dir = T.claudeCodeExtDir();
    runs.push(dir);
    if (!exit) fs.writeFileSync(path.join(dir, 'webview', 'index.js'), `stock;\n/* claude-read-aloud composer v7 ${T.injectHash()} */`);
    setTimeout(() => done(exit, exit ? 'csp : anchor not found' : 'injected'), 10);
  });
  T.setUpdateDelay?.(80);
  fs.writeFileSync(path.join(own, 'webview', 'index.js'), `stock;\n/* claude-read-aloud composer v7 ${T.computeInjectHash()} */`);
  E.activate();
  await sleep(150);
  const reloadItem = () => vscode.__items.find(i => /reload to finish/.test(i.text));
  ok(runs.length === 0 && !reloadItem() && typeof changed === 'function',
    'start-up with the patch in: nothing runs, no reload item, the extension list is watched');

  const v2 = claude('2.0.0');
  if (changed) changed();
  await sleep(400);
  ok(runs.length === 1 && runs[0] === v2, 'Claude Code updates mid-session: the NEW copy is patched: ' + runs.map(d => path.basename(d)));
  const item = reloadItem();
  ok(item && item.visible && item.text === '$(sync) Stargaze: reload to finish' && item.command === 'workbench.action.reloadWindow',
    'a status bar item stays: "$(sync) Stargaze: reload to finish", one click reloads');
  ok(vscode.__infos.filter(t => /Reload to see them/.test(t)).length === 1, 'and the one toast');
  if (changed) { changed(); changed(); changed(); }
  await sleep(300);
  ok(runs.length === 1 && vscode.__items.filter(i => /reload to finish/.test(i.text)).length === 1,
    'more change events: nothing more runs (idempotent)');

  const v3 = claude('3.0.0');                      // no event at all: only the folder changed
  await sleep(500);
  ok(runs.length === 2 && runs[1] === v3, 'no event from the editor: the extensions folder watch still patches it');

  exit = 1;
  claude('4.0.0');
  if (changed) changed();
  await sleep(300);
  const warned = vscode.__warnings.length;
  if (changed) changed();
  await sleep(300);
  ok(runs.length === 3 && warned === 1 && vscode.__warnings.length === 1, 'a patch that fails is tried and said once, not on every event');
  exit = 0;
  settings.composerButton = false;
  claude('5.0.0');
  if (changed) changed();
  await sleep(300);
  ok(runs.length === 3, 'in-chat button off: an update patches nothing');
  settings.composerButton = true;
  const both = await Promise.all([T.ensurePatched(), T.ensurePatched()]);
  ok(runs.length === 4 && both.join() === 'changed,changed', 'two calls at once share one patcher run: ' + both.join());

  // Stop empties the queue of waiting auto-reads; a click cutting in does not.
  const queue = path.join(tmp, 'claude-read-aloud-queue.json');
  const waiting = () => fs.writeFileSync(queue, '[{"text":"next","ts":1}]');
  waiting();
  T.speakText('cut in');
  ok(fs.existsSync(queue), 'a click that reads something else keeps the queue');
  vscode.__commands['claudeReadAloud.stop']();
  ok(!fs.existsSync(queue), 'Stop empties the queue: nothing starts after it');

  const bar = vscode.__items[0];
  fs.writeFileSync(path.join(tmp, 'claude-read-aloud.pid'), String(process.pid));
  const state = path.join(tmp, 'claude-read-aloud.state');
  fs.writeFileSync(state, JSON.stringify({ state: 'playing', queue_waiting: 0 }));
  fs.writeFileSync(queue, '[{"text":"a","ts":1},{"text":"b","ts":2}]');
  await sleep(550);
  ok(bar.text === '$(debug-pause) Pause reading \u00b7 Next: 2 waiting', 'status bar counts what waits: ' + bar.text);
  ok(bar.backgroundColor && bar.backgroundColor.id === 'statusBarItem.prominentBackground',
    'reading is not amber: amber means Claude needs you');
  fs.writeFileSync(state, JSON.stringify({ state: 'playing', queue_waiting: 0, head: 'The words being read' }));
  const st = await request(E.T.port(), 'GET', '/status');
  ok(st.json && st.json.head === 'The words being read', '/status says what is being read: ' + JSON.stringify(st.json && st.json.head));
  fs.rmSync(queue, { force: true });
  await sleep(550);
  ok(bar.text === '$(debug-pause) Pause reading', 'nothing waiting: the plain words');
  fs.unlinkSync(path.join(tmp, 'claude-read-aloud.pid'));
  fs.unlinkSync(state);

  // The side panel. Two places can show it; both must hear the answer.
  const view = () => {
    const v = { got: [], send: null };
    v.webview = { postMessage: m => v.got.push(m), onDidReceiveMessage: fn => { v.send = fn; } };
    v.onDidDispose = () => {};
    return v;
  };
  const a = view(), b = view();
  provider.resolveWebviewView(a);
  provider.resolveWebviewView(b);
  const configs = v => v.got.filter(m => m.type === 'config');
  await provider.sendConfig();
  ok(configs(a).length === 1 && configs(b).length === 1, 'the settings reach every open panel: ' + configs(a).length + '/' + configs(b).length);
  settings.composerButton = false;
  a.got.length = 0;
  await a.send({ type: 'composer', value: true });         // the confirm box is cancelled (stub returns nothing)
  await sleep(400);
  ok(configs(a).length === 1 && configs(a)[0].cfg.composer === false, 'cancel the confirm box: the tick goes back off');
  settings.script = path.join(tmp, 'nothing.js');
  settings.python = path.join(tmp, 'no-such-python');
  a.got.length = 0; b.got.length = 0;
  await provider.sendConfig();
  ok([a, b].every(v => v.got.some(m => m.type === 'error' && m.text)), 'settings cannot be read: every panel is told why');
  let JSDOM = null;
  try { ({ JSDOM } = require('jsdom')); } catch { console.log('(jsdom not installed: panel page check skipped)'); }
  if (JSDOM) {
    const dom = new JSDOM(T.panelHtml(), { runScripts: 'dangerously', beforeParse: w => { w.acquireVsCodeApi = () => ({ postMessage() {} }); } });
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'error', text: 'Python <was> not found' } }));
    const hint = dom.window.document.getElementById('provHint');
    ok(hint.textContent === 'Python <was> not found', 'the panel shows that reason as plain text, not a bare "\u2026": ' + JSON.stringify(hint.textContent));
    dom.window.close();
  }

  E.close();
  await sleep(100);
  Object.assign(process.env, saved);
  for (const k of Object.keys(saved)) if (saved[k] === undefined) delete process.env[k];
  fs.rmSync(tmp, { recursive: true, force: true });

  // package.json: Cursor refuses "secondarySidebar" containers, so a view that
  // names Claude Code's one lands in Explorer.
  const views = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).contributes.views;
  ok(!views['claude-sidebar-secondary'] && views['claude-sessions-sidebar'] && views['claude-sidebar'],
    'views sit only in Claude Code activity bar containers: ' + Object.keys(views).join(', '));
}

// ------------------------------------------------------------ finding Claude Code, and the uninstall
function partUninstall() {
  console.log('--- find-claude-code.js and uninstall.js');
  const { listAll, pickOne, versionOf } = require('../find-claude-code');
  const savedOverride = process.env.CLAUDE_CODE_EXT_DIR;
  delete process.env.CLAUDE_CODE_EXT_DIR;
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-home-'));
  const copy = (base, name) => {
    const d = path.join(fakeHome, base, 'extensions', name);
    fs.mkdirSync(path.join(d, 'webview'), { recursive: true });
    return d;
  };
  const old = copy('.cursor', 'anthropic.claude-code-2.1.99-win32-x64');
  const cur = copy('.cursor', 'anthropic.claude-code-2.1.345-win32-x64');
  const srvCopy = copy('.vscode-server', 'anthropic.claude-code-2.1.400');
  const foreign = copy('.vscode', 'anthropic.claude-code-2.1.300');
  fs.mkdirSync(path.join(fakeHome, '.cursor', 'extensions', 'anthropic.claude-code-9.9.9'));   // no webview: not a copy
  // Originals with bytes that must survive exactly: CRLF, a BOM-less UTF-8 dash, a high byte.
  const orig = tag => ({
    wv: Buffer.concat([Buffer.from(`/* ${tag} webview */\r\nvar a=1;\n\u2014 end`, 'utf8'), Buffer.from([0xff, 0x00, 0x0a])]),
    ej: Buffer.from(`/* ${tag} */ h=\`worker-src \${e.cspSource}\`;\r\n`, 'utf8'),
  });
  const patch = (dir, o) => {
    const wv = path.join(dir, 'webview', 'index.js'), ej = path.join(dir, 'extension.js');
    fs.writeFileSync(wv + '.cra-orig', o.wv);
    fs.writeFileSync(ej + '.cra-orig', o.ej);
    fs.writeFileSync(wv, Buffer.concat([o.wv, Buffer.from('\n;/* claude-read-aloud composer v7 0123456789ab */\n(function(){})();')]));
    fs.writeFileSync(ej, Buffer.from(o.ej.toString('utf8').replace('${e.cspSource}`', '${e.cspSource}; connect-src http://127.0.0.1:48777`')));
  };
  for (const d of [old, cur, srvCopy, foreign]) fs.writeFileSync(path.join(d, 'webview', 'index.js'), 'stock;');
  const curO = orig('cur'), srvO = orig('srv');
  patch(cur, curO);
  patch(srvCopy, srvO);
  // Not ours: 2.1.99 is stock, with a leftover backup we must not touch.
  fs.writeFileSync(path.join(old, 'webview', 'index.js.cra-orig'), 'someone else\'s backup');
  // Another tool's patch on top of ours: hands off.
  patch(foreign, orig('foreign'));
  fs.appendFileSync(path.join(foreign, 'webview', 'index.js'), '\n/* claude-tts-button */');
  const foreignBefore = fs.readFileSync(path.join(foreign, 'webview', 'index.js'));

  ok(versionOf('anthropic.claude-code-2.1.345-win32-x64').join('.') === '2.1.345', 'versionOf reads the version before the platform');
  const all = listAll({ homeDir: fakeHome });
  ok(all.length === 4 && all.some(c => c.dir === srvCopy && c.server) && !all.some(c => /9\.9\.9/.test(c.dir)),
    'listAll: every copy, servers included, folders without webview/index.js skipped: ' + all.map(c => path.basename(c.dir)).join(', '));
  ok(pickOne({ homeDir: fakeHome }) === cur, 'pickOne: 2.1.345 in .cursor (not 2.1.99 by letters, not the newer server copy)');
  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-home0-'));
  ok(pickOne({ homeDir: emptyHome }) === null, 'pickOne: nothing installed -> null');
  const onlySrv = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-home1-'));
  const s1 = path.join(onlySrv, '.vscode-server', 'extensions', 'anthropic.claude-code-2.0.1');
  fs.mkdirSync(path.join(s1, 'webview'), { recursive: true });
  fs.writeFileSync(path.join(s1, 'webview', 'index.js'), '');
  ok(pickOne({ homeDir: onlySrv }) === s1, 'pickOne: a server copy when no editor has one');
  // A copy the editor marked in extensions/.obsolete (about to be deleted) is
  // skipped, as the patcher skips it: both always pick the same copy.
  const obsHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-home2-'));
  const obsBase = path.join(obsHome, '.vscode', 'extensions');
  for (const v of ['2.1.300', '2.1.310']) {
    fs.mkdirSync(path.join(obsBase, 'anthropic.claude-code-' + v, 'webview'), { recursive: true });
    fs.writeFileSync(path.join(obsBase, 'anthropic.claude-code-' + v, 'webview', 'index.js'), '');
  }
  fs.writeFileSync(path.join(obsBase, '.obsolete'), JSON.stringify({ 'anthropic.claude-code-2.1.310': true }));
  ok(pickOne({ homeDir: obsHome }) === path.join(obsBase, 'anthropic.claude-code-2.1.300') &&
    listAll({ homeDir: obsHome }).length === 1, 'a copy named in extensions/.obsolete is skipped');
  fs.writeFileSync(path.join(obsBase, '.obsolete'), 'not json');
  ok(pickOne({ homeDir: obsHome }) === path.join(obsBase, 'anthropic.claude-code-2.1.310'), 'an unreadable .obsolete skips nothing');

  // extension.js's fallback (the editor could not say) uses the same rule.
  const savedHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = fakeHome;
  const T = require('../extension.js').__test;
  const picked = T.claudeCodeExtDir();
  Object.assign(process.env, savedHome);
  for (const k of Object.keys(savedHome)) if (savedHome[k] === undefined) delete process.env[k];
  ok(picked === cur, 'extension.js claudeCodeExtDir() falls back to pickOne(): ' + picked);

  // The uninstall hook, run as the editor runs it: plain node, in the extension folder.
  const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
  delete env.CLAUDE_CODE_EXT_DIR;
  const run = spawnSync(process.execPath, ['./uninstall.js'], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  ok(run.status === 0, 'node uninstall.js exits 0: ' + (run.stdout || '').trim().split('\n').length + ' lines');
  const same = (f, b) => fs.readFileSync(f).equals(b);
  ok(same(path.join(cur, 'webview', 'index.js'), curO.wv) && same(path.join(cur, 'extension.js'), curO.ej),
    '2.1.345: both files equal the originals byte for byte');
  ok(same(path.join(srvCopy, 'webview', 'index.js'), srvO.wv) && same(path.join(srvCopy, 'extension.js'), srvO.ej),
    'the server copy too');
  ok(!fs.existsSync(path.join(cur, 'webview', 'index.js.cra-orig')) && !fs.existsSync(path.join(cur, 'extension.js.cra-orig')) &&
     !fs.existsSync(path.join(srvCopy, 'extension.js.cra-orig')), 'the backups are gone');
  ok(fs.readFileSync(path.join(old, 'webview', 'index.js'), 'utf8') === 'stock;' &&
     fs.readFileSync(path.join(old, 'webview', 'index.js.cra-orig'), 'utf8') === 'someone else\'s backup',
    'a copy without our marker is untouched (its file and its backup)');
  ok(same(path.join(foreign, 'webview', 'index.js'), foreignBefore) && fs.existsSync(path.join(foreign, 'webview', 'index.js.cra-orig')),
    'a copy with the claude-tts-button patch is left alone');
  // A backup that is not clean is never copied back.
  patch(cur, curO);
  fs.writeFileSync(path.join(cur, 'webview', 'index.js.cra-orig'), 'x;/* claude-read-aloud composer v7 aaa */');
  const before = fs.readFileSync(path.join(cur, 'webview', 'index.js'));
  const run2 = spawnSync(process.execPath, ['./uninstall.js'], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  ok(run2.status === 0 && same(path.join(cur, 'webview', 'index.js'), before) && same(path.join(cur, 'extension.js'), curO.ej),
    'a backup that holds our own marker is not copied back (the clean extension.js backup still is)');
  // Never throws, whatever it finds.
  const { uninstall } = require('../uninstall.js');
  let threw = false;
  try { uninstall({ list: () => { throw new Error('boom'); } }); uninstall({ list: () => [{ dir: path.join(fakeHome, 'nope') }, null] }); } catch { threw = true; }
  ok(!threw, 'uninstall() never throws');

  for (const d of [fakeHome, emptyHome, onlySrv, obsHome]) fs.rmSync(d, { recursive: true, force: true });
  if (savedOverride !== undefined) process.env.CLAUDE_CODE_EXT_DIR = savedOverride;

  // The package: the hook is wired up, and the links point at this project.
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  ok(pkg.scripts && pkg.scripts['vscode:uninstall'] === 'node ./uninstall.js', 'package.json runs node ./uninstall.js on uninstall');
  const links = JSON.stringify([pkg.repository, pkg.bugs, pkg.homepage]);
  ok(!/michaelpgifford/i.test(links) && /parikshit10000\/Stargaze/.test(pkg.repository.url) &&
     /issues$/.test(pkg.bugs.url) && pkg.homepage === 'https://github.com/parikshit10000/Stargaze',
    'repository, bugs and homepage point at parikshit10000/Stargaze: ' + links);
  ok(pkg.version === '0.8.0' && pkg.name === 'claude-read-aloud-button' && pkg.publisher === 'MichaelGifford',
    'version 0.8.0; name and publisher (the extension ID) unchanged');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cra-vsix-')), 'x.vsix');
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const b = spawnSync(py, [path.join(__dirname, '..', 'tools', 'build_vsix.py'), '--out', out], { encoding: 'utf8' });
  if (b.error) console.log('(python not found: vsix check skipped)');
  else {
    ok(b.status === 0 && /extension\/uninstall\.js/.test(b.stdout) && /extension\/find-claude-code\.js/.test(b.stdout),
      'the .vsix carries extension/uninstall.js and extension/find-claude-code.js');
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
}

async function partChats() {
  console.log('--- /sessions, /open, /reading-options');
  // A stand-in reader, run by node as "python": it keeps speak.py's settings.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cra-chats-'));
  const cfg = path.join(tmp, 'cfg.json');
  const reader = path.join(tmp, 'reader.js');
  fs.writeFileSync(cfg, JSON.stringify({ speed: 1, auto_mode: 'off', calls: [] }));
  fs.writeFileSync(reader, `const fs=require('fs'),f=${JSON.stringify(cfg)},c=JSON.parse(fs.readFileSync(f));const [a,v]=process.argv.slice(2);
if(a==='--get-config')console.log(JSON.stringify(c));else{c.calls.push(a+' '+v);if(a==='--set-speed')c.speed=+v;const id=process.argv[5];if(a==='--auto'&&id)(c.chats=c.chats||{})[id]=v!=='off';else if(a==='--auto')c.auto_mode=v==='last'?'on':v;if(a==='--length')c.auto_mode=v==='short'?'short':'on';fs.writeFileSync(f,JSON.stringify(c));}`);
  const saved = () => JSON.parse(fs.readFileSync(cfg, 'utf8'));
  const port = await freePort();
  process.env.CRA_TEST_PORT = String(port);
  const vscode = stubVscode({ composerButton: false, 'notify.statusBar': true, 'notify.flashTaskbar': false,
    python: process.execPath, script: reader });
  const opened = [];
  vscode.commands.executeCommand = async (...a) => { opened.push(a); };
  delete require.cache[require.resolve('../extension.js')];
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'vscode' ? vscode : load.call(this, req, ...rest); };
  const ext = require('../extension.js');
  Module._load = load;
  const store = {}, subs = [];
  ext.activate({ subscriptions: subs, globalState: { get: k => (k === 'cra.dontAsk' ? true : store[k]), update: async (k, v) => { store[k] = v; } } });
  await sleep(150);
  const WEBVIEW = 'vscode-webview://0abc123';
  const json = { 'Content-Type': 'application/json', Origin: WEBVIEW };
  const post = (route, b) => request(port, 'POST', route, typeof b === 'string' ? b : JSON.stringify(b), json);
  const get = route => request(port, 'GET', route, undefined, { Origin: WEBVIEW });

  await post('/live', payload({ session: 'aaa', title: 'Fix the\nplayer ' + 'very '.repeat(40), pose: 'plan', phase: 'waiting' }));
  await sleep(5);
  await post('/live', payload({ session: 'bbb', cwd: 'C:\\work\\other', pose: 'nonsense', phase: 'working' }));
  let r = await get('/sessions');
  const [b, a] = r.json.sessions;
  ok(r.code === 200 && r.json.sessions.length === 2 && b.session === 'bbb' && a.session === 'aaa', '/sessions: newest first');
  ok(a.title.startsWith('Fix the player very') && a.title.length <= 60 && a.pose === 'plan' && a.phase === 'waiting' && typeof a.at === 'number',
    'title on one line and capped, pose as sent: ' + a.title);
  ok(b.title === 'other' && b.pose === 'type', 'no title: the folder name; unknown pose: from the phase');
  r = await request(port, 'GET', '/sessions', undefined, { Origin: 'https://evil.example' });
  ok(r.code === 403, '/sessions from a web page: 403');

  r = await post('/open', { session: 'aaa' });
  ok(r.code === 204 && opened.length === 1 && opened[0][0] === 'claude-vscode.editor.open' && opened[0][1] === 'aaa',
    '/open a chat of this window: 204 and Claude Code opens that id');
  ok((await post('/open', { session: 'bbb' })).code === 409, '/open a chat of another folder: 409');
  ok((await post('/open', { session: 'zzz' })).code === 404, '/open an unknown chat: 404');
  ok((await post('/open', { session: '../x' })).code === 400 && (await post('/open', '{bad')).code === 400, '/open with a bad id or body: 400');
  r = await request(port, 'POST', '/open', '{"session":"aaa"}', { 'Content-Type': 'text/plain' });
  ok(r.code === 403 && opened.length === 1, '/open not as JSON: 403; nothing else was opened');

  r = await get('/reading-options');
  ok(r.code === 200 && r.json.speed === 1 && r.json.length === 'full' && r.json.auto === false && r.json.easyRead === false,
    'GET /reading-options: ' + r.text);
  r = await post('/reading-options', { speed: 1.5, easyRead: true });
  ok(r.code === 200 && r.json.speed === 1.5 && r.json.easyRead === true && saved().speed === 1.5, 'speed and easy read are saved: ' + r.text);
  r = await post('/reading-options', { focus: false });
  ok(r.code === 200 && r.json.focus === false && r.json.speed === 1.5, 'focus is saved, the rest is left alone: ' + r.text);
  r = await post('/reading-options', { length: 'short' });
  ok(r.code === 409 && r.json.auto === false && saved().auto_mode === 'off', 'length with auto-read off: 409, stays off');
  fs.writeFileSync(cfg, JSON.stringify({ ...saved(), auto_mode: 'on' }));
  r = await post('/reading-options', { length: 'short' });
  ok(r.code === 200 && r.json.length === 'short' && saved().auto_mode === 'short', 'auto-read on: length short');
  r = await post('/reading-options', { length: 'full' });
  ok(r.code === 200 && r.json.length === 'full' && saved().auto_mode === 'on', 'and back to full');
  r = await post('/reading-options', { auto: false });
  ok(r.code === 200 && r.json.auto === false && saved().auto_mode === 'off', 'always read: off');
  r = await post('/reading-options', { auto: true });
  ok(r.code === 200 && r.json.auto === true && saved().calls.at(-1) === '--auto last', 'always read: on again, the way it last was');
  r = await post('/reading-options', { auto: false, chat: 'chat-1' });
  ok(r.code === 200 && r.json.auto === false && saved().auto_mode === 'on' && saved().chats['chat-1'] === false && saved().calls.at(-1) === '--auto off', 'one chat off: only that chat');
  r = await get('/reading-options?chat=chat-1');
  const r2 = await get('/reading-options?chat=chat-2');
  ok(r.json.auto === false && r2.json.auto === true, 'each chat hears its own');
  const calls = saved().calls.length;
  for (const bad of [{ auto: true, chat: '../x' }, { auto: true, chat: 5 }, { chat: 'chat-1' }, { speed: 3 }, { speed: '1' }, { length: 'off' }, { easyRead: 1 }, { focus: 'no' }, { auto: 'on' }, {}, { speed: 1, length: 'x' }]) {
    r = await post('/reading-options', bad);
    ok(r.code === 400, 'refused: ' + JSON.stringify(bad));
  }
  ok(saved().calls.length === calls, 'and nothing was saved by them');

  ext.deactivate();
  for (const s of subs) { try { s.dispose(); } catch { /* stub */ } }
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  try {
    await partOne();
    await partSessions();
    await partTwo();
    partThree();
    await partWindows();
    await partUpdate();
    partUninstall();
    await partChats();
  } catch (e) {
    fails++;
    console.log('FAIL threw: ' + (e && e.stack || e));
  }
  console.log(fails ? `\n${fails} FAILED, ${passes} passed` : `\nall ${passes} passed`);
  process.exit(fails ? 1 : 0);
})();
