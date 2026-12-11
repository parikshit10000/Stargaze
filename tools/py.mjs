#!/usr/bin/env node
// node tools/py.mjs <script.py> [args...]
//
// Runs a Python script with whichever Python this machine has: python3,
// then python, then the Windows launcher (py -3). Each is asked first for
// Python 3.9 or newer, so the Windows Store stand-in for "python3" (which
// only offers to install Python) is passed over. The child's output goes
// straight to this terminal, and this exits with the child's exit code.
import { spawnSync } from 'node:child_process'

const CANDIDATES = [['python3'], ['python'], ['py', '-3']]
const PROBE = 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)'

function works(cmd) {
  const r = spawnSync(cmd[0], [...cmd.slice(1), '-c', PROBE], { stdio: 'ignore', timeout: 20_000 })
  return !r.error && r.status === 0
}

const args = process.argv.slice(2)
if (!args.length) {
  console.error('usage: node tools/py.mjs <script.py> [args...]')
  process.exit(2)
}
const py = CANDIDATES.find(works)
if (!py) {
  console.error('Python 3.9 or newer was not found (tried python3, python, py -3). Install it from python.org.')
  process.exit(1)
}
const r = spawnSync(py[0], [...py.slice(1), ...args], { stdio: 'inherit' })
if (r.error) {
  console.error(`Could not run ${py.join(' ')}: ${r.error.message}`)
  process.exit(1)
}
process.exit(r.status ?? 1)
