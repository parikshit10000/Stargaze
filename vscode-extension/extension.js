const vscode = require('vscode');
const { spawn, spawnSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { createLive, createHandler, STALE_MS } = require('./live-server');
const { findReader, NOT_FOUND } = require('./find-plugin');
const { pickOne, newestBeside } = require('./find-claude-code');

// The composer button injected into Claude Code's webview (an opt-in patch —
// see patch-composer-button.py) can only reach us over HTTP: a webview cannot
// spawn processes. This extension therefore hosts a tiny localhost server.
// The port is fixed because the patched CSP names it literally.
// (CRA_TEST_PORT exists only so tests do not fight a real editor for it.)
const PORT = Number(process.env.CRA_TEST_PORT) || 48777;
const MARKER = 'claude-read-aloud composer v7';
const INJECT_FILES = ['buttons.js', 'sky.js'];   // same order as the patcher
let injectHash = null;                           // set at activation
// The one place that says whether a reading is in progress. speak.py claims
// this file when a run starts and drops it when the audio ends — whichever
// entry point started it: this button, the hotkey, a slash command, the hook.
const PIDFILE = path.join(os.tmpdir(), 'claude-read-aloud.pid');
// What that reading is doing, as JSON: "loading" while it fetches the voice
// (seconds of silence), then "playing" or "paused" with where in the audio it
// is. Word timings for follow-along sit beside it, one file per chunk.
const STATEFILE = path.join(os.tmpdir(), 'claude-read-aloud.state');
// How to talk to a reading in progress: one word (pause, resume, toggle,
// back, forward) that speak.py picks up within a few hundredths of a second.
const CMDFILE = path.join(os.tmpdir(), 'claude-read-aloud.cmd');
// Auto-reads waiting their turn (speak.py owns it).
const QUEUEFILE = path.join(os.tmpdir(), 'claude-read-aloud-queue.json');

let phaseTimer = null;
let status;
let backItem;
let stopItem;
let alwaysItem;
let painted = '';
let server = null;
let retryTimer = null;       // takes the port over when the window holding it closes
let retryDelay = 10_000;     // tests shorten it
let child = null;
let selection = { text: '', at: 0 };

// ---------------------------------------------------------------- speak plumbing

function findScript() {
  const configured = vscode.workspace.getConfiguration('claudeReadAloud').get('script');
  if (configured && fs.existsSync(configured)) return configured;
  // Otherwise ask Claude Code's own plugin records (see find-plugin.js): a
  // local-folder marketplace first, then the installed version, then a
  // short walk of the plugins folder.
  try {
    return findReader({ configDir: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude') });
  } catch { return null; }
}

function pythonBin() {
  const configured = vscode.workspace.getConfiguration('claudeReadAloud').get('python');
  if (configured) return configured;
  return process.platform === 'win32' ? 'python' : 'python3';
}

// "Reading" with no sound yet, reading, and paused look the same from outside
// and are not. Follow the reader itself, so the bar is right however the
// reading began: this button, a hotkey, the chat box, or auto-read.
function followReader() {
  if (phaseTimer) return;
  phaseTimer = setInterval(() => { paintStatus(phase()); paintAlways(); }, 400);
}

function paintStatus(state) {
  const waiting = state === 'idle' ? 0 : queueWaiting();
  const key = `${state}|${waiting}`;
  if (key === painted) return;
  painted = key;
  status.text = state === 'loading' ? '$(loading~spin) Getting voice\u2026'
    : state === 'playing' ? '$(debug-pause) Pause reading'
    : state === 'paused' ? '$(play) Resume reading' : '$(unmute) Read aloud';
  if (waiting > 0) status.text += ` \u00b7 Next: ${waiting} waiting`;
  status.tooltip = state === 'loading' ? 'Getting the voice ready. Click to cancel.'
    : state === 'playing' ? 'Reading aloud. Click to pause.'
    : state === 'paused' ? 'Reading is paused. Click to carry on.'
    : "Read Claude's last reply aloud";
  status.command = state === 'idle' ? 'claudeReadAloud.speak'
    : state === 'loading' ? 'claudeReadAloud.stop' : 'claudeReadAloud.togglePause';
  // Never amber here: in this bar amber means "Claude needs you".
  status.backgroundColor = state === 'idle' ? undefined
    : new vscode.ThemeColor('statusBarItem.prominentBackground');
  // Back and Stop only exist while there is something to go back in or stop.
  const live = state === 'playing' || state === 'paused';
  if (live) backItem.show(); else backItem.hide();
  if (state === 'idle') stopItem.hide(); else stopItem.show();
}

// No Python on this machine (or the setting names one that is not there):
// say so once, in plain words, and stay quiet after that. Every later click
// would only repeat it.
const PY_MISSING = "Python was not found. Install Python 3.9 or newer, or set 'Claude Read Aloud: Python' to its path.";
let pyMissingShown = false;

function pythonMissing(e) {
  return !!e && e.code === 'ENOENT';
}

// Windows ships a "python" that only points at the Microsoft Store: it
// starts, prints a hint and exits 9009. That is no Python too.
function storeStub(code) {
  return process.platform === 'win32' && code === 9009;
}

function notePythonMissing() {
  if (pyMissingShown) return;
  pyMissingShown = true;
  vscode.window.showErrorMessage(PY_MISSING);
}

// spawn() itself can throw (a setting with a NUL in it); then it is a child
// that failed at once. A missing program comes back as an 'error' event.
function spawnPython(args, opts) {
  try { return spawn(pythonBin(), args, opts); } catch (e) { return { failed: e }; }
}

function run(args, { stdinText, onExit } = {}) {
  const script = findScript();
  if (!script) {
    vscode.window.showErrorMessage(NOT_FOUND);
    return;
  }
  const p = spawnPython([script, ...args]);
  if (p.failed) {
    vscode.window.showErrorMessage(`Read aloud failed to start: ${p.failed.message}`);
    if (onExit) onExit(1);
    return;
  }
  // With no Python the pipe has no reader: the write fails a moment later,
  // and an 'error' with no listener would bring the whole extension down.
  p.stdin.on('error', () => {});
  if (stdinText !== undefined) {
    p.stdin.write(stdinText);
    p.stdin.end();
  }
  let stderr = '';
  p.stderr.on('data', d => { stderr += d.toString(); });
  p.on('error', e => {
    if (pythonMissing(e)) notePythonMissing();
    else vscode.window.showErrorMessage(`Read aloud failed to start: ${e.message}`);
  });
  p.on('exit', code => {
    if (storeStub(code)) notePythonMissing();
    else if (code !== 0 && stderr.trim()) {
      vscode.window.showWarningMessage(`Read aloud: ${stderr.trim().split('\n')[0]}`);
    }
    if (onExit) onExit(code);
  });
  return p;
}

function isPlaying() {
  // Our own reader counts even before it has claimed the pidfile — the first
  // seconds of a run go on loading a voice, and a click lands in them.
  if (child && child.exitCode === null && !child.killed) return true;
  try {
    // Older than this start of the computer: a power cut left it, and its number may be anyone's by now.
    if (fs.statSync(PIDFILE).mtimeMs < Date.now() - os.uptime() * 1000 - 5000) return false;
    const pid = parseInt(fs.readFileSync(PIDFILE, 'utf8').trim(), 10);
    if (!pid) return false;
    process.kill(pid, 0);                 // signal 0 only asks: still alive?
    return true;
  } catch { return false; }               // no file, or it died mid-reading
}

function readState() {
  try { return JSON.parse(fs.readFileSync(STATEFILE, 'utf8')); }
  catch { return null; }                    // not written yet, or mid-write
}

// Is every reply read by itself? Asked often, and the terminal may change it:
// read speak.py's own settings file, at most once a second.
const CONFIGFILE = path.join(process.platform === 'win32' ? process.env.APPDATA || os.homedir()
  : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'claude-read-aloud', 'config.json');
// A chat may be switched on or off by itself; the others go by the setting for all.
let always = { at: 0, on: false, chats: {} };
function alwaysReads(chat) {
  if (Date.now() - always.at >= 1000) {
    try {
      const c = JSON.parse(fs.readFileSync(CONFIGFILE, 'utf8'));
      always.on = !!c.auto_read;
      always.chats = c.chats || {};
    } catch (e) { if (e.code === 'ENOENT') { always.on = false; always.chats = {}; } }    // mid-write: keep the last answer
    always.at = Date.now();
  }
  const own = chat ? always.chats[chat] : undefined;
  return typeof own === 'boolean' ? own : always.on;
}

function paintAlways() {
  if (!alwaysItem) return;
  const on = alwaysReads();
  alwaysItem.text = on ? '$(unmute) Always read, all chats: on' : '$(mute) Always read, all chats: off';
  alwaysItem.tooltip = on ? 'Replies are read aloud in every chat. Click to turn that off in all chats. The switch beside Aa is for one chat.'
    : 'Replies are not read by themselves. Click to turn that on in all chats. The switch beside Aa is for one chat.';
}

async function toggleAlways() {
  try { await runCapture(['--auto', alwaysReads() ? 'off' : 'last']); }
  catch { vscode.window.showErrorMessage('Read aloud: could not change "always read".'); }
  always.at = 0;
  paintAlways();
}

// Replies waiting their turn, from the queue itself: while a reading is paused
// its own count stands still.
function queueWaiting() {
  try { return JSON.parse(fs.readFileSync(QUEUEFILE, 'utf8')).length || 0; } catch { return 0; }
}

function phase() {
  if (!isPlaying()) return 'idle';
  const st = readState();
  return st && (st.state === 'playing' || st.state === 'paused') ? st.state : 'loading';
}

function tell(word) {
  if (!isPlaying()) return;
  try { fs.writeFileSync(CMDFILE, word); } catch { /* next press will do */ }
}

// One reading's scratch audio and word timings. A reader killed on Windows
// cannot tidy up after itself, and a long reply is tens of megabytes of WAV.
function dropParts(pid) {
  try {
    const prefix = `claude-read-aloud-${pid}-`;
    for (const f of fs.readdirSync(os.tmpdir())) {
      if (f.startsWith(prefix)) { try { fs.unlinkSync(path.join(os.tmpdir(), f)); } catch { /* in use */ } }
    }
  } catch { /* nothing to drop */ }
}

function stopNow() {
  // Kill our own reader by handle, not through the pidfile: a reader still
  // starting up has not claimed the file yet, and a stop that only reads the
  // file would miss it and leave two voices running over each other.
  if (child && child.exitCode === null) { try { killTree(child, child.pid); } catch { /* gone */ } }
  child = null;
  try {
    const pid = parseInt(fs.readFileSync(PIDFILE, 'utf8').trim(), 10);
    if (pid) { killTree(null, pid); dropParts(pid); }
    fs.unlinkSync(PIDFILE);
  } catch { /* nothing was reading */ }
  try { fs.unlinkSync(CMDFILE); } catch { /* none */ }
  // A reader killed on Windows cannot clear its own state, and a stale
  // "playing" would make the next reading skip its loading sign.
  try { fs.unlinkSync(STATEFILE); } catch { /* none */ }
}

// On Windows a "SIGTERM" is TerminateProcess on that ONE process: speak.py's
// handler never runs, so the PowerShell player it spawned is orphaned and
// keeps talking to the end of its chunk — the button says stopped, the voice
// carries on. taskkill /T takes the reader and its player together.
function killTree(handle, pid) {
  if (process.platform !== 'win32') {
    if (handle) handle.kill('SIGTERM'); else process.kill(pid, 'SIGTERM');
    return;
  }
  if (!pid) return;
  if (!handle) {
    // A pid from the pidfile may be stale and since reused by something else.
    // Only ever take down a Python process — never a stranger's tree.
    const seen = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { windowsHide: true, encoding: 'utf8' }).stdout || '';
    if (!/^"py/i.test(seen.trim())) return;
  }
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
}

function projectArgs() {
  const ws = vscode.workspace.workspaceFolders;
  return ws && ws.length ? ['--project', ws[0].uri.fsPath] : [];
}

// Every reading goes through here: stop what is playing, then start. A new
// reading always REPLACES the old one — two readings at once are unlistenable,
// and asking for one is the plainest way a person says "stop that".
function speakWith(args, stdinText) {
  stopNow();
  let mine;
  mine = run(args, {
    stdinText,
    // Only the reading that is still current may clear the handle: a reader we
    // just killed exits a moment later, and its exit is not the end of reading.
    onExit: () => { if (child === mine) child = null; },
  });
  child = mine;
  paintStatus(phase());
}

function speakTranscript() {
  speakWith(projectArgs());
}

function speakText(text) {
  speakWith(['--stdin'], text);
}

// The user's own Stop: silence now, and nothing waiting comes after. stopNow()
// alone is a click cutting in, which keeps the queue.
function stop() {
  try { fs.unlinkSync(QUEUEFILE); } catch { /* none */ }
  stopNow();
  paintStatus('idle');
}

function runCapture(args) {
  return new Promise((resolve, reject) => {
    const script = findScript();
    if (!script) return reject(new Error(NOT_FOUND));
    const p = spawnPython([script, ...args]);
    if (p.failed) return reject(p.failed);
    p.stdin.on('error', () => {});
    let out = '', err = '';
    p.stdout.on('data', d => { out += d.toString(); });
    p.stderr.on('data', d => { err += d.toString(); });
    const missing = () => {
      notePythonMissing();
      // Already said once, in plain words: callers stay quiet about this one.
      const m = new Error(PY_MISSING);
      m.quiet = true;
      reject(m);
    };
    p.on('error', e => { if (pythonMissing(e)) missing(); else reject(e); });
    p.on('exit', code => code === 0 ? resolve(out)
      : storeStub(code) ? missing()
      : reject(new Error(err.trim().split('\n')[0] || `exit ${code}`)));
  });
}

// An error message, unless it is one already said (no Python).
function complain(prefix, e) {
  if (e && e.quiet) return;
  vscode.window.showErrorMessage(`${prefix}${e && e.message}`);
}

async function pickVoice() {
  let data;
  try {
    data = JSON.parse(await runCapture(['--list-voices']));
  } catch (e) {
    complain("Couldn't list voices: ", e);
    return;
  }
  const items = data.voices.map(v => ({
    label: v.label || v.id,
    description: (v.label && v.label !== v.id) ? v.id : '',
    id: v.id,
  }));
  const pick = await vscode.window.showQuickPick(items, {
    placeHolder: `${data.provider} voices — picking one sets it and plays a sample`,
    matchOnDescription: true,
  });
  if (!pick) return;
  try {
    await runCapture(['--set-voice', pick.id]);
    speakText(`This is ${pick.label.split('(')[0].trim()}. ` +
              "I'll be reading Claude's replies from now on.");
  } catch (e) {
    complain("Couldn't set voice: ", e);
  }
}

function nothingSelected() {
  vscode.window.showInformationMessage(
    'Nothing to read — highlight some text in Claude Code first. ' +
    '(This needs the composer-button patch: run "Claude Read Aloud: ' +
    'Install in-chat button".)');
}

function speakSelection() {
  // The selection lives inside Claude Code's webview, which this extension
  // cannot read. The injected composer script posts it to our server on every
  // right-click; this command just speaks what was cached.
  if (selection.text && Date.now() - selection.at < 60_000) {
    speakText(selection.text);
    return;
  }
  if (server) { nothingSelected(); return; }
  // A second window: its panel posted the selection to the window that holds
  // the port, so ask that one to read it. 204: it is reading. 410 (nothing
  // there) or no answer: today's message.
  return new Promise(resolve => {
    let settled = false;
    const finish = spoken => {
      if (settled) return;
      settled = true;
      if (!spoken) nothingSelected();
      resolve(spoken);
    };
    try {
      const req = http.get(`http://127.0.0.1:${PORT}/speak-selection`, { agent: false }, res => {
        res.resume();
        finish(res.statusCode === 204);
      });
      req.setTimeout(3000, () => req.destroy(new Error('timeout')));
      req.on('error', () => finish(false));
    } catch { finish(false); }
  });
}

// ------------------------------------------------------- localhost server :48777

function ensureServer() {
  if (server) return;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  const s = http.createServer(createHandler({
    status: chat => {
      const st = (isPlaying() && readState()) || {};
      return {
        playing: isPlaying(), phase: phase(), pid: st.pid, seq: st.seq,
        chunk: st.chunk, chunks: st.chunks, pos: st.pos, t0: st.t0,
        now: Date.now() / 1000,
        auto: alwaysReads(chat),
        head: st.head,          // opening words: how a panel finds the message
      };
    },
    words: n => {
      // Word timings for one chunk of the reading in progress.
      const st = readState();
      if (!(st && st.pid && n >= 0)) return null;
      try {
        return fs.readFileSync(path.join(os.tmpdir(), `claude-read-aloud-${st.pid}-${n}.json`), 'utf8');
      } catch { return null; }                 // not synthesised yet
    },
    speakText,
    speakTranscript,
    stop,
    tell,
    setSelection: text => { selection = { text, at: Date.now() }; },
    selectionText: () => (selection.text && Date.now() - selection.at < 60_000 ? selection.text : ''),
    live,
    liveConfig,
    onLive,
    sessions: sessionList,
    openSession,
    readingOptions,
    setReadingOptions,
  }));
  server = s;
  s.on('error', e => {
    if (server !== s) return;              // an old server, already let go
    server = null;
    // A second VS Code window finds the port taken by the first. That window
    // hosts the reading for both, and every click carries its own text, so
    // standing down quietly costs nothing — a popup per window would not.
    // When the first window closes, the port comes free: try again now and
    // then, quietly, so another window takes over the buttons and cues.
    if (e.code === 'EADDRINUSE') {
      checkHolder();
      if (wantsServer()) retryServerLater();
      return;
    }
    vscode.window.showWarningMessage(`Read aloud server: ${e.message}`);
  });
  s.listen(PORT, '127.0.0.1');
}

// After an update, a window still running the old build may hold the port,
// and an old build has no /live: the sky stays dark until that window reloads.
// Ask once; if it answers 404, say so quietly in the status bar (no popup).
let holderChecked = false;
const OLD_HOLDER_HINT = 'Read aloud: reload your other windows to finish the update';
let output = null;

function log(line) {
  try {
    if (!output && vscode.window.createOutputChannel) output = vscode.window.createOutputChannel('Claude Read Aloud');
    if (output) output.appendLine(`[${new Date().toISOString()}] ${line}`);
  } catch { /* a log line is an extra */ }
}

function checkHolder(done) {
  if (holderChecked) { if (done) done(null); return; }
  holderChecked = true;
  let settled = false;
  const finish = old => {
    if (settled) return;
    settled = true;
    if (old) {
      log(`Port ${PORT} is held by an older build of this extension (no /live). ${OLD_HOLDER_HINT}.`);
      try { if (vscode.window.setStatusBarMessage) vscode.window.setStatusBarMessage(OLD_HOLDER_HINT, 30_000); } catch { /* quiet */ }
    }
    if (done) done(old);
  };
  try {
    const req = http.get(`http://127.0.0.1:${PORT}/live`, { agent: false }, res => {
      res.resume();
      finish(res.statusCode === 404);
    });
    req.setTimeout(3000, () => req.destroy(new Error('timeout')));
    req.on('error', () => finish(false));
  } catch { finish(false); }
}

function retryServerLater() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!server && wantsServer()) ensureServer();
  }, retryDelay);
  // Never the reason an editor's extension host stays alive.
  if (retryTimer.unref) retryTimer.unref();
}

function stopServer() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (server) { const s = server; server = null; try { s.close(); } catch { /* not listening */ } }
}

// ------------------------------------------- live feedback: status bar + taskbar
//
// The live-feedback mod posts Claude's state to /live; the sky in the panel
// reads it back. Here the same posts drive two plain cues outside the panel:
// a status bar item ("Needs you" / "Done · 2:14") and, on Windows, one gentle
// taskbar flash when Claude starts waiting while you are in another app.

const live = createLive();
const FOCUS_COMMANDS = [
  'claude-vscode.focus',          // Claude Code: Focus Input (opens the panel if needed)
  'claude-vscode.sidebar.open',   // Claude Code: Open in Side Bar
  'claude-vscode.editor.openLast',
];
let liveItem = null;
let liveTimer = null;        // hides "Done" after 10 s
let staleTimer = null;       // hides anything after 30 min without a post
// Several Claude Code sessions (tabs, and other windows) post to one server,
// so the cues keep each session apart: session -> { phase, at, flashed, p }.
const liveSessions = new Map();
const MAX_LIVE_SESSIONS = 64;
let liveShown = null;        // { kind: 'needs' | 'done', session } while the item shows
let flashBusy = false;       // one PowerShell flasher at a time
let flashBusyTimer = null;
let flasher = flashTaskbar;  // swapped out by tests

function setting(key, fallback) {
  const v = vscode.workspace.getConfiguration('claudeReadAloud').get(key);
  return v === undefined || v === null ? fallback : v;
}

function skySettings() {
  const dim = Number(setting('sky.dim', 0));
  return {
    enabled: setting('sky.enabled', true) !== false,
    animations: setting('sky.animations', true) !== false,
    dim: Number.isFinite(dim) ? Math.max(0, Math.min(80, Math.round(dim))) : 0,
  };
}

// The `config` part of GET /live: what the sky inside the panel obeys.
function liveConfig() {
  return { ...skySettings(), flash: setting('notify.flashTaskbar', true) !== false };
}

// Whole seconds, rounded down, as art.ts draws them: the status bar and the
// strip always say the same time.
function fmtClock(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function folderName(cwd) {
  if (typeof cwd !== 'string' || !cwd) return '';
  return path.basename(cwd.replace(/[\\/]+$/, '')) || '';
}

// Is this payload's session in THIS window? (Several windows share the port;
// only the first one runs the server and hears every session.)
function isThisWindow(cwd) {
  const ws = vscode.workspace.workspaceFolders || [];
  if (!cwd || !ws.length) return true;
  // Inside a folder, not just sharing its first letters: C:\work\app-v2 is
  // not in C:\work\app. Case is folded only where the file system ignores it.
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const norm = x => { const r = path.resolve(x); return fold ? r.toLowerCase() : r; };
  const at = norm(cwd);
  return ws.some(f => {
    if (!f || !f.uri || !f.uri.fsPath) return false;
    const rel = path.relative(norm(f.uri.fsPath), at);
    return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
  });
}

function hideLive() {
  if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
  liveShown = null;
  if (liveItem) liveItem.hide();
}

// The mod's own words for what is waiting ("OK to edit extension.js?"):
// one line, no control characters, cut at a whole word.
function plainLine(t, max = 120) {
  if (typeof t !== 'string') return '';
  const s = t.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:·-]+$/, '') + '\u2026';
}

function showNeedsYou(p) {
  if (!liveItem) return;
  if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
  const what = plainLine(p.waitingText);
  const why = p.waitingFor === 'permission' ? 'Claude needs you to approve a step.'
    : p.waitingFor === 'question' ? 'Claude has a question for you.'
    : 'Claude is waiting for you.';
  const where = folderName(p.cwd);
  liveItem.text = '$(bell) Needs you';
  liveItem.tooltip = what
    ? `Needs you \u00b7 ${what}\n${where ? `${where} \u00b7 ` : ''}Click to open Claude Code.`
    : `${why}${where ? ` (${where})` : ''} Click to open Claude Code.`;
  liveItem.accessibilityInformation = { label: `Claude needs you. ${what || why}`, role: 'button' };
  liveItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  liveItem.show();
  liveShown = { kind: 'needs', session: p.session };
}

function showDone(p) {
  if (!liveItem) return;
  // The mod's own measure of the turn (the strip shows the same one); an
  // older mod sends none, so count from the turn's start as before.
  const took = typeof p.lastTurnMs === 'number' && Number.isFinite(p.lastTurnMs) && p.lastTurnMs >= 0
    ? fmtClock(p.lastTurnMs)
    : typeof p.turnStartedAt === 'number' && p.turnStartedAt > 0
      ? fmtClock(Date.now() - p.turnStartedAt) : '';
  liveItem.text = took ? `$(check) Done \u00b7 ${took}` : '$(check) Done';
  liveItem.tooltip = took ? `Claude finished. It took ${took}. Click to open Claude Code.`
    : 'Claude finished. Click to open Claude Code.';
  liveItem.accessibilityInformation = { label: took ? `Claude is done. It took ${took}.` : 'Claude is done.', role: 'button' };
  liveItem.backgroundColor = undefined;
  liveItem.show();
  liveShown = { kind: 'done', session: p.session };
  if (liveTimer) clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { liveTimer = null; liveShown = null; if (liveItem) liveItem.hide(); }, 10_000);
}

// Forget sessions that have not posted for STALE_MS (closed or crashed).
function sweepLive(now) {
  for (const [k, v] of liveSessions) if (now - v.at > STALE_MS) liveSessions.delete(k);
}

// The freshest session that is waiting on you, or null.
function waitingSession() {
  let best = null;
  for (const v of liveSessions.values()) if (v.phase === 'waiting' && (!best || v.at > best.at)) best = v;
  return best;
}

// Show what the sessions together say: "Needs you" while ANY session waits;
// otherwise "Done" for 10 s after a session finishes; otherwise nothing.
function paintLive(p, was) {
  const bar = setting('notify.statusBar', true) !== false;
  if (!bar) { hideLive(); return; }
  const w = waitingSession();
  if (w) { showNeedsYou(w.p); return; }
  if (p && p.phase === 'done' && was !== 'done') { showDone(p); return; }
  if (!liveShown) return;
  // Nobody waits any more, or the session whose Done shows has moved on.
  if (liveShown.kind === 'needs' || !p || (liveShown.session === p.session && p.phase !== 'done')) hideLive();
}

// Called by the server after every accepted POST /live.
function onLive(p) {
  const now = Date.now();
  const key = typeof p.session === 'string' ? p.session : '';
  sweepLive(now);
  const prev = liveSessions.get(key);
  const was = prev ? prev.phase : null;
  // A waiting spell lasts until that session posts another phase.
  const entry = { phase: p.phase, at: now, flashed: !!(prev && prev.phase === 'waiting' && p.phase === 'waiting' && prev.flashed), p };
  liveSessions.delete(key);
  liveSessions.set(key, entry);
  if (liveSessions.size > MAX_LIVE_SESSIONS) liveSessions.delete(liveSessions.keys().next().value);

  if (staleTimer) clearTimeout(staleTimer);
  staleTimer = setTimeout(() => {
    staleTimer = null;
    sweepLive(Date.now());
    paintLive(null, null);
  }, STALE_MS + 1000);

  paintLive(p, was);
  if (p.phase === 'waiting') maybeFlash(entry);
}

function maybeFlash(entry) {
  const p = entry.p;
  if (process.platform !== 'win32' || entry.flashed) return;
  if (setting('notify.flashTaskbar', true) === false) return;
  // This window has focus and the session is ours: you are already looking.
  const mine = isThisWindow(p.cwd);
  if (mine && vscode.window.state && vscode.window.state.focused) return;
  entry.flashed = true;
  // One flasher at a time: a flash already on its way covers this spell too.
  if (flashBusy) return;
  flashBusy = true;
  const free = () => {
    flashBusy = false;
    if (flashBusyTimer) { clearTimeout(flashBusyTimer); flashBusyTimer = null; }
  };
  flashBusyTimer = setTimeout(free, 25_000);   // the flasher's own limit is 20 s
  try { flasher({ hint: folderName(p.cwd) }, free); } catch { free(); /* a cue, never an error */ }
}

// FlashWindowEx through PowerShell. The window is found by walking up from
// this extension host to the first ancestor process that owns a window (the
// editor's main process), then picking its window whose title names the
// session's folder. Flashes the taskbar button only (FLASHW_TRAY) a few
// times, then Windows keeps it highlighted until you come back. It never
// activates or raises anything, and skips a window that is already in front.
const FLASH_PS = String.raw`
$ErrorActionPreference = 'Stop'
# Progress output ("Preparing modules...") breaks the CIM lookups in a hidden host.
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class CraFlash {
  [StructLayout(LayoutKind.Sequential)]
  public struct FLASHWINFO { public uint cbSize; public IntPtr hwnd; public uint dwFlags; public uint uCount; public uint dwTimeout; }
  [DllImport("user32.dll")] static extern bool FlashWindowEx(ref FLASHWINFO f);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title(IntPtr h) { StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
  public static IntPtr Pick(uint pid, string hint, IntPtr fallback) {
    IntPtr found = IntPtr.Zero;
    if (hint.Length == 0) return fallback;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      if (Title(h).IndexOf(hint, StringComparison.OrdinalIgnoreCase) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found != IntPtr.Zero ? found : fallback;
  }
  public static bool Flash(IntPtr h) {
    FLASHWINFO f = new FLASHWINFO();
    f.cbSize = (uint)Marshal.SizeOf(typeof(FLASHWINFO));
    f.hwnd = h; f.dwFlags = 2 | 12; f.uCount = 3; f.dwTimeout = 0;   // TRAY | TIMERNOFG
    return FlashWindowEx(ref f);
  }
}
'@
$procId = [int]$env:CRA_PID
$owner = $null
for ($i = 0; $i -lt 10 -and $procId -gt 0; $i++) {
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) { $owner = $p; break }
  $procId = [int](Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue).ParentProcessId
}
if (-not $owner) { 'no-window'; exit 3 }
$h = [CraFlash]::Pick([uint32]$owner.Id, [string]$env:CRA_HINT, $owner.MainWindowHandle)
if ($h -eq [CraFlash]::GetForegroundWindow()) { 'in-front'; exit 0 }
if ($env:CRA_DRY -eq '1') { 'would-flash ' + $owner.ProcessName + ' | ' + [CraFlash]::Title($h); exit 0 }
[void][CraFlash]::Flash($h)
'flashed'
`;

function flashTaskbar({ hint = '', dry = false, pid = process.pid } = {}, done) {
  if (process.platform !== 'win32') { if (done) done(1, 'not windows'); return; }
  const encoded = Buffer.from(FLASH_PS, 'utf16le').toString('base64');
  const p = spawn('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true,
      env: { ...process.env, CRA_PID: String(pid), CRA_HINT: hint, CRA_DRY: dry ? '1' : '0' } });
  let out = '';
  p.stdout.on('data', d => { out += d.toString(); });
  p.stderr.on('data', d => { out += d.toString(); });
  const kill = setTimeout(() => { try { p.kill(); } catch { /* gone */ } }, 20_000);
  p.on('error', () => { clearTimeout(kill); if (done) done(1, 'powershell not found'); });
  p.on('exit', code => { clearTimeout(kill); if (done) done(code, out.trim()); });
}

async function focusClaude() {
  for (const id of FOCUS_COMMANDS) {
    try { await vscode.commands.executeCommand(id); return; } catch { /* try the next */ }
  }
}

// ------------------------------------------- the other chats, and reading options

// What a chat's crab does, when the mod's post did not say (an older mod).
const POSES = ['think', 'read', 'hammer', 'type', 'search', 'cheer', 'slump', 'wave', 'plan',
  'clock', 'dizzy', 'ready', 'asleep', 'stopped'];
const PHASE_POSE = { idle: 'ready', thinking: 'think', working: 'type', waiting: 'wave', done: 'cheer', error: 'slump' };

// GET /sessions (SessionsReply in model.ts), newest first.
function sessionList() {
  sweepLive(Date.now());
  return [...liveSessions.values()].reverse().map(({ p, phase, at }) => ({
    session: p.session,
    title: plainLine(p.title, 60) || plainLine(folderName(p.cwd), 60) || 'Chat',
    pose: POSES.includes(p.pose) ? p.pose : PHASE_POSE[phase],
    phase,
    at,
  }));
}

// POST /open: only a chat this server has heard from, and only in the window
// whose folder it runs in. Several windows share the port; the one holding it
// must not open another window's chat over its own work.
async function openSession(id) {
  sweepLive(Date.now());
  const entry = liveSessions.get(id);
  if (!entry) return 404;
  if (!isThisWindow(entry.p.cwd)) return 409;
  try {
    // The arguments Claude Code itself passes; the last keeps the person's
    // choice of sidebar or tab as it is.
    await vscode.commands.executeCommand('claude-vscode.editor.open', id,
      undefined, undefined, undefined, undefined, { programmatic: 'honor-preferred-location' });
    return 204;
  } catch { return 502; }
}

let memento = null;          // the extension's globalState, set at activation

async function readingOptions(chat) {
  try {
    const cfg = JSON.parse(await runCapture(['--get-config']));
    const all = cfg.auto_mode === 'short' || cfg.auto_mode === 'on';
    const own = chat && cfg.chats ? cfg.chats[chat] : undefined;
    return { code: 200, body: {
      speed: Number(cfg.speed) || 1,
      length: (all ? cfg.auto_mode : cfg.auto_was) === 'short' ? 'short' : 'full',
      auto: typeof own === 'boolean' ? own : all,
      easyRead: !!(memento && memento.get('cra.easyRead') === true),
      focus: !(memento && memento.get('cra.focus') === false),
    } };
  } catch { return { code: 503 }; }           // no reader, or no Python
}

// One or more of { speed, length, easyRead, focus, auto }. All are checked before any is
// saved. `chat` (a session id) makes `auto` that chat's own. `length` only shapes auto-read, so with auto-read off it is refused
// (409) and auto-read stays off.
async function setReadingOptions(change) {
  const { speed, length, easyRead, focus, auto, chat } = change;
  if ([speed, length, easyRead, focus, auto].every(v => v === undefined) ||
      (speed !== undefined && !(typeof speed === 'number' && speed >= 0.5 && speed <= 2)) ||
      (length !== undefined && length !== 'full' && length !== 'short') ||
      (easyRead !== undefined && typeof easyRead !== 'boolean') ||
      (auto !== undefined && typeof auto !== 'boolean') ||
      (chat !== undefined && !(typeof chat === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(chat))) ||
      (focus !== undefined && typeof focus !== 'boolean')) return { code: 400 };
  let refused = false;
  try {
    if (easyRead !== undefined && memento) await memento.update('cra.easyRead', easyRead);
    if (focus !== undefined && memento) await memento.update('cra.focus', focus);
    if (speed !== undefined) await runCapture(['--set-speed', String(speed)]);
    if (auto !== undefined) { await runCapture(['--auto', auto ? 'last' : 'off', ...(chat ? ['--chat', chat] : [])]); always.at = 0; }
    if (length !== undefined) {
      const now = await readingOptions(chat);
      if (now.code !== 200) return now;
      if (now.body.auto) await runCapture(['--length', length]);
      else refused = true;
    }
  } catch { return { code: 503 }; }
  const after = await readingOptions(chat);
  return refused && after.code === 200 ? { code: 409, body: after.body } : after;
}

// --------------------------------------------------- composer-button patch upkeep

function claudeCodeExtDir() {
  // Same override the patcher honors — lets tests (and unusual installs)
  // point both tools at one specific Claude Code extension directory.
  const override = process.env.CLAUDE_CODE_EXT_DIR;
  if (override && fs.existsSync(path.join(override, 'webview', 'index.js'))) {
    return override;
  }
  // The editor we are running in knows exactly where its own Claude Code lives
  // (Cursor keeps it in ~/.cursor, not ~/.vscode).
  const own = vscode.extensions.getExtension('anthropic.claude-code');
  // After an update mid-session the editor keeps naming the old copy until it
  // reloads; the new one, the one that loads next, sits beside it.
  if (own && fs.existsSync(path.join(own.extensionPath, 'webview', 'index.js'))) {
    return newestBeside(own.extensionPath);
  }
  // Otherwise the shared rule (find-claude-code.js): the first editor folder
  // with a copy, its highest version as numbers; a server copy only if no
  // editor has one.
  try { return pickOne(); } catch { return null; }
}

// The patch's marker carries a hash of the two inject files, the same one the
// patcher writes (sha256 of buttons.js then sky.js, raw bytes, first 12 hex).
// A new sky or buttons file in an update then counts as "not applied yet" and
// reaches the panel. null when the files cannot be read.
function computeInjectHash(dir = __dirname) {
  try {
    const h = crypto.createHash('sha256');
    for (const name of INJECT_FILES) h.update(fs.readFileSync(path.join(dir, 'inject', name)));
    return h.digest('hex').slice(0, 12);
  } catch { return null; }
}

// anyVersion: is some version of our patch there at all (for the first-run
// offer: someone who already has the buttons is not asked again).
function patchIsApplied(anyVersion = false) {
  const dir = claudeCodeExtDir();
  if (!dir) return true;   // nothing to patch; stay quiet
  try {
    const wv = fs.readFileSync(path.join(dir, 'webview', 'index.js'), 'utf8');
    if (anyVersion) return wv.includes('claude-read-aloud composer');
    // Without our inject files there is nothing newer to bring: any v6 will do.
    return injectHash ? wv.includes(`${MARKER} ${injectHash}`) : wv.includes(MARKER);
  } catch { return true; }
}

function runPatcher(args, done) {
  const patcher = path.join(__dirname, 'patch-composer-button.py');
  const dir = claudeCodeExtDir();
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  if (dir) env.CLAUDE_CODE_EXT_DIR = dir;
  const p = spawnPython([patcher, ...args], { env });
  if (p.failed) { done(1, p.failed.message); return; }
  p.stdin.on('error', () => {});
  let out = '';
  let over = false;
  const once = (code, text, quiet) => { if (!over) { over = true; done(code, text, quiet); } };
  p.stdout.on('data', d => { out += d.toString(); });
  p.stderr.on('data', d => { out += d.toString(); });
  const missing = () => { notePythonMissing(); once(1, PY_MISSING, true); };   // already said, in plain words
  p.on('exit', code => { if (storeStub(code)) missing(); else once(code, out.trim()); });
  p.on('error', e => { if (pythonMissing(e)) missing(); else once(1, e.message); });
}

// Size and change time of the two files the patcher writes. Same before and
// after a run means the patcher wrote nothing (it found the patch already in,
// e.g. put there by hand a moment earlier): no reload is needed, so say nothing.
function patchedFilesStamp(dir = claudeCodeExtDir()) {
  if (!dir) return null;
  try {
    return ['webview/index.js', 'extension.js'].map(rel => {
      const st = fs.statSync(path.join(dir, rel));
      return `${st.size}:${st.mtimeMs}`;
    }).join('|');
  } catch { return null; }
}

let patcherRunner = (args, done) => runPatcher(args, done);   // tests swap this

let patching = null;         // the run under way: never two patchers at once
let failedDir = null;        // a copy that would not patch: not retried on every event

function ensurePatched() {
  if (patching) return patching;
  if (patchIsApplied()) return Promise.resolve('already');
  const dir = claudeCodeExtDir();
  const before = patchedFilesStamp();
  patching = new Promise(resolve => patcherRunner([], async (code, out, quiet) => {
    if (quiet) { resolve('quiet'); return; }
    if (code !== 0) {
      vscode.window.showWarningMessage(`Composer button patch failed: ${out.split('\n').pop()}`);
      resolve('failed');
      return;
    }
    // Nothing on disk changed: the panel already runs this patch. Stay quiet.
    if (before !== null && patchedFilesStamp() === before) { resolve('unchanged'); return; }
    resolve('changed');
    showReloadItem();
    // A Claude Code update replaced the patched files, or this extension
    // brought newer buttons or sky: either way they were just put back.
    const pick = await vscode.window.showInformationMessage(
      'Read-aloud panel extras updated. Reload to see them.', 'Reload Window');
    if (pick) vscode.commands.executeCommand('workbench.action.reloadWindow');
  })).then(result => {
    patching = null;
    failedDir = result === 'failed' ? dir : null;
    return result;
  });
  return patching;
}

// The toast goes away on its own and is easy to miss. This stays in the status
// bar until the window reloads: one click, nothing to type.
let reloadItem = null;
function showReloadItem() {
  if (!reloadItem) {
    reloadItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100002);
    reloadItem.text = '$(sync) Stargaze: reload to finish';
    reloadItem.tooltip = 'Read-aloud was put back into Claude Code. Click to reload the window.';
    reloadItem.command = 'workbench.action.reloadWindow';
  }
  reloadItem.show();
}

// Claude Code can update while this window is open. Patch the new copy then,
// not at the next start. Two signals, because editors differ: the extension
// list changing, and a new folder appearing beside Claude Code's own.
let updateDelay = 3000;      // an update writes several files; tests shorten it
function watchClaudeCode(context) {
  let timer = null;
  let watcher = null;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!setting('composerButton', false)) return;
      const dir = claudeCodeExtDir();
      if (dir && dir !== failedDir) ensurePatched();
    }, updateDelay);
  };
  const listening = vscode.extensions.onDidChange && vscode.extensions.onDidChange(soon);
  if (listening) context.subscriptions.push(listening);
  const own = vscode.extensions.getExtension('anthropic.claude-code');
  if (own) {
    try {
      watcher = fs.watch(path.dirname(own.extensionPath), { persistent: false }, soon);
      watcher.on('error', () => {});
    } catch { /* no folder to watch: the event above still works */ }
  }
  context.subscriptions.push({ dispose: () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (watcher) watcher.close();
    if (reloadItem) reloadItem.dispose();
    reloadItem = null;
  } });
}

async function installComposerButton(alreadyConsented) {
  if (!alreadyConsented) {
    const pick = await vscode.window.showWarningMessage(
      'This patches the installed Claude Code extension (two files, backed up, ' +
      'fully revertible) to add a Read-aloud button beside the mic and enable ' +
      'right-click "Read aloud". Updates remove it; this extension re-applies it. ' +
      'Proceed?', { modal: true }, 'Patch Claude Code');
    if (!pick) return;
  }
  await vscode.workspace.getConfiguration('claudeReadAloud')
    .update('composerButton', true, vscode.ConfigurationTarget.Global);
  ensureServer();
  runPatcher([], async (code, out, quiet) => {
    if (quiet) return;
    if (code !== 0) {
      vscode.window.showErrorMessage(`Patch failed: ${out.split('\n').pop()}`);
      return;
    }
    showReloadItem();
    const r = await vscode.window.showInformationMessage(
      'Composer button installed. Reload to see it.', 'Reload Window');
    if (r) vscode.commands.executeCommand('workbench.action.reloadWindow');
  });
}

async function removeComposerButton() {
  await vscode.workspace.getConfiguration('claudeReadAloud')
    .update('composerButton', false, vscode.ConfigurationTarget.Global);
  runPatcher(['--revert'], async (code, out, quiet) => {
    if (quiet) return;
    const r = await vscode.window.showInformationMessage(
      code === 0 ? 'Composer button removed; originals restored. Reload to finish.'
                 : `Revert reported: ${out.split('\n').pop()}`, 'Reload Window');
    if (r) vscode.commands.executeCommand('workbench.action.reloadWindow');
  });
}

async function offerComposerButton(context) {
  // The in-chat button is the best part of this extension, but it patches
  // Claude Code's files, so it must be consented — never silent. This offer
  // is that consent, surfaced on startup so nobody has to discover a command.
  const cfg = vscode.workspace.getConfiguration('claudeReadAloud');
  if (cfg.get('composerButton')) return;
  if (context.globalState.get('cra.dontAsk')) return;
  if (!claudeCodeExtDir() || patchIsApplied(true)) return;

  const pick = await vscode.window.showInformationMessage(
    'Read Aloud: add a speaker button inside Claude Code\'s chat box, beside ' +
    'the mic? This patches the Claude Code extension locally (backed up, fully ' +
    'revertible, re-applied after updates).',
    'Add the button', 'Don\'t ask again');
  if (pick === 'Add the button') {
    await cfg.update('composerButton', true, vscode.ConfigurationTarget.Global);
    ensureServer();
    installComposerButton(true);
  } else if (pick === 'Don\'t ask again') {
    await context.globalState.update('cra.dontAsk', true);
  }
  // Plain dismissal: offer again next window — the command palette always works.
}

// ------------------------------------------------- settings panel (sidebar view)

// Contributed INTO Claude Code's own sidebar container, so read-aloud settings
// live where the user already is. VS Code lets users drag the view elsewhere.
class ReadAloudViewProvider {
  constructor() { this.views = new Set(); }

  resolveWebviewView(view) {
    this.views.add(view);
    view.onDidDispose?.(() => this.views.delete(view));
    view.webview.options = { enableScripts: true };
    view.webview.html = panelHtml();
    view.webview.onDidReceiveMessage(m => this.onMessage(m));
  }

  // The Background section reads the settings, not speak.py: it must work
  // even when the read-aloud plugin cannot be found.
  sendSky() {
    const sky = skySettings();
    for (const v of this.views) v.webview.postMessage({ type: 'sky', sky });
  }

  // Every open copy of the panel: there can be two (main and sessions sidebar).
  post(message) {
    for (const v of this.views) v.webview.postMessage(message);
  }

  async sendConfig() {
    try {
      const cfg = JSON.parse(await runCapture(['--get-config']));
      cfg.composer = !!vscode.workspace.getConfiguration('claudeReadAloud')
        .get('composerButton');
      this.post({ type: 'config', cfg });
    } catch (e) {
      this.post({ type: 'error', text: e.message });
    }
  }

  async onMessage(m) {
    const err = e => complain('Read aloud: ', e);
    switch (m.type) {
      case 'init': this.sendConfig(); this.sendSky(); break;
      case 'setSky': {
        const keys = { enabled: 'sky.enabled', animations: 'sky.animations', dim: 'sky.dim' };
        if (!keys[m.key]) break;
        const value = m.key === 'dim'
          ? Math.max(0, Math.min(80, Math.round(Number(m.value) || 0))) : !!m.value;
        await vscode.workspace.getConfiguration('claudeReadAloud')
          .update(keys[m.key], value, vscode.ConfigurationTarget.Global).then(undefined, err);
        break;
      }
      case 'speak': speakTranscript(); break;
      case 'stop': stop(); break;
      case 'test': speakText('This is your current reading voice.'); break;
      case 'changeVoice': await pickVoice(); this.sendConfig(); break;
      case 'provider':
        await runCapture(['--set-provider', m.value]).catch(err);
        this.sendConfig();
        break;
      case 'speed':
        await runCapture(['--set-speed', String(m.value)]).catch(err);
        break;
      case 'auto':
        await runCapture(['--auto', ['on', 'short'].includes(m.value) ? m.value : 'off']).catch(err);
        break;
      case 'dictation':
        await runCapture(['--set-dictation', m.value ? 'pause' : 'ignore']).catch(err);
        break;
      case 'composer':
        await (m.value ? installComposerButton() : removeComposerButton());
        this.sendConfig();                 // cancelled: the tick goes back
        break;
      case 'kokoro':
        vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification,
            title: 'Installing Kokoro voice (~340MB, a few minutes)…' },
          () => runCapture(['--setup', 'kokoro']))
          .then(() => this.sendConfig(), err);
        break;
    }
  }
}

function panelHtml() {
  return `<!DOCTYPE html><html><body style="font-family:var(--vscode-font-family);
color:var(--vscode-foreground);padding:4px 2px">
<style>
  button{background:var(--vscode-button-secondaryBackground);
    color:var(--vscode-button-secondaryForeground);border:none;border-radius:3px;
    padding:4px 10px;cursor:pointer;margin:2px 2px 2px 0}
  button.primary{background:var(--vscode-button-background);
    color:var(--vscode-button-foreground)}
  select,input[type=range]{width:100%;margin:2px 0 8px}
  select{background:var(--vscode-dropdown-background);
    color:var(--vscode-dropdown-foreground);
    border:1px solid var(--vscode-dropdown-border);padding:3px}
  label{display:block;margin-top:8px;opacity:.85;font-size:.92em}
  .row{margin:6px 0}
  .voice{font-weight:600}
  .hint{opacity:.7;font-size:.85em;margin-top:2px}
  /* Background (the sky). Calm: large plain text, one idea per line. */
  .bg{margin:18px 0 6px;padding-top:12px;
    border-top:1px solid var(--vscode-widget-border,rgba(128,128,128,.25))}
  .bg h3{margin:0 0 10px;font-size:13px;font-weight:600;letter-spacing:.02em}
  .sky{position:relative;height:84px;border-radius:10px;overflow:hidden;margin-bottom:12px;
    background:radial-gradient(120% 90% at 50% 120%,#3a2a4a 0%,rgba(58,42,74,0) 60%),
      linear-gradient(180deg,#070a16 0%,#0e1430 55%,#1b1d3a 100%);
    box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
  .sky .layer{position:absolute;inset:0;transition:opacity .35s ease}
  .sky .stars{position:absolute;inset:0}
  .sky .band{position:absolute;inset:-40% -10%;transform:rotate(-18deg);opacity:.22;
    background:linear-gradient(90deg,transparent 20%,rgba(190,200,255,.35) 50%,transparent 80%);
    filter:blur(10px)}
  .sky .floor{position:absolute;left:12%;right:12%;bottom:-14px;height:28px;border-radius:50%;
    background:radial-gradient(closest-side,rgba(255,214,170,.55),rgba(255,214,170,0));}
  .sky .meteor{position:absolute;top:14px;left:78%;width:70px;height:1.5px;border-radius:2px;opacity:0;
    background:linear-gradient(90deg,#fff,rgba(255,255,255,0));transform:rotate(215deg) translateX(0)}
  .sky.moving .meteor{animation:cra-meteor 7s ease-out 1.2s infinite}
  @keyframes cra-meteor{0%{opacity:0;transform:rotate(215deg) translateX(0)}
    4%{opacity:1}18%{opacity:0;transform:rotate(215deg) translateX(-170px)}
    100%{opacity:0;transform:rotate(215deg) translateX(-170px)}}
  @media (prefers-reduced-motion:reduce){.sky.moving .meteor{animation:none}}
  .sky .off{position:absolute;inset:0;display:none;align-items:center;justify-content:center;
    font-size:13px;color:#c9cbd6;letter-spacing:.02em}
  .sky.is-off .layer{opacity:.18 !important}
  .sky.is-off .off{display:flex}
  .bg label.sw{display:flex;align-items:flex-start;gap:10px;margin:0 0 12px;opacity:1;
    font-size:13px;cursor:pointer;line-height:1.35}
  .sw input{position:absolute;opacity:0;width:1px;height:1px}
  .sw .track{flex:none;width:34px;height:20px;border-radius:10px;margin-top:1px;position:relative;
    background:var(--vscode-input-background,#3c3c3c);
    box-shadow:inset 0 0 0 1px var(--vscode-input-border,rgba(128,128,128,.45));transition:background .2s}
  .sw .knob{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;
    background:var(--vscode-foreground);opacity:.75;transition:transform .2s ease,opacity .2s}
  .sw input:checked + .track{background:var(--vscode-button-background,#0e639c);box-shadow:none}
  .sw input:checked + .track .knob{transform:translateX(14px);opacity:1;
    background:var(--vscode-button-foreground,#fff)}
  .sw input:focus-visible + .track{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}
  .sw b{display:block;font-weight:600}
  .bg label.sw:has(input:disabled){opacity:.45;cursor:default}
  .sw small{display:block;opacity:.72;font-size:12px;margin-top:1px}
  .bg label.dimlbl{display:flex;justify-content:space-between;margin:2px 0 4px;opacity:1;font-size:13px;font-weight:600}
  .bg output{font-weight:400;opacity:.8;font-variant-numeric:tabular-nums}
  .bg .dimrow small{display:block;opacity:.72;font-size:12px;margin-top:-4px}
  @media (prefers-reduced-motion:reduce){.sw .track,.sw .knob,.sky .layer{transition:none}}
</style>
<div class="row">
  <button class="primary" id="speak">🔊 Read last reply</button>
  <button id="stopb">Stop</button>
</div>
<label>Voice</label>
<div class="row"><span class="voice" id="voice">…</span></div>
<div class="row">
  <button id="change">Change voice…</button>
  <button id="test">Test</button>
</div>
<label for="provider">Provider</label>
<select id="provider">
  <option value="system">System (free, built in)</option>
  <option value="kokoro">Kokoro (free, neural)</option>
  <option value="speechify">Speechify (API key)</option>
  <option value="elevenlabs">ElevenLabs (API key)</option>
  <option value="openai">OpenAI (API key)</option>
  <option value="openrouter">OpenRouter (Fish Audio)</option>
</select>
<div class="hint" id="provHint"></div>
<label for="speed">Speed <span id="speedv"></span></label>
<input type="range" id="speed" min="0.7" max="1.5" step="0.05">
<label for="auto">Read new replies automatically</label>
<select id="auto">
  <option value="off">Off (only when I ask)</option>
  <option value="short">First lines of each reply</option>
  <option value="on">Every reply, in full</option>
</select>
<div class="row"><label style="display:inline"><input type="checkbox" id="dictation">
 Pause reading when I start dictating</label></div>
<div class="row"><label style="display:inline"><input type="checkbox" id="composer">
 Speaker button inside the chat box</label></div>
<section class="bg" aria-labelledby="bgTitle">
  <h3 id="bgTitle">Background</h3>
  <div class="sky moving" id="skyPreview" aria-hidden="true">
    <div class="layer" id="skyLayer">
      <div class="band"></div><div class="stars" id="skyStars"></div>
      <div class="floor"></div><div class="meteor"></div>
    </div>
    <div class="off">Sky is off</div>
  </div>
  <label class="sw"><input type="checkbox" role="switch" id="skyOn">
    <span class="track"><span class="knob"></span></span>
    <span><b>Sky</b><small>Calm stars behind the chat that show what Claude is doing.</small></span></label>
  <label class="sw"><input type="checkbox" role="switch" id="skyAnim">
    <span class="track"><span class="knob"></span></span>
    <span><b>Animations</b><small>Shooting stars and soft breathing light. Off keeps the stars still.</small></span></label>
  <div class="dimrow">
    <label class="dimlbl" for="skyDim">Dim <output id="skyDimV" for="skyDim">0%</output></label>
    <input type="range" id="skyDim" min="0" max="80" step="5" aria-describedby="skyDimHint">
    <small id="skyDimHint">Slide right to make the sky fainter.</small>
  </div>
</section>
<script>
const vs = acquireVsCodeApi();
const $ = id => document.getElementById(id);
$('speak').onclick = () => vs.postMessage({type:'speak'});
$('stopb').onclick = () => vs.postMessage({type:'stop'});
$('test').onclick = () => vs.postMessage({type:'test'});
$('change').onclick = () => vs.postMessage({type:'changeVoice'});
$('provider').onchange = e => vs.postMessage({type:'provider', value:e.target.value});
$('speed').oninput = e => { $('speedv').textContent = e.target.value + '×'; };
$('speed').onchange = e => vs.postMessage({type:'speed', value:parseFloat(e.target.value)});
$('auto').onchange = e => vs.postMessage({type:'auto', value:e.target.value});
$('dictation').onchange = e => vs.postMessage({type:'dictation', value:e.target.checked});
$('composer').onchange = e => vs.postMessage({type:'composer', value:e.target.checked});
// ---- Background (sky) preview: the same seeded stars every time, never moving.
(function () {
  let a = 0xC1A0DE;
  const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = [];
  for (let i = 0; i < 46; i++) {
    const x = (rnd() * 100).toFixed(1), y = (rnd() * 92).toFixed(1), r = rnd();
    const size = r < .7 ? 1 : r < .94 ? 1.5 : 2.2, alpha = (.35 + rnd() * .55).toFixed(2);
    g.push('radial-gradient(circle at ' + x + '% ' + y + '%, rgba(255,255,255,' + alpha + ') 0 ' +
      size / 2 + 'px, transparent ' + (size / 2 + .8) + 'px)');
  }
  $('skyStars').style.backgroundImage = g.join(',');
})();
function paintSky(s) {
  $('skyOn').checked = s.enabled;
  $('skyAnim').checked = s.animations;
  $('skyAnim').disabled = !s.enabled;
  $('skyDim').value = s.dim;
  $('skyDimV').textContent = s.dim + '%';
  $('skyLayer').style.opacity = String(1 - s.dim / 100);
  $('skyPreview').classList.toggle('is-off', !s.enabled);
  $('skyPreview').classList.toggle('moving', s.enabled && s.animations);
}
let sky = { enabled: true, animations: true, dim: 0 };
$('skyOn').onchange = e => { sky.enabled = e.target.checked; paintSky(sky);
  vs.postMessage({type:'setSky', key:'enabled', value:sky.enabled}); };
$('skyAnim').onchange = e => { sky.animations = e.target.checked; paintSky(sky);
  vs.postMessage({type:'setSky', key:'animations', value:sky.animations}); };
$('skyDim').oninput = e => { sky.dim = +e.target.value; paintSky(sky); };
$('skyDim').onchange = e => vs.postMessage({type:'setSky', key:'dim', value:+e.target.value});
paintSky(sky);
window.addEventListener('message', ev => {
  const m = ev.data;
  if (m.type === 'sky') { sky = m.sky; paintSky(sky); return; }
  if (m.type === 'error') { $('provHint').textContent = m.text || 'Settings could not be read.'; return; }
  if (m.type !== 'config') return;
  const c = m.cfg;
  $('voice').textContent = c.voice || '(provider default)';
  $('provider').value = c.provider;
  $('speed').value = c.speed || 1;
  $('speedv').textContent = (c.speed || 1) + '×';
  $('auto').value = c.auto_mode || (c.auto_read ? 'on' : 'off');
  $('dictation').checked = c.pause_on_dictation !== false;
  $('composer').checked = !!c.composer;
  let hint = '';
  if (c.provider === 'kokoro' && !c.kokoro_ready) {
    hint = 'Kokoro is not installed yet — <a href="#" id="kok">install it now</a> (~340MB, free).';
  } else if (['speechify','elevenlabs','openai','openrouter'].includes(c.provider) && !c.keys[c.provider]) {
    hint = 'No ' + c.provider + ' API key found — set ' + c.provider.toUpperCase() + '_API_KEY.';
  }
  $('provHint').innerHTML = hint;
  const k = document.getElementById('kok');
  if (k) k.onclick = () => vs.postMessage({type:'kokoro'});
});
vs.postMessage({type:'init'});
</script></body></html>`;
}

// ------------------------------------------------------------------------ lifecycle

function activate(context) {
  injectHash = computeInjectHash(__dirname);
  memento = context.globalState || null;
  // Bottom-LEFT, highest priority: nearest the chat input, where eyes already are.
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100000);
  backItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99999);
  backItem.text = '$(debug-step-back) 10s';
  backItem.tooltip = 'Go back 10 seconds';
  backItem.command = 'claudeReadAloud.back';
  stopItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99998);
  stopItem.text = '$(debug-stop)';
  stopItem.tooltip = 'Stop reading';
  stopItem.command = 'claudeReadAloud.stop';
  alwaysItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99997);
  alwaysItem.command = 'claudeReadAloud.toggleAlways';
  paintAlways();
  alwaysItem.show();
  paintStatus(phase());
  status.show();
  followReader();
  // Claude's live state ("Needs you" / "Done · 2:14"); hidden until a post says so.
  liveItem = vscode.window.createStatusBarItem('claudeReadAloud.live',
    vscode.StatusBarAlignment.Left, 100001);
  liveItem.name = 'Claude live status';
  liveItem.command = 'claudeReadAloud.focusClaude';

  context.subscriptions.push(
    status, backItem, stopItem, alwaysItem, liveItem,
    { dispose: () => { if (phaseTimer) clearInterval(phaseTimer); phaseTimer = null; } },
    { dispose: () => {
      if (liveTimer) clearTimeout(liveTimer);
      if (staleTimer) clearTimeout(staleTimer);
      if (flashBusyTimer) clearTimeout(flashBusyTimer);
      liveTimer = staleTimer = flashBusyTimer = null;
      liveSessions.clear();
      liveItem = null;
    } },
    vscode.commands.registerCommand('claudeReadAloud.focusClaude', focusClaude),
    vscode.commands.registerCommand('claudeReadAloud.speak', speakTranscript),
    vscode.commands.registerCommand('claudeReadAloud.stop', stop),
    vscode.commands.registerCommand('claudeReadAloud.toggleAlways', toggleAlways),
    vscode.commands.registerCommand('claudeReadAloud.togglePause', () => tell('toggle')),
    vscode.commands.registerCommand('claudeReadAloud.back', () => tell('back')),
    vscode.commands.registerCommand('claudeReadAloud.forward', () => tell('forward')),
    vscode.commands.registerCommand('claudeReadAloud.speakSelection', speakSelection),
    vscode.commands.registerCommand('claudeReadAloud.pickVoice', pickVoice),
    vscode.commands.registerCommand('claudeReadAloud.installComposerButton', installComposerButton),
    vscode.commands.registerCommand('claudeReadAloud.removeComposerButton', removeComposerButton),
  );

  const panelProvider = new ReadAloudViewProvider();
  for (const id of ['claudeReadAloud.panel', 'claudeReadAloud.panelSessions']) {
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(id, panelProvider));
  }

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('claudeReadAloud.sky')) panelProvider.sendSky();
    if (e.affectsConfiguration('claudeReadAloud.notify.statusBar') &&
        setting('notify.statusBar', true) === false) hideLive();
    if (e.affectsConfiguration('claudeReadAloud.notify') && wantsServer()) ensureServer();
  }));

  watchClaudeCode(context);

  if (vscode.workspace.getConfiguration('claudeReadAloud').get('composerButton')) {
    ensureServer();
    ensurePatched();
  } else {
    // The status bar and taskbar cues need the server even without the patch.
    if (wantsServer()) ensureServer();
    offerComposerButton(context);
  }
}

// The server carries the in-chat buttons (opt-in patch) and the live cues.
function wantsServer() {
  return !!setting('composerButton', false) ||
    setting('notify.statusBar', true) !== false ||
    (process.platform === 'win32' && setting('notify.flashTaskbar', true) !== false);
}

function deactivate() {
  // A reading this window started ends with the window. One started elsewhere
  // (another window, auto-read) is not ours to cut off.
  if (child && child.exitCode === null) stopNow();
  stopServer();
}

module.exports = {
  activate, deactivate,
  // For test/server.test.js only.
  __test: {
    live, onLive, liveConfig, fmtClock, flashTaskbar, panelHtml,
    setFlasher: f => { flasher = f; },
    setRetryDelay: ms => { retryDelay = ms; },
    setUpdateDelay: ms => { updateDelay = ms; },
    retryTimer: () => retryTimer,
    serverUp: () => !!server,
    liveSessions: () => liveSessions,
    liveItem: () => liveItem,
    port: () => PORT,
    isThisWindow, plainLine, findScript, speakText, speakSelection, claudeCodeExtDir,
    checkHolder, resetHolderCheck: () => { holderChecked = false; },
    OLD_HOLDER_HINT, PY_MISSING,
    injectHash: () => injectHash, setInjectHash: x => { injectHash = x; }, computeInjectHash, patchIsApplied,
    ensurePatched, patchedFilesStamp, setPatcherRunner: f => { patcherRunner = f; },
  },
};
