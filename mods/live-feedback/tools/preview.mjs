#!/usr/bin/env node
// Renders every strip state and the helper cards to docs/preview/index.html
// and takes PNG screenshots with Chromium (headless), for people to judge.
//
//   node mods/live-feedback/tools/preview.mjs            (HTML + PNGs)
//   node mods/live-feedback/tools/preview.mjs --no-png   (HTML only)
//
// Chromium: CHROME_PATH, else tools/find-chromium.mjs (Playwright's own
// Chromium build). Never Chrome or Edge. No Chromium: HTML only, with a hint.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.removeAllListeners('warning') // quiet the "module type" note for art.ts
const here = dirname(fileURLToPath(import.meta.url))
const art = await import(pathToFileURL(join(here, '..', 'hooks', 'art.ts')).href)
const { stripSvg, helperCardSvg, helpersHeaderSvg, crabSheetSvg } = art

const root = resolve(here, '..', '..', '..')
const out = join(root, 'docs', 'preview')
mkdirSync(out, { recursive: true })
const WIDTHS = [320, 480, 800]
const SCALE = Number(process.env.PREVIEW_SCALE || 2)
let CHROME = process.env.CHROME_PATH || null
let chromeHint = 'Chromium not found, set CHROME_PATH'
if (!CHROME) {
  try {
    const finder = await import(new URL('../../../tools/find-chromium.mjs', import.meta.url).href)
    CHROME = finder.findChromium() || null
    if (finder.CHROMIUM_HINT) chromeHint = finder.CHROMIUM_HINT
  } catch {
    CHROME = null
  }
}
const wantPng = !process.argv.includes('--no-png')

// ---------------------------------------------------------------- sample data
const NOW = 1765500000000
const T = (label, status) => ({ label, status })
const seven = [
  T('Read the player code', 'completed'), T('Add the pause button', 'completed'), T('Wire the button up', 'completed'),
  T('Writing tests', 'in_progress'), T('Run the tests', 'pending'), T('Fix what fails', 'pending'), T('Write the notes', 'pending'),
]
const many = Array.from({ length: 14 }, (_, i) =>
  T(`Step ${i + 1} of the migration`, i < 9 ? 'completed' : i === 9 ? 'in_progress' : 'pending'))
many[9].label = 'Move the settings file'
const base = {
  phase: 'idle', mood: 'neutral', turnStartedAt: NOW - 134000, now: NOW, tasks: null, step: null, stepsSeen: [],
  helpers: { running: 0, total: 0 }, filesChanged: 0,
}
const S = (o) => ({ ...base, ...o })

const FIVE_FILES = ['extension.js', 'speak.py', 'notes.md', 'sky.js', 'buttons.js']
const STATES = [
  ['idle', 'Idle (quiet, one line, crab awake: your turn)', S({ turnStartedAt: null })],
  ['idle-receipt', 'Idle after a reply: the receipt stays until you come back', S({ lastTurnMs: 134000, filesChanged: 3, changedFiles: FIVE_FILES.slice(0, 3) })],
  ['ready-dozing', 'Ready, after a long quiet spell: the crab dozes (still z)', S({ lastTurnMs: 134000, filesChanged: 3, changedFiles: FIVE_FILES.slice(0, 3), dozing: true })],
  ['stopped', 'Stopped, as you asked (calm grey, pause sign)', S({ stopped: true, turnStartedAt: NOW - 20000, lastTurnMs: 20000 })],
  ['thinking', 'Thinking (no words from Claude yet)', S({ phase: 'thinking', turnStartedAt: NOW - 12000, step: 'think', stepsSeen: ['think'] })],
  ['thinking-now', 'Thinking, saying what about', S({ phase: 'thinking', turnStartedAt: NOW - 9000, step: 'think', stepsSeen: ['think'], nowText: 'Planning the pause button' })],
  ['working-now', 'Working, no task list, saying what it does', S({ phase: 'working', turnStartedAt: NOW - 41000, step: 'read', stepsSeen: ['think', 'read'], nowText: 'Reading extension.js' })],
  ['working-7', 'Working, 7 tasks, 3 done, 2 helpers', S({ phase: 'working', tasks: seven, helpers: { running: 2, total: 3 }, step: 'edit', stepsSeen: ['think', 'read', 'edit'] })],
  ['working-14', 'Working, 14 tasks (one bar with ticks)', S({ phase: 'working', turnStartedAt: NOW - 754000, tasks: many, helpers: { running: 1, total: 1 } })],
  ['working-trail', 'Working, no task list, no words: step trail at Edit', S({ phase: 'working', turnStartedAt: NOW - 41000, step: 'edit', stepsSeen: ['think', 'read', 'edit'] })],
  ['waiting-permission', 'Needs you: says what to approve and where', S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', tasks: seven, helpers: { running: 1, total: 1 } })],
  ['waiting-question', 'Needs you: says the question and where to answer', S({ phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?', step: 'think', stepsSeen: ['think', 'read'] })],
  ['waiting-permission-plain', 'Needs you: approve a step (no words from Claude Code)', S({ phase: 'waiting', waitingFor: 'permission', tasks: seven, helpers: { running: 1, total: 1 } })],
  ['waiting-question-plain', 'Needs you: answer a question (no words from Claude Code)', S({ phase: 'waiting', waitingFor: 'question', step: 'think', stepsSeen: ['think', 'read'] })],
  ['done', 'Done, 3 files changed', S({ phase: 'done', lastTurnMs: 134000, filesChanged: 3, tasks: seven.map((t) => ({ ...t, status: 'completed' })), helpers: { running: 0, total: 3 } })],
  ['done-trail', 'Done, no task list: one solid bar, the crab at its end, which files changed', S({ phase: 'done', lastTurnMs: 48000, filesChanged: 5, changedFiles: FIVE_FILES, step: 'reply', stepsSeen: ['think', 'read', 'edit', 'reply'] })],
  ['done-no-files', 'Done, no task list, nothing changed', S({ phase: 'done', lastTurnMs: 21000, changedFiles: [], step: 'reply', stepsSeen: ['think', 'read', 'reply'] })],
  ['done-trail-plain', 'Done, no task list (no file names given)', S({ phase: 'done', lastTurnMs: 48000, filesChanged: 1, step: 'reply', stepsSeen: ['think', 'read', 'edit', 'reply'] })],
  ['working-snag', 'Working with a snag: a step failed, Claude carries on (calm amber, not red)', S({ phase: 'working', turnStartedAt: NOW - 41000, step: 'run', stepsSeen: ['think', 'read', 'edit', 'run'], nowText: 'Running the tests', errorText: "That command didn't work" })],
  ['working-hour', 'A long turn: the clock past one hour (1:01:40)', S({ phase: 'working', turnStartedAt: NOW - 3700000, tasks: seven, helpers: { running: 1, total: 2 } })],
  ['working-trail-back', 'No task list: a Read after a Run, the crab stays at Run', S({ phase: 'working', turnStartedAt: NOW - 41000, step: 'read', stepsSeen: ['think', 'read', 'edit', 'run', 'read'] })],
  ['waiting-narrow-fresh', 'Needs you, first minute: "waiting 0:45", ticking (narrow: the question on line 2)', S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', waitingSince: NOW - 45000, waitingSinceText: '14:02', tasks: seven })],
  ['waiting-narrow-question', 'Needs you, a question: line 1 how to answer, line 2 the question whole', S({ phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?', waitingSince: NOW - 20000, waitingSinceText: '14:02', step: 'think', stepsSeen: ['think', 'read'] })],
  ['waiting-still', 'Needs you, after a minute: a still picture, "waiting since 14:02"', S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', waitingSince: NOW - 90000, waitingSinceText: '14:02', tasks: seven })],
  ['waiting-still-question', 'Needs you, a question, after a minute (still)', S({ phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?', waitingSince: NOW - 400000, waitingSinceText: '14:02', step: 'think', stepsSeen: ['think', 'read'] })],
  ['chat-46', 'Option, off by default: a "Chat 46% full" chip with a sun (beside the helpers chip from 440 px)', S({ phase: 'working', tasks: seven, helpers: { running: 2, total: 3 }, contextPct: 46, chatChip: true })],
  ['chat-82', 'Option, off by default: "Chat 82% full" with a cloud (narrow: one chip, the chat from 70%)', S({ phase: 'thinking', turnStartedAt: NOW - 12000, step: 'think', stepsSeen: ['think'], contextPct: 82, chatChip: true, helpers: { running: 0, total: 2 } })],
  ['chat-93', 'Chat 93% full, Done: the note says "chat nearly full" (no chip; the sky shows the fill)', S({ phase: 'done', lastTurnMs: 48000, filesChanged: 2, changedFiles: ['extension.js', 'speak.py'], step: 'reply', stepsSeen: ['think', 'read', 'edit', 'reply'], contextPct: 93 })],
  ['chat-93-idle', 'Chat 93% full, your turn: the receipt ends with "chat nearly full"', S({ lastTurnMs: 134000, filesChanged: 3, changedFiles: FIVE_FILES.slice(0, 3), contextPct: 93 })],
  ['error', 'Something went wrong', S({ phase: 'error', errorText: 'the request failed', step: 'run', stepsSeen: ['think', 'read', 'edit', 'run'] })],
  ['mood-bad', 'Mood bad (cooler colour, crab droops)', S({ phase: 'working', mood: 'bad', tasks: seven, helpers: { running: 0, total: 0 } })],
  ['long-text', 'Long words are cut with an ellipsis', S({ phase: 'error', errorText: 'The command "npm run build -- --watch --verbose" exited with code 1 after printing a very long message <and> some "quotes" & marks', tasks: [T('A task with a really very long name that goes on and on past the edge of any strip', 'in_progress'), T('Short', 'pending')], helpers: { running: 12, total: 12 } })],
]

const H = (o) => ({ startedAt: NOW - 42000, tokens: 12345, cost: 0.03, samples: [0, 800, 1900, 2600, 4100, 5200, 7400, 9100, 10300, 12345], ...o })
const HELPERS = [
  H({ id: 'a1', title: 'Explore the codebase', role: 'explorer', type: 'Explore', model: 'claude-haiku-4-5', status: 'running', activity: 'Reading src/player.ts' }),
  H({ id: 'a2', title: 'Review the change', role: 'reviewer', model: 'claude-sonnet-4-5', status: 'running', startedAt: NOW - 65000, tokens: 31000, cost: 0.11, samples: [0, 3000, 9000, 12000, 18000, 21000, 26000, 31000] }),
  H({ id: 'a3', title: 'Run the tests', role: 'tester', model: 'claude-sonnet-4-5', status: 'done', startedAt: NOW - 120000, endedAt: NOW - 62000, tokens: 8200, cost: 0.02 }),
  H({ id: 'a4', title: 'Fix the parser bug in the settings loader', role: 'developer', model: 'claude-opus-5-5', status: 'running', startedAt: NOW - 754000, tokens: 152000, cost: 1.24 }),
  H({ id: 'a5', title: 'Design the pause icon', role: 'designer', model: 'claude-sonnet-4-5', status: 'failed', startedAt: NOW - 90000, endedAt: NOW - 60000, tokens: 2100, cost: 0.004, samples: [0, 900, 2100] }),
  H({ id: 'a6', title: 'Plan the migration', role: 'planner', model: 'claude-opus-5-5', status: 'done', startedAt: NOW - 300000, endedAt: NOW - 100000, tokens: 46000, cost: 0.38 }),
  H({ id: 'a7', title: 'General helper with no model and no samples', role: 'general', status: 'stopped', startedAt: NOW - 30000, endedAt: NOW - 20000, tokens: 0, samples: [] }),
]

// What each helper found, on finished cards
const FOUND = [
  H({ id: 'f1', title: 'Review the change', role: 'reviewer', model: 'claude-sonnet-4-5', status: 'done', startedAt: NOW - 120000, endedAt: NOW - 30000, tokens: 31000, cost: 0.11, found: '2 bugs in the pause button, both small' }),
  H({ id: 'f2', title: 'Explore the codebase', role: 'explorer', model: 'claude-haiku-4-5', status: 'done', startedAt: NOW - 90000, endedAt: NOW - 40000, found: 'The player lives in scripts/speak.py; the button code is in inject/buttons.js, and the settings are read in three places' }),
  H({ id: 'f3', title: 'Run the tests', role: 'tester', model: 'claude-sonnet-4-5', status: 'failed', startedAt: NOW - 60000, endedAt: NOW - 20000, tokens: 5200, cost: 0.02, found: 'Could not start the test server' }),
  H({ id: 'f4', title: 'Design the pause icon', role: 'designer', status: 'stopped', startedAt: NOW - 30000, endedAt: NOW - 20000, tokens: 900, found: 'Stopped early' }),
]
// The running card: still by default; the older moving one kept as an alternative
const RUNNING = HELPERS[0]
// A helper blocked on the person (a permission prompt): calm amber "Needs you", still
const WAITING = [
  H({ id: 'w1', title: 'Find the settings code', role: 'explorer', type: 'Explore', model: 'claude-haiku-4-5', status: 'running', startedAt: NOW - 116000, activity: 'Searching files', waiting: true, waitingText: 'OK to search files?' }),
  H({ id: 'w2', title: 'Review the change', role: 'reviewer', model: 'claude-sonnet-4-5', status: 'running', startedAt: NOW - 65000, tokens: 31000, cost: 0.11, waiting: true }),
  HELPERS[1],
]

// ---------------------------------------------------------------- html
const img = (r, w) =>
  `<img width="${w}" height="${Math.round((r.height * w) / w)}" alt="${r.alt.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}">`

const css = `body{margin:0;background:#1f1f1f;color:#ccc;font:14px "Segoe UI",system-ui,sans-serif}
main{padding:20px 24px}h1{font-size:20px;color:#eee;margin:0 0 4px}h2{font-size:15px;color:#ddd;margin:22px 0 8px;font-weight:600}
.row{display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap}.w{color:#888;font-size:12px;margin:2px 0 4px}
img{display:block}.stack img{margin-bottom:8px}.note{color:#999;max-width:820px}
nav{position:sticky;top:0;z-index:2;background:#1f1f1fee;padding:8px 0 10px;display:flex;flex-wrap:wrap;gap:6px 14px;border-bottom:1px solid #333}
nav a{color:#cfd3da;text-decoration:none;font-size:14px;border:1px solid #3a3a3a;border-radius:7px;padding:3px 10px}nav a:hover{border-color:#777}
.shots{display:flex;flex-wrap:wrap;gap:18px}.shots figure{margin:0;width:300px}.shots img{width:300px;height:auto;border:1px solid #333;border-radius:8px}
.shots figcaption{font-size:14px;color:#cfd3da;margin-top:6px;line-height:1.4}`

function stripBlock(name, label, model) {
  let s = `<section id="${name}"><h2>${label}</h2><div class="stack">`
  for (const w of WIDTHS) s += `<div class="w">${w} px</div>${img(stripSvg(model, { width: w }), w)}`
  return s + '</div></section>'
}
function cardsBlock(w, list, header = true) {
  let s = `<div class="stack"><div class="w">${w} px</div>${header ? img(helpersHeaderSvg(list, { width: w }), w) : ''}`
  for (const x of list) s += img(helperCardSvg(x, { width: w, now: NOW }), w)
  return s + '</div>'
}
function movingBlock(w) {
  return `<div class="stack"><div class="w">${w} px · the agreed look: still (the pane redraws the clock while it runs)</div>${img(helperCardSvg(RUNNING, { width: w, now: NOW }), w)}` +
    `<div class="w">Alternative: moving card (bobbing crab, gliding pill, ticking clock)</div>${img(helperCardSvg(RUNNING, { width: w, now: NOW, moving: true }), w)}</div>`
}
// "Ready · your turn": awake (the default) and dozing, side by side
const READY = [['Awake: your turn', STATES.find((x) => x[0] === 'idle-receipt')[2]], ['Dozing: a long quiet spell', STATES.find((x) => x[0] === 'ready-dozing')[2]]]
function readyBlock() {
  return `<div class="row">${READY.map(([l, m]) => `<div class="stack"><div class="w">${l}</div>${WIDTHS.slice(0, 2).map((w) => `<div class="w">${w} px</div>${img(stripSvg(m, { width: w }), w)}`).join('')}</div>`).join('')}</div>`
}

// Screenshots made by the other tools; shown only when the file exists.
const SKY_SHOTS = [
  ['sky-ctx05.png', 'Chat 5% full: a few still stars'], ['sky-ctx40.png', 'Chat 40% full: more stars'],
  ['sky-ctx70.png', 'Chat 70% full: a faint Milky Way'], ['sky-ctx90.png', 'Chat 90% full: a warm glow'],
  ['sky-ctx97.png', 'Chat 97% full: a red glow, time to start fresh'], ['sky-thinking.png', 'Thinking: a soft lilac light on the strip'],
  ['sky-waiting.png', 'Needs you: a steady amber light at the message box'], ['sky-helpers.png', 'Helpers: one small star group each'],
  ['sky-reply-done.png', 'Reply done, strip hidden: a shooting star flies only through clear sky; this busy chat has none, so all stays still'], ['sky-shower.png', 'All tasks done: a soft green aurora (up to 3 meteors, only where they cross no text; none here)'],
  ['sky-mood-bad.png', 'Mood bad: cooler and a little dimmer'], ['sky-typing.png', 'You are typing: everything holds still'],
]
const LIVE_SHOTS = [
  ['live-thinking.png', '1. Thinking'], ['live-working.png', '2. Working, task 4 of 7 (event task-done)'],
  ['live-helpers.png', '3. Two helpers start (event helper-start)'], ['live-waiting.png', '4. Needs you: approve a step (event needs-you)'],
  ['live-done.png', '5. Done, all 7 tasks (event tasks-done: aurora, 1.6 s after the strip hops)'],
]
function shotsBlock(id, title, list) {
  const have = list.filter(([f]) => existsSync(join(out, f)))
  if (!have.length) return `<section id="${id}"><h2>${title}</h2><p class="note">No screenshots yet.</p></section>`
  return `<section id="${id}"><h2>${title}</h2><div class="shots">${have.map(([f, c]) => `<figure><img src="${f}" alt="${c}"><figcaption>${c}</figcaption></figure>`).join('')}</div></section>`
}

const sections = STATES.map(([n, l, m]) => stripBlock(n, l, m)).join('')
const cards = WIDTHS.map((w) => cardsBlock(w, HELPERS)).join('')
const five = HELPERS.slice(0, 5)
const index = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Live feedback preview</title><style>${css}</style></head><body><main>
<h1>Live feedback: every state</h1><nav><a href="#idle">Strip states</a><a href="#ready-awake">Ready: awake / dozing</a><a href="#helpers">Helper cards</a><a href="#cards-found">Found</a><a href="#cards-moving">Still / moving card</a><a href="#cards-waiting">Needs you</a><a href="#headers">Helpers header</a><a href="#crabs">Crabs</a><a href="#sky">Sky</a><a href="#live">End to end</a></nav><p class="note">Made by mods/live-feedback/tools/preview.mjs from hooks/art.ts. Each picture is the real SVG drawn as an image, as VS Code draws it. Background #1f1f1f like the panel.</p>
${sections}
<section id="ready-awake"><h2>Ready · your turn: awake (default) and dozing, side by side</h2>${readyBlock()}</section>
<section id="helpers"><h2>Helper cards: every role, running / done / failed / stopped</h2><div class="row">${cards}</div></section>
<section id="cards-found"><h2>Helper cards say what each helper found</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, FOUND, false)).join('')}</div></section>
<section id="cards-moving"><h2>A running helper card: still (default) and the alternative moving card</h2><div class="row">${[320, 480].map((w) => movingBlock(w)).join('')}</div></section>
<section id="cards-waiting"><h2>A helper that waits for you: amber "Needs you", still (with and without words)</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, WAITING)).join('')}</div></section>
<section id="headers"><h2>Helpers header: 0 and 5 helpers</h2><div class="stack">${WIDTHS.map((w) => `<div class="w">${w} px</div>${img(helpersHeaderSvg([], { width: w }), w)}${img(helpersHeaderSvg(five, { width: w }), w)}`).join('')}</div></section>
<section id="crabs"><h2>Crab poses and costumes</h2>${img(crabSheetSvg({ width: 800 }), 800)}</section>
${shotsBlock('sky', 'The sky behind the chat (vscode-extension/test/sky-demo.html)', SKY_SHOTS)}
${shotsBlock('live', 'End to end: real server, real sky, real strip (vscode-extension/test/live-smoke.mjs)', LIVE_SHOTS)}
</main></body></html>`
writeFileSync(join(out, 'index.html'), index)
console.log('wrote', join(out, 'index.html'))

// ---------------------------------------------------------------- screenshots
if (!wantPng) process.exit(0)
if (!CHROME || !existsSync(CHROME)) {
  console.log(CHROME ? `Chromium not found at ${CHROME}. Check CHROME_PATH. Pictures skipped.` : chromeHint)
  process.exit(0)
}
const tmp = join(tmpdir(), 'live-feedback-preview')
rmSync(tmp, { recursive: true, force: true })
mkdirSync(tmp, { recursive: true })

function shoot(name, html, width, height, extra = []) {
  const page = join(tmp, `${name}.html`)
  writeFileSync(page, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}body{padding:14px}</style></head><body>${html}</body></html>`)
  const png = join(out, `${name}.png`)
  execFileSync(CHROME, [
    '--headless', '--disable-gpu', '--hide-scrollbars', `--force-device-scale-factor=${SCALE}`,
    `--window-size=${width},${height}`, '--virtual-time-budget=900', `--user-data-dir=${join(tmp, 'profile')}`,
    ...extra, `--screenshot=${png}`, pathToFileURL(page).href,
  ], { stdio: 'ignore', timeout: 60000 })
  console.log('png', png)
}

for (const [n, l, m] of STATES) {
  let html = `<h2 style="margin-top:0">${l}</h2>`
  let h = 60
  for (const w of WIDTHS) {
    const r = stripSvg(m, { width: w })
    html += `<div class="w">${w} px</div>${img(r, w)}<div style="height:8px"></div>`
    h += r.height + 30
  }
  shoot(`strip-${n}`, html, 860, h)
}
// still picture under reduced motion (the timer must still read 2:14)
{
  const m = STATES.find((s) => s[0] === 'working-7')[2]
  const r = stripSvg(m, { width: 480 })
  shoot('strip-reduced-motion', `<h2 style="margin-top:0">Reduced motion: still, timer reads 2:14</h2>${img(r, 480)}`, 540, r.height + 200, ['--force-prefers-reduced-motion'])
}
for (const w of WIDTHS) {
  const list = HELPERS
  let h = 140 + 30 + list.length * 96
  shoot(`cards-${w}`, `<h2 style="margin-top:0">Helper cards at ${w} px</h2>${cardsBlock(w, list)}`, w + 40, h)
}
shoot('strip-ready-awake-dozing', `<h2 style="margin-top:0">Ready · your turn: awake (default) and dozing</h2>${readyBlock()}`, 1080, 240)
shoot('cards-found', `<h2 style="margin-top:0">Helper cards say what each helper found</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, FOUND, false)).join('')}</div>`, 900, 140 + FOUND.length * 96)
shoot('cards-waiting', `<h2 style="margin-top:0">A helper that waits for you: amber "Needs you", still</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, WAITING)).join('')}</div>`, 900, 140 + 30 + WAITING.length * 96)
shoot('cards-moving', `<h2 style="margin-top:0">Running helper card: still (default) and Alternative: moving card</h2><div class="row">${[320, 480].map((w) => movingBlock(w)).join('')}</div>`, 900, 330)
{
  let html = '<h2 style="margin-top:0">Helpers header: 0 and 5 helpers</h2>'
  for (const w of WIDTHS) html += `<div class="w">${w} px</div>${img(helpersHeaderSvg([], { width: w }), w)}${img(helpersHeaderSvg(five, { width: w }), w)}`
  shoot('cards-header', html, 860, 60 + WIDTHS.length * 100)
  const sheet = crabSheetSvg({ width: 800 })
  shoot('cards-crabs', `<h2 style="margin-top:0">Crab poses and costumes</h2>${img(sheet, 800)}`, 840, sheet.height + 80)
}
rmSync(tmp, { recursive: true, force: true })
