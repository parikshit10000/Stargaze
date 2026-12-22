'use strict';
// Where Claude Code (the VS Code extension) is installed, with no `vscode`
// import: extension.js uses it when the editor cannot say, and uninstall.js
// (plain Node, run by the editor after this extension is removed) uses it to
// find every copy it may have patched.
//
// The rule:
//  - Look in these extension folders under the home folder, in this order:
//    ~/.cursor, ~/.vscode, ~/.vscode-insiders (editors on this machine), then
//    ~/.cursor-server, ~/.vscode-server (remote servers on this machine).
//  - A copy is a folder named anthropic.claude-code-<version>[-<platform>]
//    that holds webview/index.js. A name listed in that extensions folder's
//    .obsolete file (the editor marks a replaced copy there before it
//    deletes it) is not a copy.
//  - patch-composer-button.py (find_copies, choose) keeps the same rule: the
//    two must always pick the same copy.
//  - pickOne(): the first folder in that order that has a copy, and in it the
//    highest version, compared as numbers (2.1.345 beats 2.1.99). A server
//    copy is used only when no editor has one.
//  - CLAUDE_CODE_EXT_DIR, when set and holding webview/index.js, wins (the
//    patcher honours the same override).

const fs = require('fs');
const path = require('path');
const os = require('os');

const PREFIX = 'anthropic.claude-code-';
const NAME = /^anthropic\.claude-code-(\d+(?:\.\d+)*)(?:-.*)?$/;
const BASES = [
  { dir: '.cursor', server: false },
  { dir: '.vscode', server: false },
  { dir: '.vscode-insiders', server: false },
  { dir: '.cursor-server', server: true },
  { dir: '.vscode-server', server: true },
];

// The home folder as Node sees it: USERPROFILE on Windows, HOME elsewhere.
function home() {
  return os.homedir();
}

// "anthropic.claude-code-2.1.345-win32-x64" -> [2, 1, 345]; not a copy's name -> null.
function versionOf(name) {
  const m = String(name).match(NAME);
  return m ? m[1].split('.').map(Number) : null;
}

function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Folder names the editor has marked for deletion (extensions/.obsolete, a
// JSON object of name -> true). Unreadable or missing: none.
function obsolete(root) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(root, '.obsolete'), 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return new Set();
    return new Set(Object.keys(data).filter(k => data[k]));
  } catch { return new Set(); }
}

function isCopy(dir) {
  try { return fs.statSync(path.join(dir, 'webview', 'index.js')).isFile(); } catch { return false; }
}

// Every copy, in the rule's order: base by base, highest version first.
// Each entry: { dir, version: [..], base, server }.
function listAll({ homeDir = home() } = {}) {
  const out = [];
  const seen = new Set();
  const add = (dir, base, server) => {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key) || !isCopy(dir)) return;
    seen.add(key);
    out.push({ dir, version: versionOf(path.basename(dir)) || [], base, server });
  };
  const override = process.env.CLAUDE_CODE_EXT_DIR;
  if (override) add(override, 'override', false);
  for (const b of BASES) {
    const root = path.join(homeDir, b.dir, 'extensions');
    let names;
    try { names = fs.readdirSync(root); } catch { continue; }
    const gone = obsolete(root);
    names = names.filter(n => n.startsWith(PREFIX) && versionOf(n) && !gone.has(n))
      .sort((x, y) => compare(versionOf(y), versionOf(x)) || (x < y ? 1 : x > y ? -1 : 0));
    for (const n of names) add(path.join(root, n), b.dir, b.server);
  }
  return out;
}

// The newest copy in the same extensions folder as `dir` (itself when none is
// newer). An update lands beside the copy the editor still has loaded.
function newestBeside(dir) {
  let best = dir;
  let version = versionOf(path.basename(dir));
  if (!version) return dir;
  const root = path.dirname(dir);
  let names;
  try { names = fs.readdirSync(root); } catch { return dir; }
  const gone = obsolete(root);
  for (const n of names) {
    const v = versionOf(n);
    if (v && !gone.has(n) && compare(v, version) > 0 && isCopy(path.join(root, n))) {
      best = path.join(root, n);
      version = v;
    }
  }
  return best;
}

// The one copy to patch when the editor cannot say which is its own, or null.
function pickOne(opts) {
  const all = listAll(opts);
  return (all.find(c => !c.server) || all[0] || { dir: null }).dir;
}

module.exports = { listAll, pickOne, newestBeside, versionOf, compare, BASES };
