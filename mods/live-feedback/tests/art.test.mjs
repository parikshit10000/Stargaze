// Plain node checks for hooks/art.ts (no test runner needed):
//   NODE_PATH=<folder with node_modules/jsdom> node mods/live-feedback/tests/art.test.mjs
// Without jsdom the XML parse check is skipped (and says so).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

process.removeAllListeners('warning') // quiet the "module type" note for art.ts
const here = dirname(fileURLToPath(import.meta.url))
const art = await import(pathToFileURL(join(here, '..', 'hooks', 'art.ts')).href)
const { stripSvg, helperCardSvg, helpersHeaderSvg, shortModel, fmtClock, fmtTokens, STATE_COLOURS } = art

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
  for (const w of [280, 480, 900]) out.push([`card moving @${w}`, helperCardSvg(helper(), { width: w, now: NOW, moving: true })])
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
    assert.match(r.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+">/)
    const head = r.svg.slice(0, r.svg.indexOf('>'))
    assert.ok(!/\swidth=|\sheight=/.test(head), 'root has no width/height')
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
check('strip alt words', () => {
  assert.match(stripSvg(MODELS.working7, { width: 480 }).alt, /Working, 2:14 so far\. Task 4 of 7: Writing tests\. 2 helpers working/)
  assert.match(stripSvg(MODELS.permission, { width: 480 }).alt, /Needs you · approve a step/)
  assert.match(stripSvg(MODELS.question, { width: 480 }).alt, /answer a question/)
  assert.match(stripSvg(MODELS.done, { width: 480 }).alt, /Done · took 2:14 · 3 files changed/)
  assert.match(stripSvg(MODELS.error, { width: 480 }).alt, /Something went wrong · A step failed: Bash/)
})

// ---- every phase renders its words and colour
check('phases', () => {
  const want = {
    idle: ['Ready', STATE_COLOURS.idle], thinking: ['Thinking', STATE_COLOURS.thinking], working7: ['Working', STATE_COLOURS.working],
    permission: ['Needs you', STATE_COLOURS.waiting], done: ['Done', STATE_COLOURS.done], error: ['Something went wrong', STATE_COLOURS.error],
    bad: ['Working', STATE_COLOURS.bad], badIdle: ['Ready', STATE_COLOURS.bad],
  }
  for (const [k, [word, colour]] of Object.entries(want)) {
    const r = stripSvg(MODELS[k], { width: 480 })
    assert.ok(r.svg.includes(`>${word}<`), `${k} shows ${word}`)
    assert.ok(r.svg.includes(`stroke="${colour}"`), `${k} border is ${colour}`)
  }
  assert.ok(stripSvg(MODELS.idle, { width: 480 }).height < stripSvg(MODELS.working7, { width: 480 }).height, 'idle is one line')
})
check('poses', () => {
  assert.ok(stripSvg(MODELS.working7, { width: 480 }).svg.includes('class="fa"'), 'working crab walks')
  assert.ok(stripSvg(MODELS.thinking, { width: 480 }).svg.includes('class="td td1"'), 'thinking dots')
  assert.ok(stripSvg(MODELS.permission, { width: 480 }).svg.includes('#FFF7E8'), 'waiting sign')
  assert.ok(stripSvg(MODELS.error, { width: 480 }).svg.includes('fill="#E5484D" stroke="#FFD6D6"'), 'error sign')
  const done = stripSvg(MODELS.done, { width: 480 }).svg
  assert.ok(done.includes('class="hop"') && done.includes('class="cf0"') && done.includes('#F6CB4C'), 'done hop, confetti, crown')
  assert.ok(/\.hop\{animation:hop [^}]* 1 both\}/.test(done), 'hop plays once')
  assert.ok(!stripSvg(MODELS.done, { width: 480 }).svg.includes('infinite}.shim') && !done.includes('class="shim"'), 'no shimmer when done')
  const idle = stripSvg(MODELS.idle, { width: 480 }).svg
  assert.ok(!idle.includes('>z</text>') && idle.includes('fill="#FFF6EC"') && !/animation:(?!none)/.test(idle) && !idle.includes('class="breathe"'), 'Ready: the crab is awake (eye glints) and still')
  const dozing = stripSvg(MODELS.dozing, { width: 480 }).svg
  assert.ok(dozing.includes('>z</text>') && !dozing.includes('class="z') && !/animation:(?!none)/.test(dozing), 'dozing: asleep, the z drawn still')
  assert.ok(!stripSvg(MODELS.bad, { width: 480 }).svg.includes('class="fa"'), 'sad crab does not walk')
})

// ---- bar: segments, ticks past 12, flags, shimmer, step trail
check('bar segments and flags', () => {
  const s = stripSvg(MODELS.working7, { width: 480 }).svg
  assert.equal((s.match(/fill="url\(#gfill\)"/g) || []).length, 3, '3 finished segments')
  assert.equal((s.match(/l4\.4 1\.8l-4\.4 1\.8z/g) || []).length, 3, '3 flags')
  assert.ok(s.includes('fill="url(#gact)"') && s.includes('fill="url(#tipglow)"'), 'the current task is the brightest part, with a glowing tip')
  assert.ok(s.includes('class="shim"'), 'shimmer on the active one')
  const t = stripSvg(MODELS.thinking, { width: 480 }).svg
  assert.ok(!t.includes('class="shim"'), 'no shimmer while thinking')
  const m = stripSvg(MODELS.working15, { width: 480 }).svg
  assert.ok(m.includes('clip-path="url(#barclip)"'), 'one continuous bar past 12 tasks')
  assert.equal((m.match(/width="1" height="\d+" fill="#14161E"/g) || []).length, 14, '14 ticks for 15 tasks')
})
check('step trail when no task list', () => {
  const s = stripSvg(MODELS.trail, { width: 480 }).svg
  for (const w of ['Think', 'Read', 'Edit', 'Run', 'Reply']) assert.ok(s.includes(`>${w}<`), w)
  assert.ok(/class="b">Edit</.test(s), 'current step is bold')
  assert.ok(!/%/.test(s.replace(/<style>.*<\/style>/, '').replace(/offset="[^"]*"|[xy][12]?="[^"]*%"|(width|height)="[^"]*%"/g, '')), 'no invented percentage')
  const narrow = stripSvg(MODELS.trail, { width: 300 }).svg
  assert.ok(narrow.includes('> → <'), 'flowing trail on narrow strips')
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
  assert.match(s, /class="tmo" transform="translate\(0,-38\.76\)"/)
  assert.match(s, /class="tst" transform="translate\(0,-19\.38\)"/)
  assert.match(s, /class="tso" transform="translate\(0,-77\.52\)"/)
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
      assert.ok(r.height >= 44 && r.height <= 94, 'strip height')
    }
    const c = helperCardSvg(helper(), { width: w, now: NOW })
    assert.ok(c.svg.includes(`viewBox="0 0 ${w} ${c.height}"`) && c.height === 100, `card at ${w}`)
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
  assert.ok(helperCardSvg(helper(), { width: 480, now: NOW, moving: true }).svg.includes('.tso{animation:ta 10s steps(10) -42.05s infinite}'), 'the moving card keeps its ticking clock')
  assert.match(r.alt, /^Helper: Explore the codebase\. Explorer, Haiku 4\.5\. Working 0:42/)
  const d = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000 }), { width: 480, now: NOW })
  assert.ok(d.svg.includes('Done · 0:41') && d.svg.includes('stroke-linejoin="round" fill="none"'), 'done card text and tick')
  assert.ok(/<rect x="18" y="84" width="[\d.]+" height="5" rx="2.5" fill="url\(#hbar\)"\/>/.test(d.svg), 'full green bar when done')
  assert.ok(d.svg.includes(STATE_COLOURS.done), 'green')
  const f = helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW })
  assert.ok(f.svg.includes('Failed · 0:42'))
  const costumes = { explorer: '#D2AE72', reviewer: '#EEF6FF', tester: '#FAFAF5', developer: '#3F72DB', designer: '#7A2E68', planner: '#66728E' }
  for (const [role, colour] of Object.entries(costumes)) assert.ok(helperCardSvg(helper({ role }), { width: 480, now: NOW }).svg.includes(colour), `${role} costume`)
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

// ---- review fixes: loops keep their place across redraws, the party plays once
check('redraws continue the motion', () => {
  const a = stripSvg(MODELS.working7, { width: 480 }).svg
  const b = stripSvg({ ...MODELS.working7, now: NOW + 2000 }, { width: 480 }).svg
  const delay = (svg, cls) => (svg.match(new RegExp('\\.' + cls + '\\{animation:[^}]*? (-[\\d.]+s)')) || [])[1]
  for (const cls of ['fa', 'fb', 'sway', 'shim', 'breathe', 'td'].filter((c) => a.includes('.' + c + '{animation'))) {
    assert.ok(delay(a, cls) && delay(b, cls), `${cls} has a phase delay`)
  }
  assert.notEqual(delay(a, 'sway'), delay(b, 'sway'), 'the sway phase follows the clock')
  const t = stripSvg(MODELS.thinking, { width: 480 }).svg
  assert.ok(/\.breathe\{animation:breathe 4s ease-in-out -[\d.]+s infinite\}/.test(t), 'thinking breathes once per 4 s, locked to the turn')
  const w = stripSvg(MODELS.permission, { width: 480 }).svg
  assert.ok(/\.breathe\{animation:breathe 3\.6s ease-in-out -[\d.]+s infinite\}/.test(w), 'waiting breathes once per 3.6 s')
  const later = stripSvg({ ...MODELS.done, now: NOW + 30000 }, { width: 480 }).svg
  assert.ok(!later.includes('class="hop"') && !later.includes('class="cf0"') && later.includes('#F6CB4C'), 'a redraw 30 s after Done: still crowned crab, no second party')
  const mid = stripSvg({ ...MODELS.done, now: NOW + 500 }, { width: 480 }).svg
  assert.ok(mid.includes('.hop{animation-delay:-0.5s}'), 'a redraw mid-party carries on from where it was')
  const c1 = helperCardSvg(helper(), { width: 480, now: NOW, moving: true })
  assert.ok(/\.hsh\{animation:hsh 3\.6s ease-in-out -[\d.]+s infinite alternate\}/.test(c1.svg), 'card pill locked to the helper clock')
  assert.ok(!c1.svg.includes('class="fa"') && c1.svg.includes('class="bob"'), 'card crabs do not walk; they bob slowly')
})

// ---- the breathing glow is slow like a breath (DESIGN.md: breathing 3-4 s on a sine curve)
// A breath's curve: slow at both ends and the same up as down, like a sine.
// CSS ease-in-out is cubic-bezier(.42,0,.58,1); a true sine is about (.37,0,.63,1).
function sineLike(curve) {
  const b = curve === 'ease-in-out' ? [0.42, 0, 0.58, 1] : ((/^cubic-bezier\(([^)]*)\)$/.exec(curve) || [])[1] || '').split(',').map(Number)
  if (b.length !== 4 || b.some((n) => !Number.isFinite(n))) return false
  const [x1, y1, x2, y2] = b
  return Math.abs(y1) <= 0.05 && Math.abs(y2 - 1) <= 0.05 && Math.abs(x1 + x2 - 1) <= 0.05 && x1 >= 0.3
}
check('breathing glow: one breath every 3-4 s, slow at both ends like a sine, never linear', () => {
  const seen = new Set()
  for (const [name, m] of Object.entries(MODELS)) {
    const svg = stripSvg(m, { width: 480 }).svg
    if (!svg.includes('class="breathe"')) continue
    seen.add(m.phase)
    const decl = (svg.match(/\.breathe\{animation:([^;}]*)/) || [])[1]
    assert.ok(decl, `${name}: the glow has an animation`)
    const parts = decl.trim().split(/\s+(?![^(]*\))/) // spaces outside brackets
    const times = parts.filter((x) => /^-?[\d.]+m?s$/.test(x)).map((x) => parseFloat(x) / (x.endsWith('ms') ? 1000 : 1))
    const curve = parts.find((x) => /^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$|^(cubic-bezier|steps|linear)\(/.test(x)) ?? 'ease'
    const back = parts.some((x) => x.startsWith('alternate'))
    const kf = (svg.match(/@keyframes breathe\{((?:[^{}]*\{[^{}]*\})*)\}/) || [])[1] ?? ''
    const frames = {}
    for (const [, keys, body] of kf.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const k of keys.split(',')) frames[k.trim().replace(/^from$/, '0%').replace(/^to$/, '100%')] = body
    const there = '0%' in frames && frames['0%'] === frames['100%'] && Object.keys(frames).length > 2 // rises, then falls back
    const period = times[0] * (back && !there ? 2 : 1)
    assert.ok(parts.includes('infinite') && (there || back), `${name}: it rises and falls, again and again: ${decl}`)
    assert.ok(period >= 3 && period <= 4, `${name}: one breath every 3-4 s, not ${period} s`)
    assert.ok(sineLike(curve), `${name}: a sine-like ease-in-out, not ${curve}`)
  }
  assert.ok(seen.has('thinking') && seen.has('waiting'), `thinking and waiting both breathe: ${[...seen]}`)
})

check('helper bars differ by shape', () => {
  const run = helperCardSvg(helper(), { width: 480, now: NOW }).svg
  assert.ok(!run.includes('class="hsh"') && run.includes('stroke-dasharray="0 5"') && /<rect x="18" y="84" width="\d+" height="5" rx="2.5" fill="url\(#hbar\)"\/>/.test(run), 'running: a short solid pill and a dotted rest')
  const moving = helperCardSvg(helper(), { width: 480, now: NOW, moving: true }).svg
  assert.ok(moving.includes('class="hsh"') && !moving.includes('fill-opacity=".45"'), 'moving card: a short gliding pill, not a full bar')
  const failed = helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW }).svg
  assert.ok(failed.includes('stroke-dasharray="6 2"'), 'failed: dashed')
  const stopped = helperCardSvg(helper({ status: 'stopped', endedAt: NOW }), { width: 480, now: NOW }).svg
  assert.ok(stopped.includes('stroke-dasharray="0 6"'), 'stopped: dotted')
  assert.ok(failed.includes('cx="60" cy="58" r="7"'), 'badge on the halo edge, off the crab')
})

check('a failed step shows while Claude works on, calmly', () => {
  for (const m of [{ ...MODELS.working7, errorText: 'A step failed: Bash' }, MODELS.snag, { ...MODELS.thinking, errorText: 'A step failed: Bash' }]) {
    for (const w of [280, 480, 800]) {
      const r = stripSvg(m, { width: w })
      assert.ok(r.svg.includes('>A step failed: Bash<'), 'line 2: the words')
      assert.ok(!r.svg.includes('#E5484D'), 'no failed red anywhere')
      assert.ok(r.svg.includes('class="snag"') && r.svg.includes('fill="#E8A945"'), 'the amber snag mark')
      assert.match(r.svg, /<text x="[\d.]+" y="(?:70|80)" font-size="[\d.]+" fill="#C9CDD5">A step failed: Bash<\/text>/, 'grey words, not pink')
      assert.ok(/A step failed: Bash/.test(r.alt), 'alt says it too')
    }
  }
  const e = stripSvg(MODELS.error, { width: 480 }).svg
  assert.ok(e.includes('fill="#E5484D" stroke="#FFD6D6"') && !e.includes('class="snag"'), 'the error phase keeps its red look')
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
  for (const r of ROLES) assert.ok(PANEL_MOVING.test(helperCardSvg(helper({ role: r }), { width: 480, now: NOW, moving: true }).svg), `${r} moving card`)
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
  // running pictures keep their phase-locked loops exactly
  const w = stripSvg(MODELS.working7, { width: 480 }).svg
  assert.ok(w.includes('.fa{animation:fa 1.2s steps(2,jump-none) -0.8s infinite}') && w.includes('@keyframes fa{from{opacity:1}to{opacity:0}}'), 'walk kept')
  assert.ok(w.includes('.sway{animation:sway 2.4s ease-in-out -4.4s infinite alternate}'), 'sway kept')
  assert.ok(!w.includes('.bob{') && !w.includes('@keyframes zf'), 'unused loops gone')
})

// ---- round 1: the stopped look
check('stopped: calm grey, pause sign, no motion', () => {
  for (const w of [280, 320, 480, 800]) {
    for (const m of [MODELS.stopped, MODELS.stoppedBad]) {
      const r = stripSvg(m, { width: w })
      assert.equal(r.alt, 'Claude status: Stopped, as you asked. Nothing is lost. Say what to do next.')
      assert.equal(r.height, w >= 560 ? 56 : 50, 'one line, 50 px (56 when wide)')
      assert.ok(!r.svg.includes('#E5484D'), 'never red')
      assert.ok(!r.svg.includes(STATE_COLOURS.bad), 'grey even when the mood is bad')
      assert.ok(r.svg.includes(`stroke="${STATE_COLOURS.idle}" stroke-opacity=".6"`), 'grey border')
      assert.ok(!PANEL_MOVING.test(r.svg) && !r.svg.includes('class="breathe"'), 'no animation at all')
      assert.ok(r.svg.includes('>Stopped<') && r.svg.includes('>as you asked<'), 'the words')
      assert.ok(r.svg.includes('fill="#EEF0F3" stroke="#8A8F98"'), 'pause sign frame')
      assert.equal((r.svg.match(/width="2.2" height="7" rx=".6" fill="#4E5461"/g) || []).length, 2, 'two pause bars')
      assert.ok(!r.svg.includes('>z</text>'), 'awake, not asleep')
    }
  }
  assert.ok(stripSvg(MODELS.stopped, { width: 800 }).svg.includes(' · nothing is lost<'), 'the quiet tail on wide strips')
  assert.ok(!stripSvg(MODELS.stopped, { width: 280 }).svg.includes('nothing is lost'), 'tail dropped when narrow')
  const notIdle = stripSvg({ ...MODELS.working7, stopped: true }, { width: 480 })
  assert.ok(notIdle.alt.startsWith('Claude status: Working'), 'stopped counts only while idle')
})

// ---- round 1: say what Claude is doing
const line2Text = (svg) => {
  const m = svg.match(/<text x="19" y="(?:70|80)" font-size="[\d.]+" fill="#C9CDD5">([^<]*)<\/text>/)
  return m ? m[1] : null
}
check('narration line', () => {
  for (const w of [320, 480, 800]) {
    const r = stripSvg(MODELS.workingNow, { width: w })
    assert.equal(line2Text(r.svg), 'Reading speak.py', `line 2 @${w}`)
    assert.ok(!r.svg.includes('>Think<') && !r.svg.includes('>Read<'), 'the words replace the step labels')
    assert.ok(r.svg.includes('fill="url(#gfill)"'), 'the bar stays')
  }
  assert.match(stripSvg(MODELS.workingNow, { width: 480 }).alt, /^Claude status: Working, 2:14 so far\. Reading speak\.py\.$/)
  const t = stripSvg(MODELS.thinking, { width: 480 })
  assert.equal(line2Text(t.svg), 'Reading your message', 'thinking with no words')
  assert.match(t.alt, /^Claude status: Thinking, 2:14 so far\. Reading your message\.$/)
  assert.equal(line2Text(stripSvg(MODELS.thinkingNow, { width: 480 }).svg), 'Planning the pause button')
  const trail = stripSvg(MODELS.trail, { width: 480 }).svg
  assert.ok(trail.includes('>Edit<') && line2Text(trail) === null, 'working with no words keeps the step trail')
  const long = Array.from({ length: 40 }, (_, i) => ['Reading', 'the', 'settings', 'file', 'and'][i % 5]).join(' ').slice(0, 200)
  for (const w of [320, 480, 800]) {
    const cut = line2Text(stripSvg({ ...MODELS.workingNow, nowText: long }, { width: w }).svg) || ''
    assert.ok(cut.endsWith('…') && long.startsWith(cut.slice(0, -1) + ' '), `cut at a whole word @${w}: ${cut}`)
  }
  const nasty = stripSvg({ ...MODELS.workingNow, nowText: 'Fix <b>& "it"' }, { width: 480 })
  assert.ok(nasty.svg.includes('>Fix &lt;b&gt;&amp; &quot;it&quot;<') && !nasty.svg.includes('<b>'), 'escaped')
  const withTasks = stripSvg({ ...MODELS.working7, nowText: 'Reading speak.py' }, { width: 480 })
  assert.ok(withTasks.svg.includes('>Task 4 of 7<') && !withTasks.svg.includes('Reading speak.py'), 'a task list keeps line 2')
  assert.ok(!stripSvg({ ...MODELS.permission, nowText: 'Reading speak.py' }, { width: 480 }).svg.includes('Reading speak.py'), 'only while thinking or working')
})

// ---- round 1: "Needs you" says what and where
check('needs you: what to approve, where to answer', () => {
  const p = stripSvg(MODELS.permissionText, { width: 800 })
  assert.ok(p.svg.includes('>OK to edit extension.js?<') && p.svg.includes('>Choose Yes or No in the chat<'), 'permission words')
  assert.ok(!p.svg.includes('approve a step'), 'in place of "approve a step"')
  assert.equal(p.alt, 'Claude status: Needs you · OK to edit extension.js? Choose Yes or No in the chat, 2:14 so far.')
  assert.ok(p.svg.includes('tclip'), 'the timer stays')
  const pt = stripSvg({ ...MODELS.permissionText, tasks: seven }, { width: 480 })
  assert.ok(pt.svg.includes('>Choose Yes or No in the chat<') && !pt.svg.includes('Task 4 of 7'), 'the instruction takes line 2')
  const q = stripSvg(MODELS.questionText, { width: 800 })
  assert.ok(q.svg.includes('>Pick an answer in the chat<') && q.svg.includes('Claude asks: Which colour should the pause button be?'), 'question words')
  assert.equal(q.alt, 'Claude status: Needs you · Claude asks: Which colour should the pause button be? Pick an answer in the chat, 2:14 so far.')
  const o = stripSvg(MODELS.otherText, { width: 480 })
  assert.ok(o.svg.includes('>A dialog is open<') && !/Choose|Pick an/.test(o.svg), 'other: line 1 words, line 2 as today')
  assert.match(o.alt, /^Claude status: Needs you · A dialog is open, 2:14 so far\.$/)
  // long words are cut on a narrow strip; the alt keeps them all
  const longAsk = 'OK to edit vscode-extension/inject/a-very-long-file-name-for-the-sky.js and two more files?'
  const n = stripSvg({ ...MODELS.permissionText, waitingText: longAsk }, { width: 320 })
  assert.ok(!n.svg.includes(longAsk) && /class="b" fill="#F3F4F6">OK to edit[^<]*…<\/text>/.test(n.svg), 'cut with … at 320, on line 2')
  assert.ok(n.alt.includes(longAsk + ' Choose Yes or No in the chat'), 'alt has the full words')
  const dot = stripSvg({ ...MODELS.permissionText, waitingText: 'OK to run the tests' }, { width: 480 })
  assert.ok(dot.alt.includes('OK to run the tests. Choose Yes or No'), 'a full stop when the words have none')
  const cutAsk = stripSvg({ ...MODELS.questionText, waitingText: 'Claude asks: Which of these three colours should the status…' }, { width: 480 })
  assert.ok(cutAsk.alt.includes('status… Pick an answer') && !cutAsk.alt.includes('….'), 'no full stop after words already cut with …')
  assert.equal(stripSvg({ ...MODELS.permission, waitingText: '' }, { width: 480 }).svg, stripSvg(MODELS.permission, { width: 480 }).svg, 'empty words = no words')
})

// ---- round 1: the receipt
const receiptText = (svg) => {
  const m = svg.match(/<text x="19" y="(?:70|80)" font-size="[\d.]+"[^>]*>(.*?)<\/text>/)
  return m ? m[1].replace(/<[^>]+>/g, '') : null
}
check('done receipt: which files changed', () => {
  for (const w of [320, 800]) {
    const none = stripSvg(MODELS.doneNoFiles, { width: w })
    assert.equal(receiptText(none.svg), 'No files changed', `0 files @${w}`)
    assert.match(none.alt, /No files changed\.$/)
    const one = stripSvg({ ...MODELS.doneFiles, filesChanged: 1, changedFiles: ['C:\\work\\speak.py'] }, { width: w })
    assert.equal(receiptText(one.svg), 'Changed speak.py', `1 file @${w}`)
    assert.match(one.alt, /Done · took 0:05 · 1 file changed\. Changed speak\.py\./)
    const five = stripSvg(MODELS.doneFiles, { width: w })
    const txt = receiptText(five.svg)
    assert.ok(five.svg.includes('fill="url(#gfill)"'), 'the bar stays')
    assert.match(five.alt, /Changed extension\.js, speak\.py, notes\.md, sky\.js, buttons\.js\./, 'alt names every file')
    if (w === 800) assert.equal(txt, 'Changed extension.js, speak.py, notes.md, sky.js, buttons.js')
    else assert.match(txt, /^Changed extension\.js(, [\w.]+)* \+\d$/, `5 files fitted @${w}: ${txt}`)
    assert.ok(!five.svg.includes('>Think<'), 'in place of the step labels')
  }
  const eight = stripSvg({ ...MODELS.doneFiles, filesChanged: 11 }, { width: 800 })
  assert.match(receiptText(eight.svg), / \+6$/, '"+N" counts every file, not only the named ones')
  assert.match(eight.alt, /buttons\.js and 6 more\./)
  const tasks = stripSvg({ ...MODELS.done, changedFiles: ['a.js'] }, { width: 480 })
  assert.ok(tasks.svg.includes('All 7 tasks done') && !tasks.svg.includes('Changed a.js'), 'a task list keeps line 2')
  const longName = stripSvg({ ...MODELS.doneFiles, changedFiles: ['a-really-long-file-name-that-will-not-fit-on-any-narrow-strip-at-all.test.mjs', 'b.js'], filesChanged: 2 }, { width: 280 })
  assert.match(receiptText(longName.svg), /^Changed a-really.*… \+1$/, 'one long name is cut, the rest counted')
})
check('idle receipt: stays until you come back', () => {
  for (const w of [280, 320, 480, 800]) {
    const r = stripSvg(MODELS.receipt, { width: w })
    assert.equal(r.height, w >= 560 ? 56 : 50, 'one line')
    assert.equal(r.alt, 'Claude status: Ready · your turn. Last reply took 2:14 and changed extension.js, speak.py, notes.md.')
    assert.ok(!PANEL_MOVING.test(r.svg) && !r.svg.includes('>z</text>') && r.svg.includes('fill="#FFF6EC"'), 'crab awake, still')
    assert.ok(r.svg.includes('>Ready<') && r.svg.includes('>your turn<'), 'today\'s words first')
  }
  assert.ok(stripSvg(MODELS.receipt, { width: 800 }).svg.includes('> · last: 2:14 · 3 files changed<'), 'the quiet tail')
  const narrow = stripSvg(MODELS.receipt, { width: 280 }).svg
  assert.ok(!narrow.includes('files changed<'), 'a tail that does not fit is dropped (the file part first)')
  const nf = stripSvg(MODELS.receiptNoFiles, { width: 800 })
  assert.ok(nf.svg.includes('> · last: 2:14<') && !nf.svg.includes('changed'), 'no file part when 0 files')
  assert.equal(nf.alt, 'Claude status: Ready · your turn. Last reply took 2:14.')
  const count = stripSvg({ ...MODELS.receipt, changedFiles: undefined }, { width: 800 })
  assert.match(count.alt, /Last reply took 2:14 and changed 3 files\.$/, 'a count when the names are not given')
  assert.ok(!stripSvg({ ...MODELS.receipt, stopped: true }, { width: 800 }).svg.includes('last:'), 'stopped wins over the receipt')
})

// ---- round 1: these stay exactly as before (motion trimmed only); update on purpose only
// (round 2 on purpose: idle is awake, the clock gained an hours column, a done trail is one bar)
check('today\'s look unchanged where nothing new was given', () => {
  const GOLDEN = {
    'idle@320': 'f88640a7d6313e5b', 'idle@480': '12a667a6a2f6fb71', 'idle@800': '6bfb543954e58309',
    'badIdle@320': '7f01b92ca13c4195', 'badIdle@480': '2d8ca978a2c47ffd', 'badIdle@800': '141b40541a80a57a',
    'permission@320': 'f7761eca6ba5bcf2', 'permission@480': '09a5768d52db761a', 'permission@800': 'be8f5d54d543fea8',
    'question@320': '8bb03e6c1671fd0a', 'question@480': '2aed9a899d8a92b8', 'question@800': '4daacb7f72856c0a',
    'other@320': '86750b22cdcef121', 'other@480': '5b75ff8c91fd2cda', 'other@800': '058c029c242a22c3',
    'trail@320': '286100e519768712', 'trail@480': 'b69581431b8ed55f', 'trail@800': '62196745df835574',
    'doneTrail@320': 'b6cc7c44192925ca', 'doneTrail@480': '56f056e0bec326c1', 'doneTrail@800': 'fd5cd93458ff81d4',
  }
  for (const [k, want] of Object.entries(GOLDEN)) {
    const [name, w] = k.split('@')
    const r = stripSvg(MODELS[name], { width: Number(w) })
    const got = createHash('sha256').update(r.svg + '\n' + r.alt).digest('hex').slice(0, 16)
    assert.equal(got, want, `${k} changed: if on purpose, update GOLDEN`)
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

// ---- round 2: needs you, the question whole, and a wait clock that goes still
const line2Bold = (svg) => (svg.match(/<text x="19" y="(?:70|80)" font-size="[\d.]+" class="b" fill="#F3F4F6">([^<]*)<\/text>/) || [])[1]
check('needs you on a narrow strip: how to answer, then the question whole', () => {
  for (const w of [280, 320, 400, 439]) {
    const r = stripSvg(MODELS.waitFresh, { width: w })
    assert.ok(r.svg.includes('>Needs you<') && r.svg.includes('>Yes or No?<'), `line 1 @${w}`)
    assert.equal(line2Bold(r.svg), 'OK to edit extension.js?', `line 2 holds the whole question @${w}`)
    assert.ok(r.svg.includes('fill="#FFF7E8" stroke="#E0A23A"'), 'the crab holds its "!" sign')
  }
  const q = stripSvg({ ...MODELS.waitQuestion, waitingSince: undefined }, { width: 320 })
  assert.ok(q.svg.includes('>pick an answer<'), 'question: line 1')
  assert.equal(line2Bold(q.svg), 'Which colour should the pause button be?', 'the question, without "Claude asks:"')
  assert.ok(!q.svg.includes('Claude asks'), 'no prefix in the picture')
  assert.match(q.alt, /Claude asks: Which colour/, 'the alt keeps the full words')
  const other = stripSvg({ ...MODELS.otherText, waitingSince: NOW - 5000 }, { width: 320 })
  assert.ok(/>Needs you<\/tspan><\/text>/.test(other.svg) && line2Bold(other.svg) === 'A dialog is open', 'other: plain "Needs you", then the words')
  // wide strips keep today's layout when the words fit on line 1
  const wide = stripSvg(MODELS.waitFresh, { width: 800 }).svg
  assert.ok(wide.includes('>OK to edit extension.js?</tspan>') && wide.includes('>Choose Yes or No in the chat<') && !line2Bold(wide), 'wide: as today')
  // a long question on a wide strip goes to line 2 rather than being cut
  const q480 = stripSvg(MODELS.waitQuestion, { width: 480 }).svg
  assert.equal(line2Bold(q480), 'Which colour should the pause button be?', 'cut on line 1 at 480: line 2 instead')
  // the bold line never runs past the strip
  for (let w = 280; w < 560; w += 20) {
    const r = stripSvg({ ...MODELS.waitQuestion, waitingText: 'Claude asks: Which of these three colours should the status strip use for waiting?' }, { width: w })
    const t = line2Bold(r.svg) || ''
    assert.ok(t && art.textWidth(t, w >= 560 ? 16 : 14, true) <= w - 38 + 0.01, `fits @${w}: ${t}`)
  }
})
check('needs you: the clock counts the wait, then goes still', () => {
  for (const w of [320, 480, 800]) {
    const fresh = stripSvg(MODELS.waitFresh, { width: w })
    assert.ok(fresh.svg.includes('>waiting</text>') && fresh.svg.includes('tclip'), `under a minute: "waiting 0:30", ticking @${w}`)
    assert.ok(fresh.svg.includes('class="breathe"') && PANEL_MOVING.test(fresh.svg), 'and breathing')
    assert.match(fresh.svg, /\.tso\{animation:ta 10s steps\(10\) -30\.05s infinite\}/, 'the wait, not the turn')
    assert.match(fresh.alt, /, waiting 0:30\.$/)
    const still = stripSvg(MODELS.waitLong, { width: w })
    assert.ok(!PANEL_MOVING.test(still.svg) && !still.svg.includes('@keyframes') && !/animation:(?!none)/.test(still.svg), `90 s: a still picture @${w}`)
    assert.ok(still.svg.includes('>waiting since 14:02<') && !still.svg.includes('tclip') && !still.svg.includes('class="breathe"'), 'reads "waiting since 14:02"')
    assert.equal(still.alt, 'Claude status: Needs you · OK to edit extension.js? Choose Yes or No in the chat, waiting since 14:02.')
  }
  const at60 = stripSvg({ ...MODELS.waitFresh, waitingSince: NOW - 60000 }, { width: 480 }).svg
  assert.ok(!PANEL_MOVING.test(at60), 'at 60 s it is still')
  const noText = stripSvg({ ...MODELS.waitLong, waitingSinceText: undefined }, { width: 480 })
  assert.ok(noText.svg.includes('>still waiting<') && !PANEL_MOVING.test(noText.svg), 'no clock words given: "still waiting"')
  const plain = stripSvg({ ...MODELS.permission, waitingSince: NOW - 90000, waitingSinceText: '14:02' }, { width: 320 })
  assert.ok(plain.svg.includes('>waiting since 14:02<') && plain.svg.includes('>Task 4 of 7<') && !PANEL_MOVING.test(plain.svg), 'no words: today\'s lines, still clock')
  assert.equal(stripSvg({ ...MODELS.permission, waitingSince: undefined }, { width: 480 }).svg, stripSvg(MODELS.permission, { width: 480 }).svg, 'no waitingSince: as today')
  const q = stripSvg(MODELS.waitQuestion, { width: 320 })
  assert.match(q.alt, /waiting since 14:02\./, 'a clock that gives way to the question is still in the alt')
  assert.ok(!stripSvg({ ...MODELS.working7, waitingSince: NOW - 90000 }, { width: 480 }).svg.includes('waiting'), 'only while waiting')
})

// ---- round 2: helper cards say what each helper found
const cardLine2 = (svg) => (svg.match(/<text x="72" y="52" font-size="14.5"[^>]*>(.*?)<\/text>/) || [])[1]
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
    assert.ok(72 + art.textWidth('Found: ', 14.5, true) + art.textWidth(shown, 14.5) <= w - 18 + 0.01, `stays on the card @${w}`)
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
  // finished cards without found are byte-for-byte as before round 2
  const GOLD = { 'done@320': '97f82fa14d96d1bc', 'done@480': '6adb3fdb2c3f7006', 'failed@320': '0bf0eae8628d16f8', 'failed@480': '329d9a19bec205ae', 'stopped@320': '796312c06f10e8cc', 'stopped@480': '27382b1815a62aef' }
  for (const [k, want] of Object.entries(GOLD)) {
    const [st, w] = k.split('@')
    const r = helperCardSvg(helper({ status: st, endedAt: NOW - 1000 }), { width: Number(w), now: NOW })
    assert.equal(createHash('sha256').update(r.svg + '\n' + r.alt).digest('hex').slice(0, 16), want, `${k} card changed`)
  }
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
  // widths: under 10 minutes as before; past an hour the real width
  const wait = (sec) => stripSvg({ ...MODELS.permission, turnStartedAt: NOW - sec * 1000 }, { width: 480 }).svg
  assert.ok(wait(134).includes('<g transform="translate(435.32,70)"'), 'under 600 s: the width is unchanged')
  assert.ok(wait(754).includes('<g transform="translate(427.78,70)"'), '10 minutes: one more digit')
  assert.ok(wait(3700).includes('<g transform="translate(417.19,70)"'), 'past an hour: hours and a colon more')
  const long = stripSvg(MODELS.hour, { width: 480 })
  assert.match(long.alt, /1:01:40 so far/)
  for (const w of [280, 320, 480, 800]) assert.equal(readClock(stripSvg(MODELS.hour, { width: w }).svg), '1:01:40', `@${w}`)
})

// ---- round 2: how full the chat is
check('chat chip with a pixel weather icon', () => {
  const r46 = stripSvg(MODELS.chat46, { width: 480 })
  assert.ok(r46.svg.includes('>Chat 46% full<') && r46.svg.includes('class="wx-sun"'), '46%: sun')
  assert.ok(r46.svg.includes('>2 helpers<'), 'beside the helpers chip')
  assert.ok(r46.alt.endsWith('2 helpers working. Chat 46% full.'), 'alt')
  assert.ok(stripSvg({ ...MODELS.chat46, contextPct: 60 }, { width: 480 }).svg.includes('class="wx-part"'), '60%: sun and cloud')
  assert.ok(stripSvg(MODELS.chat82, { width: 480 }).svg.includes('class="wx-cloud"'), '82%: cloud')
  const r93 = stripSvg({ ...MODELS.chat93, chatChip: true }, { width: 480 })
  assert.ok(r93.svg.includes('class="wx-rain"') && r93.svg.includes('>Chat 93% full<'), '93%: rain')
  for (const w of [320, 480, 800]) {
    assert.ok(stripSvg(MODELS.chat93, { width: w }).svg.includes('chat nearly full'), `done receipt says "chat nearly full" @${w}`)
    assert.ok(stripSvg(MODELS.chat93idle, { width: w }).svg.includes('chat nearly full'), `idle receipt says it @${w}`)
  }
  assert.ok(stripSvg(MODELS.chat93idle, { width: 800 }).svg.includes('> · last: 2:14 · 1 file changed · chat nearly full<'), 'the receipt ends with it')
  const tight = stripSvg({ ...MODELS.chat93, filesChanged: 2, changedFiles: ['extension.js', 'speak.py'] }, { width: 320 })
  assert.match(receiptText(tight.svg), /^Changed extension\.js \+1 · chat nearly full$/, 'narrow: a name gives way to "+1" before the warning does')
  assert.match(tight.alt, /Changed extension\.js, speak\.py\. Chat 93% full\.$/, 'the alt names both files')
  assert.ok(!stripSvg({ ...MODELS.chat93, contextPct: 84 }, { width: 800 }).svg.includes('nearly full'), 'under 85%: no words')
  assert.ok(!stripSvg({ ...MODELS.working7, contextPct: 93 }, { width: 800 }).svg.includes('nearly full'), 'only idle or done')
  assert.ok(!stripSvg({ ...MODELS.stopped, contextPct: 93 }, { width: 800 }).svg.includes('nearly full'), 'not after a Stop')
  // narrow: one chip only
  const n46 = stripSvg(MODELS.chat46, { width: 320 }).svg
  assert.ok(n46.includes('>2 helpers<') && !n46.includes('>Chat '), '320, helpers running: only the helpers chip')
  assert.ok(!stripSvg({ ...MODELS.chat46, contextPct: 93 }, { width: 320 }).svg.includes('>Chat '), 'even when nearly full')
  // (working: at 320 the thinking crab's dots need the room, so a thinking strip keeps the clear gap and drops the chip)
  const solo = stripSvg({ ...MODELS.chat82, phase: 'working', step: 'read', helpers: { running: 0, total: 2 } }, { width: 340 }).svg
  assert.ok(solo.includes('>Chat 82% full<') && !solo.includes('helpers done'), '340, none running, 70% or more: the chat chip')
  assert.ok(!stripSvg({ ...MODELS.chat82, contextPct: 69 }, { width: 320 }).svg.includes('>Chat '), 'under 70% on a narrow strip: no chat chip')
  // still: no motion added
  for (const m of [MODELS.chat93, MODELS.chat93idle, { ...MODELS.receipt, contextPct: 46 }]) {
    for (const w of [320, 480, 800]) assert.ok(!PANEL_MOVING.test(stripSvg({ ...m, now: m.now + 30000 }, { width: w }).svg), 'a still strip stays still')
  }
  assert.equal(stripSvg({ ...MODELS.working7, contextPct: null }, { width: 480 }).svg, stripSvg(MODELS.working7, { width: 480 }).svg, 'null: no chip')
  assert.equal(stripSvg({ ...MODELS.working7, contextPct: 140, chatChip: true }, { width: 480 }).svg.includes('>Chat 100% full<'), true, 'clamped')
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

// ---- round 2: awake at "your turn"
check('Ready: awake; asleep only when dozing', () => {
  for (const w of [280, 480, 800]) {
    for (const m of [MODELS.idle, MODELS.receipt]) {
      const r = stripSvg(m, { width: w }).svg
      assert.ok(!r.includes('>z</text>') && r.includes('fill="#FFF6EC"') && !PANEL_MOVING.test(r), `awake and still @${w}`)
    }
    for (const m of [MODELS.dozing, MODELS.receiptDozing]) {
      const r = stripSvg(m, { width: w }).svg
      assert.equal((r.match(/>z<\/text>/g) || []).length, 2, 'two still z')
      assert.ok(!r.includes('fill="#FFF6EC"') && !PANEL_MOVING.test(r), `asleep and still @${w}`)
    }
  }
  assert.ok(stripSvg({ ...MODELS.stopped, dozing: true }, { width: 480 }).svg.includes('fill="#EEF0F3" stroke="#8A8F98"'), 'stopped keeps its pause sign')
  assert.ok(!stripSvg({ ...MODELS.working7, dozing: true }, { width: 480 }).svg.includes('>z</text>'), 'dozing counts only while idle')
})

// ---- round 2: the step trail never jumps back; Done is one bar
check('no task list: furthest step, and a solid bar when done', () => {
  const back = S({ phase: 'working', step: 'read', stepsSeen: ['think', 'read', 'edit', 'run', 'read'] })
  for (const w of [320, 480, 800]) {
    const s = stripSvg(back, { width: w }).svg
    const barW = w - 38
    const segW = (barW - 12) / 5
    const runX = Math.round((19 + 3 * (segW + 3)) * 100) / 100
    assert.ok(s.includes(`<linearGradient id="gact" gradientUnits="userSpaceOnUse" x1="${runX}"`), `the bright tip is on Run @${w}`)
  }
  assert.ok(/class="b">Run</.test(stripSvg(back, { width: 480 }).svg), 'Run is the bold label')
  for (const m of [MODELS.doneTrail, MODELS.doneFiles, S({ phase: 'done', lastTurnMs: 5000, stepsSeen: ['think', 'read', 'edit', 'reply'], changedFiles: ['a.js'], filesChanged: 1 })]) {
    for (const w of [320, 480, 800]) {
      const s = stripSvg(m, { width: w }).svg
      assert.ok(!s.includes('fill="#ffffff" fill-opacity=".14"'), `no empty segment @${w}`)
      assert.ok(s.includes(`<rect x="19" y="${w >= 560 ? 50 : 43}" width="${w - 38}" height="${w >= 560 ? 12 : 10}" rx="${w >= 560 ? 6 : 5}" fill="url(#gfill)"/>`), `one solid bar @${w}`)
    }
  }
  const tasks = stripSvg({ ...MODELS.done, now: NOW + 30000 }, { width: 480 }).svg
  assert.equal((tasks.match(/fill="url\(#gfill\)"/g) || []).length, 7, 'a to-do list keeps its segments')
})

// ---- the visual upgrade (22 Dec): light, comet, sweep, tick
check('error: the reason always has line 2, line 1 is only the title', () => {
  for (const w of [280, 480, 800, 1600]) {
    const s = stripSvg(MODELS.error, { width: w }).svg
    assert.match(s, />Something went wrong<\/tspan><\/text>/, `line 1 @${w}`)
    assert.match(s, /<text x="19" y="(?:70|80)" font-size="[\d.]+" fill="#[\da-f]{6}">A step failed: Bash<\/text>/, `line 2 @${w}`)
  }
})
check('done: a quiet recap of only the steps it took', () => {
  const s = stripSvg(S({ phase: 'done', lastTurnMs: 5000, stepsSeen: ['think', 'run', 'reply'] }), { width: 1184 }).svg
  assert.ok(s.includes('>Think → Run → Reply<') && !s.includes('Read') && !s.includes('Edit'))
})
check('thinking and waiting with no task list: one track with a soft tip', () => {
  for (const m of [MODELS.thinking, MODELS.permissionText]) for (const w of [280, 480, 1184]) {
    const s = stripSvg(m, { width: w }).svg
    assert.equal((s.match(/fill="#ffffff" fill-opacity="\.14"/g) || []).length, 1, `one piece @${w}`)
    assert.ok(s.includes('fill="url(#gsoft)"'), 'soft tip')
  }
})
check('border light only while thinking or working; comet sparks only while working', () => {
  for (const [name, m] of Object.entries(MODELS)) {
    const s = stripSvg(m, { width: 600 }).svg
    assert.equal(s.includes('class="beam"'), m.phase === 'thinking' || m.phase === 'working', `${name}: border light`)
    if (m.phase !== 'working') assert.ok(!s.includes('class="sp0"'), `${name}: no sparks`)
  }
  assert.ok(stripSvg(MODELS.working7, { width: 600 }).svg.includes('class="sp0"'), 'sparks while working')
})
check('one-shot and travelling parts are hidden when motion is off', () => {
  for (const m of [MODELS.working7, MODELS.thinking, MODELS.done]) {
    for (const [tag] of stripSvg(m, { width: 600 }).svg.matchAll(/<\w+ [^>]*class="(?:beam|sp\d|sweep|burst)"[^>]*>/g)) assert.ok(tag.includes('opacity="0"'), tag)
  }
})
check('Done: the sweep and the star burst play once, then a still picture', () => {
  const s = stripSvg(MODELS.done, { width: 600 }).svg
  assert.match(s, /\.sweep\{animation:sweep \.6s [^}]* 1 both\}/)
  assert.match(s, /\.burst\{animation:burst \.9s [^}]* 1 both\}/)
  const later = stripSvg(doneAt(1700), { width: 600 }).svg
  assert.ok(!later.includes('class="sweep"') && !later.includes('class="burst"') && !PANEL_MOVING.test(later))
})
check('done card: the tick draws itself once, right as the helper ends', () => {
  const card = (ago) => helperCardSvg(helper({ status: 'done', endedAt: NOW - ago }), { width: 480, now: NOW }).svg
  assert.match(card(0), /\.tick\{animation:tick \.4s [^}]* 1 both\}/)
  assert.ok(!PANEL_MOVING.test(card(700)), 'drawn later: a still picture')
  assert.ok(!PANEL_MOVING.test(helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW }).svg), 'only a tick draws itself')
})

check('gallery shows the round 2 states', () => {
  const src = readFileSync(join(here, '..', 'tools', 'preview.mjs'), 'utf8')
  for (const id of ['waiting-narrow', 'waiting-still', 'working-snag', 'chat-46', 'chat-82', 'chat-93', 'ready-awake', 'ready-dozing', 'working-hour', 'done-trail', 'cards-found', 'cards-moving']) {
    assert.ok(src.includes(id), `gallery has ${id}`)
  }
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
  assert.ok(r.svg.includes('<rect x="18" y="84" width="') && r.svg.includes('fill="#E8A945"/>') && r.svg.includes('stroke="#E8A945" stroke-opacity=".45"'), 'amber pill and dotted rest')
  assert.ok(r.svg.includes('shape-rendering="crispEdges" fill="#3A2606"'), 'pixel "!" badge')
  assert.ok(r.alt.includes('Needs you: OK to search files? 1:56 so far.') && !r.alt.includes('Working') && !r.alt.includes('Now:'), r.alt)
  // still even when the moving card is asked for
  const m = helperCardSvg(helper({ waiting: true }), { width: 480, now: NOW, moving: true })
  assert.ok(!PANEL_MOVING.test(m.svg) && !m.svg.includes('class="hsh"'), 'moving: true stays still while waiting')
  assert.ok(m.svg.includes('> · approve a step</tspan>'), 'default words')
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

check('waiting: absent or false is today\'s look, byte for byte', () => {
  const GOLD = {
    'run@280': '1cbdffca6f79d961', 'run@320': '6e19f26a5a34247b', 'run@480': 'a388776193768e9e', 'run@900': '135eda5bafd14c5b',
    'moving@280': 'f1a8f4bf223954a5', 'moving@480': 'e14b15751242834b',
    'header@280': 'a3d068eb121eb730', 'header@320': '016199692779c922', 'header@480': '32349c1584df4442', 'header@900': '4680247c4e9d85f0',
  }
  const hash = (r) => createHash('sha256').update(r.svg + '\n' + r.alt).digest('hex').slice(0, 16)
  for (const extra of [{}, { waiting: false, waitingText: 'ignored' }]) {
    for (const [k, want] of Object.entries(GOLD)) {
      const [kind, w] = k.split('@')
      const width = Number(w)
      const r = kind === 'run' ? helperCardSvg(helper({ activity: 'Reading src/a.ts', ...extra }), { width, now: NOW })
        : kind === 'moving' ? helperCardSvg(helper(extra), { width, now: NOW, moving: true })
          : helpersHeaderSvg([helper(extra), helper({ id: 'h2', status: 'done', role: 'tester' })], { width })
      assert.equal(hash(r), want, `${k} changed`)
    }
  }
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

check('gallery shows the waiting helper card', () => {
  const src = readFileSync(join(here, '..', 'tools', 'preview.mjs'), 'utf8')
  assert.ok(src.includes('cards-waiting'), 'gallery has cards-waiting')
})

// ---- overlap: the crab stands on the bar and keeps clear of words, chips and flags
// art.ts keeps CLEAR (12 px) between the crab and the words. A walking crab
// sways 2 px each way, so at the end of its sway it is 10 px from the words.
check('no overlaps: crab on the bar, 12 px clear of words and chips (also while it walks), every state and width', () => {
  const cut = (a, b, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap
  const extra = [
    S({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to read README.md?', waitingSince: NOW - 90000, helpers: { running: 1, total: 1 } }),
    S({ phase: 'working', tasks: Array.from({ length: 12 }, (_, i) => ({ label: `Task ${i + 1}`, status: i < 5 ? 'completed' : i === 5 ? 'in_progress' : 'pending' })), helpers: { running: 2, total: 2 } }),
    S({ phase: 'done', lastTurnMs: 5000, filesChanged: 2, changedFiles: ['a.js', 'b.js'], helpers: { running: 0, total: 1 } }),
    S({ phase: 'thinking', step: 'think', stepsSeen: ['think'], helpers: { running: 1, total: 1 }, contextPct: 82, chatChip: true }),
  ]
  const models = [...Object.values(MODELS), ...extra]
  let seen = 0
  for (const m of models) {
    for (const w of [280, 320, 480, 800, 1000, 1600]) {
      const boxes = []
      const { svg } = stripSvg(m, { width: w, boxes })
      const crab = boxes.find((b) => b.kind === 'crab')
      assert.ok(crab, 'the crab has a box')
      seen++
      const at = `${m.phase}${m.waitingText ? ' (asked)' : ''} @${w}`
      const gap = 12
      for (const b of boxes) {
        // (0.01 px allowed for rounding)
        if (b.kind === 'text' || b.kind === 'chip') assert.ok(!cut(crab, b, gap - 0.01), `crab within ${gap} px of ${b.kind} ${at}: ${JSON.stringify([crab, b])}`)
        if (b.kind === 'flag') assert.ok(!cut(crab, b), `crab covers a flag ${at}`)
        if (b.kind === 'bar') assert.ok(crab.y1 <= b.y0 + 0.01 && crab.y1 >= b.y0 - 0.01, `crab's feet on the bar's top edge ${at}`)
      }
      assert.ok(crab.x0 >= 0 && crab.x1 <= w && crab.y0 >= 5, `crab inside the strip ${at}`)
    }
  }
  assert.ok(seen > 100, 'many states checked')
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
