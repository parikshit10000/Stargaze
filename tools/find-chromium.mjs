// Find a Chromium to take pictures with. Chromium only: never Chrome or Edge.
//
// Order:
//   1. CHROME_PATH (if that file exists)
//   2. PLAYWRIGHT_BROWSERS_PATH (Playwright's own setting)
//   3. Playwright's cache for this OS:
//        Windows  %LOCALAPPDATA%/ms-playwright
//        macOS    ~/Library/Caches/ms-playwright
//        Linux    $XDG_CACHE_HOME/ms-playwright, else ~/.cache/ms-playwright
// In a Playwright folder the newest chromium-<n> (by number) wins.
//
//   import { findChromium, CHROMIUM_HINT } from '../tools/find-chromium.mjs'
//   const chrome = findChromium()     // a path, or null
//   if (!chrome) console.log(CHROMIUM_HINT)
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const CHROMIUM_HINT =
  'Chromium not found. Run: npx playwright install chromium, or set CHROME_PATH. Pictures skipped.'

function isFile(p) {
  try { return statSync(p).isFile() } catch { return false }
}

// The browser binary inside one chromium-<n> folder, for this OS.
function binaryIn(dir, platform) {
  const tries = platform === 'win32'
    ? [join(dir, 'chrome-win64', 'chrome.exe'), join(dir, 'chrome-win', 'chrome.exe')]
    : platform === 'darwin'
      ? ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac'].map(d =>
          join(dir, d, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'))
      : [join(dir, 'chrome-linux64', 'chrome'), join(dir, 'chrome-linux', 'chrome')]
  return tries.find(isFile) || null
}

// Newest chromium-<n> in a Playwright browsers folder that has a binary.
function newestIn(cache, platform) {
  if (!cache || !existsSync(cache)) return null
  let names = []
  try { names = readdirSync(cache) } catch { return null }
  const builds = names
    .map(n => /^chromium-(\d+)$/.exec(n))
    .filter(Boolean)
    .map(m => ({ name: m[0], n: Number(m[1]) }))
    .sort((a, b) => b.n - a.n)
  for (const b of builds) {
    const bin = binaryIn(join(cache, b.name), platform)
    if (bin) return bin
  }
  return null
}

export function cacheDirs(env = process.env, platform = process.platform, home = homedir()) {
  const out = []
  if (env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0') out.push(env.PLAYWRIGHT_BROWSERS_PATH)
  if (platform === 'win32') {
    if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, 'ms-playwright'))
    out.push(join(home, 'AppData', 'Local', 'ms-playwright'))
  } else if (platform === 'darwin') {
    out.push(join(home, 'Library', 'Caches', 'ms-playwright'))
  } else {
    if (env.XDG_CACHE_HOME) out.push(join(env.XDG_CACHE_HOME, 'ms-playwright'))
    out.push(join(home, '.cache', 'ms-playwright'))
  }
  return [...new Set(out)]
}

/** A Chromium binary path, or null when there is none. */
export function findChromium(env = process.env, platform = process.platform, home = homedir()) {
  if (env.CHROME_PATH && isFile(env.CHROME_PATH)) return env.CHROME_PATH
  for (const dir of cacheDirs(env, platform, home)) {
    const bin = newestIn(dir, platform)
    if (bin) return bin
  }
  return null
}
