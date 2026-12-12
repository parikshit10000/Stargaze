#!/usr/bin/env node
// One-command install (or remove) of Claude Read Aloud + Live Feedback.
//
//   node tools/install.mjs [--dry-run] [--editor cursor|code|auto] [--no-patch] [--uninstall]
//
// Node 18 or newer, no npm packages. Each step prints one numbered line that
// ends in OK, skipped or failed. A missing tool is reported in step 1, before
// anything is changed. --dry-run prints every command and runs none of them
// (it only looks: which tools are on PATH, and the marketplace list).
// It never reads, prints or stores an API key.
import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MARKETPLACE = 'claude-read-aloud'
const PLUGINS = ['read-aloud', 'live-feedback', 'read-aloud-controls']
const EXT_ID = 'michaelgifford.claude-read-aloud-button'
const BUILD = 'vscode-extension/tools/build_vsix.py'
const PATCHER = 'vscode-extension/patch-composer-button.py'
const VSIX = path.join(REPO, 'vscode-extension', 'dist', 'claude-read-aloud-button.vsix')
const IS_WIN = process.platform === 'win32'

// ---- arguments -----------------------------------------------------------
const USAGE = 'usage: node tools/install.mjs [--dry-run] [--editor cursor|code|auto] [--no-patch] [--uninstall]'
const opt = { dry: false, editor: 'auto', patch: true, uninstall: false }
{
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') opt.dry = true
    else if (a === '--no-patch') opt.patch = false
    else if (a === '--uninstall') opt.uninstall = true
    else if (a === '--editor') opt.editor = argv[++i]
    else if (a.startsWith('--editor=')) opt.editor = a.slice('--editor='.length)
    else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) }
    else { console.error(`Unknown option: ${a}\n${USAGE}`); process.exit(2) }
  }
  if (!['cursor', 'code', 'auto'].includes(opt.editor)) {
    console.error(`--editor must be cursor, code or auto (got ${opt.editor ?? 'nothing'}).\n${USAGE}`)
    process.exit(2)
  }
}

// ---- finding and running tools -------------------------------------------
// Full path of a command on PATH (with PATHEXT on Windows), or null.
function which(name) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : ['']
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    for (const ext of exts) {
      const f = path.join(dir.replace(/^"|"$/g, ''), name + ext)
      try { if (statSync(f).isFile()) return f } catch { /* not here */ }
    }
  }
  return null
}

const quote = (s) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : `"${String(s).replace(/"/g, '\\"')}"`)
const show = (cmd) => cmd.map(quote).join(' ')

// Run one command. cmd[0] is the full path to the program. Output is kept
// quiet and shown only when the command fails.
function run(cmd, { env } = {}) {
  const [file, ...args] = cmd
  // .cmd/.bat files (code, cursor, npm's claude) need a shell on Windows.
  const viaShell = IS_WIN && /\.(cmd|bat)$/i.test(file)
  const r = viaShell
    ? spawnSync(show(cmd), { shell: true, cwd: REPO, env, encoding: 'utf8', timeout: 600_000 })
    : spawnSync(file, args, { cwd: REPO, env, encoding: 'utf8', timeout: 600_000 })
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim()
  return { ok: !r.error && r.status === 0, out: r.error ? r.error.message : out }
}

// ---- printing --------------------------------------------------------------
let n = 0
let failed = 0
function step(title, status, lines = []) {
  n += 1
  if (status === 'failed') failed += 1
  console.log(`${n}. ${title}: ${status}`)
  for (const l of lines) console.log(`   ${l}`)
}
const tail = (text) => text.split(/\r?\n/).filter(Boolean).slice(-12)
// A display name for a program: "cursor", "python", not the full path.
const nameOf = (cmd) => [path.basename(cmd[0]).replace(/\.(exe|cmd|bat)$/i, ''), ...cmd.slice(1)]

// Run a list of commands as one step. In a dry run, only list them.
// keepGoing: try every command even when one fails (used when removing).
function runStep(title, cmds, { env, keepGoing = false } = {}) {
  if (opt.dry) return step(title, 'OK (dry run, nothing run)', cmds.map((c) => `would run: ${show(nameOf(c))}`))
  const notes = []
  for (const c of cmds) {
    const r = run(c, { env })
    if (!r.ok) {
      notes.push(`this failed: ${show(nameOf(c))}`, ...tail(r.out).map((l) => `  ${l}`))
      if (!keepGoing) break
    }
  }
  step(title, notes.length ? 'failed' : 'OK', notes)
  return !notes.length
}

// ---- step 1: tools ---------------------------------------------------------
function findPython() {
  const probe = 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)'
  for (const [name, ...pre] of [['python3'], ['python'], ['py', '-3']]) {
    const file = which(name)
    if (!file) continue
    const r = spawnSync(file, [...pre, '-c', probe], { stdio: 'ignore', timeout: 20_000 })
    if (!r.error && r.status === 0) return [file, ...pre]
  }
  return null
}

function checkTools() {
  const missing = []
  const [major] = process.versions.node.split('.').map(Number)
  if (major < 18) missing.push(`Node.js 18 or newer (you have ${process.versions.node}): https://nodejs.org`)
  const python = findPython()
  if (!python) missing.push('Python 3.9 or newer (tried python3, python, py -3): https://www.python.org/downloads/')
  const names = opt.editor === 'auto' ? ['cursor', 'code'] : [opt.editor]
  let editor = null
  for (const e of names) { const f = which(e); if (f) { editor = [f]; break } }
  if (!editor) {
    missing.push(`the ${names.join(' or ')} command. In the editor: Command Palette, then "Shell Command: Install '${names[0]}' command in PATH"`)
  }
  const claudeBin = which('claude')
  if (!claudeBin) missing.push('Claude Code (the claude command): https://docs.claude.com/en/docs/claude-code/setup')
  if (missing.length) {
    step('Check node, python, editor and claude', 'failed', ['Nothing was changed. Please install:', ...missing.map((m) => `- ${m}`)])
    process.exit(1)
  }
  step('Check node, python, editor and claude', 'OK', [
    `node ${process.versions.node}, ${nameOf(python).join(' ')}, editor: ${nameOf(editor)[0]}, claude`,
  ])
  return { python, editor, claude: [claudeBin] }
}

// The Python env for the patcher: no CLAUDE_CODE_EXT_DIR, so it picks the
// copy the editor really runs (and skips copies marked .obsolete).
function patcherEnv() {
  const env = { ...process.env, CRA_NODE: process.execPath }
  delete env.CLAUDE_CODE_EXT_DIR
  return env
}

function marketplaceExists(claude) {
  const r = run([...claude, 'plugin', 'marketplace', 'list', '--json'])
  if (!r.ok) return false
  try {
    const list = JSON.parse(r.out.slice(r.out.indexOf('[')))
    return Array.isArray(list) && list.some((m) => m && m.name === MARKETPLACE)
  } catch {
    return false
  }
}

// ---- install -------------------------------------------------------------
function install(t) {
  const built = runStep('Build the editor extension and install it', [
    [...t.python, BUILD],
    [...t.editor, '--install-extension', VSIX, '--force'],
  ])
  if (built === false) return

  if (!opt.patch) step('Add the in-chat buttons to Claude Code', 'skipped (--no-patch)')
  else runStep('Add the in-chat buttons to Claude Code', [[...t.python, PATCHER]], { env: patcherEnv() })

  const has = marketplaceExists(t.claude)
  const market = has
    ? [...t.claude, 'plugin', 'marketplace', 'update', MARKETPLACE]
    : [...t.claude, 'plugin', 'marketplace', 'add', REPO]
  runStep(`Add the marketplace (${has ? 'update' : 'add'}) and install the 3 plugins`, [
    market,
    ...PLUGINS.map((p) => [...t.claude, 'plugin', 'install', `${p}@${MARKETPLACE}`, '--scope', 'user']),
  ])

  step('Finish by hand', failed ? 'skipped (fix the failed step first, then run this again)' : 'OK', failed ? [] : [
    'a. Reload the editor window (Command Palette: "Developer: Reload Window").',
    'b. In Claude Code, type /reload-plugins (or start a new session).',
  ])
}

// ---- uninstall -----------------------------------------------------------
function uninstall(t) {
  runStep('Remove the 3 plugins and the marketplace', [
    ...PLUGINS.map((p) => [...t.claude, 'plugin', 'uninstall', `${p}@${MARKETPLACE}`, '--scope', 'user']),
    [...t.claude, 'plugin', 'marketplace', 'remove', MARKETPLACE],
  ], { keepGoing: true })

  if (!opt.patch) step('Take the in-chat buttons out of Claude Code', 'skipped (--no-patch)')
  else runStep('Take the in-chat buttons out of Claude Code', [[...t.python, PATCHER, '--revert']], { env: patcherEnv() })

  runStep('Uninstall the editor extension', [[...t.editor, '--uninstall-extension', EXT_ID]])

  step('Finish by hand', 'OK', [
    'a. Reload the editor window (Command Palette: "Developer: Reload Window").',
    'b. In Claude Code, type /reload-plugins (or start a new session).',
  ])
}

// ---- main ----------------------------------------------------------------
console.log(`${opt.uninstall ? 'Removing' : 'Installing'} Claude Read Aloud + Live Feedback${opt.dry ? ' (dry run: nothing is changed)' : ''}`)
if (!existsSync(path.join(REPO, BUILD))) {
  console.error(`This does not look like the claude-read-aloud folder: ${REPO}`)
  process.exit(1)
}
const tools = checkTools()
if (opt.uninstall) uninstall(tools)
else install(tools)
console.log('Your OpenRouter key is not touched: it stays in the OPENROUTER_API_KEY environment variable.')
process.exit(failed ? 1 : 0)
