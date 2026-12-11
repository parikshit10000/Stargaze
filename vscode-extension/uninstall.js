'use strict';
// Runs once when this extension is uninstalled ("vscode:uninstall" in
// package.json): the editor starts it with plain Node after the extension is
// gone, so there is no `vscode` API here and no Python.
//
// It puts Claude Code back the way it was: for every copy of Claude Code that
// carries our patch, each patched file is copied back from its .cra-orig
// backup, byte for byte, and the backup is deleted.
//
// Careful by design:
//  - Only a copy whose webview/index.js carries our marker is touched.
//  - A file is restored only from a backup that is itself clean (no marker of
//    ours, no CSP widening of ours), and only when the file holds our change.
//  - A copy with the other tool's patch (claude-tts-button) is left alone.
//  - Every step is in try/catch, and the script never throws: an uninstall
//    must never fail because of us.

const fs = require('fs');
const path = require('path');

const MARKER = '/* claude-read-aloud composer';
const CSP = 'connect-src http://127.0.0.1:48777';
const FOREIGN = '/* claude-tts-button';
const BACKUP = '.cra-orig';

function read(f) {
  try { return fs.readFileSync(f, 'latin1'); } catch { return null; }
}

// Restore one file from its backup. Returns a word for the log.
function restore(file, ours) {
  const backup = file + BACKUP;
  const now = read(file);
  const orig = read(backup);
  if (orig === null) return 'no backup';
  if (orig.includes(MARKER) || orig.includes(CSP)) return 'backup not clean, left alone';
  if (now !== null && !ours(now)) return 'not ours, left alone';
  try {
    fs.copyFileSync(backup, file);
  } catch (e) { return 'could not restore: ' + (e && e.code); }
  // Only drop the backup once the file really is the original again.
  try {
    if (!fs.readFileSync(file).equals(fs.readFileSync(backup))) return 'restore did not match, backup kept';
    fs.unlinkSync(backup);
  } catch (e) { return 'restored, backup kept: ' + (e && e.code); }
  return 'restored';
}

function uninstall({ list, log = () => {} } = {}) {
  const done = [];
  let copies = [];
  try { copies = list ? list() : require('./find-claude-code').listAll(); } catch { copies = []; }
  for (const c of copies) {
    try {
      const dir = c.dir || c;
      const wvFile = path.join(dir, 'webview', 'index.js');
      const ejFile = path.join(dir, 'extension.js');
      const wv = read(wvFile);
      if (wv === null || !wv.includes(MARKER)) continue;
      const ej = read(ejFile) || '';
      if (wv.includes(FOREIGN) || ej.includes(FOREIGN)) { log(`${dir}: another tool's patch is there, left alone`); continue; }
      const a = restore(wvFile, t => t.includes(MARKER));
      const b = restore(ejFile, t => t.includes(CSP));
      log(`${dir}: webview ${a}; extension.js ${b}`);
      done.push({ dir, webview: a, extension: b });
    } catch (e) {
      try { log(`skipped one copy: ${e && e.message}`); } catch { /* never throw */ }
    }
  }
  return done;
}

if (require.main === module) {
  try {
    uninstall({ log: line => { try { console.log('claude-read-aloud uninstall: ' + line); } catch { /* quiet */ } } });
  } catch { /* never fail an uninstall */ }
  process.exitCode = 0;
}

module.exports = { uninstall };
