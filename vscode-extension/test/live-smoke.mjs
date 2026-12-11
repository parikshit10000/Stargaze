#!/usr/bin/env node
// End-to-end smoke test: the REAL /live server routes (live-server.js), the
// REAL sky (inject/sky.js, no fake fetch) and the REAL status strip (art.ts),
// in one page, in Chromium. Nothing here talks to port 48777 (an editor may be
// using it): the server listens on a free port and sky.js gets that address
// the same way the patcher gives it 48777 (the '__SERVER__' placeholder).
//
//   node vscode-extension/test/live-smoke.mjs                 -> vscode-extension/test/out/live-*.png
//   node vscode-extension/test/live-smoke.mjs --update-docs   -> docs/preview/live-*.png (the committed ones)
//   node vscode-extension/test/live-smoke.mjs --no-png        -> server checks only
//
// For each step it POSTs the payload the mod would post (same keys as
// mods/live-feedback/tests/live.test.tsx checks), checks GET /live, then
// screenshots the panel with the strip drawn from the matching StripModel.
// Just before each shot the page POSTs what the sky drew (its floor light,
// meteors, aurora) to /report-<step>, and the test checks it.
// Chromium comes from tools/find-chromium.mjs (never Chrome or Edge).
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.removeAllListeners('warning')
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..')
const require = createRequire(import.meta.url)
const { createLive, createHandler } = require('../live-server.js')
const { stripSvg } = await import(pathToFileURL(join(root, 'mods', 'live-feedback', 'hooks', 'art.ts')).href)

const { findChromium, CHROMIUM_HINT } = await import(pathToFileURL(join(root, 'tools', 'find-chromium.mjs')).href)

const RUN_START = Date.now()
const CHROME = findChromium()
// The committed pictures in docs/preview change only when asked for.
const OUT = process.argv.includes('--update-docs') ? join(root, 'docs', 'preview') : join(here, 'out')
const wantPng = !process.argv.includes('--no-png') && !!CHROME
if (!CHROME && !process.argv.includes('--no-png')) console.log(CHROMIUM_HINT)
if (wantPng) mkdirSync(OUT, { recursive: true })

let fails = 0
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++ }

// ---- the real server routes, with the old read-aloud routes stubbed out
const live = createLive()
const handler = createHandler({
  status: () => ({ state: 'idle' }), words: () => null, speakText() {}, speakTranscript() {}, stop() {}, tell() {},
  setSelection() {}, selectionText: () => '', live,
  liveConfig: () => ({ enabled: true, animations: true, dim: 0, flash: true }),
  onLive: () => {},
})
const pages = new Map()
const reports = new Map()           // step name -> what the sky drew, posted by the page
const server = http.createServer((req, res) => {
  const where = (req.url || '').split('?')[0]
  const rep = /^\/report-([\w-]+)$/.exec(where)
  if (rep && req.method === 'POST') {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', c => { if (body.length < 4096) body += c })
    req.on('end', () => {
      try { reports.set(rep[1], JSON.parse(body)) } catch { reports.set(rep[1], { bad: body.slice(0, 200) }) }
      res.writeHead(204); res.end()
    })
    return
  }
  const page = pages.get(where)
  if (page) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page); return }
  handler(req, res)
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`
console.log('server', BASE)

// ---- the page: the sky demo's fake panel, minus its fake server
const demo = readFileSync(join(here, 'sky-demo.html'), 'utf8')
const style = demo.match(/<style>[\s\S]*?<\/style>/)[0]
const panel = demo.match(/<div id="root">[\s\S]*?<\/form>\s*<\/div>/)[0]
const sky = readFileSync(join(root, 'vscode-extension', 'inject', 'sky.js'), 'utf8')
ok(sky.split('__SERVER__').length === 2, "sky.js has the '__SERVER__' placeholder exactly once")
const skyHere = sky.replace('__SERVER__', BASE).replace(/<\/script/gi, '<\\/script')

// Headless virtual time does not move CSS animations: seek them to their age
// just before the capture (the same trick as sky-demo.html's `shot=`).
const SEEK = `(function(){var q=+(location.hash.match(/shot=(\\d+)/)||[])[1];if(!q)return;var born=new Map(),t0=performance.now();
new MutationObserver(function(l){l.forEach(function(m){m.addedNodes.forEach(function(n){if(n.nodeType!==1)return;born.set(n,performance.now());
if(n.querySelectorAll)n.querySelectorAll('*').forEach(function(k){born.set(k,performance.now())})})})}).observe(document.documentElement,{childList:true,subtree:true});
setTimeout(function(){var t=performance.now();document.getAnimations().forEach(function(a){var el=a.effect&&a.effect.target;
if(a.transitionProperty){a.finish();return}a.pause();a.currentTime=Math.max(0,t-(born.get(el)||t0))})},q)})();`

// Just after the seek (and before the shot), tell the test what the sky drew.
const REPORT = (name) => `(function(){var q=+(location.hash.match(/shot=(\\d+)/)||[])[1];if(!q)return;
setTimeout(function(){var s=document.getElementById('cra-sky');fetch('/report-${name}',{method:'POST',
headers:{'content-type':'application/json'},body:JSON.stringify({sky:!!s,glow:s?s.getAttribute('data-glow'):null,
met:document.querySelectorAll('#cra-sky .cra-met').length,aurora:!!document.querySelector('#cra-sky .cra-aurora')})})},q+20)})();`

function pageFor(strip, name) {
  const img = `<img id="strip" alt="${strip.alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(strip.svg)}">`
  const body = panel.replace(/<img id="strip"[^>]*>/, img)
  return `<!doctype html><html><head><meta charset="utf-8"><title>Live smoke</title>${style}</head>
<body class="vscode-dark">${body}<script>${SEEK}</script><script>${REPORT(name)}</script><script>${skyHere}</script></body></html>`
}
// Chromium headless will not go narrower than ~500 px: frame a 420 px panel.
const frame = (src) => `<!doctype html><html><body style="margin:0;background:#111">
<iframe src="${src}" style="position:fixed;left:0;top:0;width:420px;height:820px;border:0"></iframe></body></html>`

// ---- the story, as the mod posts it
const T0 = Date.now() - 134000
const base = { v: 1, session: 'smoke-1', cwd: 'C:/work/app', mood: 'neutral', contextPct: 46, tasks: null, helpers: [], filesChanged: 0, turnStartedAt: T0 }
const KEYS = ['contextPct', 'cwd', 'filesChanged', 'helpers', 'mood', 'phase', 'seq', 'session', 'tasks', 'turnStartedAt', 'v']
const seven = (done, active) => ['Read the player code', 'Add the pause button', 'Wire the button up', 'Writing tests', 'Run the tests', 'Fix what fails', 'Write the notes']
  .map((label, i) => ({ label, status: i < done ? 'completed' : i === active ? 'in_progress' : 'pending' }))
const two = [{ id: 'agent-1', role: 'explorer', status: 'running', tokens: 1200 }, { id: 'agent-2', role: 'tester', status: 'running', tokens: 800 }]
const twoDone = two.map(x => ({ ...x, status: 'done', tokens: x.tokens * 6 }))
const sm = (o) => ({ phase: 'idle', mood: 'neutral', turnStartedAt: T0, now: Date.now(), tasks: null, step: null, stepsSeen: [], helpers: { running: 0, total: 0 }, filesChanged: 0, ...o })

const STEPS = [
  { name: 'thinking', budget: 2500, glow: 'think', post: { phase: 'thinking' },
    strip: sm({ phase: 'thinking', step: 'think', stepsSeen: ['think'] }) },
  { name: 'working', budget: 1900, glow: 'work', post: { phase: 'working', tasks: { done: 3, total: 7 }, filesChanged: 2, event: 'task-done' },
    strip: sm({ phase: 'working', tasks: seven(3, 3), step: 'edit', stepsSeen: ['think', 'read', 'edit'], filesChanged: 2 }) },
  { name: 'helpers', budget: 3000, glow: 'work', post: { phase: 'working', tasks: { done: 3, total: 7 }, filesChanged: 2, helpers: two, event: 'helper-start' },
    strip: sm({ phase: 'working', tasks: seven(3, 3), step: 'edit', stepsSeen: ['think', 'read', 'edit'], filesChanged: 2, helpers: { running: 2, total: 2 } }) },
  { name: 'waiting', budget: 2500, glow: 'wait', post: { phase: 'waiting', waitingFor: 'permission', tasks: { done: 4, total: 7 }, filesChanged: 2, helpers: two, event: 'needs-you' },
    strip: sm({ phase: 'waiting', waitingFor: 'permission', tasks: seven(4, 4), filesChanged: 2, helpers: { running: 2, total: 2 } }) },
  // Sky moments wait 1.6 s after their event (the strip's cue plays first), so
  // this shot needs more time: the aurora lasts 4 s from then.
  { name: 'done', budget: 3000, moment: true, post: { phase: 'done', tasks: { done: 7, total: 7 }, filesChanged: 3, helpers: twoDone, event: 'tasks-done' },
    strip: sm({ phase: 'done', lastTurnMs: 134000, tasks: seven(7, -1), filesChanged: 3, helpers: { running: 0, total: 2 } }) },
]

const prof = join(tmpdir(), 'cra-live-smoke-profile')
rmSync(prof, { recursive: true, force: true })
let seq = 0
let lastId = 0
for (const s of STEPS) {
  const payload = { ...base, seq: ++seq, ...s.post }
  const extra = Object.keys(payload).filter(k => !KEYS.includes(k) && k !== 'event' && k !== 'waitingFor')
  ok(extra.length === 0, `${s.name}: payload has only the mod's keys`)
  const r = await fetch(`${BASE}/live`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
  ok(r.status === 204, `${s.name}: POST /live -> ${r.status}`)
  const g = await (await fetch(`${BASE}/live?since=${lastId}`)).json()
  ok(g.state && g.state.phase === payload.phase && g.state.seq === seq, `${s.name}: GET /live state.phase = ${g.state && g.state.phase}`)
  if (payload.event) {
    ok(g.events.length === 1 && g.events[0].kind === payload.event && g.events[0].session === 'smoke-1', `${s.name}: one event '${payload.event}'`)
    lastId = g.lastId
  }
  ok(g.config && g.config.enabled === true && typeof g.now === 'number', `${s.name}: config and now are in the reply`)

  const strip = stripSvg(s.strip, { width: 396 })
  ok(strip.alt.startsWith('Claude status:'), `${s.name}: strip alt starts 'Claude status:' (the sky finds it by that)`)
  pages.set(`/smoke-${s.name}.html`, pageFor(strip, s.name))
  pages.set(`/frame-${s.name}.html`, frame(`/smoke-${s.name}.html#shot=${s.budget - 150}`))
  if (wantPng) {
    const png = join(OUT, `live-${s.name}.png`)
    // async: the server lives in this same process and must keep answering
    await promisify(execFile)(CHROME, ['--headless', '--disable-gpu', '--hide-scrollbars', '--window-size=420,820',
      `--virtual-time-budget=${s.budget}`, `--user-data-dir=${prof}`, `--screenshot=${png}`, `${BASE}/frame-${s.name}.html`],
    { timeout: 60000 })
    const st = existsSync(png) ? statSync(png) : null
    ok(st && st.mtimeMs >= RUN_START && st.size > 10240,
      `${s.name}: fresh screenshot over 10 KB (${st ? Math.round(st.size / 1024) + ' KB' : 'missing'}) ${png}`)
    // What the sky drew, as the page reported it just before the shot.
    const seen = reports.get(s.name)
    ok(seen && seen.sky === true, `${s.name}: the page has #cra-sky (${JSON.stringify(seen)})`)
    if (s.glow) ok(seen && seen.glow === s.glow, `${s.name}: floor light data-glow = '${s.glow}' (got '${seen && seen.glow}')`)
    if (s.moment) ok(seen && (seen.aurora || seen.met >= 1), `${s.name}: the sky shows its moment (aurora ${seen && seen.aurora}, ${seen && seen.met} meteors)`)
  }
}

// A bad post changes nothing; a repeat seq is ignored.
const before = (await (await fetch(`${BASE}/live`)).json()).state
const JSON_H = { 'content-type': 'application/json' }
ok((await fetch(`${BASE}/live`, { method: 'POST', headers: JSON_H, body: '{"v":2}' })).status === 400, 'bad version -> 400')
ok((await fetch(`${BASE}/live`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ ...base, seq: 2, phase: 'thinking' }) })).status === 204, 'old seq -> 204 (ignored)')
ok((await fetch(`${BASE}/live`, { method: 'POST', body: JSON.stringify({ ...base, seq: 999, phase: 'waiting' }) })).status === 403, 'not application/json -> 403')
const after = (await (await fetch(`${BASE}/live`)).json()).state
ok(after.phase === before.phase && after.seq === before.seq, 'state unchanged by the bad and the repeated post')

server.close()
rmSync(prof, { recursive: true, force: true })
console.log(fails ? `${fails} FAILED` : 'all passed')
process.exit(fails ? 1 : 0)
