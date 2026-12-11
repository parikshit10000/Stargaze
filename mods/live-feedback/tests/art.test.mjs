// Plain node checks for hooks/art.ts (no test runner needed):
//   NODE_PATH=<folder with node_modules/jsdom> node mods/live-feedback/tests/art.test.mjs
// Without jsdom the XML parse check is skipped (and says so).
import assert from 'node:assert/strict'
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
