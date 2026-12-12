#!/usr/bin/env node
// Visual regression test for the live strip and the helper cards.
//
// It draws every strip state (all MODELS in mods/live-feedback/tests/art.test.mjs
// and all gallery STATES in mods/live-feedback/tools/preview.mjs) at 320, 480
// and 800 px, plus each helper card state and the helpers header, in headless
// Chromium. CSS animation is frozen (paused, fixed negative delay), so each
// picture is the same every run. Each picture is checked against
// tests/visual/baseline/<name>.png.
//
//   node tools/visual-regression.mjs            check (exit 1 on a change)
//   node tools/visual-regression.mjs --update   write new baselines
//   node tools/visual-regression.mjs --art <copy of art.ts>   draw with another art.ts
//   node tools/visual-regression.mjs --only strip-idle        only names that contain this
//
// Settings (env): VISUAL_PIXEL_TOL (default 40: how far one colour channel may
// move before a pixel counts as changed, for anti-aliasing) and
// VISUAL_MAX_RATIO (default 0.001: share of changed pixels allowed).
// On a change it writes tests/visual/diff/<name>.png (red = changed).
// Chromium only (tools/find-chromium.mjs or CHROME_PATH). No npm packages.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

process.removeAllListeners('warning') // quiet the "module type" note for art.ts
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const BASE = join(root, 'tests', 'visual', 'baseline')
const DIFF = join(root, 'tests', 'visual', 'diff')
const WIDTHS = [320, 480, 800]
const PIXEL_TOL = Number(process.env.VISUAL_PIXEL_TOL || 40)
const MAX_RATIO = Number(process.env.VISUAL_MAX_RATIO || 0.001)

const args = process.argv.slice(2)
const argVal = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const UPDATE = args.includes('--update')
const ART = resolve(argVal('--art') || join(root, 'mods', 'live-feedback', 'hooks', 'art.ts'))
const ONLY = argVal('--only')

// ---- the states: read straight from the test and the gallery, so they stay in step
async function sliceModule(file, from, to, names) {
  const src = readFileSync(file, 'utf8')
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error(`cannot find the states in ${file}`)
  const code = `${src.slice(a, b)}\nexport { ${names.join(', ')} }\n`
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
}
const art = await import(pathToFileURL(ART).href)
const { stripSvg, helperCardSvg, helpersHeaderSvg } = art
const test = await sliceModule(join(root, 'mods', 'live-feedback', 'tests', 'art.test.mjs'), 'const NOW =', 'const NASTY', ['MODELS'])
const gal = await sliceModule(join(root, 'mods', 'live-feedback', 'tools', 'preview.mjs'), 'const NOW =', 'const img =',
  ['NOW', 'STATES', 'HELPERS', 'FOUND', 'WAITING', 'RUNNING'])

const shots = []
for (const [k, m] of Object.entries(test.MODELS)) for (const w of WIDTHS) shots.push([`strip-${k}@${w}`, stripSvg(m, { width: w }), w])
for (const [k, , m] of gal.STATES) for (const w of WIDTHS) shots.push([`gallery-${k}@${w}`, stripSvg(m, { width: w }), w])
const CARDS = [
  ['running', gal.RUNNING],
  ['done-found', gal.FOUND.find((h) => h.status === 'done')],
  ['failed', gal.HELPERS.find((h) => h.status === 'failed')],
  ['stopped', gal.HELPERS.find((h) => h.status === 'stopped')],
  ['waiting', gal.WAITING[0]],
]
for (const [k, h] of CARDS) for (const w of WIDTHS) shots.push([`card-${k}@${w}`, helperCardSvg(h, { width: w, now: gal.NOW }), w])
for (const w of WIDTHS) shots.push([`helpers-header@${w}`, helpersHeaderSvg(gal.HELPERS, { width: w }), w])
const todo = ONLY ? shots.filter(([n]) => n.includes(ONLY)) : shots
const fileOf = (name) => `${name.replace('@', '-')}.png`

// ---- PNG read and write (8-bit, no interlace: what Chromium writes)
function readPng(buf) {
  let p = 8, w = 0, h = 0, type = 0
  const idat = []
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len)
    if (kind === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9]
      if (d[8] !== 8 || d[12] !== 0 || (type !== 6 && type !== 2)) throw new Error('unsupported PNG')
    } else if (kind === 'IDAT') idat.push(d)
    p += 12 + len
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = inflateSync(Buffer.concat(idat))
  const px = Buffer.alloc(w * h * bpp)
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0
      let v = raw[src + x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c }
      px[o + x] = v & 255
    }
  }
  if (bpp === 4) return { w, h, px }
  const rgba = Buffer.alloc(w * h * 4)
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = px[i * 3]; rgba[i * 4 + 1] = px[i * 3 + 1]; rgba[i * 4 + 2] = px[i * 3 + 2]; rgba[i * 4 + 3] = 255 }
  return { w, h, px: rgba }
}
function writePng({ w, h, px }) {
  const raw = Buffer.alloc(h * (w * 4 + 1))
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  const chunk = (kind, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length)
    const body = Buffer.concat([Buffer.from(kind, 'ascii'), d]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
// Count changed pixels; the diff picture is the old one faded, changes in red.
function compare(a, b) {
  if (a.w !== b.w || a.h !== b.h) return { size: `size ${a.w}x${a.h} -> ${b.w}x${b.h}` }
  const out = Buffer.alloc(a.px.length)
  let changed = 0
  for (let i = 0; i < a.px.length; i += 4) {
    const d = Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2]), Math.abs(a.px[i + 3] - b.px[i + 3]))
    if (d > PIXEL_TOL) { changed++; out[i] = 255; out[i + 1] = 0; out[i + 2] = 0 } else {
      const g = Math.round((a.px[i] + a.px[i + 1] + a.px[i + 2]) / 3 * 0.35 + 255 * 0.65)
      out[i] = out[i + 1] = out[i + 2] = g
    }
    out[i + 3] = 255
  }
  return { ratio: changed / (a.w * a.h), changed, diff: { w: a.w, h: a.h, px: out } }
}

// ---- Chromium over the DevTools protocol (Node's own WebSocket)
let CHROME = process.env.CHROME_PATH || null
if (!CHROME) CHROME = (await import(pathToFileURL(join(here, 'find-chromium.mjs')).href)).findChromium()
if (!CHROME) { console.log('Chromium not found. Run: npx playwright install chromium, or set CHROME_PATH.'); process.exit(2) }
const profile = mkdtempSync(join(tmpdir(), 'visual-'))
const flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text',
  '--force-color-profile=srgb', '--mute-audio', 'about:blank']
if (process.platform === 'linux') flags.unshift('--no-sandbox')
const browser = spawn(CHROME, flags, { stdio: 'ignore' })
let port = null
for (let i = 0; i < 200 && !port; i++) {
  try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim() || null } catch {}
  if (!port) await new Promise((r) => setTimeout(r, 50))
}
if (!port) { browser.kill(); throw new Error('Chromium did not start') }
const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const ws = new WebSocket(pages.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
let seq = 0
const waiting = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); const p = waiting.get(m.id); if (p) { waiting.delete(m.id); m.error ? p[1](new Error(m.error.message)) : p[0](m.result) } }
const cdp = (method, params = {}) => new Promise((r, j) => { const id = ++seq; waiting.set(id, [r, j]); ws.send(JSON.stringify({ id, method, params })) })

await cdp('Page.enable')
await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 1000, deviceScaleFactor: 1, mobile: false })
const frameId = (await cdp('Page.getFrameTree')).frameTree.frame.id
// Freeze: every animation paused at the same moment; no transitions, no caret.
const FREEZE = '*,*::before,*::after{animation-play-state:paused!important;animation-delay:-0.35s!important;transition:none!important;caret-color:transparent!important}'
async function shoot(svg, w, h) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#1f1f1f}#s{width:${w}px;height:${h}px;overflow:hidden}#s>svg{display:block}${FREEZE}</style></head><body><div id="s">${svg}</div></body></html>`
  await cdp('Page.setDocumentContent', { frameId, html })
  await cdp('Runtime.evaluate', { expression: 'document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))', awaitPromise: true })
  const shot = await cdp('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 }, captureBeyondViewport: true })
  return readPng(Buffer.from(shot.data, 'base64'))
}

// ---- run
mkdirSync(BASE, { recursive: true })
rmSync(DIFF, { recursive: true, force: true })
const problems = []
let same = 0, written = 0
try {
  for (const [name, r, w] of todo) {
    const img = await shoot(r.svg, w, Math.ceil(r.height))
    const file = fileOf(name)
    const basePath = join(BASE, file)
    if (UPDATE) { writeFileSync(basePath, writePng(img)); written++; continue }
    if (!existsSync(basePath)) { problems.push(`${name}: no baseline (run with --update)`); continue }
    const c = compare(readPng(readFileSync(basePath)), img)
    if (c.size) { problems.push(`${name}: ${c.size}`); continue }
    if (c.ratio > MAX_RATIO) {
      mkdirSync(DIFF, { recursive: true })
      writeFileSync(join(DIFF, file), writePng(c.diff))
      problems.push(`${name}: ${(c.ratio * 100).toFixed(1)}% pixels changed`)
    } else same++
  }
} finally {
  ws.close()
  browser.kill()
  await new Promise((r) => setTimeout(r, 300))
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}

if (UPDATE) {
  // Drop baselines for states that no longer exist (only on a full run).
  let dropped = 0
  if (!ONLY) {
    const keep = new Set(shots.map(([n]) => fileOf(n)))
    for (const f of readdirSync(BASE)) if (f.endsWith('.png') && !keep.has(f)) { rmSync(join(BASE, f)); dropped++ }
  }
  console.log(`visual: wrote ${written} baselines${dropped ? `, removed ${dropped} old ones` : ''}`)
  process.exit(0)
}
if (problems.length) {
  console.log(`visual: ${problems.length} of ${todo.length} pictures changed:`)
  for (const p of problems) console.log(`  ${p}`)
  if (existsSync(DIFF)) console.log(`See the red marks in tests/visual/diff/. If the change is meant, run: npm run test:visual:update`)
  process.exit(1)
}
console.log(`visual: all ${same} pictures match`)
