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
}
const NASTY = `<script>alert("x")</script> & 'quotes' "dq" \u0001\u0007 back\\slash ]]> <!-- -- --> \uD800 end`
const helper = (o = {}) => ({ id: 'h1', title: 'Explore the codebase', role: 'explorer', model: 'claude-haiku-4-5', status: 'running', startedAt: NOW - 42000, tokens: 12345, cost: 0.03, samples: [1, 5, 9, 12345], ...o })
const ROLES = ['explorer', 'reviewer', 'tester', 'developer', 'designer', 'planner', 'general']
const STATUSES = ['running', 'done', 'failed', 'stopped']

function allOutputs() {
  const out = []
  for (const [k, m] of Object.entries(MODELS)) for (const w of [280, 320, 480, 800, 900]) out.push([`strip ${k} @${w}`, stripSvg(m, { width: w })])
  for (const r of ROLES) for (const s of STATUSES) for (const w of [280, 480, 900]) out.push([`card ${r}/${s} @${w}`, helperCardSvg(helper({ role: r, status: s, endedAt: NOW - 1000 }), { width: w, now: NOW })])
  out.push(['header 0', helpersHeaderSvg([], { width: 320 })])
  out.push(['header 5', helpersHeaderSvg(ROLES.slice(0, 5).map((r, i) => helper({ id: `h${i}`, role: r, status: STATUSES[i % 4] })), { width: 480 })])
  out.push(['strip nasty', stripSvg(S({ phase: 'error', errorText: NASTY, tasks: [T(NASTY, 'in_progress')] }), { width: 480 })])
  out.push(['card nasty', helperCardSvg(helper({ title: NASTY, activity: NASTY, model: NASTY }), { width: 480, now: NOW })])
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
  assert.ok(idle.includes('>z</text>') && !idle.includes('class="z') && !idle.includes('class="fa"') && !idle.includes('class="breathe"'), 'asleep z drawn still: the resting strip does not move')
  assert.ok(!stripSvg(MODELS.bad, { width: 480 }).svg.includes('class="fa"'), 'sad crab does not walk')
})

// ---- bar: segments, ticks past 12, flags, shimmer, step trail
check('bar segments and flags', () => {
  const s = stripSvg(MODELS.working7, { width: 480 }).svg
  assert.equal((s.match(/fill="url\(#gfill\)"/g) || []).length, 3, '3 finished segments')
  assert.equal((s.match(/l4\.4 1\.8l-4\.4 1\.8z/g) || []).length, 3, '3 flags')
  assert.ok(s.includes('fill="url(#gact)"') && s.includes('filter="url(#tipglow)"'), 'the current task is the brightest part, with a glowing tip')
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
  assert.match(s, /class="tmo" transform="translate\(0,-37\.5\)"/)
  assert.match(s, /class="tst" transform="translate\(0,-18\.75\)"/)
  assert.match(s, /class="tso" transform="translate\(0,-75\)"/)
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
check('widths 280..900', () => {
  for (let w = 280; w <= 900; w += 20) {
    for (const m of Object.values(MODELS)) {
      const r = stripSvg(m, { width: w })
      assert.ok(r.svg.includes(`viewBox="0 0 ${w} ${r.height}"`), `strip viewBox at ${w}`)
      assert.ok(r.height >= 44 && r.height <= 84, 'strip height')
    }
    const c = helperCardSvg(helper(), { width: w, now: NOW })
    assert.ok(c.svg.includes(`viewBox="0 0 ${w} ${c.height}"`) && c.height >= 80 && c.height <= 92, `card at ${w}`)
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
  assert.ok(r.svg.includes('.tso{animation:ta 10s steps(10) -42.05s infinite}'), 'running timer')
  assert.match(r.alt, /^Helper: Explore the codebase\. Explorer, Haiku 4\.5\. Working 0:42/)
  const d = helperCardSvg(helper({ status: 'done', endedAt: NOW - 1000 }), { width: 480, now: NOW })
  assert.ok(d.svg.includes('Done · 0:41') && d.svg.includes('stroke-linejoin="round" fill="none"'), 'done card text and tick')
  assert.ok(/<rect x="18" y="75" width="[\d.]+" height="5" rx="2.5" fill="url\(#hbar\)"\/>/.test(d.svg), 'full green bar when done')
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
  const c1 = helperCardSvg(helper(), { width: 480, now: NOW })
  assert.ok(/\.hsh\{animation:hsh 3\.6s ease-in-out -[\d.]+s infinite alternate\}/.test(c1.svg), 'card pill locked to the helper clock')
  assert.ok(!c1.svg.includes('class="fa"') && c1.svg.includes('class="bob"'), 'card crabs do not walk; they bob slowly')
})

check('helper bars differ by shape', () => {
  const run = helperCardSvg(helper(), { width: 480, now: NOW }).svg
  assert.ok(run.includes('class="hsh"') && !run.includes('fill-opacity=".45"'), 'running: a short gliding pill, not a full bar')
  const failed = helperCardSvg(helper({ status: 'failed', endedAt: NOW }), { width: 480, now: NOW }).svg
  assert.ok(failed.includes('stroke-dasharray="6 2"'), 'failed: dashed')
  const stopped = helperCardSvg(helper({ status: 'stopped', endedAt: NOW }), { width: 480, now: NOW }).svg
  assert.ok(stopped.includes('stroke-dasharray="0 6"'), 'stopped: dotted')
  assert.ok(failed.includes('cx="60" cy="53" r="7"'), 'badge on the halo edge, off the crab')
})

check('a failed step shows while Claude works on', () => {
  const r = stripSvg({ ...MODELS.working7, errorText: 'A step failed: Bash' }, { width: 480 })
  assert.ok(r.svg.includes('A step failed: Bash') && r.svg.includes('fill="#E5484D" stroke="#14161E"'), 'line 2: red x and the words')
  assert.ok(/A step failed: Bash/.test(r.alt), 'alt says it too')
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
  for (const r of ROLES) assert.ok(PANEL_MOVING.test(helperCardSvg(helper({ role: r }), { width: 480, now: NOW }).svg), `${r} running card`)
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
      assert.equal(r.height, 50, 'one line, 50 px')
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
  const m = svg.match(/<text x="19" y="68" font-size="[\d.]+" fill="#C9CDD5">([^<]*)<\/text>/)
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
  assert.ok(!n.svg.includes(longAsk) && /…<\/tspan>/.test(n.svg), 'cut with … at 320')
  assert.ok(n.alt.includes(longAsk + ' Choose Yes or No in the chat'), 'alt has the full words')
  const dot = stripSvg({ ...MODELS.permissionText, waitingText: 'OK to run the tests' }, { width: 480 })
  assert.ok(dot.alt.includes('OK to run the tests. Choose Yes or No'), 'a full stop when the words have none')
  const cutAsk = stripSvg({ ...MODELS.questionText, waitingText: 'Claude asks: Which of these three colours should the status…' }, { width: 480 })
  assert.ok(cutAsk.alt.includes('status… Pick an answer') && !cutAsk.alt.includes('….'), 'no full stop after words already cut with …')
  assert.equal(stripSvg({ ...MODELS.permission, waitingText: '' }, { width: 480 }).svg, stripSvg(MODELS.permission, { width: 480 }).svg, 'empty words = no words')
})

// ---- round 1: the receipt
const receiptText = (svg) => {
  const m = svg.match(/<text x="19" y="68" font-size="[\d.]+"[^>]*>(.*?)<\/text>/)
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
    assert.equal(r.height, 50, 'one line')
    assert.equal(r.alt, 'Claude status: Ready · your turn. Last reply took 2:14 and changed extension.js, speak.py, notes.md.')
    assert.ok(!PANEL_MOVING.test(r.svg) && r.svg.includes('>z</text>') && !r.svg.includes('class="z'), 'crab asleep, still')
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
check('today\'s look unchanged where nothing new was given', () => {
  const GOLDEN = {
    'idle@320': '16cec74a4b414bef', 'idle@480': '2c378f6e24a9550f', 'idle@800': '99717f1a2a308bfd',
    'badIdle@320': '313500f3c64d42fc', 'badIdle@480': '337d4940a8deb773', 'badIdle@800': '8706bda5102ad293',
    'permission@320': '1e0cac9b3ea9a128', 'permission@480': 'fe2cd41b32b9574f', 'permission@800': 'a298e97b2b02b084',
    'question@320': '5681a4f6751d46f7', 'question@480': '6ad5f601c4fd9182', 'question@800': '4092c927cf56e06d',
    'other@320': '91e911809b1e1fc9', 'other@480': 'f599375459d588e8', 'other@800': 'c1d605f2899cd26f',
    'trail@320': '2b17d9ada6b0d838', 'trail@480': '73f9b18baa437edc', 'trail@800': '9d4e73b207e5e94e',
    'doneTrail@320': '38ed5fa91cc71af3', 'doneTrail@480': 'fdd44fbd79eae6ab', 'doneTrail@800': 'fec9c678f1496de9',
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
