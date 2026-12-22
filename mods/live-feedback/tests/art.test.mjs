// Plain node checks for hooks/art.ts (no test runner needed):
//   NODE_PATH=<folder with node_modules/jsdom> node mods/live-feedback/tests/art.test.mjs
// Without jsdom the XML parse check is skipped (and says so).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.removeAllListeners('warning') // quiet the "module type" note for art.ts
const here = dirname(fileURLToPath(import.meta.url))
const art = await import(pathToFileURL(join(here, '..', 'hooks', 'art.ts')).href)
const { stripSvg, helperCardSvg, helpersHeaderSvg, shortModel, fmtClock, fmtTokens, STATE_COLOURS, POSES, poseOf } = art

let parse = null
try {
  const require = createRequire(import.meta.url)
  const { JSDOM } = require('jsdom')
  const { window } = new JSDOM('')
  parse = (s) => new window.DOMParser().parseFromString(s, 'image/svg+xml')
} catch {
  console.log('note: jsdom not found (set NODE_PATH); XML parse checks skipped')
}

let passed = 0
const failures = []
function check(name, fn) {
  try { fn(); passed++ } catch (e) { failures.push(`${name}: ${e.message}`) }
}

const NOW = 1765500000000
const T = (label, status) => ({ label, status })
const seven = [T('a', 'completed'), T('b', 'completed'), T('c', 'completed'), T('Writing tests', 'in_progress'), T('e', 'pending'), T('f', 'pending'), T('g', 'pending')]
const many = Array.from({ length: 15 }, (_, i) => T(`t${i}`, i < 6 ? 'completed' : i === 6 ? 'in_progress' : 'pending'))
const base = { phase: 'idle', mood: 'neutral', turnStartedAt: NOW - 134000, now: NOW, tasks: null, step: null, stepsSeen: [], helpers: { running: 0, total: 0 }, filesChanged: 0 }
const S = (o) => ({ ...base, ...o })
const MODELS = {
  idle: S({ turnStartedAt: null }),
  thinking: S({ phase: 'thinking', step: 'think', stepsSeen: ['think'] }),
  working7: S({ phase: 'working', tasks: seven, helpers: { running: 2, total: 3 } }),
  working15: S({ phase: 'working', tasks: many }),
  trail: S({ phase: 'working', step: 'edit', stepsSeen: ['think', 'read', 'edit'] }),
  permission: S({ phase: 'waiting', waitingFor: 'permission', tasks: seven }),
  question: S({ phase: 'waiting', waitingFor: 'question' }),
  other: S({ phase: 'waiting', waitingFor: 'other' }),
  done: S({ phase: 'done', lastTurnMs: 134000, filesChanged: 3, tasks: seven.map((t) => ({ ...t, status: 'completed' })) }),
  doneTrail: S({ phase: 'done', lastTurnMs: 5000, stepsSeen: ['think', 'reply'] }),
  error: S({ phase: 'error', errorText: 'A step failed: Bash' }),
  bad: S({ phase: 'working', mood: 'bad', tasks: seven }),
  badIdle: S({ mood: 'bad', turnStartedAt: null }),
  longTime: S({ phase: 'working', turnStartedAt: NOW - 3723000 }),
  // round 1: plain words for what is going on
  stopped: S({ stopped: true, lastTurnMs: 20000 }),
  stoppedBad: S({ stopped: true, mood: 'bad' }),
  receipt: S({ lastTurnMs: 134000, filesChanged: 3, changedFiles: ['src/extension.js', 'scripts\\speak.py', 'notes.md'] }),
  receiptNoFiles: S({ lastTurnMs: 134000, changedFiles: [] }),
  workingNow: S({ phase: 'working', step: 'read', stepsSeen: ['think', 'read'], nowText: 'Reading speak.py' }),
  thinkingNow: S({ phase: 'thinking', step: 'think', stepsSeen: ['think'], nowText: 'Planning the pause button' }),
  permissionText: S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?' }),
  questionText: S({ phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?' }),
  otherText: S({ phase: 'waiting', waitingFor: 'other', waitingText: 'A dialog is open' }),
  doneFiles: S({ phase: 'done', lastTurnMs: 5000, filesChanged: 5, changedFiles: ['extension.js', 'speak.py', 'notes.md', 'sky.js', 'buttons.js'], stepsSeen: ['think', 'read', 'edit', 'reply'] }),
  doneNoFiles: S({ phase: 'done', lastTurnMs: 5000, changedFiles: [], stepsSeen: ['think', 'reply'] }),
  // round 2
  session: S({ phase: 'working', session: 'abc-123', tasks: seven }),
  dozing: S({ turnStartedAt: null, dozing: true }),
  receiptDozing: S({ lastTurnMs: 134000, filesChanged: 1, changedFiles: ['a.js'], dozing: true }),
  snag: S({ phase: 'working', step: 'run', stepsSeen: ['think', 'read', 'run'], nowText: 'Running the tests', errorText: 'A step failed: Bash' }),
  waitFresh: S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', waitingSince: NOW - 30000, waitingSinceText: '14:02' }),
  waitLong: S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to edit extension.js?', waitingSince: NOW - 90000, waitingSinceText: '14:02' }),
  waitQuestion: S({ phase: 'waiting', waitingFor: 'question', waitingText: 'Claude asks: Which colour should the pause button be?', waitingSince: NOW - 90000, waitingSinceText: '14:02', tasks: seven }),
  chat46: S({ phase: 'working', tasks: seven, contextPct: 46, chatChip: true, helpers: { running: 2, total: 2 } }),
  chat82: S({ phase: 'thinking', step: 'think', stepsSeen: ['think'], contextPct: 82, chatChip: true }),
  chat93: S({ phase: 'done', lastTurnMs: 5000, filesChanged: 1, changedFiles: ['a.js'], stepsSeen: ['think', 'edit', 'reply'], contextPct: 93 }),
  chat93idle: S({ lastTurnMs: 134000, filesChanged: 1, changedFiles: ['a.js'], contextPct: 93 }),
  hour: S({ phase: 'working', turnStartedAt: NOW - 3700000, tasks: seven }),
}
const NASTY = `<script>alert("x")</script> & 'quotes' "dq" \u0001\u0007 back\\slash ]]> <!-- -- --> \uD800 end`
const helper = (o = {}) => ({ id: 'h1', title: 'Explore the codebase', role: 'explorer', model: 'claude-haiku-4-5', status: 'running', startedAt: NOW - 42000, tokens: 12345, cost: 0.03, samples: [1, 5, 9, 12345], ...o })
const ROLES = ['explorer', 'reviewer', 'tester', 'developer', 'designer', 'planner', 'general']
const STATUSES = ['running', 'done', 'failed', 'stopped']

function allOutputs() {
  const out = []
  for (const [k, m] of Object.entries(MODELS)) for (const w of [280, 320, 480, 800, 900, 1600]) out.push([`strip ${k} @${w}`, stripSvg(m, { width: w })])
  for (const r of ROLES) for (const s of STATUSES) for (const w of [280, 480, 900]) out.push([`card ${r}/${s} @${w}`, helperCardSvg(helper({ role: r, status: s, endedAt: NOW - 1000 }), { width: w, now: NOW })])
  for (const s of STATUSES) for (const w of [280, 480, 900]) out.push([`card found ${s} @${w}`, helperCardSvg(helper({ status: s, endedAt: NOW - 1000, found: s === 'done' ? '3 bugs in the parser' : 'Stopped early' }), { width: w, now: NOW })])
  for (const w of [280, 480, 900]) out.push([`card waiting @${w}`, helperCardSvg(helper({ waiting: true, waitingText: 'OK to search files?' }), { width: w, now: NOW })])
  out.push(['header 0', helpersHeaderSvg([], { width: 320 })])
  out.push(['header 5', helpersHeaderSvg(ROLES.slice(0, 5).map((r, i) => helper({ id: `h${i}`, role: r, status: STATUSES[i % 4] })), { width: 480 })])
  out.push(['strip nasty', stripSvg(S({ phase: 'error', errorText: NASTY, tasks: [T(NASTY, 'in_progress')] }), { width: 480 })])
  out.push(['card nasty', helperCardSvg(helper({ title: NASTY, activity: NASTY, model: NASTY }), { width: 480, now: NOW })])
  out.push(['card nasty found', helperCardSvg(helper({ status: 'done', endedAt: NOW, found: NASTY }), { width: 480, now: NOW })])
  out.push(['strip nasty wait', stripSvg(S({ phase: 'waiting', waitingFor: 'question', waitingText: NASTY, waitingSince: NOW - 90000, waitingSinceText: NASTY, session: NASTY }), { width: 320 })])
  return out
}
const outputs = allOutputs()

// ---- shape of every output
for (const [name, r] of outputs) {
  check(`${name}: shape`, () => {
    assert.equal(typeof r.svg, 'string')
    assert.equal(typeof r.alt, 'string')
    assert.ok(r.alt.length > 0)
    assert.ok(Number.isFinite(r.height) && r.height > 0)
    assert.match(r.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"(?: width="\d+" height="\d+")? viewBox="0 0 \d+ \d+">/)
    const head = r.svg.slice(0, r.svg.indexOf('>'))
    const low = /^strip /.test(name) && r.height === 68 // the wait in a wide panel names its size
    assert.equal(/\swidth=|\sheight=/.test(head), low, 'only that one has a width and height')
    assert.ok(r.svg.includes('@media (prefers-reduced-motion: reduce){*:not(.tso):not(.tst):not(.tmo):not(.tmt):not(.tsh){animation:none !important}}'), 'reduced motion rule (the clock digits keep counting)')
    assert.ok(r.svg.length < 131072, 'under the Svg size limit')
    // the mod Svg scrub: no other character references, no backslash, no control chars, no CDATA, no external url()
    assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(r.svg), 'only the five named references')
    assert.ok(!r.svg.includes('\\'), 'no backslash')
    assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(r.svg), 'no control characters')
    assert.ok(!/CDATA|<!DOCTYPE|<\?|href|<image|foreignObject|@import|data:/i.test(r.svg), 'nothing the scrub refuses')
    for (const u of r.svg.match(/url\([^)]*\)/g) || []) assert.match(u, /^url\(#[\w-]+\)$/, 'only local url(#id)')
    if (parse) {
      const d = parse(r.svg)
      assert.equal(d.getElementsByTagName('parsererror').length, 0, 'XML parses')
      assert.equal(d.documentElement.nodeName, 'svg')
    }
  })
}

// ---- determinism: same input, byte-identical output; no clocks, no randomness
check('determinism', () => {
  const again = allOutputs()
  assert.equal(again.length, outputs.length)
  again.forEach(([n, r], i) => assert.equal(r.svg, outputs[i][1].svg, `${n} differs on a second render`))
  const realNow = Date.now
  const realRandom = Math.random
  Date.now = () => 42
  Math.random = () => 0.5
  try {
    const third = allOutputs()
    third.forEach(([n, r], i) => assert.equal(r.svg, outputs[i][1].svg, `${n} depends on Date.now or Math.random`))
  } finally {
    Date.now = realNow
    Math.random = realRandom
  }
})

// ---- alt texts
check('strip alt prefix', () => {
  for (const m of Object.values(MODELS)) assert.ok(stripSvg(m, { width: 480 }).alt.startsWith('Claude status:'))
  assert.ok(stripSvg(undefined, { width: 480 }).alt.startsWith('Claude status:'))
})

// ---- every phase renders its words and colour
check('phases', () => {
  const want = {
    idle: ['Ready', STATE_COLOURS.idle], thinking: ['Thinking', STATE_COLOURS.thinking], working7: ['Working', STATE_COLOURS.working],
    permission: ['Needs you', STATE_COLOURS.waiting], done: ['Done', STATE_COLOURS.done], error: ['Something went wrong', STATE_COLOURS.error],
  }
  for (const [k, [word, colour]] of Object.entries(want)) {
    const r = stripSvg(MODELS[k], { width: 480 })
    assert.ok(r.svg.includes(`>${word}<`), `${k} shows ${word}`)
    assert.ok(r.svg.includes(`stroke="${colour}"`), `${k} border is ${colour}`)
  }
  assert.ok(stripSvg(MODELS.idle, { width: 480 }).height < stripSvg(MODELS.working7, { width: 480 }).height, 'idle is the lowest')
})

// ---- the in-SVG timer
check('timer columns', () => {
  const s = stripSvg(MODELS.working7, { width: 480 }).svg
  assert.ok(s.includes('.tso{animation:ta 10s steps(10) -134.05s infinite}'), 'seconds ones')
  assert.ok(s.includes('.tst{animation:tb 60s steps(6) -134.05s infinite}'), 'seconds tens')
  assert.ok(s.includes('.tmo{animation:ta 600s steps(10) -134.05s infinite}'), 'minutes ones')
  assert.ok(s.includes('.tmt{animation:tb 3600s steps(6) -134.05s infinite}'), 'minutes tens')
  assert.ok(s.includes('clip-path="url(#tclip)"') && s.includes('<clipPath id="tclip">'), 'clipped')
  // still position = 2:14 (minutes ones at 2, tens of seconds at 1, seconds at 4)
  assert.match(s, /class="tmo" transform="translate\(0,-41\.26\)"/)
  assert.match(s, /class="tst" transform="translate\(0,-20\.63\)"/)
  assert.match(s, /class="tso" transform="translate\(0,-82\.52\)"/)
  const d = stripSvg(MODELS.done, { width: 480 }).svg
  assert.ok(!d.includes('tclip'), 'done shows a still time')
  assert.ok(!stripSvg(MODELS.idle, { width: 480 }).svg.includes('tclip'), 'no timer when idle')
  assert.ok(stripSvg(MODELS.permission, { width: 480 }).svg.includes('tclip'), 'timer while waiting')
  assert.ok(stripSvg(MODELS.longTime, { width: 480 }).alt.includes('1:02:03'), 'long turns read with hours')
})

// ---- escaping and cutting
check('escaping', () => {
  for (const [name, r] of outputs.filter(([n]) => n.includes('nasty'))) {
    assert.ok(!r.svg.includes('<script'), `${name} no raw tag`)
    assert.ok(!r.svg.includes('"dq"'), `${name} quotes escaped`)
    assert.ok(r.svg.includes('&lt;') || r.svg.includes('…'), `${name} has escaped or cut text`)
  }
  const c = helperCardSvg(helper({ title: `A & B <c> "d" 'e'` }), { width: 800, now: NOW }).svg
  assert.ok(c.includes('A &amp; B &lt;c&gt; &quot;d&quot; &apos;e&apos;'))
})
check('long titles truncate', () => {
  const long = 'A really long helper title that keeps going and going well past the edge of any card at all'
  for (const w of [280, 320, 480]) {
    const c = helperCardSvg(helper({ title: long }), { width: w, now: NOW }).svg
    assert.ok(c.includes('…'), `cut at ${w}`)
    assert.ok(!c.includes(long), `not whole at ${w}`)
  }
  const s = stripSvg(S({ phase: 'working', tasks: [T(long + long, 'in_progress')] }), { width: 320 }).svg
  assert.ok(s.includes('…'))
  const e = stripSvg(S({ phase: 'error', errorText: long }), { width: 280 }).svg
  assert.ok(e.includes('…'))
})

// ---- widths
check('widths 280..1600', () => {
  for (let w = 280; w <= 1600; w += 20) {
    for (const m of Object.values(MODELS)) {
      const r = stripSvg(m, { width: w })
      assert.ok(r.svg.includes(`viewBox="0 0 ${w} ${r.height}"`), `strip viewBox at ${w}`)
      assert.ok(r.height >= 60 && r.height <= 110, 'strip height')
    }
    const c = helperCardSvg(helper(), { width: w, now: NOW })
    assert.ok(c.svg.includes(`viewBox="0 0 ${w} ${c.height}"`) && c.height === 88, `card at ${w}`)
    const h = helpersHeaderSvg([helper()], { width: w })
    assert.ok(h.svg.includes(`viewBox="0 0 ${w} ${h.height}"`) && h.height >= 24 && h.height <= 34, `header at ${w}`)
  }
})

// ---- helper cards
check('helper cards', () => {
  const r = helperCardSvg(helper(), { width: 480, now: NOW })
  assert.ok(r.svg.includes('>Haiku 4.5<'), 'model badge')
  assert.ok(r.svg.includes('12k tokens · ~$0.03'), 'tokens and cost, the cost marked as an estimate')
  assert.ok(/about \$0\.03 \(an estimate\)/.test(r.alt), 'alt says the cost is an estimate')
  assert.ok(r.svg.includes('stroke-linejoin="round"'), 'sparkline')
  assert.ok(r.svg.includes('>0:42</text>') && !r.svg.includes('tclip'), 'running clock is plain text (the pane redraws it)')
  assert.match(r.alt, /^Helper: Explore the codebase\. Explorer, Haiku 4\.5\. Working 0:42/)
  const d = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000 }), { width: 480, now: NOW })
  assert.ok(d.svg.includes('Done · 0:41') && d.svg.includes('stroke-linejoin="round" fill="none"'), 'done card text and tick')
  assert.ok(d.svg.includes(STATE_COLOURS.done), 'green')
  const f = helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW })
  assert.ok(f.svg.includes('Failed · 0:42'))
  const cards = ROLES.map((role) => helperCardSvg(helper({ role }), { width: 480, now: NOW }).svg)
  assert.equal(new Set(cards).size, ROLES.length, 'each role has its own colour')
  const odd = helperCardSvg({ id: 'x' }, { width: 480, now: NOW })
  assert.ok(odd.svg.startsWith('<svg') && odd.alt.startsWith('Helper:'), 'missing fields do not throw')
})
check('helpers header', () => {
  assert.equal(helpersHeaderSvg([], { width: 320 }).alt, 'Helpers: none yet')
  const five = ['running', 'running', 'done', 'failed', 'stopped'].map((s, i) => helper({ id: `h${i}`, status: s }))
  const r = helpersHeaderSvg(five, { width: 480 })
  assert.equal(r.alt, 'Helpers: 2 working, 1 done, 1 failed, 1 stopped')
})

// ---- small formatters
check('formatters', () => {
  assert.equal(shortModel('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(shortModel('claude-sonnet-4-5-20250929'), 'Sonnet 4.5')
  assert.equal(shortModel('claude-3-5-sonnet-20241022'), 'Sonnet 3.5')
  assert.equal(shortModel('claude-haiku-4-5[1m]'), 'Haiku 4.5')
  assert.equal(shortModel('us.anthropic.claude-sonnet-4-5-20250929-v1:0'), 'Sonnet 4.5')
  assert.equal(shortModel('opus'), 'Opus')
  assert.equal(shortModel(undefined), '?')
  assert.equal(fmtClock(134000), '2:14')
  assert.equal(fmtClock(0), '0:00')
  assert.equal(fmtClock(3723000), '1:02:03')
  assert.equal(fmtClock(-5), '0:00')
  assert.equal(fmtTokens(12345), '12k')
  assert.equal(fmtTokens(999), '999')
  assert.equal(fmtTokens(1500), '1.5k')
  assert.equal(fmtTokens(2500000), '2.5M')
})

check('whole words when cut', () => {
  const r = helperCardSvg(helper({ title: 'Fix the parser bug in the settings loader and the reader' }), { width: 320, now: NOW })
  const title = (r.svg.match(/class="b" fill="#F3F4F6">([^<]*)</) || [])[1] || ''
  assert.ok(title.endsWith('…') && / [A-Za-z]+…$/.test(title) && 'Fix the parser bug in the settings loader and the reader'.includes(title.slice(0, -1) + ' '), 'title cut at a space: ' + title)
  const list = [helper({ status: 'running' }), helper({ status: 'done' }), helper({ status: 'done' }), helper({ status: 'failed' }), helper({ status: 'stopped' }), helper({ status: 'stopped' })]
  const h = helpersHeaderSvg(list, { width: 280 }).svg
  assert.ok(/ more</.test(h) && !/stopp…/.test(h), 'header drops whole parts and counts them')
})

// ---- round 1: still pictures are really still
// The panel (2.1.345) takes an Svg whose text matches this for a moving one:
// it repaints it every 33 ms, allows at most 6 per mod, and a slow frame can
// pause the mod's motion for 5 minutes. So a still picture must not match.
const PANEL_MOVING = /<animate|<set[\s/>]|animation(?:-[a-z-]{1,24})?\s*:(?!\s*none\b)/i
const doneAt = (ms) => ({ ...MODELS.done, now: NOW + ms }) // the turn ended at NOW
check('still pictures do not look moving to the panel', () => {
  const still = {
    'idle fresh': MODELS.idle, 'idle mood bad': MODELS.badIdle, 'idle receipt': MODELS.receipt, 'idle receipt, no files': MODELS.receiptNoFiles,
    stopped: MODELS.stopped, 'stopped, mood bad': MODELS.stoppedBad, 'done 1.7 s after': doneAt(1700), 'done 30 s after': doneAt(30000),
    'done, no task list': MODELS.doneTrail, 'done, files': MODELS.doneFiles, error: MODELS.error,
    'error that reads like css': S({ phase: 'error', errorText: 'animation: spin 2s; animation-delay:1s' }),
  }
  for (const [name, m] of Object.entries(still)) {
    for (const w of [280, 320, 480, 800]) assert.ok(!PANEL_MOVING.test(stripSvg(m, { width: w }).svg), `${name} @${w} would be repainted as moving`)
  }
  for (const s of ['done', 'failed', 'stopped']) {
    for (const r of ROLES) assert.ok(!PANEL_MOVING.test(helperCardSvg(helper({ role: r, status: s, endedAt: NOW - 1000 }), { width: 480, now: NOW }).svg), `${r} ${s} card`)
  }
  assert.ok(!PANEL_MOVING.test(helpersHeaderSvg([helper()], { width: 480 }).svg), 'header')
  for (const r of ROLES) for (const w of [280, 480, 800]) {
    const c = helperCardSvg(helper({ role: r }), { width: w, now: NOW }).svg
    assert.ok(!PANEL_MOVING.test(c) && !c.includes('@keyframes') && !/animation:(?!none)/.test(c), `${r} running card @${w} is still`)
  }
  const css = stripSvg(S({ phase: 'error', errorText: 'animation: spin 2s' }), { width: 800 }).svg
  assert.ok(css.includes('animatio\u2060n: spin 2s'), 'css-like words still read the same (an invisible joiner keeps the panel calm)')
})
check('moving pictures still move', () => {
  const moving = {
    thinking: MODELS.thinking, 'thinking, words': MODELS.thinkingNow, working: MODELS.working7, 'working, words': MODELS.workingNow,
    'working, trail': MODELS.trail, 'waiting permission': MODELS.permission, 'waiting with words': MODELS.permissionText,
    'waiting question': MODELS.questionText, 'done at once': doneAt(0), 'done 1 s after': doneAt(1000), 'done 1.5 s after': doneAt(1500),
  }
  for (const [name, m] of Object.entries(moving)) {
    for (const w of [280, 480, 800]) assert.ok(PANEL_MOVING.test(stripSvg(m, { width: w }).svg), `${name} @${w} should move`)
  }
})
check('only the motion a picture uses', () => {
  for (const [name, r] of outputs) {
    const style = (r.svg.match(/<style>(.*?)<\/style>/) || [])[1] || ''
    const markup = r.svg.replace(/<style>.*?<\/style>/, '')
    const used = new Set((markup.match(/\sclass="[^"]*"/g) || []).flatMap((c) => c.slice(8, -1).split(/\s+/)))
    for (const m of style.matchAll(/(?:^|})\s*\.([\w-]+)\{[^}]*animation/g)) assert.ok(used.has(m[1]), `${name}: .${m[1]} animates but no element has it`)
    for (const m of style.matchAll(/@keyframes ([\w-]+)\{/g)) assert.ok(new RegExp(`animation:${m[1]} `).test(style), `${name}: @keyframes ${m[1]} is never used`)
    assert.ok(style.endsWith('@media (prefers-reduced-motion: reduce){*:not(.tso):not(.tst):not(.tmo):not(.tmt):not(.tsh){animation:none !important}}'), `${name}: reduced motion rule kept`)
  }
})

check('preview has no owner-specific paths', () => {
  const src = readFileSync(join(here, '..', 'tools', 'preview.mjs'), 'utf8')
  assert.ok(!/ASUS|chromium-\d{3,}/.test(src), 'no user name or fixed Chromium build')
  assert.ok(src.includes('find-chromium.mjs') && src.includes('CHROME_PATH'), 'finds Chromium the shared way')
})

// ---- round 2: the session id on the strip (each panel's sky follows its own session)
check('session id on the strip', () => {
  const a = stripSvg(MODELS.session, { width: 480 }).svg
  assert.ok(a.includes('id="cra-s-abc-123"'), 'id carried')
  assert.equal(a, stripSvg(MODELS.session, { width: 480 }).svg, 'byte-stable')
  assert.equal(a.replace('id="cra-s-abc-123" ', ''), stripSvg({ ...MODELS.session, session: undefined }, { width: 480 }).svg, 'the id is the only change')
  assert.ok(!a.includes('cra-s-abc-123{') && !/cra-s-[^"]*\{/.test(a), 'no animation or style for it')
  assert.ok(!stripSvg(MODELS.working7, { width: 480 }).svg.includes('cra-s-'), 'no session, no id')
  const odd = stripSvg({ ...MODELS.working7, session: 'a b/c"<d>' + 'x'.repeat(60) }, { width: 480 }).svg
  assert.match(odd, /id="cra-s-abcdx{36}"/, 'letters, digits and dashes, at most 40 (the server\'s rule)')
  assert.ok(!stripSvg({ ...MODELS.working7, session: '"<>' }, { width: 480 }).svg.includes('cra-s-'), 'nothing left, no id')
  for (const k of ['idle', 'stopped', 'receipt', 'done', 'permission']) assert.ok(stripSvg({ ...MODELS[k], session: 's-1' }, { width: 320 }).svg.includes('id="cra-s-s-1"'), `${k} carries it`)
})

// ---- round 2: helper cards say what each helper found
const cardLine2 = (svg) => (svg.match(/<text x="96" y="52" font-size="14.5"[^>]*>(.*?)<\/text>/) || [])[1]
check('helper cards: what was found', () => {
  const nasty = `a <b> & "c" 'd'`
  const d = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000, found: nasty }), { width: 480, now: NOW })
  assert.ok(d.svg.includes('>Found:</tspan><tspan fill="#F3F4F6"> a &lt;b&gt; &amp; &quot;c&quot; &apos;d&apos;</tspan>'), 'line 2: "Found: ...", escaped')
  assert.ok(d.alt.includes(`Done 0:41. Found: ${nasty}. 12k tokens`), 'the alt has it whole')
  const roomy = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000, found: nasty }), { width: 600, now: NOW })
  assert.ok(roomy.svg.includes('Done · 0:41 · 12k tokens · ~$0.03'), 'line 3: status, time, tokens and cost when they fit')
  assert.ok(d.svg.includes('>Haiku 4.5<'), 'the model badge moves to line 3')
  const long = 'three bugs in the settings parser, one in the reader, and a slow loop in the sky that redraws every frame'
  for (const w of [280, 320, 480]) {
    const c = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000, found: long }), { width: w, now: NOW })
    const shown = (c.svg.match(/<tspan fill="#F3F4F6"> ([^<]*)<\/tspan>/) || [])[1] || ''
    assert.ok(shown.endsWith('…') && /^,? /.test(long.slice(shown.length - 1)) && long.startsWith(shown.slice(0, -1)), `cut at a word @${w}: ${shown}`)
    assert.ok(96 + art.textWidth('Found: ', 14.5, true) + art.textWidth(shown, 14.5) <= w - 18 + 0.01, `stays on the card @${w}`)
    assert.ok(c.alt.includes(long), 'the alt has the whole text')
  }
  const f = helperCardSvg(helper({ status: 'failed', endedAt: NOW, found: 'Could not reach the server' }), { width: 480, now: NOW })
  assert.equal(cardLine2(f.svg), 'Could not reach the server', 'failed: the words as given')
  assert.ok(f.svg.includes('Failed · 0:42') && f.alt.includes('Failed 0:42. Could not reach the server.'))
  const s = helperCardSvg(helper({ status: 'stopped', endedAt: NOW, found: 'Stopped early' }), { width: 480, now: NOW })
  assert.equal(cardLine2(s.svg), 'Stopped early', 'stopped: "Stopped early"')
  assert.ok(s.svg.includes('>0:42 · 12k tokens · ~$0.03<') && !s.svg.includes('Stopped · 0:42'), 'the word is not said twice')
  assert.ok(!PANEL_MOVING.test(d.svg) && !PANEL_MOVING.test(f.svg) && !PANEL_MOVING.test(s.svg), 'no new motion')
  const run = helperCardSvg(helper({ found: 'x' }), { width: 480, now: NOW })
  assert.equal(run.svg, helperCardSvg(helper(), { width: 480, now: NOW }).svg, 'running cards keep today\'s lines')
})

// ---- round 2: the in-picture clock past one hour
// Reads the clock the way a browser would: each column's glyph from its
// steps() animation (or its still position), and which columns the slide shows.
function readClock(svg, t = null) {
  const style = (svg.match(/<style>(.*?)<\/style>/) || [])[1] || ''
  const rule = (sel) => {
    const m = style.match(new RegExp(sel.replace(/\./g, '\\.') + '\\{animation:(\\w+) ([\\d.]+)s (steps\\((\\d+)\\)|step-end) (-[\\d.]+)s infinite\\}'))
    return m && { dur: Number(m[2]), steps: m[4] ? Number(m[4]) : 0, delay: -Number(m[5]) }
  }
  const at = (r) => (((t + r.delay) % r.dur) + r.dur) % r.dur / r.dur
  const shiftM = svg.match(/<g class="tsh" transform="translate\((-?[\d.]+),0\)">(.*)$/)
  assert.ok(shiftM, 'a clock is drawn')
  let shift = Number(shiftM[1])
  if (t != null) {
    const kf = (style.match(/@keyframes tsh\{(.*?)\}\}/) || [])[1] + '}'
    const stops = Array.from(kf.matchAll(/([\d.]+)%\{transform:translateX\((-?[\d.]+)(?:px)?\)\}/g), (m) => [Number(m[1]), Number(m[2])])
    const pc = at(rule('.tsh')) * 100
    shift = stops.filter(([o]) => o <= pc + 1e-9).pop()[1]
  }
  const parts = []
  for (const m of svg.matchAll(/<g transform="translate\(([\d.]+),0\)" clip-path="url\(#t(?:h)?clip\)"><g class="([\w ]+)" transform="translate\(0,(-?[\d.]+)\)">(.*?)<\/g><\/g>/g)) {
    const texts = Array.from(m[4].matchAll(/<text x="[\d.]+" y="([\d.]+)" text-anchor="middle">([^<]*)<\/text>/g), (x) => [Number(x[1]), x[2]])
    const rows = [...new Set(texts.map((x) => x[0]))].sort((a, b) => a - b)
    const glyph = (k) => texts.filter((x) => x[0] === rows[k]).map((x) => x[1]).join('')
    let k
    if (t == null) k = rows.indexOf(rows.find((y) => Math.abs(y + Number(m[3])) < 0.02))
    else {
      const r = rule(m[2] === 'tmt thr' ? '.tmt.thr' : '.' + m[2])
      k = Math.floor(at(r) * r.steps)
    }
    parts.push([Number(m[1]), glyph(k)])
  }
  const colon = svg.match(/<\/g><\/g><text x="([\d.]+)" y="0" text-anchor="middle">:<\/text>/) // the colon between minutes and seconds
  parts.push([Number(colon[1]) - 0.5, ':'])
  return parts.sort((a, b) => a[0] - b[0]).filter(([x]) => x + shift >= -0.5).map((p) => p[1]).join('')
}
check('clock past one hour', () => {
  const at = (sec, w = 480) => stripSvg({ ...MODELS.working7, turnStartedAt: NOW - sec * 1000 }, { width: w }).svg
  assert.equal(readClock(at(134)), '2:14', 'still glyphs at 2:14')
  assert.equal(readClock(at(754)), '12:34')
  assert.equal(readClock(at(3700)), '1:01:40', 'still glyphs at 3700 s')
  assert.equal(readClock(at(7322)), '2:02:02', 'still glyphs at 7322 s')
  assert.equal(readClock(at(3599)), '59:59')
  // rendered once, then left alone: the CSS alone carries it on
  const r3590 = at(3590)
  assert.equal(readClock(r3590, 9), '59:59', '9 s after a render at 3590 s')
  assert.equal(readClock(r3590, 10), '1:00:00', '10 s later: 1:00:00 with no redraw')
  assert.equal(readClock(r3590, 130), '1:02:00')
  const r134 = at(134)
  for (const [later, want] of [[0, '2:14'], [465, '9:59'], [466, '10:00'], [3465, '59:59'], [3466, '1:00:00'], [3466 + 3725 - 3600, '1:02:05'], [7322 - 134, '2:02:02']]) {
    assert.equal(readClock(r134, later), want, `${later} s after a render at 2:14`)
  }
  assert.match(r3590, /\.tsh\{animation:tsh 36000s step-end -3590\.05s infinite\}/, 'the slide runs on a 10 hour cycle')
  assert.match(r3590, /\.tmt\.thr\{animation:ta 36000s steps\(10\) -3590\.05s infinite\}/, 'hours: 10 steps of an hour')
  assert.match(r3590, /\.tmt\{animation:tb 3600s steps\(6\) -3590\.05s infinite\}/, 'minutes tens')
  assert.ok(r3590.includes('class="tmt thr"'), 'the hours column is spared by the reduced-motion rule (it is a .tmt)')
  const long = stripSvg(MODELS.hour, { width: 480 })
  assert.match(long.alt, /1:01:40 so far/)
  for (const w of [280, 320, 480, 800]) assert.equal(readClock(stripSvg(MODELS.hour, { width: w }).svg), '1:01:40', `@${w}`)
})

// ---- round 2: how full the chat is
check('chat chip with a pixel weather icon', () => {
  for (const [pct, icon] of [[46, 'sun'], [60, 'part'], [82, 'cloud'], [93, 'rain'], [140, 'rain']]) {
    const r = stripSvg({ ...MODELS.chat46, contextPct: pct }, { width: 800 }).svg
    assert.ok(r.includes(`>Chat ${Math.min(100, pct)}% full<`) && r.includes(`class="wx-${icon}"`) && r.includes('>2 helpers<'), `${pct}%`)
  }
  for (const w of [320, 480, 800]) for (const m of [MODELS.chat93, MODELS.chat93idle]) assert.ok(stripSvg(m, { width: w }).svg.includes('chat nearly full'), `the warning @${w}`)
  for (const m of [{ ...MODELS.chat93, contextPct: 84 }, { ...MODELS.working7, contextPct: 93 }, { ...MODELS.stopped, contextPct: 93 }]) assert.ok(!stripSvg(m, { width: 800 }).svg.includes('nearly full'))
  assert.equal(stripSvg({ ...MODELS.working7, contextPct: null }, { width: 480 }).svg, stripSvg(MODELS.working7, { width: 480 }).svg, 'null: no chip')
})

check('no chat chip unless asked for: the sky shows how full the chat is', () => {
  for (const w of [320, 480, 800]) {
    for (const m of [MODELS.chat93, MODELS.chat93idle, { ...MODELS.chat46, chatChip: undefined }, { ...MODELS.chat82, chatChip: false }]) {
      const r = stripSvg(m, { width: w })
      assert.ok(!r.svg.includes('>Chat ') && !r.svg.includes('class="wx-'), `no chip @${w}`)
    }
    assert.ok(stripSvg(MODELS.chat93idle, { width: w }).svg.includes('chat nearly full'), `the warning stays @${w}`)
  }
  assert.equal(stripSvg({ ...MODELS.working7, contextPct: 46 }, { width: 480 }).svg, stripSvg(MODELS.working7, { width: 480 }).svg, 'a fill number alone draws nothing new')
})

check('done card: the tick draws itself once, right as the helper ends', () => {
  const card = (ago) => helperCardSvg(helper({ status: 'done', endedAt: NOW - ago }), { width: 480, now: NOW }).svg
  assert.match(card(0), /\.tick\{animation:tick \.4s [^}]* 1 both\}/)
  assert.ok(!PANEL_MOVING.test(card(700)), 'drawn later: a still picture')
  assert.ok(!PANEL_MOVING.test(helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW }).svg), 'only a tick draws itself')
})


// ---- round 3: a helper blocked on the person reads "Needs you", calm and still
check('waiting helper card: Needs you, amber, still', () => {
  const opts = { width: 480, now: NOW - 42000 + 116000 }
  const r = helperCardSvg(helper({ waiting: true, waitingText: 'OK to search files?', activity: 'Searching files' }), opts)
  assert.ok(r.svg.includes('>Needs you</tspan>') && r.svg.includes('> · OK to search files?</tspan>'), 'line 2: Needs you · <what>')
  assert.ok(r.svg.includes('#E8A945'), 'amber, the Needs-you colour')
  assert.ok(r.svg.includes('>1:56 · 12k tokens · ~$0.03<'), 'the clock as plain text on line 3')
  assert.ok(!r.svg.includes('Searching files'), 'no busy activity line')
  assert.ok(!PANEL_MOVING.test(r.svg), 'a still picture')
  assert.ok(r.svg.includes('#F4B740'), 'the crab waves, with its "!"')
  assert.ok(r.alt.includes('Needs you: OK to search files? 1:56 so far.') && !r.alt.includes('Working') && !r.alt.includes('Now:'), r.alt)
  assert.ok(helperCardSvg(helper({ waiting: true }), { width: 480, now: NOW }).svg.includes('> · approve a step</tspan>'), 'default words')
  for (const w of [280, 320, 900]) {
    const c = helperCardSvg(helper({ waiting: true, waitingText: 'OK to run a very long command that goes on and on past the edge of the card?' }), { width: w, now: NOW })
    assert.ok(!PANEL_MOVING.test(c.svg) && c.svg.includes('>Needs you</tspan>'), `@${w}`)
  }
  // finished helpers ignore the flag; nasty words are escaped
  const d = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000, waiting: true }), { width: 480, now: NOW })
  assert.equal(d.svg, helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000 }), { width: 480, now: NOW }).svg, 'done card unchanged')
  const n = helperCardSvg(helper({ waiting: true, waitingText: NASTY }), { width: 480, now: NOW }).svg
  assert.ok(!n.includes('<script') && !n.includes('\\'), 'escaped')
})


check('helpers header says "1 needs you"', () => {
  const list = [helper({ waiting: true }), helper({ id: 'h2' }), helper({ id: 'h3', status: 'done' })]
  const r = helpersHeaderSvg(list, { width: 480 })
  assert.ok(r.svg.includes('1 needs you · 1 working · 1 done'), 'counted first')
  assert.equal(r.alt, 'Helpers: 1 needs you, 1 working, 1 done')
  assert.ok(r.svg.includes('fill="#E8A945"') && !PANEL_MOVING.test(r.svg), 'amber dot, still')
  const two = helpersHeaderSvg([helper({ waiting: true }), helper({ id: 'h2', waiting: true })], { width: 480 })
  assert.ok(two.svg.includes('2 need you') && !two.svg.includes('working'), 'plural, none left working')
})


// ---- what the crab's body says
const LOOP = { kind: 'self-paced', round: 8, nextAt: NOW + 150000, rounds: ['quiet', 'quiet', 'changed', 'quiet', 'quiet', 'quiet', 'changed', 'quiet'], failedInRow: 0 }
const FACTS = { read: 4, changed: 2, ran: 3, failed: 1 }
const words = (svg) => svg.replace(/<style>.*?<\/style>/, '').replace(/<\/text>/g, '|').replace(/<[^>]+>/g, '')
check('poseOf: the first rule that fits wins', () => {
  const working = { phase: 'working', doing: 'read' }
  const table = [
    ['wave', { phase: 'waiting', repeats: 5, reaction: 'cheer', loop: LOOP }],
    ['plan', { phase: 'waiting', planReady: true }],
    ['slump', { phase: 'error', repeats: 5, reaction: 'cheer' }],
    ['dizzy', { ...working, repeats: 3, reaction: 'cheer' }],
    ['dizzy', { phase: 'idle', loop: { ...LOOP, failedInRow: 3 } }],
    ['read', { ...working, repeats: 2 }],
    ['cheer', { ...working, reaction: 'cheer' }], ['slump', { ...working, reaction: 'slump' }],
    ['cheer', { phase: 'done' }], ['clock', { phase: 'done', loop: { ...LOOP, nextAt: null } }],
    ['clock', { phase: 'done', loop: LOOP }], ['clock', { phase: 'done', reaction: 'cheer', loop: LOOP }],
    ['think', { phase: 'thinking' }], ['think', { phase: 'working' }],
    ...['read', 'hammer', 'type', 'search'].map((d) => [d, { phase: 'working', doing: d }]),
    ['stopped', { phase: 'idle', stopped: true, loop: LOOP }], ['stopped', { phase: 'idle', stopped: true, dozing: true }],
    ['clock', { phase: 'idle', loop: LOOP, dozing: true }], ['asleep', { phase: 'idle', dozing: true }], ['ready', { phase: 'idle' }],
  ]
  for (const [want, o] of table) assert.equal(poseOf(S(o)), want, JSON.stringify(o))
  assert.deepEqual([...new Set(table.map(([p]) => p))].sort(), Object.keys(POSES).sort(), 'the table reaches every pose')
})
// The crab's own markup in a strip: the first scaled group.
const crabIn = (svg) => (svg.match(/<g transform="translate\([^)]*\) scale\([^)]*\)" shape-rendering="crispEdges">.*?(?=<text)/) || [])[0]
const poseModel = {
  think: { phase: 'thinking' }, read: { phase: 'working', doing: 'read' }, hammer: { phase: 'working', doing: 'hammer' }, type: { phase: 'working', doing: 'type' }, search: { phase: 'working', doing: 'search' },
  cheer: { phase: 'done' }, slump: { phase: 'error' }, wave: { phase: 'waiting' }, plan: { phase: 'waiting', planReady: true }, clock: { loop: LOOP },
  dizzy: { phase: 'working', repeats: 3 }, ready: {}, asleep: { dozing: true }, stopped: { stopped: true },
}
check('every pose is drawn, and no two look alike', () => {
  assert.deepEqual(Object.keys(poseModel).sort(), Object.keys(POSES).sort())
  for (const w of [280, 480, 800]) {
    const seen = new Map()
    for (const [pose, o] of Object.entries(poseModel)) {
      const got = crabIn(stripSvg(S(o), { width: w }).svg)
      assert.ok(got && got.length > 800, `${pose} is drawn @${w}`)
      const shape = got.slice(got.indexOf('>'))
      assert.ok(!seen.has(shape), `${pose} looks like ${seen.get(shape)}`)
      seen.set(shape, pose)
    }
  }
})
check('the wave belongs to "needs you" alone', () => {
  const amber = '#F4B740' // the "!" beside a waving crab
  for (const [name, m] of Object.entries(MODELS)) assert.equal(stripSvg(m, { width: 800 }).svg.includes(amber), m.phase === 'waiting', name)
})
check('the crab stands in one fixed spot', () => {
  for (const w of [280, 480, 800, 1555]) {
    const lefts = new Set(Object.values(poseModel).map((o) => { const boxes = []; stripSvg(S(o), { width: w, boxes }); const c = boxes.find((b) => b.kind === 'crab'); return `${c.x0} ${c.x1}` }))
    assert.equal(lefts.size, 1, `same place in every state @${w}`)
  }
})
check('only the crab moves; rest is still', () => {
  for (const o of [{ loop: LOOP }, {}, { dozing: true }, { stopped: true }, { phase: 'error' }]) assert.ok(!/\.(?:f1|d0|tear|scan|jump|lift|wob|page)\{/.test(stripSvg(S(o), { width: 800 }).svg), JSON.stringify(o))
  const moves = { think: 'd0', read: 'page', hammer: 'f1', type: 'f1', search: 'scan', wave: 'f1', dizzy: 'wob' }
  for (const [pose, cls] of Object.entries(moves)) assert.ok(stripSvg(S(poseModel[pose]), { width: 800 }).svg.includes(`.${cls}{`), `${pose} moves`)
  assert.match(stripSvg(doneAt(0), { width: 480 }).svg, /\.jump\{animation:jump \.8s [^}]* 2 both\}/, 'cheer: two jumps')
  assert.ok(!stripSvg(doneAt(1700), { width: 480 }).svg.includes('.jump{'), 'then it holds still')
  assert.match(stripSvg({ ...MODELS.working7, doing: 'search' }, { width: 480 }).svg, /\.scan\{animation:scan 3s ease-in-out -[\d.]+s infinite\}/, 'locked to the turn, so a redraw carries on')
})

// ---- bars and facts
check('no bar without a task list', () => {
  for (const [name, m] of Object.entries(MODELS)) for (const w of [320, 800]) {
    const boxes = []
    const { svg } = stripSvg(m, { width: w, boxes })
    const want = !!m.tasks && ['working', 'done', 'thinking'].includes(m.phase)
    assert.equal(svg.includes('class="tasks"'), want, `${name} @${w}`)
    assert.equal(boxes.some((b) => b.kind === 'bar'), want, `${name} @${w}`)
  }
  const bar = stripSvg(MODELS.working15, { width: 480 }).svg.match(/<g class="tasks">(.*?)<\/g>/)[1]
  assert.equal((bar.match(/<rect/g) || []).length, 15, 'one segment per task')
  assert.ok(words(stripSvg(MODELS.working7, { width: 480 }).svg).includes('Task 4 of 7 · Writing tests'))
})
check('facts in words, zeros left out', () => {
  const at = (facts, w = 800) => words(stripSvg(S({ phase: 'working', facts }), { width: w }).svg)
  assert.ok(at(FACTS).includes('Read 4 files · changed 2 · ran 3 commands · |1 step failed'))
  assert.ok(at({ read: 0, changed: 1, ran: 0, failed: 0 }).includes('Changed 1 file|'))
  assert.ok(!/\b0 /.test(at({ read: 0, changed: 0, ran: 0, failed: 0 })))
  const narrow = stripSvg(S({ phase: 'working', facts: FACTS }), { width: 300 })
  assert.ok(words(narrow.svg).includes('1 step failed') && narrow.svg.includes('class="fail"'), 'narrow: the failure stays, with its x')
  assert.ok(narrow.alt.includes('Read 4 files, changed 2, ran 3 commands, 1 step failed'), 'the alt has them all')
  const done = stripSvg(S({ phase: 'done', lastTurnMs: 134000, facts: FACTS, changedFiles: ['src/a.js', 'b\\c.py'] }), { width: 800 })
  assert.ok(words(done.svg).startsWith('Done · 2:14|Read 4 files') && words(done.svg).includes('a.js, c.py') && !done.svg.includes('class="tasks"'), 'Done: facts, no bar')
})
check('quiet and repeats: said plainly, never "stuck"', () => {
  const quiet = stripSvg(S({ phase: 'working', nowText: 'Running the tests', quietMin: 3 }), { width: 800 })
  assert.ok(words(quiet.svg).includes('No news for 3 min · still running the tests'))
  const again = stripSvg(S({ phase: 'working', nowText: 'Running the tests', repeats: 3 }), { width: 800 })
  assert.ok(words(again.svg).includes('Same step failed 3 times') && again.svg.includes('class="fail"'))
  assert.ok(!words(stripSvg(S({ phase: 'waiting', quietMin: 9, repeats: 4 }), { width: 800 }).svg).match(/No news|failed/), 'not while it waits for the person')
  for (const r of [quiet, again]) assert.ok(!/stuck/i.test(r.svg + r.alt))
})
check('a failed step shows while Claude works on, calmly', () => {
  for (const w of [280, 480, 800]) {
    const r = stripSvg(MODELS.snag, { width: w })
    assert.ok(words(r.svg).includes('A step failed: Bash') && r.svg.includes('class="snag"') && !r.svg.includes('#E5484D') && r.alt.includes('A step failed: Bash'), `@${w}`)
  }
})

// ---- loops
check('a waiting loop counts down and never cheers', () => {
  for (const phase of ['idle', 'done']) for (const reaction of [undefined, 'cheer']) for (const w of [280, 480, 800]) {
    const r = stripSvg(S({ phase, reaction, lastTurnMs: 1000, loop: LOOP }), { width: w })
    assert.ok(!r.svg.includes('class="jump"') && !words(r.svg).includes('Done') && words(r.svg).startsWith('Next check'), `${phase} @${w}`)
    assert.match(r.alt, /Next check in 2:30/)
  }
  const unknown = stripSvg(S({ phase: 'done', lastTurnMs: 1000, loop: { ...LOOP, nextAt: null } }), { width: 800 })
  assert.ok(words(unknown.svg).startsWith('Loop on · waiting for the next round') && !unknown.svg.includes('class="jump"'), 'next time unknown')
  // read as a browser would: the reversed columns, `t` s after the render
  const svg = stripSvg(S({ loop: LOOP }), { width: 480 }).svg
  const digit = (cls, t) => {
    const [, dur, steps, delay, turns] = svg.match(new RegExp(`\\.${cls}\\{animation:\\w+ (\\d+)s steps\\((\\d+)\\) -([\\d.]+)s (\\d+) reverse both\\}`)).map(Number)
    const p = Math.min(turns, (t + delay) / dur)
    return Math.floor((1 - (p === turns ? 1 : p % 1)) * steps)
  }
  const at = (t) => `${digit('tmo', t)}:${digit('tst', t)}${digit('tso', t)}`
  for (const [t, want] of [[0.01, '2:30'], [1, '2:29'], [31, '1:59'], [140, '0:10'], [149, '0:01'], [151, '0:00'], [999, '0:00']]) assert.equal(at(t), want, `after ${t} s`)
  assert.ok(words(stripSvg(S({ loop: { ...LOOP, nextAt: NOW - 5 } }), { width: 480 }).svg).includes('any moment now'))
  assert.ok(words(stripSvg(S({ phase: 'working', loop: { ...LOOP, nextAt: null } }), { width: 480 }).svg).startsWith('Round 8| · '))
})
check('round marks differ by shape; a fixed loop never says "quiet"', () => {
  const rounds = ['quiet', 'checked', 'changed', 'failed']
  const s = stripSvg(S({ loop: { ...LOOP, rounds } }), { width: 800 }).svg
  for (const c of ['r-quiet', 'r-checked', 'r-changed', 'fail']) assert.equal((s.match(new RegExp(`class="${c}"`, 'g')) || []).length, 1, c)
  assert.ok(words(stripSvg(S({ loop: LOOP }), { width: 800 }).svg).includes('8 rounds: 6 quiet, 2 changed'))
  for (const phase of ['idle', 'working', 'done']) for (const nextAt of [null, NOW + 60000]) for (const w of [280, 480, 800]) {
    const f = stripSvg(S({ phase, changedFiles: [], loop: { ...LOOP, kind: 'fixed', nextAt } }), { width: w })
    assert.ok(!/quiet|nothing changed|no files changed/i.test(words(f.svg) + f.alt) && !f.svg.includes('r-quiet'), `${phase} @${w}`)
  }
  assert.ok(words(stripSvg(S({ loop: { ...LOOP, kind: 'fixed' } }), { width: 800 }).svg).includes('8 rounds: 6 checked, 2 changed'))
  const long = { ...LOOP, round: 90, rounds: Array.from({ length: 30 }, (_, i) => (i === 29 ? 'failed' : 'quiet')) }
  const n = (w) => (stripSvg(S({ loop: long }), { width: w }).svg.match(/class="(?:r-\w+|fail)"/g) || []).length
  assert.equal(n(1200), 24, 'at most 24')
  assert.ok(n(320) >= 5 && n(320) < 24 && stripSvg(S({ loop: long }), { width: 320 }).svg.includes('class="fail"'), 'fewer when narrow, the newest kept')
  for (const w of [320, 800]) assert.ok(words(stripSvg(S({ loop: { ...LOOP, rounds: ['failed', 'failed', 'failed'], failedInRow: 3 } }), { width: w }).svg).includes('failed in a row'), `@${w}`)
})

// ---- recap, usage, other chats
check('recap, usage and the other chats', () => {
  const recap = { asked: 'Add a pause button', changed: 3, next: 'run the tests' }
  for (const w of [320, 480, 800]) {
    const t = words(stripSvg(S({ recap }), { width: w }).svg)
    for (const p of ['You asked: ', 'Changed 3 files', 'Next: run the tests', '→']) assert.ok(t.includes(p), `${p} @${w}: ${t}`)
  }
  assert.ok(words(stripSvg(S({ phase: 'working', limit: { pct: 82, resets: '3:00 PM' } }), { width: 800 }).svg).includes('Usage 82% · resets 3:00 PM'))
  assert.ok(!stripSvg(S({ limit: { pct: 74 } }), { width: 800 }).svg.includes('Usage'), 'only from 75%')
  const others = { chats: ['hammer', 'cheer', 'wave', 'asleep', 'read', 'think'].map((pose, i) => ({ session: `s${i}`, title: `Chat ${i}`, pose })), more: 3 }
  const row = (w) => (stripSvg(S({ phase: 'working', others }), { width: w }).svg.match(/<g class="chats".*$/) || [''])[0]
  const crabs = (w) => (row(w).split('<text x="')[0] && row(w).match(/scale\([\d.]+\)"/g) || []).length
  assert.ok(crabs(1555) === 6 && row(1555).includes('>Chat 2<') && row(1555).includes('>+3<'), 'wide: six with titles, and +3')
  assert.ok(crabs(800) >= 3 && !row(800).includes('>Chat 2<'), 'narrower: titles go before crabs')
  for (const w of [320, 480, 800, 1555]) assert.equal((row(w).match(/class="calls"/g) || []).length, 1, `the waving chat stands out @${w}`)
  assert.ok(stripSvg(S({ others }), { width: 320 }).alt.includes('Chat 2, needs you'), 'the alt names each')
  assert.ok(!stripSvg(S({ others: { chats: [], more: 0 } }), { width: 800 }).svg.includes('class="chats"'))
})

// ---- needs you
check('needs you: the question whole, how to answer, and a clock that goes still', () => {
  for (const w of [280, 320, 480, 800]) {
    const q = stripSvg({ ...MODELS.waitQuestion, waitingSince: NOW - 20000 }, { width: w })
    assert.ok(words(q.svg).replace(/\|/g, ' ').includes('Which colour should the pause button be?'), `the whole question @${w}`)
    assert.ok(q.alt.includes('Needs you') && q.alt.includes('Which colour should the pause button be?'))
    const plan = stripSvg(S({ phase: 'waiting', planReady: true, waitingText: 'Plan: a bigger crab in one fixed spot' }), { width: w + 40 }).svg
    assert.ok(words(plan).replace(/\|/g, ' ').includes('Plan: a bigger crab in one fixed spot'), `the plan's words whole @${w + 40}`)
    const still = stripSvg(MODELS.waitLong, { width: w }).svg
    assert.ok(!PANEL_MOVING.test(still) && (w < 320 || words(still).includes('Waiting since 14:02')), `after a minute it is a still picture @${w}`)
  }
  assert.ok(words(stripSvg(MODELS.waitFresh, { width: 800 }).svg).startsWith('Needs you · Yes or No?|OK to edit extension.js?|Waiting'))
  assert.ok(stripSvg(MODELS.waitFresh, { width: 800 }).svg.includes('.tso{animation:ta 10s steps(10) -30.05s infinite}'), 'counts the wait, not the turn')
  assert.ok(words(stripSvg(S({ phase: 'waiting', planReady: true }), { width: 800 }).svg).startsWith('Needs you · plan is ready'))
})
check('needs you, wide panel: low enough that the panel does not shrink it', () => {
  for (const [name, m] of Object.entries(MODELS)) if (m.phase === 'waiting') for (const w of [700, 1000, 1600]) {
    const r = stripSvg(m, { width: w })
    assert.ok(r.height <= 68, `${name} @${w}: ${r.height} px high`)
    assert.ok(r.svg.includes(` width="${2 * w}" height="${2 * r.height}"`), `${name} @${w}: names its size, so it fills the row`)
  }
  assert.ok(!stripSvg(MODELS.waitQuestion, { width: 480 }).svg.includes(' width="960"'), 'a narrow panel never shrinks it')
})
check('rest: words', () => {
  for (const w of [280, 480, 800]) {
    const s = stripSvg(MODELS.stoppedBad, { width: w })
    assert.ok(s.alt.startsWith('Claude status: Stopped, as you asked. Nothing is lost.') && words(s.svg).startsWith('Stopped') && !s.svg.includes('#E5484D'), 'calm grey, never red')
    for (const k of ['idle', 'receipt', 'dozing']) assert.ok(words(stripSvg(MODELS[k], { width: w }).svg).startsWith('Ready · your turn'), `${k} @${w}`)
  }
  assert.ok(words(stripSvg(MODELS.receipt, { width: 800 }).svg).includes('Last: 2:14 · Changed 3 files'))
  assert.match(stripSvg(MODELS.receipt, { width: 320 }).alt, /Last reply took 2:14\. Changed 3 files/)
})
check('fields that are absent or odd do not crash', () => {
  const odd = [{ facts: null }, { facts: { read: 'x' } }, { loop: {} }, { loop: { rounds: [1, null], nextAt: 'x' } }, { recap: {} }, { limit: {} }, { others: {} }, { others: { chats: [null, { pose: 'nope' }, { pose: 'wave' }], more: 'x' } }, { doing: 'toString' }, { reaction: 'constructor' }, { quietMin: NaN, repeats: 'x' }]
  for (const phase of ['idle', 'thinking', 'working', 'waiting', 'done', 'error']) for (const o of [{}, ...odd]) {
    const r = stripSvg({ phase, ...o }, { width: 480 })
    assert.ok(r.svg.startsWith('<svg') && !/NaN|undefined/.test(r.svg + r.alt), `${phase} ${JSON.stringify(o)}`)
  }
})

// ---- overlap: the crab, the words, the chips and the other chats keep apart
check('no overlaps, every state and width', () => {
  const cut = (a, b, gap) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 && b.y0 < a.y1
  const others = { chats: ['hammer', 'wave', 'cheer', 'asleep', 'read', 'think'].map((pose) => ({ session: 's', title: 'Some chat', pose })), more: 3 }
  const full = { others, limit: { pct: 82, resets: '3:00 PM' }, facts: FACTS, helpers: { running: 2, total: 2 } }
  let seen = 0
  for (const m of [...Object.values(MODELS), S({ loop: LOOP }), S({ phase: 'working', loop: LOOP }), S({ recap: { asked: 'A long thing that was asked some time ago', changed: 3, next: 'run the tests' } })]) {
    const eta = { long: 'likely under 1.5 hours more', short: 'under 1.5 hours' }
    for (const extra of [{}, full, { eta }, { ...full, eta }]) for (const w of [280, 320, 360, 480, 560, 800, 1000, 1600]) {
      const boxes = []
      const { height } = stripSvg({ ...m, ...extra }, { width: w, boxes })
      const at = `${m.phase} @${w}`
      const crab = boxes.find((b) => b.kind === 'crab')
      for (const b of boxes) {
        assert.ok(b.x0 >= 4 && b.x1 <= w - 4 && b.y0 >= 4 && b.y1 <= height - 4, `${b.kind} inside the strip ${at}: ${JSON.stringify(b)} ${height}`)
        if (b !== crab) assert.ok(!cut(crab, b, 10), `crab clear of ${b.kind} ${at}`)
      }
      const [chats] = boxes.filter((b) => b.kind === 'chats')
      if (chats) for (const b of boxes) if (b !== chats && b !== crab) assert.ok(!cut(chats, b, 2), `chats clear of ${b.kind} ${at}: ${JSON.stringify([chats, b])}`)
      for (const c of boxes.filter((b) => b.kind === 'chip')) for (const b of boxes) if (b.kind === 'text') assert.ok(!cut(c, b, 4) || b.y0 > c.y0 + 10, `chip clear of line 1 ${at}`)
      seen++
    }
  }
  assert.ok(seen > 500, 'many states checked')
})
check('how much longer: on the strip at every width, whatever else is there', () => {
  const eta = { long: 'likely under 10 min more', short: 'under 10 min' }
  const others = { chats: ['wave', 'hammer'].map((pose) => ({ session: 's', title: 'Some chat', pose })), more: 0 }
  const extras = [{}, { tasks: seven }, { facts: FACTS }, { others }, { helpers: { running: 2, total: 2 } }, { quietMin: 4 }, { repeats: 3, nowText: 'Running a long test of everything there is' }, { errorText: 'That command did not work' }]
  for (const phase of ['thinking', 'working']) for (const x of extras) for (const w of [280, 320, 360, 420, 480, 560, 800, 1200, 1600]) {
    const f = stripSvg(S({ phase, eta, nowText: 'Running the tests', ...x }), { width: w })
    assert.ok(words(f.svg).includes('under 10 min'), `${phase} ${Object.keys(x)} @${w}: ${words(f.svg)}`)
    assert.ok(f.alt.includes('Likely under 10 min more'), 'and in the alt text')
  }
  assert.ok(words(stripSvg(S({ phase: 'working', eta }), { width: 800 }).svg).includes('likely under 10 min more'), 'in full when there is room')
  for (const phase of ['idle', 'waiting', 'done', 'error']) assert.ok(!stripSvg(S({ phase, eta }), { width: 800 }).svg.includes('10 min'), `not while ${phase}`)
})
check('no words under 13 px', () => {
  for (const [name, r] of outputs) for (const [, size] of r.svg.matchAll(/font-size="([\d.]+)"/g)) assert.ok(Number(size) >= 13, `${name}: ${size}`)
})
check('every gallery state has a picture', () => {
  const src = readFileSync(join(here, '..', 'tools', 'preview.mjs'), 'utf8')
  for (const pose of ['think', 'read', 'hammer', 'type', 'search', 'plan', 'asleep', 'stopped', 'loop-wait', 'loop-fixed', 'recap', 'limit', 'others', 'cards-waiting']) assert.ok(src.includes(pose), pose)
})

// ---- robustness: bad input never throws
check('bad input', () => {
  for (const m of [undefined, null, {}, { phase: 'nope' }, { phase: 'working', tasks: [null, 5, { label: 7 }], helpers: null, now: NaN, turnStartedAt: 'x' }]) {
    const r = stripSvg(m, { width: NaN })
    assert.ok(r.svg.startsWith('<svg') && r.alt.startsWith('Claude status:'))
  }
  assert.ok(helpersHeaderSvg(null, { width: 300 }).svg.startsWith('<svg'))
})

console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) {
  for (const f of failures) console.log('FAIL', f)
  process.exit(1)
}
