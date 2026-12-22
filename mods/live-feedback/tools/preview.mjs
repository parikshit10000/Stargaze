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
const WIDTHS = [320, 480, 800, 1555]
const CARD_WIDTHS = [320, 480, 800]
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
const FACTS = { read: 4, changed: 2, ran: 3, failed: 1 }
const NAMES = { changedFiles: FIVE_FILES.slice(0, 2), filesChanged: 2 }
const MIN = 60000
const LOOP = { kind: 'self-paced', round: 8, nextAt: NOW + 150000, rounds: ['quiet', 'quiet', 'changed', 'quiet', 'quiet', 'quiet', 'changed', 'quiet'], failedInRow: 0 }
const OTHERS = { chats: [
  { session: 'a', title: 'Fix login', pose: 'hammer' }, { session: 'b', title: 'Trip plan', pose: 'wave' },
  { session: 'c', title: 'Shop site', pose: 'cheer' }, { session: 'd', title: 'Notes', pose: 'asleep' },
  { session: 'e', title: 'Mail check', pose: 'clock' }, { session: 'f', title: 'Price research', pose: 'search' }], more: 3 }
const waitQ = { phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?' }
const STATES = [
  // working: one pose per kind of step
  ['think', 'Thinking', S({ phase: 'thinking', turnStartedAt: NOW - 12000 })],
  ['read', 'Working: reading', S({ phase: 'working', turnStartedAt: NOW - 41000, doing: 'read', nowText: 'Reading extension.js', facts: { read: 1, changed: 0, ran: 0, failed: 0 } })],
  ['hammer', 'Working: changing files, one step failed', S({ phase: 'working', turnStartedAt: NOW - 80000, doing: 'hammer', nowText: 'Editing extension.js', facts: FACTS })],
  ['type', 'Working: running a command', S({ phase: 'working', doing: 'type', nowText: 'Running the tests', facts: { read: 4, changed: 2, ran: 3, failed: 0 } })],
  ['search', 'Working: searching', S({ phase: 'working', doing: 'search', nowText: 'Searching for the pause button', facts: { read: 1, changed: 0, ran: 0, failed: 0 } })],
  ['eta-likely', 'How much longer: learned from past jobs', S({ phase: 'working', turnStartedAt: NOW - 80000, doing: 'hammer', nowText: 'Editing extension.js', facts: FACTS, eta: { long: 'likely under 10 min more', short: 'under 10 min' } })],
  ['eta-limit', 'How much longer: a time limit the person gave', S({ phase: 'working', turnStartedAt: NOW - 480000, doing: 'type', nowText: 'Running the tests', facts: FACTS, eta: { long: '12 min left of your 20 min', short: '12 min left' } })],
  ['tasks-7', 'A task list: one segment per task, the only bar', S({ phase: 'working', doing: 'hammer', nowText: 'Editing player.js', tasks: seven, facts: FACTS, helpers: { running: 2, total: 3 } })],
  ['tasks-14', '14 tasks', S({ phase: 'working', turnStartedAt: NOW - 754000, doing: 'type', nowText: 'Running the tests', tasks: many })],
  ['quiet', 'No news for 3 minutes', S({ phase: 'working', turnStartedAt: NOW - 5 * MIN, doing: 'type', nowText: 'Running the tests', quietMin: 3, facts: FACTS })],
  ['repeats', 'The same step failed 3 times: dizzy', S({ phase: 'working', turnStartedAt: NOW - 5 * MIN, doing: 'type', nowText: 'Running the tests', repeats: 3, facts: { ...FACTS, failed: 3 } })],
  ['snag', 'A step failed, Claude carries on (slumps for 2 s)', S({ phase: 'working', turnStartedAt: NOW - 41000, reaction: 'slump', nowText: 'Running the tests', errorText: "That command didn't work", facts: FACTS })],
  ['hour', 'A long turn: the clock past one hour', S({ phase: 'working', turnStartedAt: NOW - 3700000, doing: 'read', nowText: 'Reading the notes', tasks: seven })],
  // the person's turn
  ['ask-permission', 'Needs you: yes or no', S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', waitingSince: NOW - 45000, waitingSinceText: '14:02', tasks: seven })],
  ['ask-question', 'Needs you: a question', S({ ...waitQ, waitingSince: NOW - 20000, waitingSinceText: '14:02' })],
  ['ask-still', 'Needs you, after a minute: a still picture', S({ ...waitQ, waitingSince: NOW - 400000, waitingSinceText: '14:02' })],
  ['ask-plain', 'Needs you, no words given', S({ phase: 'waiting', waitingFor: 'permission' })],
  ['plan', 'A plan is ready', S({ phase: 'waiting', waitingFor: 'permission', planReady: true, waitingText: 'Plan: a bigger crab in one fixed spot', waitingSince: NOW - 20000 })],
  // results
  ['done', 'Done, with facts and file names', S({ phase: 'done', lastTurnMs: 134000, facts: FACTS, ...NAMES })],
  ['done-tasks', 'Done, with a task list', S({ phase: 'done', lastTurnMs: 134000, facts: { ...FACTS, failed: 0 }, tasks: seven.map((t) => ({ ...t, status: 'completed' })), helpers: { running: 0, total: 3 } })],
  ['done-none', 'Done, nothing changed', S({ phase: 'done', lastTurnMs: 21000, changedFiles: [] })],
  ['done-full', 'Done, chat 93% full', S({ phase: 'done', lastTurnMs: 48000, facts: FACTS, ...NAMES, contextPct: 93 })],
  ['error', 'Something went wrong', S({ phase: 'error', errorText: 'The request failed', facts: FACTS })],
  // loops
  ['loop-wait', 'A loop waits: next check, counting down', S({ loop: LOOP, lastTurnMs: 30000 })],
  ['loop-run', 'A loop round runs', S({ phase: 'working', turnStartedAt: NOW - 20000, doing: 'read', nowText: 'Checking the build', loop: { ...LOOP, round: 9, nextAt: null }, facts: FACTS })],
  ['loop-unknown', 'A loop is on, the next time is not known', S({ phase: 'done', lastTurnMs: 20000, loop: { ...LOOP, nextAt: null } })],
  ['loop-fixed', 'A fixed-time loop: "checked", never "quiet"', S({ loop: { ...LOOP, kind: 'fixed', rounds: [...LOOP.rounds, 'failed'], round: 9, nextAt: NOW + 3000000 } })],
  ['loop-failing', 'Three rounds failed in a row', S({ loop: { ...LOOP, rounds: ['quiet', 'changed', 'failed', 'failed', 'failed'], round: 5, failedInRow: 3 } })],
  // rest
  ['ready', 'Ready, a new chat', S({ turnStartedAt: null })],
  ['ready-last', 'Ready, after a reply', S({ lastTurnMs: 134000, facts: FACTS, ...NAMES })],
  ['ready-full', 'Ready, chat 93% full', S({ lastTurnMs: 134000, facts: FACTS, ...NAMES, contextPct: 93 })],
  ['recap', 'Where was I? After 10 minutes away', S({ lastTurnMs: 134000, recap: { asked: 'Add a pause button to the player', changed: 3, next: 'run the tests' } })],
  ['asleep', 'Resting after a long quiet spell', S({ lastTurnMs: 134000, facts: FACTS, ...NAMES, dozing: true })],
  ['stopped', 'Stopped, as you asked', S({ stopped: true, lastTurnMs: 20000 })],
  // extras at the right
  ['limit', 'Usage over 75%', S({ phase: 'working', doing: 'hammer', nowText: 'Editing player.js', facts: FACTS, limit: { pct: 82, resets: '3:00 PM' } })],
  ['others', 'Other open chats: the one that waves needs you', S({ phase: 'working', doing: 'read', nowText: 'Reading extension.js', facts: FACTS, others: OTHERS })],
  ['others-ready', 'Other chats while this one rests', S({ lastTurnMs: 134000, facts: FACTS, others: { chats: OTHERS.chats.slice(0, 2), more: 0 } })],
  ['chat-chip', 'Option, off by default: a "Chat 46% full" chip', S({ phase: 'working', doing: 'read', nowText: 'Reading extension.js', helpers: { running: 2, total: 3 }, contextPct: 46, chatChip: true })],
  ['long-text', 'Long words are cut with an ellipsis', S({ phase: 'error', errorText: 'The command "npm run build -- --watch --verbose" exited with code 1 after printing a very long message <and> some "quotes" & marks', helpers: { running: 12, total: 12 } })],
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
const cards = CARD_WIDTHS.map((w) => cardsBlock(w, HELPERS)).join('')
const five = HELPERS.slice(0, 5)
const index = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Live feedback preview</title><style>${css}</style></head><body><main>
<h1>Live feedback: every state</h1><nav><a href="#think">Strip states</a><a href="#helpers">Helper cards</a><a href="#cards-found">Found</a><a href="#cards-waiting">Needs you</a><a href="#headers">Helpers header</a><a href="#crabs">Crabs</a><a href="#sky">Sky</a><a href="#live">End to end</a></nav><p class="note">Made by mods/live-feedback/tools/preview.mjs from hooks/art.ts. Each picture is the real SVG drawn as an image, as VS Code draws it. Background #1f1f1f like the panel.</p>
${sections}
<section id="helpers"><h2>Helper cards: every role, running / done / failed / stopped</h2><div class="row">${cards}</div></section>
<section id="cards-found"><h2>Helper cards say what each helper found</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, FOUND, false)).join('')}</div></section>
<section id="cards-waiting"><h2>A helper that waits for you: amber "Needs you", still (with and without words)</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, WAITING)).join('')}</div></section>
<section id="headers"><h2>Helpers header: 0 and 5 helpers</h2><div class="stack">${WIDTHS.map((w) => `<div class="w">${w} px</div>${img(helpersHeaderSvg([], { width: w }), w)}${img(helpersHeaderSvg(five, { width: w }), w)}`).join('')}</div></section>
<section id="crabs"><h2>Crab poses and what each one means</h2>${img(crabSheetSvg({ width: 800 }), 800)}</section>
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
  shoot(`strip-${n}`, html, 1600, h)
}
// still picture under reduced motion (the timer must still read 2:14)
{
  const m = STATES.find((s) => s[0] === 'tasks-7')[2]
  const r = stripSvg(m, { width: 480 })
  shoot('strip-reduced-motion', `<h2 style="margin-top:0">Reduced motion: still, timer reads 2:14</h2>${img(r, 480)}`, 540, r.height + 200, ['--force-prefers-reduced-motion'])
}
for (const w of CARD_WIDTHS) {
  const list = HELPERS
  let h = 140 + 30 + list.length * 96
  shoot(`cards-${w}`, `<h2 style="margin-top:0">Helper cards at ${w} px</h2>${cardsBlock(w, list)}`, w + 40, h)
}
shoot('cards-found', `<h2 style="margin-top:0">Helper cards say what each helper found</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, FOUND, false)).join('')}</div>`, 900, 140 + FOUND.length * 96)
shoot('cards-waiting', `<h2 style="margin-top:0">A helper that waits for you: amber "Needs you", still</h2><div class="row">${[320, 480].map((w) => cardsBlock(w, WAITING)).join('')}</div>`, 900, 140 + 30 + WAITING.length * 96)
{
  let html = '<h2 style="margin-top:0">Helpers header: 0 and 5 helpers</h2>'
  for (const w of WIDTHS) html += `<div class="w">${w} px</div>${img(helpersHeaderSvg([], { width: w }), w)}${img(helpersHeaderSvg(five, { width: w }), w)}`
  shoot('cards-header', html, 1600, 60 + WIDTHS.length * 100)
  const sheet = crabSheetSvg({ width: 800 })
  shoot('cards-crabs', `<h2 style="margin-top:0">Crab poses and what each one means</h2>${img(sheet, 800)}`, 840, sheet.height + 80)
}
rmSync(tmp, { recursive: true, force: true })
