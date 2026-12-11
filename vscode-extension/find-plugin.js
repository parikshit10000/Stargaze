'use strict';
// Finds the read-aloud plugin's speak.py on any machine, with no `vscode`
// import, so tests can feed it fake files. extension.js checks the
// claudeReadAloud.script setting first, then asks here.
//
// Where to look, in order:
//   1. plugins/known_marketplaces.json: when the claude-read-aloud
//      marketplace is a local folder ("directory" source), that folder's
//      scripts/speak.py. Edits there are what Claude Code itself runs.
//   2. plugins/installed_plugins.json: read-aloud@claude-read-aloud, the
//      highest version (compared as numbers, so 0.10.0 beats 0.9.0), then
//      the latest update. Other read-aloud@<marketplace> installs come after.
//   3. A bounded walk of plugins/ (not marketplaces/ or node_modules/).
// Every candidate must hold scripts/speak.py and a .claude-plugin/plugin.json
// whose name is "read-aloud". Nothing here writes anything.

const fs = require('fs');
const os = require('os');
const path = require('path');

const PLUGIN = 'read-aloud';
const MARKETPLACE = 'claude-read-aloud';
const WALK_LIMIT = 2000;                     // directories looked at, at most
const WALK_DEPTH = 6;
const WALK_SKIP = new Set(['marketplaces', 'node_modules', '.git']);

function defaultReadJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function defaultListDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  } catch { return []; }
}

function defaultConfigDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

// "0.10.0" -> [0, 10, 0]. Anything that is not a number counts as -1, so a
// real version always beats "unknown" or a commit hash.
function versionParts(v) {
  if (typeof v !== 'string' || !/^\d/.test(v.trim())) return [-1];
  return v.trim().split(/[.+-]/).slice(0, 4).map(x => {
    const n = parseInt(x, 10);
    return Number.isFinite(n) ? n : -1;
  });
}

function compareVersions(a, b) {
  const x = versionParts(a), y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function when(t) {
  const n = Date.parse(t);
  return Number.isFinite(n) ? n : 0;
}

function findReader({ configDir, readJson = defaultReadJson, exists = fs.existsSync,
  listDirs = defaultListDirs, limit = WALK_LIMIT } = {}) {
  const base = configDir || defaultConfigDir();
  const plugins = path.join(base, 'plugins');

  // A folder is the reader when it has speak.py and names itself read-aloud.
  const readerIn = root => {
    if (typeof root !== 'string' || !root) return null;
    const script = path.join(root, 'scripts', 'speak.py');
    if (!exists(script)) return null;
    const man = readJson(path.join(root, '.claude-plugin', 'plugin.json'));
    return man && man.name === PLUGIN ? script : null;
  };

  // 1. A local-folder marketplace: the copy Claude Code runs.
  try {
    const known = readJson(path.join(plugins, 'known_marketplaces.json'));
    const m = known && known[MARKETPLACE];
    if (m && m.source && m.source.source === 'directory') {
      const hit = readerIn(m.installLocation) || readerIn(m.source.path);
      if (hit) return hit;
    }
  } catch { /* a strange file: try the next place */ }

  // 2. What Claude Code says it installed.
  try {
    const installed = readJson(path.join(plugins, 'installed_plugins.json'));
    const all = installed && installed.plugins && typeof installed.plugins === 'object' ? installed.plugins : {};
    const keys = Object.keys(all).filter(k => k.startsWith(PLUGIN + '@'))
      .sort((a, b) => (b === `${PLUGIN}@${MARKETPLACE}`) - (a === `${PLUGIN}@${MARKETPLACE}`));
    for (const key of keys) {
      const list = Array.isArray(all[key]) ? all[key].filter(x => x && typeof x === 'object') : [];
      list.sort((a, b) => compareVersions(b.version, a.version) || when(b.lastUpdated) - when(a.lastUpdated));
      for (const x of list) {
        const hit = readerIn(x.installPath);
        if (hit) return hit;
      }
    }
  } catch { /* try the walk */ }

  // 3. Walk plugins/ a few levels deep. Old versions linger in the cache, so
  // keep the highest version found.
  let best = null;
  const queue = [[plugins, 0]];
  let seen = 0;
  while (queue.length && seen < limit) {
    const [dir, depth] = queue.shift();
    for (const name of listDirs(dir)) {
      if (WALK_SKIP.has(name)) continue;
      if (++seen > limit) break;
      const p = path.join(dir, name);
      const hit = readerIn(p);
      if (hit) {
        const man = readJson(path.join(p, '.claude-plugin', 'plugin.json')) || {};
        const v = man.version;
        if (!best || compareVersions(v, best.v) > 0 || (compareVersions(v, best.v) === 0 && hit > best.hit)) {
          best = { hit, v };
        }
        continue;                            // a plugin root: nothing ours below it
      }
      if (depth + 1 < WALK_DEPTH) queue.push([p, depth + 1]);
    }
  }
  return best ? best.hit : null;
}

const NOT_FOUND = 'Read aloud could not find its voice. ' +
  'Install the voice: claude plugin install read-aloud@claude-read-aloud ' +
  '(or set claudeReadAloud.script to the path of speak.py).';

module.exports = { findReader, compareVersions, defaultConfigDir, NOT_FOUND };
