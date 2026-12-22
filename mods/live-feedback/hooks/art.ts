// art.ts: pure SVG drawing for the live-feedback mod.
//
// Rules (docs/DESIGN.md "art.ts API" and "The look"):
// - no claude-code imports, no clocks, no randomness: the same input gives
//   byte-identical SVG text, so the VS Code panel can skip a redraw and the
//   CSS animations inside keep running;
// - every text placed is cleaned and escaped;
// - the "2:14" timer runs inside the SVG (digit columns moved by steps());
// - `prefers-reduced-motion: reduce` stops every animation and leaves a
//   correct still picture (each moving part has a still position that is
//   right for the moment it was drawn).
// The crab is our own 12 x 8 pixel design.
import type { Helper, HelperStatus, Phase, Role, Step, StripModel, Task } from './model'

export const STATE_COLOURS: Record<Phase | 'bad', string> = {
  idle: '#8A8F98', thinking: '#B7A4F5', working: '#D97757', waiting: '#E0A23A',
  done: '#4CB782', error: '#E5484D', bad: '#6E86B8',
}

/** Crab colour per helper role (the main crab is always orange). */
export const ROLE_COLOURS: Record<Role, string> = {
  explorer: '#3FB8AF', reviewer: '#A98BF5', tester: '#5CC98A', developer: '#E8875C',
  designer: '#EF7FB1', planner: '#6FA8F2', general: '#D6A77A',
}

const CRAB_ORANGE = '#E07650'
const INK = '#F3F4F6'      // main text
const INK2 = '#C9CDD5'     // second text
const INK3 = '#A6ACB8'     // quiet text (at least 4.5:1 on the brightest glass)
const INK4 = '#9AA0AC'     // not reached yet (at least 4.5:1 too)
const GLASS = '#14161E'
const NIGHT = '#6A63E8'    // the night-sky corner of the glass
const EMPTY = '.14'        // white over glass: a bar piece not reached yet

type Out = { svg: string; alt: string; height: number }
export type Pose = 'asleep' | 'listening' | 'thinking' | 'working' | 'waiting' | 'done' | 'error' | 'sad' | 'stopped'

// ---------------------------------------------------------------- numbers

/** Short, stable number text for SVG attributes. */
const n2 = (x: number): string => {
  const r = Math.round((Number.isFinite(x) ? x : 0) * 100) / 100
  return Object.is(r, -0) ? '0' : String(r)
}
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const pad2 = (v: number): string => (v < 10 ? '0' : '') + v
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function clampW(w: unknown): number {
  return Math.round(clamp(num(w, 480), 240, 1600))
}

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(num(ms) / 1000))
  const h = Math.floor(s / 3600)
  if (h > 0) return `${h}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`
}

export function fmtTokens(n: number): string {
  const v = Math.max(0, Math.round(num(n)))
  if (v < 1000) return String(v)
  if (v < 9950) return `${Math.round(v / 100) / 10}k`
  if (v < 999500) return `${Math.round(v / 1000)}k`
  return `${Math.round(v / 100000) / 10}M`
}

/** "claude-opus-5-5" -> "Opus 5.5", "claude-3-5-sonnet-20241022" -> "Sonnet 3.5". */
export function shortModel(model?: string): string {
  if (!model) return '?'
  let s = String(model).toLowerCase().trim()
  s = s.replace(/\[[^\]]*\]/g, '')
  const at = s.indexOf('claude-')
  if (at > 0) s = s.slice(at)
  s = s.replace(/^claude-?/, '').replace(/-v\d+(:\d+)?$/, '').replace(/@\d+$/, '').replace(/-\d{8}.*$/, '')
  const parts = s.split(/[-_.\s]+/).filter(Boolean)
  const word = parts.find((x) => /^[a-z]+$/.test(x))
  const nums = parts.filter((x) => /^\d{1,2}$/.test(x)).slice(0, 2)
  if (!word) return clean(model, 18)
  const name = word.charAt(0).toUpperCase() + word.slice(1)
  return nums.length ? `${name} ${nums.join('.')}` : name
}

// ---------------------------------------------------------------- text

/** Glyph advance widths of Segoe UI in 1/1000 em, measured in Chromium, chars 32..126. */
const W_REG = [274, 284, 392, 591, 539, 818, 800, 230, 302, 302, 417, 684, 217, 400, 217, 390, 539, 539, 539, 539, 539, 539, 539, 539, 539, 539, 217, 217, 684, 684, 684, 448, 955, 645, 573, 619, 701, 506, 488, 686, 710, 266, 357, 580, 471, 898, 748, 754, 560, 754, 598, 531, 524, 687, 621, 934, 590, 553, 570, 302, 379, 302, 684, 415, 268, 509, 588, 462, 589, 523, 313, 589, 566, 242, 242, 497, 242, 861, 566, 586, 588, 589, 348, 424, 339, 566, 479, 723, 459, 484, 452, 302, 239, 302, 684]
const W_BOLD = [276, 327, 493, 592, 575, 867, 850, 293, 369, 369, 455, 707, 271, 404, 271, 443, 575, 575, 575, 575, 575, 575, 575, 575, 575, 575, 271, 271, 707, 707, 707, 438, 954, 703, 641, 624, 737, 532, 520, 711, 766, 317, 445, 649, 511, 957, 790, 758, 614, 758, 653, 561, 586, 723, 667, 1005, 655, 607, 607, 369, 436, 369, 707, 415, 314, 538, 620, 480, 619, 541, 383, 619, 602, 284, 284, 559, 284, 916, 605, 611, 620, 619, 398, 440, 389, 605, 542, 798, 552, 538, 479, 369, 326, 369, 707]
const W_X_REG: Record<string, number> = { '·': 217, '→': 863, '…': 733, '✓': 749, '—': 1000 }
const W_X_BOLD: Record<string, number> = { '·': 271, '→': 863, '…': 912, '✓': 749, '—': 1000 }

function charW(c: string, bold: boolean): number {
  const k = c.codePointAt(0) ?? 32
  if (k >= 32 && k < 127) return (bold ? W_BOLD : W_REG)[k - 32] ?? 600
  const x = (bold ? W_X_BOLD : W_X_REG)[c]
  if (x) return x
  if (k >= 0x2e80) return 1000
  return bold ? 680 : 640
}

/** Estimated width in px (no text measurement exists where this runs). */
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0
  for (const c of s) w += charW(c, bold)
  return (w * size) / 1000
}

/** One clean line: no control characters, no lone surrogates, no backslash, single spaces. */
function clean(v: unknown, maxChars = 300): string {
  const s = String(v ?? '')
    .replace(/[\u0000-\u001F\u007F-\u009F￾￿]/g, ' ')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1')
    .replace(/\\/g, '/')
    .replace(/\s+/g, ' ')
    .trim()
  const a = Array.from(s)
  return a.length > maxChars ? a.slice(0, maxChars).join('') : s
}

/**
 * XML-escape with the five named references only (the Svg scrub allows no
 * others). Text that reads like a CSS animation declaration ("animation: x")
 * gets an invisible word joiner after "animatio", so the panel does not take a
 * still picture for a moving one (see quietCss).
 */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    .replace(/(animatio)(n(?:-[a-z-]{1,24})?\s*:)/gi, '$1⁠$2')
}

/**
 * Cut to fit `max` px with an ellipsis, by the character-width budget. Cuts
 * at the last space when that keeps at least 60% of the room, so a reader
 * meets whole words, not half-words.
 */
function fit(s: string, size: number, bold: boolean, max: number): string {
  if (textWidth(s, size, bold) <= max) return s
  const ell = textWidth('…', size, bold)
  const chars = Array.from(s)
  let w = 0
  let i = 0
  for (; i < chars.length; i++) {
    const d = (charW(chars[i] ?? ' ', bold) * size) / 1000
    if (w + d + ell > max) break
    w += d
  }
  let head = chars.slice(0, i).join('')
  if (i < chars.length && chars[i] !== ' ') {
    const sp = head.lastIndexOf(' ')
    if (sp > 0 && textWidth(head.slice(0, sp), size, bold) >= 0.6 * (max - ell)) head = head.slice(0, sp)
  }
  head = head.replace(/[\s·,.;:\-–—→]+$/u, '')
  return head ? head + '…' : ''
}

// ---------------------------------------------------------------- colour

function rgb(hex: string): number[] {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '888888'
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
}
function mix(a: string, b: string, t: number): string {
  const x = rgb(a)
  const y = rgb(b)
  return '#' + x.map((v, i) => Math.round(v + ((y[i] ?? v) - v) * t).toString(16).padStart(2, '0')).join('')
}
const lighten = (c: string, t: number): string => mix(c, '#ffffff', t)
const darken = (c: string, t: number): string => mix(c, '#000000', t)

// ---------------------------------------------------------------- crab

// 12 x 8 grid, row 0 at the top. Letters: C claw, B body, H shine, S shade,
// L leg, K eye, W eye glint, M mouth, '.' empty.
const ROWS: Record<string, string[]> = {
  stand: [
    'C.C......C.C',
    'CCC......CCC',
    '.C.HHBBBB.C.',
    '.CBBKBBKBBC.',
    '..BBKBBKBB..',
    '.SBBBMMBBBS.',
    '..LSSSSSSL..',
    '.L.L....L.L.',
  ],
  walkB: [
    '.C........C.',
    'CCC......CCC',
    '.C.HHBBBB.C.',
    '.CBBKBBKBBC.',
    '..BBKBBKBB..',
    '.SBBBMMBBBS.',
    '.LSSSSSSSSL.',
    '..L.L..L.L..',
  ],
  think: [
    'C.C......C.C',
    'CCC......CCC',
    '.C.HHBBBB.C.',
    '.CBBKBBKBBC.',
    '..BBBBBBBB..',
    '.SBBBBBBBBS.',
    '..LSSSSSSL..',
    '.L.L....L.L.',
  ],
  listen: [
    'C.C......C.C',
    'CCC......CCC',
    '.C.HHBBBB.C.',
    '.CBWKBBWKBC.',
    '..BKKBBKKB..',
    '.SBBBBBBBBS.',
    '..LSSSSSSL..',
    '.L.L....L.L.',
  ],
  asleep: [
    '............',
    '............',
    '............',
    '...HHBBBB...',
    '..BKKBBKKB..',
    'CCBBBBBBBBCC',
    'CSBBBBBBBBSC',
    '..LSSSSSSL..',
  ],
  sad: [
    '............',
    '............',
    '...HHBBBB...',
    '..BBBBBBBB..',
    '..BBKBBKBB..',
    '.SBTKBBKBBS.',
    'CCLSSSSSSLCC',
    'C..L....L..C',
  ],
}

type Overlay = { top: number; rows: string[]; pal: Record<string, string> }
// Costume and crown overlays; `top` is the grid row of the first line (may be above 0).
const COSTUMES: Record<Role, Overlay | null> = {
  explorer: { top: -2, rows: ['....TTTT....', '...TTTTTT...', '...DDDDDD...', '..TTTTTTTT..'], pal: { T: '#D2AE72', D: '#6F5130' } },
  reviewer: { top: 3, rows: ['..GNNGGNNG..', '...NK..KN...'], pal: { G: '#2A2140', N: '#EEF6FF', K: '#1E1411' } },
  tester: { top: -3, rows: ['....WWWW....', '...WWWWWW...', '...WWWWWW...', '....wwww....', '....wwww....'], pal: { W: '#FAFAF5', w: '#D6D6CC' } },
  developer: { top: -1, rows: ['.....y......', '....UUUU....', '...UUUUUU...', '...uuuuuuuu.'], pal: { U: '#3F72DB', u: '#28499A', y: '#F4C542' } },
  designer: { top: -2, rows: ['......R.....', '....rRRRR...', '...RRRRRR...', '....RRRR....'], pal: { R: '#7A2E68', r: '#A2468E' } },
  planner: { top: -2, rows: ['.MMMMMMMMMM.', '...mmmmmm.Y.', '...mmmmmm.Y.'], pal: { M: '#66728E', m: '#46506A', Y: '#F4C542' } },
  general: null,
}
const CROWN: Overlay = { top: -1, rows: ['....Y.Y.Y...', '....YYrYY...', '....yyyyy...'], pal: { Y: '#F6CB4C', y: '#C9962A', r: '#E5484D' } }

function crabPalette(c: string): Record<string, string> {
  return { C: lighten(c, 0.1), B: c, H: lighten(c, 0.42), S: darken(c, 0.3), L: darken(c, 0.18), K: '#1E1411', W: '#FFF6EC', M: '#5A2416', T: '#9FD8FF' }
}

/** Pixels as merged horizontal runs. (0,0) is grid row 0, col 0. */
function pixels(rows: string[], top: number, pal: Record<string, string>, p: number): string {
  let out = ''
  rows.forEach((row, r) => {
    let c = 0
    while (c < row.length) {
      const ch = row.charAt(c)
      let e = c + 1
      while (e < row.length && row.charAt(e) === ch) e++
      const fill = pal[ch]
      if (ch !== '.' && fill) {
        out += `<rect x="${n2(c * p)}" y="${n2((r + top) * p)}" width="${n2((e - c) * p)}" height="${n2(p)}" fill="${fill}"/>`
      }
      c = e
    }
  })
  return out
}

/** A small sign held up beside the crab: "!" (waiting), "x" (error) or a pause sign (stopped). */
function sign(kind: '!' | 'x' | 'pause', p: number): string {
  const x = 12 * p - 1
  const w = 12
  const h = 13
  const y = 2 * p - h
  const pole = `<rect x="${n2(x + 1)}" y="${n2(y + h - 1)}" width="1.6" height="${n2(p * 1.5 + 2)}" fill="${kind === 'pause' ? '#A9AEB7' : '#C8B9A6'}"/>`
  if (kind === 'pause') {
    // two bars, the same frame and size as the "!" sign, all in calm grey
    return pole +
      `<rect x="${n2(x)}" y="${n2(y)}" width="${w}" height="${h}" rx="2" fill="#EEF0F3" stroke="#8A8F98" stroke-width="1.2"/>` +
      `<rect x="${n2(x + 3.3)}" y="${n2(y + 3)}" width="2.2" height="7" rx=".6" fill="#4E5461"/>` +
      `<rect x="${n2(x + 6.5)}" y="${n2(y + 3)}" width="2.2" height="7" rx=".6" fill="#4E5461"/>`
  }
  if (kind === '!') {
    return pole +
      `<rect x="${n2(x)}" y="${n2(y)}" width="${w}" height="${h}" rx="2" fill="#FFF7E8" stroke="#E0A23A" stroke-width="1.2"/>` +
      `<rect x="${n2(x + 4.9)}" y="${n2(y + 2.5)}" width="2.2" height="5.2" rx=".6" fill="#B86E0E"/>` +
      `<rect x="${n2(x + 4.9)}" y="${n2(y + 9)}" width="2.2" height="2.2" rx=".6" fill="#B86E0E"/>`
  }
  return pole +
    `<rect x="${n2(x)}" y="${n2(y)}" width="${w}" height="${h}" rx="2" fill="#E5484D" stroke="#FFD6D6" stroke-width="1"/>` +
    `<path d="M${n2(x + 3.5)} ${n2(y + 3.5)}l5 6M${n2(x + 8.5)} ${n2(y + 3.5)}l-5 6" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" fill="none"/>`
}

const CONFETTI: number[][] = [
  [-17, -15, -40, 0], [-10, -21, 25, 1], [-3, -24, -15, 2], [6, -23, 35, 3], [13, -18, -30, 4],
  [19, -11, 20, 0], [-20, -5, 30, 3], [21, -3, -25, 1], [-13, -9, 15, 4], [15, -8, -20, 2],
]
const CONFETTI_COLOURS = ['#F6CB4C', '#5CC98A', '#6FA8F2', '#EF7FB1', '#B7A4F5']

/** `age`: seconds since the turn ended, so a redraw mid-party does not start it over. */
function confettiCss(age: number): string {
  const d = `${n2(0.2 - age)}s`
  return CONFETTI.map((c, i) =>
    `@keyframes cf${i}{0%{opacity:0;transform:translate(0,0) rotate(0deg)}15%{opacity:1}100%{opacity:0;transform:translate(${c[0]}px,${c[1]}px) rotate(${c[2]}deg)}}` +
    `.cf${i}{animation:cf${i} 1.4s cubic-bezier(.2,.7,.3,1) ${d} 1 both}`).join('')
}

/**
 * The crab in its own coordinates: grid row 0 at y = 0, legs end at y = 8p.
 * `motion` turns on the moving parts for that pose; `sway` lets a walking
 * crab drift a little along the bar.
 */
function crab(pose: Pose, colour: string, p: number, costume: Role | null, motion: boolean, sway = true): string {
  const pal = crabPalette(colour)
  const dress = costume ? COSTUMES[costume] : null
  // the asleep body sits one row lower: its hat goes down with the head
  const drop = pose === 'asleep' ? 1 : 0
  const over = dress ? pixels(dress.rows, dress.top + drop, dress.pal, p) : ''
  const body = (name: string): string => pixels(ROWS[name] ?? [], 0, pal, p) + over
  let inner = ''
  let extra = ''
  let wrapCls = ''
  if (pose === 'working') {
    inner = motion
      ? `<g class="fa">${body('stand')}</g><g class="fb" opacity="0">${body('walkB')}</g>`
      : body('stand')
    if (motion && sway) wrapCls = 'sway'
  } else if (pose === 'asleep') {
    inner = body('asleep')
    // Rest is still: the two z's float only when asked (motion), else they stand.
    extra = `<text${motion ? ' class="z z1"' : ''} x="${n2(12 * p - 1)}" y="${n2(3.6 * p)}" font-size="10" font-weight="700" fill="${INK2}" opacity=".55">z</text>` +
      `<text${motion ? ' class="z z2"' : ''} x="${n2(12 * p + 5)}" y="${n2(1.4 * p)}" font-size="12" font-weight="700" fill="${INK2}" opacity=".35">z</text>`
  } else if (pose === 'sad') {
    inner = body('sad')
  } else if (pose === 'thinking') {
    inner = body('think')
    const cx = 12 * p
    extra = `<circle class="td td1" cx="${n2(cx + 2)}" cy="${n2(2 * p)}" r="1.6" fill="${INK2}" opacity=".7"/>` +
      `<circle class="td td2" cx="${n2(cx + 7)}" cy="${n2(0.3 * p)}" r="2.1" fill="${INK2}" opacity=".7"/>` +
      `<circle class="td td3" cx="${n2(cx + 13)}" cy="${n2(-1.8 * p)}" r="2.7" fill="${INK2}" opacity=".7"/>`
  } else if (pose === 'listening') {
    inner = body('listen')
  } else if (pose === 'waiting') {
    inner = body('stand')
    extra = sign('!', p)
  } else if (pose === 'error') {
    inner = body('think')
    extra = sign('x', p)
  } else if (pose === 'stopped') {
    inner = body('stand')
    extra = sign('pause', p)
  } else if (pose === 'done') {
    inner = body('stand') + (costume ? '' : pixels(CROWN.rows, CROWN.top, CROWN.pal, p))
    if (motion) {
      wrapCls = 'hop'
      const ox = 6 * p
      const oy = 1 * p
      extra = CONFETTI.map((c, i) =>
        `<rect class="cf${i}" x="${n2(ox - 1)}" y="${n2(oy - 1.5)}" width="2.4" height="3.4" rx=".6" fill="${CONFETTI_COLOURS[c[3] ?? 0]}" opacity="0"/>`).join('')
    }
  }
  const g = `<g shape-rendering="crispEdges">${inner}</g>`
  return wrapCls ? `<g class="${wrapCls}">${g}${extra}</g>` : g + extra
}

/** Negative delay that puts a loop of `period` s at `t` s into its cycle. */
const phaseAt = (t: number, period: number, plus = 0): string => `-${n2(((t % period) + period) % period + plus)}s`

/**
 * CSS used by crabs; `walk` is the leg-swap period in seconds. `t` (seconds
 * since the turn or helper started) sets every loop's phase, so a redraw
 * (the SVG text changes with the clock) carries on where it was instead of
 * jumping back to frame 0.
 */
function crabCss(walk: number, t: number): string {
  return `.fa{animation:fa ${walk}s steps(2,jump-none) ${phaseAt(t, walk)} infinite}.fb{animation:fb ${walk}s steps(2,jump-none) ${phaseAt(t, walk)} infinite}` +
    '@keyframes fa{from{opacity:1}to{opacity:0}}@keyframes fb{from{opacity:0}to{opacity:1}}' +
    `.sway{animation:sway 2.4s ease-in-out ${phaseAt(t, 4.8)} infinite alternate}@keyframes sway{from{transform:translateX(-2px)}to{transform:translateX(2px)}}` +
    `.bob{animation:bob 3.6s ease-in-out ${phaseAt(t, 7.2)} infinite alternate}@keyframes bob{from{transform:translateY(0)}to{transform:translateY(-1.5px)}}` +
    '.hop{animation:hop .8s cubic-bezier(.3,.7,.4,1) 1 both}' +
    '@keyframes hop{0%{transform:translateY(0)}35%{transform:translateY(-7px)}70%{transform:translateY(.7px)}100%{transform:translateY(0)}}' +
    '.z{animation:zf 4s ease-in-out infinite}.z2{animation-delay:-2s}' +
    '@keyframes zf{0%{opacity:0;transform:translate(0,2px)}35%{opacity:.85}100%{opacity:0;transform:translate(3px,-5px)}}' +
    `.td{animation:td 1.8s ease-in-out ${phaseAt(t, 1.8)} infinite}.td1{animation-delay:${phaseAt(t, 1.8, 1.2)}}.td2{animation-delay:${phaseAt(t, 1.8, 0.6)}}` +
    '@keyframes td{0%,100%{opacity:.25}45%{opacity:1}}'
}

// ---------------------------------------------------------------- shared parts

// Reduced motion stops everything that moves. The timer's digit columns are
// left running: they jump once a second (no motion), and a stopped clock
// would make Claude look stuck.
const RM = '@media (prefers-reduced-motion: reduce){*:not(.tso):not(.tst):not(.tmo):not(.tmt):not(.tsh){animation:none !important}}'
const BASE_CSS = 'text{font-family:"Segoe UI",system-ui,-apple-system,sans-serif;white-space:pre}.b{font-weight:700}.s6{font-weight:600}'

/** Top-level CSS rules, split by brace depth ("@keyframes x{from{..}to{..}}" stays one rule). */
function cssRules(css: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const c = css.charAt(i)
    if (c === '{') depth++
    else if (c === '}' && depth > 0 && --depth === 0) {
      out.push(css.slice(start, i + 1))
      start = i + 1
    }
  }
  if (start < css.length) out.push(css.slice(start))
  return out
}

/** Keyframe names in one rule's `animation:` / `animation-name:` values (commas inside brackets do not split). */
function animNames(decl: string): string[] {
  const out: string[] = []
  for (const m of decl.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/g)) {
    let depth = 0
    let cur = ''
    for (const c of m[1] ?? '') {
      if (c === '(') depth++
      if (c === ')') depth--
      if (c === ',' && depth === 0) { out.push(cur); cur = '' } else cur += c
    }
    out.push(cur)
  }
  return out.map((s) => s.trim().split(/\s+/)[0] ?? '').filter(Boolean)
}

/**
 * Only the motion a picture really uses. The panel takes any Svg whose text
 * holds an `animation:` declaration (or <animate>/<set>) for a moving one: it
 * repaints it every 33 ms, allows only a few per mod, and may pause a mod's
 * motion after a slow frame. So a rule that animates is kept only when one
 * of its classes is on an element, and a @keyframes only when a kept rule
 * names it. Rules that do not animate, and @media, are kept as they are.
 */
function quietCss(css: string, markup: string): string {
  const used = new Set<string>()
  for (const m of markup.matchAll(/\sclass="([^"]*)"/g)) for (const c of (m[1] ?? '').split(/\s+/)) if (c) used.add(c)
  const rules = cssRules(css)
  const sel = (r: string): string => r.slice(0, Math.max(0, r.indexOf('{'))).trim()
  const names = new Set<string>()
  const keep = rules.map((r) => {
    const s = sel(r)
    if (s.startsWith('@keyframes')) return false // decided below
    if (s.startsWith('@')) return true
    const decl = r.slice(r.indexOf('{'))
    if (!/animation/i.test(decl)) return true
    const classes = Array.from(s.matchAll(/\.([\w-]+)/g), (m) => m[1] ?? '')
    const on = classes.length === 0 || classes.some((c) => used.has(c))
    if (on) for (const k of animNames(decl)) names.add(k)
    return on
  })
  return rules.filter((r, i) => {
    const s = sel(r)
    return s.startsWith('@keyframes') ? names.has(s.slice(10).trim()) : keep[i]
  }).join('')
}

function doc(W: number, H: number, defs: string, css: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">` +
    `<style>${BASE_CSS}${quietCss(css, defs + body)}${RM}</style><defs>${defs}</defs>${body}</svg>`
}

/** Glass card parts: glow blur, colour wash, top sheen, a night-blue corner and a lit top rim. */
function glassDefs(col: string): string {
  return `<filter id="blur" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="3.2"/></filter>` +
    `<linearGradient id="tint" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".16"/><stop offset=".55" stop-color="${col}" stop-opacity=".03"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>` +
    `<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".08"/><stop offset=".5" stop-color="#ffffff" stop-opacity="0"/></linearGradient>` +
    `<radialGradient id="night" cx="1" cy="1" r=".8"><stop offset="0" stop-color="${NIGHT}" stop-opacity=".16"/><stop offset="1" stop-color="${NIGHT}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="rim" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".1" stop-color="#ffffff" stop-opacity=".34"/><stop offset=".55" stop-color="#ffffff" stop-opacity=".12"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`
}
/** Glass card: glow, dark translucent fill, colour wash, night corner, top sheen, 1 px border at 60%, 1 px lit rim inside the top edge. */
function glass(x: number, y: number, w: number, h: number, col: string, glowCls: string, glowOpacity: number, id = ''): string {
  const r = 12
  const box = `x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${r}"`
  return `<g${id ? ` id="${id}"` : ''} class="${glowCls}" opacity="${n2(glowOpacity)}"><rect ${box} fill="none" stroke="${col}" stroke-width="3" filter="url(#blur)"/></g>` +
    `<rect ${box} fill="${GLASS}" fill-opacity=".72"/>` +
    `<rect ${box} fill="url(#tint)"/>` +
    `<rect ${box} fill="url(#night)"/>` +
    `<rect ${box} fill="url(#sheen)"/>` +
    `<rect x="${n2(x + 0.5)}" y="${n2(y + 0.5)}" width="${n2(w - 1)}" height="${n2(h - 1)}" rx="${r - 0.5}" fill="none" stroke="${col}" stroke-opacity=".6"/>` +
    `<rect x="${n2(x + r)}" y="${n2(y + 1)}" width="${n2(w - 2 * r)}" height="1" fill="url(#rim)"/>`
}

/**
 * Thinking and working only: a soft light that travels once round the card's
 * border. A mask keeps it on the border line, so it can never reach a word.
 * One lap is two or three 4 s breaths. Only `transform` moves; the still
 * picture (reduced motion) has no light at all.
 */
function borderLight(x: number, y: number, w: number, h: number, col: string, t: number): { defs: string; css: string; svg: string } {
  const lap = w >= 550 ? 12 : 8
  const rx = clamp(w * 0.16, 56, 130)
  const c = lighten(col, 0.55)
  const ring = `x="${n2(x + 0.5)}" y="${n2(y + 0.5)}" width="${n2(w - 1)}" height="${n2(h - 1)}" rx="11.5" fill="none" stroke="#ffffff"`
  // the corners, as shares of the way round, so the speed stays the same on every side
  const a = n2((50 * w) / (w + h))
  const b = n2(50 + (50 * w) / (w + h))
  const at = (dx: number, dy: number): string => `{opacity:1;transform:translate(${n2(dx)}px,${n2(dy)}px)}`
  return {
    defs: `<radialGradient id="beam"><stop offset="0" stop-color="${lighten(col, 0.8)}"/><stop offset=".35" stop-color="${c}" stop-opacity=".75"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>` +
      `<mask id="ring" maskUnits="userSpaceOnUse" x="0" y="0" width="${n2(w + 2 * x)}" height="${n2(h + 2 * y)}"><rect ${ring} stroke-width="7" stroke-opacity=".2"/><rect ${ring} stroke-width="1.6"/></mask>`,
    css: `.beam{animation:beam ${lap}s linear ${phaseAt(t, lap)} infinite}@keyframes beam{0%${at(0, 0)}${a}%${at(w, 0)}50%${at(w, h)}${b}%${at(0, h)}100%${at(0, 0)}}`,
    svg: `<g mask="url(#ring)"><ellipse class="beam" cx="${n2(x)}" cy="${n2(y)}" rx="${n2(rx)}" ry="30" fill="url(#beam)" opacity="0"/></g>`,
  }
}

// Tiny star groups inside a filled bar: how far along, how high (0..1), big or
// small, and whether a hairline joins it to the star before.
const STARS: [number, number, boolean, boolean][] = [
  [0, 0.62, false, false], [17, 0.3, true, true], [35, 0.58, false, true], [49, 0.34, false, true],
  [84, 0.7, false, false], [112, 0.36, false, false], [127, 0.68, true, true], [146, 0.42, false, true],
]
const STARS_STEP = 178
/** Very faint constellations on the filled parts of the bar (`spans`: [from, to] in px), still. */
function barStars(spans: [number, number][], from: number, y: number, h: number): string {
  let small = ''
  let big = ''
  let lines = ''
  for (const [a, b] of spans) {
    let prev: [number, number] | null = null
    for (let k = Math.max(0, Math.floor((a - from) / STARS_STEP)); from + k * STARS_STEP < b; k++) {
      for (const [dx, dy, isBig, joined] of STARS) {
        const sx = from + 12 + k * STARS_STEP + dx
        if (sx < a + 5 || sx > b - 5) { prev = null; continue }
        const sy = y + h * dy
        if (joined && prev) lines += `M${n2(prev[0])} ${n2(prev[1])}L${n2(sx)} ${n2(sy)}`
        if (isBig) big += `M${n2(sx)} ${n2(sy)}h0`
        else small += `M${n2(sx)} ${n2(sy)}h0`
        prev = [sx, sy]
      }
    }
  }
  const path = (d: string, w: number, o: string): string => (d ? `<path d="${d}" stroke="#ffffff" stroke-width="${w}" stroke-opacity="${o}" stroke-linecap="round" fill="none"/>` : '')
  return path(lines, 0.6, '.26') + path(small, 1.5, '.55') + path(big, 2.3, '.7')
}

/** A tiny four-point star, centred on (0,0). */
const sparkStar = (r: number): string => {
  const q = n2(r * 0.24)
  return `M0 ${n2(-r)}L${q} -${q}L${n2(r)} 0L${q} ${q}L0 ${n2(r)}L-${q} ${q}L${n2(-r)} 0L-${q} -${q}Z`
}
/** A full breath every `period` s (the sky's floor light uses the same: 4 s thinking, 3.6 s waiting). */
const glowCss = (period: number, t: number): string =>
  `.breathe{animation:breathe ${period}s ease-in-out ${phaseAt(t, period)} infinite}@keyframes breathe{0%,100%{opacity:.35}50%{opacity:1}}`

/** A pill-shaped chip; returns markup and width. Right edge at `right`. */
function chip(right: number, cy: number, label: string, size: number, icon: string, iconW: number): { svg: string; w: number } {
  const tw = textWidth(label, size)
  const w = 10 + (iconW ? iconW + 6 : 0) + tw + 10
  const x = right - w
  const h = 24
  return {
    w,
    svg: `<rect x="${n2(x)}" y="${n2(cy - h / 2)}" width="${n2(w)}" height="${h}" rx="12" fill="#ffffff" fill-opacity=".06" stroke="#ffffff" stroke-opacity=".16"/>` +
      (iconW ? `<g transform="translate(${n2(x + 10)},${n2(cy - 6)})">${icon}</g>` : '') +
      `<text x="${n2(x + 10 + (iconW ? iconW + 6 : 0))}" y="${n2(cy + size * 0.35)}" font-size="${size}" fill="${INK2}">${esc(label)}</text>`,
  }
}

// ---------------------------------------------------------------- timer

/**
 * A clock that runs inside the SVG with no redraws: one column per digit,
 * each a strip of glyphs moved by a steps() animation, started in the past
 * with a negative delay. The still position is the time at render.
 */
/** Width of the in-SVG clock at `elapsed` s: "0:45", "12:34", "1:02:03". */
function timerWidth(elapsed: number, size: number): number {
  const S = Math.floor(Math.max(0, elapsed))
  const dw = 0.539 * size
  const cw = 0.217 * size
  return S < 600 ? 3 * dw + cw : S < 3600 ? 4 * dw + cw : 5 * dw + 2 * cw
}

/**
 * A clock that runs inside the SVG with no redraws: one column per digit,
 * each a strip of glyphs moved by a steps() animation, started in the past
 * with a negative delay. The still position is the time at render.
 *
 * Columns, left to right: hours (with its colon), minutes tens, minutes
 * ones, ":", seconds tens, seconds ones. The whole row slides left so the
 * columns not needed yet sit outside an outer clip: under 10 minutes the
 * hours and minutes tens are out of view, under an hour the hours are.
 * The slide (`tsh`) is a step-end keyframe over a 36000 s (10 hour) cycle,
 * so "59:59" turns into "1:00:00" with no redraw.
 */
function timer(x: number, y: number, size: number, elapsed: number, fill: string): { svg: string; css: string; width: number } {
  const dw = 0.539 * size
  const cw = 0.217 * size
  const L = Math.round(size * 1.25 * 100) / 100
  const S = Math.floor(elapsed)
  // +0.05 s keeps each step boundary off a float edge (12 s must read 12, not 11)
  const d = `-${n2(Math.floor(elapsed * 10) / 10 + 0.05)}s`
  const col = (cx: number, glyphs: string[], cur: number, cls: string, clip = 'tclip', colon = false): string =>
    `<g transform="translate(${n2(cx)},0)" clip-path="url(#${clip})"><g class="${cls}" transform="translate(0,${n2(-cur * L)})">` +
    glyphs.map((g, i) => `<text x="${n2(dw / 2)}" y="${n2(i * L)}" text-anchor="middle">${g}</text>` +
      (colon ? `<text x="${n2(dw + cw / 2)}" y="${n2(i * L)}" text-anchor="middle">:</text>` : '')).join('') +
    '</g></g>'
  const ten = '0123456789'.split('')
  const six = '012345'.split('')
  const hw = dw + cw // hours digit and its colon
  // how far the row is slid left at render: hours and minutes tens out of view under 10 minutes
  const shift = S < 600 ? hw + dw : S < 3600 ? hw : 0
  const width = timerWidth(elapsed, size)
  const top = n2(-0.92 * size)
  const svg = `<clipPath id="tclip"><rect x="0" y="${top}" width="${n2(dw)}" height="${n2(L)}"/></clipPath>` +
    `<clipPath id="thclip"><rect x="0" y="${top}" width="${n2(hw)}" height="${n2(L)}"/></clipPath>` +
    `<clipPath id="tout"><rect x="0" y="${n2(-1.2 * size)}" width="${n2(5 * dw + 2 * cw + 2)}" height="${n2(1.8 * size)}"/></clipPath>` +
    `<g transform="translate(${n2(x)},${n2(y)})" font-size="${n2(size)}" fill="${fill}"><g clip-path="url(#tout)">` +
    `<g class="tsh" transform="translate(${n2(-shift)},0)">` +
    col(0, ten, Math.floor(S / 3600) % 10, 'tmt thr', 'thclip', true) +
    col(hw, six, Math.floor(S / 600) % 6, 'tmt') +
    col(hw + dw, ten, Math.floor(S / 60) % 10, 'tmo') +
    `<text x="${n2(hw + 2 * dw + cw / 2)}" y="0" text-anchor="middle">:</text>` +
    col(hw + 2 * dw + cw, six, Math.floor(S / 10) % 6, 'tst') +
    col(hw + 3 * dw + cw, ten, S % 10, 'tso') +
    '</g></g></g>'
  const css = `@keyframes ta{from{transform:translateY(0)}to{transform:translateY(${n2(-10 * L)}px)}}` +
    `@keyframes tb{from{transform:translateY(0)}to{transform:translateY(${n2(-6 * L)}px)}}` +
    // 600 s and 3600 s of a 36000 s cycle
    `@keyframes tsh{0%{transform:translateX(${n2(-(hw + dw))}px)}1.6667%{transform:translateX(${n2(-hw)}px)}10%{transform:translateX(0)}100%{transform:translateX(0)}}` +
    `.tso{animation:ta 10s steps(10) ${d} infinite}.tst{animation:tb 60s steps(6) ${d} infinite}` +
    `.tmo{animation:ta 600s steps(10) ${d} infinite}.tmt{animation:tb 3600s steps(6) ${d} infinite}` +
    // the hours column is spared by the reduced-motion rule as a .tmt (see RM); this rule wins by weight
    `.tmt.thr{animation:ta 36000s steps(10) ${d} infinite}` +
    `.tsh{animation:tsh 36000s step-end ${d} infinite}`
  return { svg, css, width }
}

// ---------------------------------------------------------------- strip

const PHASES: Phase[] = ['idle', 'thinking', 'working', 'waiting', 'done', 'error']
const STEPS: Step[] = ['think', 'read', 'edit', 'run', 'reply']
const STEP_LABEL: Record<Step, string> = { think: 'Think', read: 'Read', edit: 'Edit', run: 'Run', reply: 'Reply' }

type Seg = { x: number; w: number; s: 'done' | 'active' | 'todo' }

function cleanTasks(t: unknown): Task[] | null {
  if (!Array.isArray(t) || t.length === 0) return null
  return t.map((x) => {
    const o = (x ?? {}) as Partial<Task>
    const status = o.status === 'completed' || o.status === 'in_progress' ? o.status : 'pending'
    return { label: clean(o.label, 160), status }
  })
}

/** "Task 4 of 7" + "Writing tests", or a summary. */
function taskLine(tasks: Task[], phase: Phase): [string, string] {
  const n = tasks.length
  const done = tasks.filter((t) => t.status === 'completed').length
  const ip = tasks.findIndex((t) => t.status === 'in_progress')
  if (done === n) return [n === 1 ? 'Task done' : `All ${n} tasks done`, '']
  if (ip >= 0 && phase !== 'done') return [`Task ${ip + 1} of ${n}`, tasks[ip]?.label ?? '']
  const next = tasks.find((t) => t.status !== 'completed')
  return [`${done} of ${n} done`, next && phase !== 'done' ? `Next: ${next.label}` : '']
}

/**
 * Done, no task list: "Changed extension.js, speak.py +1" (as many names as
 * fit in `max` px, "+N" for the rest), or "No files changed". `tail` (quiet
 * words such as "chat nearly full") goes on the end; room is kept for it
 * first, so a name gives way to "+N" before the tail does.
 */
function receiptLine(names: string[], total: number, x: number, y: number, size: number, max: number, tail = ''): string {
  const at = `x="${n2(x)}" y="${n2(y)}" font-size="${size}"`
  const tailW = tail ? textWidth(` · ${tail}`, size) : 0
  const tailSvg = tail ? `<tspan fill="${INK3}">${esc(` · ${tail}`)}</tspan>` : ''
  if (total <= 0) return `<text ${at} fill="${INK3}">No files changed${tail && textWidth('No files changed', size) + tailW <= max ? tailSvg : ''}</text>`
  const headW = textWidth('Changed', size, true) + textWidth(' ', size)
  const more = (k: number): string => (total > k ? ` +${total - k}` : '')
  const pick = (room: number): [string, number] | null => {
    for (let k = names.length; k >= 1; k--) {
      const s = names.slice(0, k).join(', ')
      if (headW + textWidth(s, size) + textWidth(more(k), size) <= room) return [s, k]
    }
    return null
  }
  let got = tail ? pick(max - tailW) : null
  const withTail = !!got
  if (!got) got = pick(max)
  if (!got && names.length) got = [fit(names[0] ?? '', size, false, max - headW - textWidth(more(1), size)), 1]
  const [shown, k] = got ?? ['', 0]
  if (!shown) return `<text ${at} fill="${INK2}">${esc(fit(`${plural(total, 'file', 'files')} changed`, size, false, max))}</text>`
  return `<text ${at}><tspan class="s6" fill="${INK}">Changed</tspan><tspan fill="${INK2}"> ${esc(shown)}</tspan>` +
    (more(k) ? `<tspan fill="${INK3}">${esc(more(k))}</tspan>` : '') + (withTail ? tailSvg : '') + '</text>'
}

// ---------------------------------------------------------------- chat fill (pixel weather)

// 12 x 12 pictures in the crab's pixel style: how full the chat is, as weather.
// Y sun, H sun shine, O sun shade, W cloud, w cloud shine, G cloud shade,
// D rain cloud, d its shade, B rain.
type Weather = 'sun' | 'part' | 'cloud' | 'rain'
const E12 = '............'
const CLOUD_ROWS = ['.....WWW....', '....WwwWW...', '..WWWwWWWW..', '.WwWWWWWWWW.', 'WWWWWWWWWWWW', 'WWWWWWWWWWWW', '.GGGGGGGGGG.']
const WEATHER: Record<Weather, string[]> = {
  sun: ['.....YY.....', '.Y........Y.', E12, '....YYYY....', '...YHHYYY...', 'Y..YHYYYO..Y', 'Y..YYYYYO..Y', '...YYYYOO...', '....YOOO....', E12, '.Y........Y.', '.....YY.....'],
  part: [E12, '.......YYY..', '......YHHYY.', '......YHYYYO', '...WWWYYYYYO', '..WwwWWWYYO.', '.WwWWWWWWW..', 'WWWWWWWWWWW.', 'WWWWWWWWWWW.', '.GGGGGGGGG..', E12, E12],
  cloud: [E12, E12, ...CLOUD_ROWS, E12, E12, E12],
  rain: [...CLOUD_ROWS.map((r) => r.replace(/[Ww]/g, 'D').replace(/G/g, 'd')), E12, '...B...B..B.', '..B...B..B..', E12, '.B...B......'],
}
const WEATHER_PAL: Record<string, string> = {
  Y: '#F6CB4C', H: '#FFF1B8', O: '#E3A33A', W: '#E9EDF3', w: '#FFFFFF', G: '#A7B0BF', D: '#B9C1CE', d: '#8C95A5', B: '#6FA8F2',
}
/** sun under 50%, sun and cloud 50-74, cloud 75-89, rain 90 and up. */
export function weatherOf(pct: number): Weather {
  return pct < 50 ? 'sun' : pct < 75 ? 'part' : pct < 90 ? 'cloud' : 'rain'
}
function weatherIcon(pct: number): string {
  const w = weatherOf(pct)
  return `<g class="wx-${w}" shape-rendering="crispEdges">${pixels(WEATHER[w], 0, WEATHER_PAL, 1)}</g>`
}

/**
 * A step that failed while Claude carries on: a small amber bent arrow
 * ("went round it"), pixel style, 10 x 8 cells. Calm, not the red X.
 */
const SNAG_ROWS = ['AA........', 'AA........', 'AA....A...', 'AA....AA..', 'AAAAAAAAA.', 'AAAAAAAAAA', '......AA..', '......A...']
const SNAG_COLOUR = '#E8A945'
function snagMark(x: number, y: number, p: number): string {
  return `<g class="snag" transform="translate(${n2(x)},${n2(y)})" shape-rendering="crispEdges">${pixels(SNAG_ROWS, 0, { A: SNAG_COLOUR }, p)}</g>`
}

/** The session id as the strip carries it: letters, digits and dashes, at most 40 (live-server.js uses the same rule). */
function sidOf(session: unknown): string {
  return typeof session === 'string' ? session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : ''
}

/** A drawn part's box in strip pixels (for the overlap tests; the mod does not need it). */
export type Box = { kind: 'text' | 'chip' | 'crab' | 'bar' | 'flag'; x0: number; y0: number; x1: number; y1: number }
/** Clear space kept between the crab (with its sign or dots) and any words or chip. */
const CLEAR = 12

/** How far the crab's picture reaches past its 12 x 8 grid, per pose (sign, dots, crown, sway). */
function crabBox(pose: Pose, cx: number, cy: number, p: number, swaying: boolean): Box {
  const s = swaying ? 2 : 0
  let top = cy
  let right = cx + 12 * p
  if (pose === 'waiting' || pose === 'error' || pose === 'stopped') { top = cy + 2 * p - 13.6; right = cx + 12 * p + 11.6 }
  if (pose === 'thinking') { top = cy - 1.8 * p - 2.7; right = cx + 12 * p + 15.7 }
  if (pose === 'asleep') { top = cy + 1.4 * p - 10; right = cx + 12 * p + 12 }
  if (pose === 'done') top = cy - p
  return { kind: 'crab', x0: cx - s, y0: top, x1: right + s, y1: cy + 8 * p }
}

export function stripSvg(m: StripModel, o: { width: number; boxes?: Box[] }): Out {
  const boxes: Box[] = Array.isArray(o?.boxes) ? o.boxes : []
  const W = clampW(o?.width)
  const mm = (m ?? {}) as Partial<StripModel>
  const phase: Phase = PHASES.includes(mm.phase as Phase) ? (mm.phase as Phase) : 'idle'
  // Stopped (the person pressed Stop): calm grey, never red, whatever the mood.
  const stopped = phase === 'idle' && mm.stopped === true
  const bad = !stopped && mm.mood === 'bad' && (phase === 'idle' || phase === 'thinking' || phase === 'working')
  const col = STATE_COLOURS[bad ? 'bad' : phase]
  const wide = W >= 560
  const p = wide ? 4 : W >= 400 ? 3 : 2.5
  const fs1 = wide ? 19 : 15.5
  const fs2 = wide ? 16 : 14
  const running = Math.max(0, Math.round(num(mm.helpers?.running)))
  const total = Math.max(running, Math.round(num(mm.helpers?.total)))
  const start = mm.turnStartedAt
  const elapsed = typeof start === 'number' && Number.isFinite(start) ? Math.max(0, (num(mm.now) - start) / 1000) : 0
  // Changed files by name (basenames, each once), when the model gives the list.
  const fileList = Array.isArray(mm.changedFiles)
    ? Array.from(new Set(mm.changedFiles.map((f) => clean(f, 200).split('/').pop() ?? '').filter(Boolean)))
    : null
  const files = Math.max(0, Math.round(num(mm.filesChanged)), fileList ? fileList.length : 0)
  const tasks = cleanTasks(mm.tasks)
  const steps = (Array.isArray(mm.stepsSeen) ? mm.stepsSeen : []).filter((s) => STEPS.includes(s))
  const step: Step | null = STEPS.includes(mm.step as Step) ? (mm.step as Step) : null
  const lastTook = typeof mm.lastTurnMs === 'number' && Number.isFinite(mm.lastTurnMs) ? Math.max(0, mm.lastTurnMs) : null
  // After a reply, the quiet strip keeps a short receipt until the next prompt.
  const receipt = phase === 'idle' && !stopped && lastTook != null
  // What Claude is doing, in plain words (line 2 when there is no task list).
  const nowText = phase === 'thinking' || phase === 'working' ? clean(mm.nowText, 200) : ''
  const narr = tasks ? '' : nowText || (phase === 'thinking' ? 'Reading your message' : '')
  // What the wait is about, and where to answer.
  const waitingText = phase === 'waiting' ? clean(mm.waitingText, 200) : ''
  const askLine = waitingText
    ? mm.waitingFor === 'permission' ? 'Choose Yes or No in the chat' : mm.waitingFor === 'question' ? 'Pick an answer in the chat' : ''
    : ''
  // the short form for line 1 when the question itself takes line 2
  const askShort = mm.waitingFor === 'permission' ? 'Yes or No?' : mm.waitingFor === 'question' ? 'pick an answer' : ''
  const question = waitingText.replace(/^Claude asks:\s*/i, '') || waitingText
  // The wait's own clock: counts the wait, then goes still after a minute.
  const waitStart = phase === 'waiting' && typeof mm.waitingSince === 'number' && Number.isFinite(mm.waitingSince) ? mm.waitingSince : null
  const waitS = waitStart != null ? Math.max(0, (num(mm.now) - waitStart) / 1000) : 0
  const waitLong = waitStart != null && waitS >= 60
  const sinceText = clean(mm.waitingSinceText, 24)
  const waitWords = waitLong ? (sinceText ? `waiting since ${sinceText}` : 'still waiting') : ''
  // Done with no task list: which files changed, in place of the step labels.
  const filesLine = phase === 'done' && !tasks && fileList != null
  // How full the chat is (the context window), as a chip with a pixel weather icon.
  const pct = typeof mm.contextPct === 'number' && Number.isFinite(mm.contextPct) ? Math.round(clamp(mm.contextPct, 0, 100)) : null
  const nearlyFull = pct != null && pct >= 85 && (phase === 'done' || (phase === 'idle' && !stopped))
  const sid = sidOf(mm.session)

  // ---- words
  let title = ''
  let detail = ''
  let tails: string[] = [] // quiet extra words on the one-line strip, longest first; dropped when they do not fit
  if (phase === 'idle') {
    if (stopped) {
      title = 'Stopped'; detail = 'as you asked'; tails = ['nothing is lost']
    } else {
      title = 'Ready'; detail = 'your turn'
      if (receipt) {
        const last = `last: ${fmtClock(lastTook ?? 0)}`
        tails = files > 0 ? [`${last} · ${plural(files, 'file', 'files')} changed`, last] : [last]
      }
      // "chat nearly full" is the more useful word, so it outlasts "last: 2:14"
      if (nearlyFull) tails = [...tails.map((t) => `${t} · chat nearly full`), 'chat nearly full']
    }
  }
  if (phase === 'thinking') title = 'Thinking'
  if (phase === 'working') title = 'Working'
  if (phase === 'waiting') {
    title = 'Needs you'
    detail = waitingText || (mm.waitingFor === 'permission' ? 'approve a step' : mm.waitingFor === 'question' ? 'answer a question' : 'take a look')
  }
  if (phase === 'done') {
    title = 'Done'
    const parts: string[] = []
    if (mm.lastTurnMs != null && Number.isFinite(mm.lastTurnMs)) parts.push(`took ${fmtClock(num(mm.lastTurnMs))}`)
    if (files > 0) parts.push(`${plural(files, 'file', 'files')} changed`)
    detail = parts.join(' · ')
    if (nearlyFull) tails = ['chat nearly full']
  }
  if (phase === 'error') { title = 'Something went wrong'; detail = clean(mm.errorText, 200) }
  const altDetail = detail
  // the reason always has line 2 to itself, so it is found in the same place every time
  const errorLine2 = phase === 'error' ? detail : ''
  if (errorLine2) detail = ''
  // Narrow and waiting with words: line 1 says how to answer, line 2 holds the question whole.
  let twoLine = !!waitingText && W < 440
  if (twoLine) detail = askShort
  // A tool that failed mid-turn: shown on line 2 for its few seconds, calm (amber snag, grey words)
  const stepError = phase === 'thinking' || phase === 'working' ? clean(mm.errorText, 200) : ''
  const clockText = fmtClock(elapsed * 1000)
  const inlineTimer = phase === 'thinking' || phase === 'working'
  const helperChip = running > 0 ? plural(running, 'helper', 'helpers') : total > 0 && phase !== 'idle' ? `${plural(total, 'helper', 'helpers')} done` : ''
  // off unless asked for: the sky already shows how full the chat is (owner, 11 Dec)
  const chatChip = pct != null && mm.chatChip === true ? `Chat ${pct}% full` : ''

  // ---- alt (full words, not cut)
  const named = (): string => {
    const list = fileList ?? []
    if (!list.length) return files > 0 ? plural(files, 'file', 'files') : ''
    return list.join(', ') + (files > list.length ? ` and ${files - list.length} more` : '')
  }
  let line2Alt = ''
  if (phase !== 'idle') {
    if (askLine) {
      line2Alt = ''
    } else if (narr) {
      line2Alt = narr
    } else if (tasks) {
      const [a, b] = taskLine(tasks, phase)
      line2Alt = b ? `${a}: ${b}` : a
    } else if (filesLine) {
      line2Alt = files > 0 ? `Changed ${named()}` : 'No files changed'
    } else if (steps.length || step) {
      line2Alt = `Steps: ${STEPS.filter((s) => steps.includes(s) || s === step).map((s) => STEP_LABEL[s]).join(', ')}`
    }
  }
  // "Needs you · OK to edit a.js? Choose Yes or No in the chat, 2:14 so far."
  const ask = askLine ? `${/[?.!:…]$/.test(altDetail) ? ' ' : '. '}${askLine}` : ''
  const clockAlt = inlineTimer ? `${clockText} so far`
    : phase === 'waiting' ? (waitStart == null ? `${clockText} so far` : waitLong ? waitWords : `waiting ${fmtClock(waitS * 1000)}`) : ''
  const altParts = [`${title}${altDetail ? ` · ${altDetail}` : ''}${ask}${clockAlt ? `, ${clockAlt}` : ''}`]
  if (stopped) altParts.splice(0, 1, 'Stopped, as you asked', 'Nothing is lost', 'Say what to do next')
  if (receipt) altParts.push(`Last reply took ${fmtClock(lastTook ?? 0)}${files > 0 ? ` and changed ${named()}` : ''}`)
  if (narr && stepError) altParts.push(narr)
  if (stepError) altParts.push(stepError)
  else if (line2Alt) altParts.push(line2Alt)
  if (running > 0) altParts.push(`${plural(running, 'helper', 'helpers')} working`)
  else if (total > 0 && !stopped) altParts.push(`${plural(total, 'helper', 'helpers')} finished`)
  if (pct != null) altParts.push(`Chat ${pct}% full`)
  if (bad) altParts.push('Things seem hard right now')
  const alt = clean(`Claude status: ${altParts.join('. ')}.`, 400)

  // ---- layout
  const idle = phase === 'idle'
  const H = idle ? (wide ? 56 : 50) : (wide ? 94 : 84)
  const M = 5
  const x0 = M + 14
  const x1 = W - M - 14
  const y1 = idle ? (wide ? 34 : 30) : (wide ? 33 : 29)
  const barY = wide ? 50 : 43
  const barH = wide ? 12 : 10
  const y2 = wide ? 80 : 70

  let defs = glassDefs(col)
  let css = glowCss(phase === 'waiting' ? 3.6 : 4, elapsed) + crabCss(1.2, elapsed)
  // breathing while thinking, and through the first minute of a wait; a long wait is a still picture
  const breathe = phase === 'thinking' || (phase === 'waiting' && !waitLong)
  let body = glass(M, M, W - 2 * M, H - 2 * M, col, breathe ? 'breathe' : 'glow', idle ? 0.25 : 0.6, sid ? `cra-s-${sid}` : '')
  if (phase === 'thinking' || phase === 'working') {
    const light = borderLight(M, M, W - 2 * M, H - 2 * M, col, elapsed)
    defs += light.defs
    css += light.css
    body += light.svg
  }

  // chips on the right of line 1: the chat chip at the far right (it stays put),
  // the helpers chip beside it. Narrow strips show one chip, and drop it when
  // the words need the room.
  const sep = ' · '
  const sepW1 = textWidth(sep, fs1)
  // room kept for the clock: the width it grows into within the hour, or its real width past one
  const timerW = inlineTimer ? Math.max(4 * 0.539 * fs1 + 0.217 * fs1, timerWidth(elapsed, fs1)) : 0
  // The crab's slot on line 1: its reach (grid, sign or dots) plus clear space
  // on the words' side. The chip side keeps its own 10 px plus CLEAR below.
  // The crab's pose is known up front, so its reach is too (2 px spare).
  const idlePose: Pose = stopped ? 'stopped' : bad ? 'sad' : mm.dozing === true ? 'asleep' : 'listening'
  const pose: Pose = phase === 'idle' ? idlePose : bad ? 'sad' : phase === 'thinking' ? 'thinking' : phase === 'working' ? 'working' : phase === 'waiting' ? 'waiting' : phase === 'done' ? 'done' : 'error'
  const swaying = phase === 'working' && !bad
  const reach = crabBox(pose, 0, 0, p, swaying).x1 + 2
  const slot = reach + CLEAR
  const needText = textWidth(title, fs1, true) + (detail ? sepW1 + textWidth(detail, fs1) : 0) + (inlineTimer ? sepW1 + timerW : 0)
  const iconP = 1.5
  const crabIcon = `<g shape-rendering="crispEdges">${pixels(ROWS.stand ?? [], 0, crabPalette(CRAB_ORANGE), iconP)}</g>`
  type ChipSpec = { label: string; icon: string; iconW: number }
  const helperSpec: ChipSpec | null = helperChip ? { label: helperChip, icon: crabIcon, iconW: 12 * iconP } : null
  const chatSpec: ChipSpec | null = chatChip && pct != null ? { label: chatChip, icon: weatherIcon(pct), iconW: 12 } : null
  const chipW = (c: ChipSpec): number => 10 + c.iconW + 6 + textWidth(c.label, 14) + 10
  const rowW = (list: ChipSpec[]): number => list.reduce((a, c, i) => a + chipW(c) + (i ? 6 : 0), 0)
  const fits = (list: ChipSpec[]): boolean => needText <= x1 - rowW(list) - 10 - slot - x0
  // one chip on narrow strips: helpers while any run, else the chat from 70% full, else today's helpers chip
  const single = running > 0 ? helperSpec : chatSpec && pct != null && pct >= 70 ? chatSpec : helperSpec
  const both = [chatSpec, helperSpec].filter((c): c is ChipSpec => !!c)
  let chips: ChipSpec[] = []
  if (W >= 480) chips = both
  else if (W >= 440 && both.length && fits(both)) chips = both
  else if (single && fits([single])) chips = [single]
  let chipSvg = ''
  let right = x1
  for (const c of chips) {
    const made = chip(right, y1 - fs1 * 0.33, c.label, 14, c.icon, c.iconW)
    chipSvg += made.svg
    right -= made.w + 6
  }
  if (chips.length) right = right + 6 - 10
  const avail = right - slot - x0
  // Wide, but the question would be cut on line 1: it takes line 2 whole as well.
  if (!twoLine && waitingText && textWidth(title, fs1, true) + sepW1 + textWidth(waitingText, fs1) > avail) {
    twoLine = true
    detail = askShort
  }
  const titleT = fit(title, fs1, true, avail)
  let used = textWidth(titleT, fs1, true)
  let detailT = ''
  if (detail && titleT === title) {
    detailT = fit(detail, fs1, false, avail - used - sepW1)
  }
  if (detailT) used += sepW1 + textWidth(detailT, fs1)
  // the quiet tail ("· nothing is lost", "· last: 2:14 · 3 files changed"): whole, shorter, or not at all
  const tailT = detailT === detail ? tails.find((t) => used + sepW1 + textWidth(t, fs1) <= avail) ?? '' : ''
  let line1 = `<text x="${x0}" y="${y1}" font-size="${fs1}"><tspan class="b" fill="${INK}">${esc(titleT)}</tspan>`
  if (detailT) line1 += `<tspan fill="${INK3}">${esc(sep)}</tspan><tspan fill="${INK2}">${esc(detailT)}</tspan>`
  if (tailT) {
    line1 += `<tspan fill="${INK3}">${esc(sep + tailT)}</tspan>`
    used += sepW1 + textWidth(tailT, fs1)
  }
  if (inlineTimer && titleT === title) {
    line1 += `<tspan fill="${INK3}">${esc(sep)}</tspan></text>`
    const t = timer(x0 + used + sepW1, y1, fs1, elapsed, '#DADDE3')
    line1 += t.svg
    css += t.css
    used += sepW1 + timerW
  } else {
    line1 += '</text>'
  }
  const textEnd = x0 + used
  if (used > 0) boxes.push({ kind: 'text', x0, y0: y1 - fs1 * 0.75, x1: textEnd, y1: y1 + fs1 * 0.25 })
  if (chips.length) boxes.push({ kind: 'chip', x0: right + 10, y0: y1 - fs1 * 0.33 - 13, x1: x1, y1: y1 - fs1 * 0.33 + 13 })

  // ---- idle: one quiet line, the crab awake at the right (asleep only when dozing)
  if (idle) {
    const cx = Math.max(textEnd + CLEAR, right - reach)
    // the standing crab (stopped) sits a little lower so its sign clears the top edge
    const cy = H - M - (stopped ? 4 : 6) - 8 * p
    boxes.push(crabBox(pose, cx, cy, p, false))
    body += line1 + chipSvg + `<g transform="translate(${n2(cx)},${n2(cy)})">${crab(pose, CRAB_ORANGE, p, null, false)}</g>`
    return { svg: doc(W, H, defs, css, body), alt, height: H }
  }

  // ---- bar: one segment per task (or per step), or one bar with ticks past 12
  const barW = x1 - x0
  let segs: Seg[] = []
  let continuous: { frac: number; act: [number, number] | null; n: number } | null = null
  // No task list: the crab stands at the furthest step reached, so a Read after a Run does not send it back.
  const reached = step ? [...steps, step] : steps
  const far = reached.length ? STEPS[Math.max(...reached.map((s) => STEPS.indexOf(s)))] ?? null : null
  // Done with no task list: one solid bar, the crab resting at its end (no empty, unlabelled piece).
  const solidDone = phase === 'done' && !tasks
  // Nothing to count yet (thinking or waiting with no task list, or an error
  // before the first step): one quiet track with a soft tip at the furthest
  // step. Five empty pieces looked like a loader that broke.
  const quietTrack = !tasks && (phase === 'thinking' || phase === 'waiting' || (phase === 'error' && !reached.length))
  if (quietTrack) {
    // drawn below, in one piece
  } else if (tasks && tasks.length > 12) {
    const n = tasks.length
    const done = tasks.filter((t) => t.status === 'completed').length
    const ip = tasks.some((t) => t.status === 'in_progress')
    continuous = { frac: done / n, act: ip && done < n && phase !== 'done' ? [done / n, (done + 1) / n] : null, n }
  } else {
    const states: Seg['s'][] = tasks
      ? tasks.map((t) => (t.status === 'completed' ? 'done' : t.status === 'in_progress' && phase !== 'done' ? 'active' : 'todo'))
      : STEPS.map((s) => {
        if (phase === 'done') return steps.includes(s) || s === 'reply' || s === 'think' ? 'done' : 'todo'
        if (s === far && phase !== 'error') return 'active'
        return steps.includes(s) || s === step ? 'done' : 'todo'
      })
    const n = states.length
    const gap = n > 8 ? 2 : 3
    const w = (barW - gap * (n - 1)) / n
    segs = states.map((s, i) => ({ x: x0 + i * (w + gap), w, s }))
  }
  defs += `<linearGradient id="gfill" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${x1}" y2="0"><stop offset="0" stop-color="${col}"/><stop offset="1" stop-color="${lighten(col, 0.38)}"/></linearGradient>` +
    `<linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".6"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`
  const rr = barH / 2
  const mid = barY + barH / 2
  const filled: [number, number][] = [] // the finished parts, for the gloss, the stars and the Done sweep
  const halo = (x: number, r: number): string => `<circle cx="${n2(x)}" cy="${n2(mid)}" r="${n2(r)}" fill="url(#tipglow)"/>`
  if (phase !== 'done') {
    const g = lighten(col, 0.5)
    defs += `<radialGradient id="tipglow"><stop offset="0" stop-color="${g}" stop-opacity=".85"/><stop offset=".45" stop-color="${g}" stop-opacity=".3"/><stop offset="1" stop-color="${g}" stop-opacity="0"/></radialGradient>`
  }
  let bar = ''
  let lead = x0
  let active: { x: number; w: number } | null = null
  const flagAt: number[] = []
  if (quietTrack) {
    const w = (barW - 12) / 5
    const tx = x0 + Math.max(0, far ? STEPS.indexOf(far) : 0) * (w + 3) + Math.max(barH, w * 0.55) - rr
    defs += `<linearGradient id="gsoft" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${n2(tx + rr)}" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".12"/><stop offset="1" stop-color="${lighten(col, 0.2)}" stop-opacity=".9"/></linearGradient>`
    bar += `<rect x="${x0}" y="${barY}" width="${n2(barW)}" height="${barH}" rx="${rr}" fill="#ffffff" fill-opacity="${EMPTY}"/>` +
      `<rect x="${x0}" y="${barY}" width="${n2(tx + rr - x0)}" height="${barH}" rx="${rr}" fill="url(#gsoft)"/>` +
      halo(tx, rr + 7) + `<circle cx="${n2(tx)}" cy="${n2(mid)}" r="${n2(rr - 1)}" fill="${lighten(col, 0.6)}"/>`
    lead = tx
  } else if (solidDone) {
    filled.push([x0, x1])
    bar += `<rect x="${x0}" y="${barY}" width="${n2(barW)}" height="${barH}" rx="${rr}" fill="url(#gfill)"/>`
    lead = x1
  } else if (continuous) {
    const fw = barW * continuous.frac
    bar += `<rect x="${x0}" y="${barY}" width="${n2(barW)}" height="${barH}" rx="${rr}" fill="#ffffff" fill-opacity="${EMPTY}"/>`
    defs += `<clipPath id="barclip"><rect x="${x0}" y="${barY}" width="${n2(barW)}" height="${barH}" rx="${rr}"/></clipPath>`
    let inner = fw > 0 ? `<rect x="${x0}" y="${barY}" width="${n2(fw)}" height="${barH}" fill="url(#gfill)"/>` : ''
    if (continuous.act) {
      active = { x: x0 + barW * continuous.act[0], w: barW * (continuous.act[1] - continuous.act[0]) }
    }
    for (let i = 1; i < continuous.n; i++) {
      const tx = x0 + (barW * i) / continuous.n
      inner += `<rect x="${n2(tx - 0.5)}" y="${barY}" width="1" height="${barH}" fill="${GLASS}" fill-opacity=".55"/>`
    }
    bar += `<g clip-path="url(#barclip)">${inner}</g>`
    lead = x0 + fw
    if (fw > 0) { flagAt.push(x0 + fw); filled.push([x0, x0 + fw]) }
  } else {
    for (const s of segs) {
      const r = Math.min(rr, s.w / 2)
      const box = `x="${n2(s.x)}" y="${barY}" width="${n2(s.w)}" height="${barH}" rx="${n2(r)}"`
      if (s.s === 'done') {
        bar += `<rect ${box} fill="url(#gfill)"/>`
        flagAt.push(s.x + s.w)
        filled.push([s.x, s.x + s.w])
        lead = s.x + s.w
      } else if (s.s === 'active') {
        bar += `<rect ${box} fill="#ffffff" fill-opacity="${EMPTY}"/>`
        if (!active) active = { x: s.x, w: s.w }
      } else {
        bar += `<rect ${box} fill="#ffffff" fill-opacity="${EMPTY}"/>`
      }
    }
  }
  // Depth on the finished parts: light along the top like a glass tube, and faint stars inside.
  if (filled.length) {
    defs += '<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".34"/><stop offset=".5" stop-color="#ffffff" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity=".14"/></linearGradient>'
    for (const [a, b] of filled) bar += `<rect x="${n2(a)}" y="${barY}" width="${n2(b - a)}" height="${barH}" rx="${n2(Math.min(rr, (b - a) / 2))}" fill="url(#gloss)"/>`
    if (phase !== 'error') bar += barStars(filled, x0, barY, barH) // no decoration on bad news
  }
  if (active) {
    // "You are here": a comet. A soft tail over the first 55% of the current
    // task (not a measured amount: it only marks the place), ending in a
    // bright head where the crab stands.
    const fw = Math.max(barH, active.w * 0.55)
    const tipX = active.x + fw - rr
    defs += `<linearGradient id="gact" gradientUnits="userSpaceOnUse" x1="${n2(active.x)}" y1="0" x2="${n2(active.x + fw)}" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".3"/><stop offset=".6" stop-color="${lighten(col, 0.1)}"/><stop offset="1" stop-color="${lighten(col, 0.6)}"/></linearGradient>`
    bar += `<rect x="${n2(active.x)}" y="${barY}" width="${n2(fw)}" height="${barH}" rx="${n2(Math.min(rr, fw / 2))}" fill="url(#gact)"/>`
    if (phase === 'working') {
      const sw = Math.max(18, fw * 0.6)
      defs += `<clipPath id="actclip"><rect x="${n2(active.x)}" y="${barY}" width="${n2(fw)}" height="${barH}" rx="${n2(Math.min(rr, fw / 2))}"/></clipPath>`
      css += `.shim{animation:shim 1.8s linear ${phaseAt(elapsed, 1.8)} infinite}@keyframes shim{0%{opacity:0;transform:translateX(${n2(-sw)}px)}60%{opacity:1}100%{opacity:1;transform:translateX(${n2(fw)}px)}}`
      bar += `<g clip-path="url(#actclip)"><rect class="shim" x="${n2(active.x)}" y="${barY}" width="${n2(sw)}" height="${barH}" fill="url(#shine)" transform="translate(${n2((fw - sw) / 2)},0)"/></g>`
    }
    bar += halo(tipX, rr + 9)
    if (phase === 'working') {
      // three star sparks drift off the head, over the empty track only (never
      // up to the words); same 1.8 s beat as the light in the tail
      const run = Math.min(34, x1 - tipX - rr - 4)
      if (run > 8) {
        const star = lighten(col, 0.75)
        const S3: [number, number, number][] = [[1, -0.3, 3.6], [0.72, 0.34, 2.8], [0.88, 0.02, 3.1]]
        S3.forEach(([far3, up, r], i) => {
          css += `.sp${i}{animation:sp${i} 1.8s ease-out ${phaseAt(elapsed, 1.8, i * 0.6)} infinite}` +
            `@keyframes sp${i}{0%{opacity:0;transform:translate(0,0) scale(.5)}20%{opacity:1;transform:translate(${n2(run * far3 * 0.35)}px,${n2(barH * up * 0.5)}px) scale(1)}100%{opacity:0;transform:translate(${n2(run * far3)}px,${n2(barH * up)}px) scale(.3)}}`
          bar += `<g transform="translate(${n2(tipX + rr)},${n2(mid)})"><path class="sp${i}" d="${sparkStar(r)}" fill="${star}" opacity="0"/></g>`
        })
      }
    }
    bar += `<circle cx="${n2(tipX)}" cy="${n2(mid)}" r="${n2(rr + 1)}" fill="${lighten(col, 0.6)}"/>` +
      `<circle cx="${n2(tipX)}" cy="${n2(mid)}" r="${n2(rr * 0.55)}" fill="#ffffff"/>`
    lead = tipX
  }

  // ---- crab on the leading edge, never over text
  const crabW = 12 * p
  // clear of the words on the left, of the chips (or the strip's edge) on the right
  const lo = textEnd + CLEAR + (swaying ? 2 : 0) // the sway's 2 px stays outside the 12 px gap
  const hi = right - reach
  let cx = lead - crabW / 2
  cx = clamp(cx, x0 - 2, x1 - crabW + 2)
  cx = clamp(cx, lo, Math.max(lo, hi))
  // feet on the bar's top edge: the crab stands on it, never over it
  const cy = barY - 8 * p
  const cb = crabBox(pose, cx, cy, p, swaying)
  boxes.push(cb, { kind: 'bar', x0, y0: barY, x1, y1: barY + barH })
  // a small flag planted at each finished segment's end (kept short, clear of
  // line 1); none under the crab: where it stands already marks the place
  let flags = ''
  for (const fx of flagAt) {
    if (fx + 3.8 > cb.x0 - 3 && fx - 1.6 < cb.x1 + 3) continue
    flags += `<rect x="${n2(fx - 1.6)}" y="${n2(barY - 6.5)}" width="1.2" height="7" fill="${INK2}" fill-opacity=".85"/>` +
      `<path d="M${n2(fx - 0.6)} ${n2(barY - 6.5)}l4.4 1.8l-4.4 1.8z" fill="${lighten(col, 0.35)}"/>`
    boxes.push({ kind: 'flag', x0: fx - 1.6, y0: barY - 6.5, x1: fx + 3.8, y1: barY + 0.5 })
  }
  // The Done hop and confetti play once, as the turn ends. A later redraw
  // (a helper finishing, say) draws the still, crowned crab instead.
  const lastMs = mm.lastTurnMs
  const doneAge = phase === 'done' && typeof start === 'number' && Number.isFinite(start) && lastMs != null && Number.isFinite(lastMs)
    ? (num(mm.now) - (start + lastMs)) / 1000
    : Infinity
  const party = doneAge > -1 && doneAge < 1.6
  const crabSvg = `<g transform="translate(${n2(cx)},${n2(cy)})">${crab(pose, CRAB_ORANGE, p, null, phase === 'working' || phase === 'thinking' || party)}</g>`
  // Done: a gold star behind the crown. As the turn ends, one light sweeps the
  // bar (0.6 s) and the star bursts at the top of the hop; the soft glow stays.
  let crownStar = ''
  if (phase === 'done') {
    defs += '<radialGradient id="crownglow"><stop offset="0" stop-color="#F6CB4C" stop-opacity=".5"/><stop offset="1" stop-color="#F6CB4C" stop-opacity="0"/></radialGradient>'
    let burst = ''
    if (party) {
      const age = Math.max(0, doneAge)
      const sw = Math.max(56, barW * 0.2)
      defs += `<clipPath id="doneclip">${filled.map(([a, b]) => `<rect x="${n2(a)}" y="${barY}" width="${n2(b - a)}" height="${barH}" rx="${n2(Math.min(rr, (b - a) / 2))}"/>`).join('')}</clipPath>`
      css += `.sweep{animation:sweep .6s cubic-bezier(.4,0,.3,1) -${n2(age)}s 1 both}@keyframes sweep{0%{opacity:1;transform:translateX(${n2(-sw)}px)}100%{opacity:1;transform:translateX(${n2(barW)}px)}}` +
        `.burst{animation:burst .9s cubic-bezier(.2,.7,.3,1) ${n2(0.25 - age)}s 1 both}@keyframes burst{0%{opacity:0;transform:scale(.3)}35%{opacity:1;transform:scale(1.08)}55%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1)}}`
      bar += `<g clip-path="url(#doneclip)"><rect class="sweep" x="${x0}" y="${barY}" width="${n2(sw)}" height="${barH}" fill="url(#shine)" opacity="0"/></g>`
      let rays = ''
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * i) / 6
        const [r0, r1] = [3.2 * p, (i % 2 ? 3.8 : 4.4) * p]
        rays += `M${n2(Math.cos(a) * r0)} ${n2(Math.sin(a) * r0)}L${n2(Math.cos(a) * r1)} ${n2(Math.sin(a) * r1)}`
      }
      burst = `<path class="burst" d="${rays}" stroke="#FFE08A" stroke-width="${n2(p * 0.45)}" stroke-linecap="round" fill="none" opacity="0"/>`
    }
    crownStar = `<g transform="translate(${n2(cx + 6 * p)},${n2(cy + p)})"><circle r="${n2(4.6 * p)}" fill="url(#crownglow)"/>${burst}</g>`
  }
  if (party) css += confettiCss(Math.max(0, doneAge)) + `.hop{animation-delay:-${n2(Math.max(0, doneAge))}s}`

  // ---- line 2
  let line2 = ''
  let right2 = x1
  let clock2 = ''
  if (phase === 'waiting') {
    // the clock on the right: the turn's time as before, or the wait's own
    // ("waiting 0:45", ticking), still after a minute ("waiting since 14:02")
    const lead2 = waitStart != null && !waitLong ? 'waiting ' : ''
    const tw = waitLong ? textWidth(waitWords, fs2) : textWidth(lead2, fs2) + timerWidth(waitStart != null ? waitS : elapsed, fs2)
    if (waitLong) {
      clock2 = `<text x="${n2(x1)}" y="${y2}" font-size="${fs2}" text-anchor="end" fill="${INK3}">${esc(waitWords)}</text>`
    } else {
      const t2 = timer(x1 - tw + textWidth(lead2, fs2), y2, fs2, waitStart != null ? waitS : elapsed, INK3)
      clock2 = (lead2 ? `<text x="${n2(x1 - tw)}" y="${y2}" font-size="${fs2}" fill="${INK3}">waiting</text>` : '') + t2.svg
      css += t2.css
    }
    right2 = x1 - tw - 10
    // the whole question comes first: when it does not fit beside the clock, the clock gives way (the alt keeps it)
    if (twoLine && textWidth(question, fs2, true) > right2 - x0) {
      clock2 = ''
      right2 = x1
    }
    line2 += clock2
  }
  if (stepError) {
    // calm: a small amber bent arrow and grey words (red is for a turn that ended badly)
    const sp = 1.4
    line2 += snagMark(x0, y2 - fs2 * 0.36 - 4 * sp, sp) +
      `<text x="${n2(x0 + 10 * sp + 7)}" y="${y2}" font-size="${fs2}" fill="${INK2}">${esc(fit(stepError, fs2, false, right2 - x0 - 10 * sp - 7))}</text>`
  } else if (errorLine2) {
    line2 += `<text x="${x0}" y="${y2}" font-size="${fs2}" fill="${lighten(STATE_COLOURS.error, 0.55)}">${esc(fit(errorLine2, fs2, false, x1 - x0))}</text>`
  } else if (twoLine) {
    // the question itself, whole when it fits, bold
    line2 += `<text x="${x0}" y="${y2}" font-size="${fs2}" class="b" fill="${INK}">${esc(fit(question, fs2, true, right2 - x0))}</text>`
  } else if (askLine) {
    // where to answer, beside the running timer
    line2 += `<text x="${x0}" y="${y2}" font-size="${fs2}" class="s6" fill="${INK}">${esc(fit(askLine, fs2, true, right2 - x0))}</text>`
  } else if (narr) {
    line2 += `<text x="${x0}" y="${y2}" font-size="${fs2}" fill="${INK2}">${esc(fit(narr, fs2, false, right2 - x0))}</text>`
  } else if (filesLine) {
    line2 += receiptLine(fileList ?? [], files, x0, y2, fs2, x1 - x0, nearlyFull && !tailT ? 'chat nearly full' : '')
  } else if (tasks) {
    const [a, b] = taskLine(tasks, phase)
    const aT = fit(a, fs2, true, right2 - x0)
    // wide strips also say what comes next, on the right, when there is room
    const ip = tasks.findIndex((t) => t.status === 'in_progress')
    const nextTask = ip >= 0 ? tasks.slice(ip + 1).find((t) => t.status === 'pending') : undefined
    let nextSvg = ''
    if (wide && nextTask && phase !== 'done' && phase !== 'waiting') {
      const want = `Next: ${nextTask.label}`
      const lineW = textWidth(a, fs2, true) + (b ? textWidth(sep + b, fs2) : 0)
      const room = right2 - x0 - lineW - 32
      const nT = room > 120 ? fit(want, fs2, false, Math.min(room, 320)) : ''
      if (nT) {
        nextSvg = `<text x="${x1}" y="${y2}" font-size="${fs2}" text-anchor="end" fill="${INK4}">${esc(nT)}</text>`
        right2 = x1 - textWidth(nT, fs2) - 24
      }
    }
    let s = `<text x="${x0}" y="${y2}" font-size="${fs2}"><tspan class="s6" fill="${INK}">${esc(aT)}</tspan>`
    if (b && aT === a) {
      const room = right2 - x0 - textWidth(a, fs2, true) - textWidth(sep, fs2)
      const bT = fit(b, fs2, false, room)
      if (bT) s += `<tspan fill="${INK3}">${esc(sep)}</tspan><tspan fill="${INK2}">${esc(bT)}</tspan>`
    }
    line2 += s + '</text>' + nextSvg
  } else if (phase !== 'working') {
    // over, or waiting: a quiet recap of the steps it really took
    const got = STEPS.filter((s) => reached.includes(s) || (phase === 'done' && (s === 'think' || s === 'reply'))).map((s) => STEP_LABEL[s])
    if (got.length) line2 += `<text x="${x0}" y="${y2}" font-size="${fs2}" fill="${INK3}">${esc(got.join(' → '))}</text>`
  } else {
    const segW = segs[0]?.w ?? 0
    const colourOf = (st: Step): [string, string] => {
      const seg = segs[STEPS.indexOf(st)]
      if (seg && seg.s === 'active') return [lighten(col, 0.35), 'b']
      if (seg && seg.s === 'done') return [INK2, 's6']
      return [INK4, '']
    }
    if (segW >= 62) {
      // each label under its own segment, arrows in the gaps
      segs.forEach((sg, i) => {
        const st = STEPS[i] ?? 'think'
        const [c, cls] = colourOf(st)
        line2 += `<text x="${n2(sg.x + sg.w / 2)}" y="${y2}" font-size="${fs2}" text-anchor="middle" fill="${c}"${cls ? ` class="${cls}"` : ''}>${STEP_LABEL[st]}</text>`
        if (i > 0) line2 += `<text x="${n2(sg.x - 1.5)}" y="${y2}" font-size="${fs2}" text-anchor="middle" fill="${INK4}">→</text>`
      })
    } else {
      let s = `<text x="${x0}" y="${y2}" font-size="${fs2}">`
      STEPS.forEach((st, i) => {
        const [c, cls] = colourOf(st)
        if (i > 0) s += `<tspan fill="${INK4}"> → </tspan>`
        s += `<tspan fill="${c}"${cls ? ` class="${cls}"` : ''}>${STEP_LABEL[st]}</tspan>`
      })
      line2 += s + '</text>'
    }
  }

  body += line1 + chipSvg + bar + flags + crownStar + crabSvg + line2
  return { svg: doc(W, H, defs, css, body), alt, height: H }
}

// ---------------------------------------------------------------- helper cards

const STATUS_WORD: Record<HelperStatus, string> = { running: 'Working', done: 'Done', failed: 'Failed', stopped: 'Stopped' }
const ROLE_WORD: Record<Role, string> = {
  explorer: 'Explorer', reviewer: 'Reviewer', tester: 'Tester', developer: 'Developer', designer: 'Designer', planner: 'Planner', general: 'Helper',
}

function roleOf(r: unknown): Role {
  return typeof r === 'string' && Object.prototype.hasOwnProperty.call(ROLE_COLOURS, r) ? (r as Role) : 'general'
}
function statusOf(s: unknown): HelperStatus {
  return s === 'done' || s === 'failed' || s === 'stopped' ? s : 'running'
}
/** A local estimate, never a bill (and nothing at all on a subscription): drawn as "~$0.03". */
function money(c: unknown): string {
  if (typeof c !== 'number' || !Number.isFinite(c) || c < 0) return ''
  if (c > 0 && c < 0.01) return '<$0.01'
  return `~$${(Math.round(c * 100) / 100).toFixed(2)}`
}

function sparkline(x: number, y: number, w: number, h: number, samples: number[], col: string): string {
  const v = samples.filter((s) => Number.isFinite(s)).slice(-24)
  if (v.length < 2) {
    return `<path d="M${n2(x)} ${n2(y + h - 2)}H${n2(x + w)}" stroke="${col}" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="2 3" fill="none"/>`
  }
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  const span = hi - lo || 1
  const pts: [number, number][] = v.map((s, i) => [x + (w * i) / (v.length - 1), y + h - 2 - ((s - lo) / span) * (h - 4)])
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${n2(q[0])} ${n2(q[1])}`).join('')
  const last = pts[pts.length - 1] ?? [x + w, y + h - 2]
  return `<path d="${line}L${n2(x + w)} ${n2(y + h)}L${n2(x)} ${n2(y + h)}Z" fill="url(#spark)"/>` +
    `<path d="${line}" stroke="${col}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" fill="none"/>` +
    `<circle cx="${n2(last[0])}" cy="${n2(last[1])}" r="2.2" fill="${lighten(col, 0.3)}"/>`
}

/** The Needs-you amber of the strip, for a helper blocked on the person. */
const NEEDS_YOU = '#E8A945'
/** Small amber badge with a pixel "!": a running helper waits for the person. Still, no motion. */
function needsBadge(cx: number, cy: number, r = 7.5): string {
  const k = r / 7.5
  const c = 2 * k
  return `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" fill="${NEEDS_YOU}" stroke="${GLASS}" stroke-width="2"/>` +
    `<g shape-rendering="crispEdges" fill="#3A2606"><rect x="${n2(cx - c / 2)}" y="${n2(cy - 2.5 * c)}" width="${n2(c)}" height="${n2(3 * c)}"/>` +
    `<rect x="${n2(cx - c / 2)}" y="${n2(cy + 1 * c)}" width="${n2(c)}" height="${n2(c)}"/></g>`
}

/** Small status badge: tick (done), x (failed), square (stopped). */
function badge(cx: number, cy: number, st: HelperStatus, r = 7.5, draws = false): string {
  if (st === 'running') return ''
  const fill = st === 'done' ? STATE_COLOURS.done : st === 'failed' ? STATE_COLOURS.error : '#6B7180'
  const k = r / 7.5
  const mark = st === 'done'
    ? `<path d="M${n2(cx - 3.4 * k)} ${n2(cy + 0.2 * k)}l${n2(2.3 * k)} ${n2(2.4 * k)}l${n2(4.6 * k)} ${n2(-4.8 * k)}" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"${draws ? ' class="tick" pathLength="1" stroke-dasharray="1"' : ''}/>`
    : st === 'failed'
      ? `<path d="M${n2(cx - 2.6 * k)} ${n2(cy - 2.6 * k)}l${n2(5.2 * k)} ${n2(5.2 * k)}M${n2(cx + 2.6 * k)} ${n2(cy - 2.6 * k)}l${n2(-5.2 * k)} ${n2(5.2 * k)}" stroke="#ffffff" stroke-width="2" stroke-linecap="round" fill="none"/>`
      : `<rect x="${n2(cx - 2.6 * k)}" y="${n2(cy - 2.6 * k)}" width="${n2(5.2 * k)}" height="${n2(5.2 * k)}" rx="1" fill="#ffffff"/>`
  return `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" fill="${fill}" stroke="${GLASS}" stroke-width="2"/>` + mark
}

/**
 * One helper's card. A running card is a still picture: the crab stands, the
 * bar is a short pill and a dotted rest ("not finished"), and the clock is
 * plain text that the pane's 2 s refresh moves. `moving: true` draws the
 * older moving card (bobbing crab, gliding pill, ticking clock), kept as an
 * alternative for the gallery.
 */
export function helperCardSvg(x: Helper, o: { width: number; now: number; moving?: boolean }): Out {
  const W = clampW(o?.width)
  const H = 100
  const hx = (x ?? {}) as Partial<Helper>
  const role = roleOf(hx.role)
  const st = statusOf(hx.status)
  // a running helper blocked on the person: calm amber "Needs you", never moving
  const waiting = st === 'running' && hx.waiting === true
  const waitText = waiting ? clean(hx.waitingText, 160) || 'approve a step' : ''
  const rc = ROLE_COLOURS[role]
  const stCol = waiting ? NEEDS_YOU : st === 'done' ? STATE_COLOURS.done : st === 'failed' ? STATE_COLOURS.error : st === 'stopped' ? STATE_COLOURS.idle : rc
  const title = clean(hx.title, 200) || 'Helper'
  const now = num(o?.now)
  const started = num(hx.startedAt, now)
  const endAt = hx.endedAt != null && Number.isFinite(hx.endedAt) ? num(hx.endedAt) : now
  const elapsed = Math.max(0, ((st === 'running' ? now : endAt) - started) / 1000)
  const tokens = Math.max(0, num(hx.tokens))
  const cost = money(hx.cost)
  const model = hx.model ? shortModel(clean(hx.model, 80)) : ''
  const activity = clean(hx.activity, 160)
  const samples = Array.isArray(hx.samples) ? hx.samples.map((s) => num(s)) : []
  // what the helper found (done: "Found: ..."; failed or stopped: as given, "Stopped early")
  const found = st === 'running' ? '' : clean(hx.found, 300)
  const moving = o?.moving === true && st === 'running' && !waiting

  // The tick draws itself once, as the helper finishes. A card drawn later is a still picture.
  const tickAge = st === 'done' && hx.endedAt != null ? (now - endAt) / 1000 : Infinity
  const ticking = tickAge >= 0 && tickAge < 0.7

  const M = 4
  const p = 3
  const ax = 18
  const tx = ax + 12 * p + 18
  const xr = W - M - 14
  const y1 = 29
  const y2 = 52
  const y3 = 73
  const barY = 84
  const fs = 16
  const fs2 = 14.5
  const good = st === 'done' ? STATE_COLOURS.done : rc

  let defs = glassDefs(stCol) +
    `<linearGradient id="spark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rc}" stop-opacity=".35"/><stop offset="1" stop-color="${rc}" stop-opacity="0"/></linearGradient>` +
    `<radialGradient id="avatar"><stop offset="0" stop-color="${rc}" stop-opacity=".34"/><stop offset=".6" stop-color="${rc}" stop-opacity=".14"/><stop offset="1" stop-color="${rc}" stop-opacity="0"/></radialGradient>` +
    // running: a comet's tail, faint at the back; done: solid from end to end
    `<linearGradient id="hbar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${darken(good, 0.1)}"${st === 'running' ? ' stop-opacity=".25"' : ''}/><stop offset="1" stop-color="${lighten(good, 0.25)}"/></linearGradient>` +
    `<linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff" stop-opacity="0"/><stop offset=".5" stop-color="#ffffff" stop-opacity=".55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`
  let css = crabCss(1.2, elapsed)
  let body = glass(M, M, W - 2 * M, H - 2 * M, stCol, 'glow', st === 'running' ? 0.35 : 0.5)

  // avatar: soft halo, costume crab, status badge
  const crabTop = 36
  body += `<circle cx="${n2(ax + 6 * p)}" cy="${n2(crabTop + 2.5 * p)}" r="27" fill="url(#avatar)"/>`
  const pose: Pose = st === 'running' ? 'working' : st === 'done' ? 'done' : st === 'failed' ? 'sad' : 'asleep'
  // Card crabs do not walk (several cards at once would be a lot of motion):
  // a running one stands and bobs slowly; a finished one is still.
  const still = crab(pose, rc, p, role === 'general' ? null : role, false, false)
  body += `<g transform="translate(${ax},${crabTop})">${moving ? `<g class="bob">${still}</g>` : still}</g>`
  // the badge sits on the halo's lower right, off the crab and clear of the text
  body += waiting ? needsBadge(ax + 12 * p + 6, crabTop + 8 * p - 2, 7) : badge(ax + 12 * p + 6, crabTop + 8 * p - 2, st, 7, ticking)
  if (ticking) css += `.tick{animation:tick .4s cubic-bezier(.3,.7,.4,1) ${n2(0.2 - tickAge)}s 1 both}@keyframes tick{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}`

  // line 1: title
  body += `<text x="${tx}" y="${y1}" font-size="${fs}" class="b" fill="${INK}">${esc(fit(title, fs, true, xr - tx))}</text>`

  const sep = ' · '
  const sw = Math.round(clamp(W * 0.2, 56, 150))
  const sx = xr - sw
  if (found) {
    // line 2: what it found, the whole width; line 3: model, status and time, then tokens and cost when they fit
    const fc = st === 'done' ? lighten(STATE_COLOURS.done, 0.3) : st === 'failed' ? lighten(STATE_COLOURS.error, 0.3) : INK3
    if (st === 'done') {
      const head = 'Found:'
      const headW = textWidth(head + ' ', fs2, true)
      const f = fit(found, fs2, false, xr - tx - headW)
      body += `<text x="${tx}" y="${y2}" font-size="${fs2}"><tspan class="s6" fill="${fc}">${head}</tspan>` +
        (f ? `<tspan fill="${INK}"> ${esc(f)}</tspan>` : '') + '</text>'
    } else {
      body += `<text x="${tx}" y="${y2}" font-size="${fs2}" fill="${fc}">${esc(fit(found, fs2, false, xr - tx))}</text>`
    }
    const room = sx - 10 - tx
    // "Stopped early" already says it: line 3 then starts at the time
    const said = found.toLowerCase().startsWith(STATUS_WORD[st].toLowerCase())
    const stat = said ? fmtClock(elapsed * 1000) : `${STATUS_WORD[st]} · ${fmtClock(elapsed * 1000)}`
    const bw = model ? textWidth(model, 14) + 14 : 0
    const withBadge = model && bw + 10 + textWidth(stat, fs2) <= room
    let cx3 = tx
    if (withBadge) {
      body += `<rect x="${tx}" y="${y3 - 15}" width="${n2(bw)}" height="20" rx="6" fill="#ffffff" fill-opacity=".06" stroke="#ffffff" stroke-opacity=".18"/>` +
        `<text x="${tx + 7}" y="${y3}" font-size="14" fill="${INK2}">${esc(model)}</text>`
      cx3 += bw + 10
    }
    let line = stat
    for (const more of [`${fmtTokens(tokens)} tokens`, cost]) {
      if (more && textWidth(line + sep + more, fs2) <= sx - 10 - cx3) line += sep + more
      else break
    }
    body += `<text x="${n2(cx3)}" y="${y3}" font-size="${fs2}" fill="${INK3}">${esc(fit(line, fs2, false, sx - 10 - cx3))}</text>`
    body += sparkline(sx, y3 - 13, sw, 16, samples, rc)
  } else if (waiting) {
    // line 2: "Needs you · <what>", the whole width; line 3: the clock as plain still text, tokens, cost
    const head = 'Needs you'
    const what = fit(waitText, fs2, false, xr - tx - textWidth(head, fs2, true) - textWidth(sep, fs2))
    body += `<text x="${tx}" y="${y2}" font-size="${fs2}"><tspan class="s6" fill="${NEEDS_YOU}">${head}</tspan>` +
      (what ? `<tspan fill="${INK}">${esc(sep + what)}</tspan>` : '') + '</text>'
    let line = fmtClock(elapsed * 1000)
    for (const more of [`${fmtTokens(tokens)} tokens`, cost]) {
      if (more && textWidth(line + sep + more, fs2) <= sx - 10 - tx) line += sep + more
      else break
    }
    body += `<text x="${tx}" y="${y3}" font-size="${fs2}" fill="${INK3}">${esc(fit(line, fs2, false, sx - 10 - tx))}</text>`
    body += sparkline(sx, y3 - 13, sw, 16, samples, rc)
  } else {
  // line 2: model badge, time, activity
  let cx2 = tx
  if (model) {
    const bw = textWidth(model, 14) + 14
    body += `<rect x="${tx}" y="${y2 - 15}" width="${n2(bw)}" height="20" rx="6" fill="#ffffff" fill-opacity=".06" stroke="#ffffff" stroke-opacity=".18"/>` +
      `<text x="${tx + 7}" y="${y2}" font-size="14" fill="${INK2}">${esc(model)}</text>`
    cx2 += bw + 10
  }
  if (st === 'running') {
    if (moving) {
      const t = timer(cx2, y2, fs2, elapsed, '#DADDE3')
      body += t.svg
      css += t.css
      cx2 += t.width
    } else {
      // plain text: the pane redraws it (the one-second tick) while a helper runs
      const c = fmtClock(elapsed * 1000)
      body += `<text x="${n2(cx2)}" y="${y2}" font-size="${fs2}" fill="#DADDE3">${c}</text>`
      cx2 += textWidth(c, fs2)
    }
    if (activity) {
      const a = fit(activity, fs2, false, xr - cx2 - textWidth(sep, fs2))
      if (a) body += `<text x="${n2(cx2)}" y="${y2}" font-size="${fs2}" fill="${INK3}">${esc(sep + a)}</text>`
    }
  } else {
    const s = `${STATUS_WORD[st]} · ${fmtClock(elapsed * 1000)}`
    const c = st === 'done' ? lighten(STATE_COLOURS.done, 0.3) : st === 'failed' ? lighten(STATE_COLOURS.error, 0.3) : INK3
    body += `<text x="${n2(cx2)}" y="${y2}" font-size="${fs2}" fill="${c}">${esc(fit(s, fs2, false, xr - cx2))}</text>`
  }

  // line 3: tokens, cost, sparkline
  const tok = `${fmtTokens(tokens)} tokens${cost ? ` · ${cost}` : ''}`
  body += `<text x="${tx}" y="${y3}" font-size="${fs2}" fill="${INK3}">${esc(fit(tok, fs2, false, sx - 10 - tx))}</text>`
  // kept below line 2's descenders so a long activity never touches it
  body += sparkline(sx, y3 - 13, sw, 16, samples, rc)
  }

  // Bar, told apart by shape as well as colour: running = a short solid pill
  // and a dotted rest in the crab's colour ("not finished yet", no made-up
  // amount; the moving card lets the pill glide to and fro instead);
  // done = full and solid green; failed = full but dashed red; stopped = a
  // dotted grey line.
  const bx = ax
  const bw = xr - ax
  const bh = 5
  const mid = barY + bh / 2
  if (waiting) {
    // waiting: the same short pill and dotted rest, all in Needs-you amber, still
    const pw = Math.round(bw * 0.28)
    body += `<rect x="${bx}" y="${barY}" width="${pw}" height="${bh}" rx="2.5" fill="${NEEDS_YOU}"/>` +
      `<path d="M${n2(bx + pw + 6)} ${n2(mid)}H${n2(bx + bw)}" stroke="${NEEDS_YOU}" stroke-opacity=".45" stroke-width="3" stroke-linecap="round" stroke-dasharray="0 5" fill="none"/>`
  } else if (st === 'running' && !moving) {
    const pw = Math.round(bw * 0.28)
    defs += `<radialGradient id="hhead"><stop offset="0" stop-color="${lighten(rc, 0.4)}" stop-opacity=".8"/><stop offset="1" stop-color="${rc}" stop-opacity="0"/></radialGradient>`
    body += `<rect x="${bx}" y="${barY}" width="${pw}" height="${bh}" rx="2.5" fill="url(#hbar)"/>` +
      // the comet's head, in the crab's colour (still: the clock is what moves on a card)
      `<circle cx="${n2(bx + pw - 2.5)}" cy="${n2(mid)}" r="9" fill="url(#hhead)"/><circle cx="${n2(bx + pw - 2.5)}" cy="${n2(mid)}" r="3.8" fill="${lighten(rc, 0.6)}"/>` +
      `<path d="M${n2(bx + pw + 9)} ${n2(mid)}H${n2(bx + bw)}" stroke="${rc}" stroke-opacity=".55" stroke-width="3" stroke-linecap="round" stroke-dasharray="0 5" fill="none"/>`
  } else if (st === 'running') {
    const pw = Math.round(bw * 0.28)
    body += `<rect x="${bx}" y="${barY}" width="${n2(bw)}" height="${bh}" rx="2.5" fill="#ffffff" fill-opacity=".08"/>`
    css += `.hsh{animation:hsh 3.6s ease-in-out ${phaseAt(elapsed, 7.2)} infinite alternate}@keyframes hsh{from{transform:translateX(0)}to{transform:translateX(${n2(bw - pw)}px)}}`
    body += `<rect class="hsh" x="${bx}" y="${barY}" width="${pw}" height="${bh}" rx="2.5" fill="url(#hbar)"/>`
  } else if (st === 'done') {
    body += `<rect x="${bx}" y="${barY}" width="${n2(bw)}" height="${bh}" rx="2.5" fill="url(#hbar)"/>`
  } else if (st === 'failed') {
    body += `<path d="M${bx} ${n2(mid)}H${n2(bx + bw)}" stroke="${STATE_COLOURS.error}" stroke-opacity=".6" stroke-width="${bh}" stroke-dasharray="6 2" fill="none"/>`
  } else {
    body += `<rect x="${bx}" y="${barY}" width="${n2(bw)}" height="${bh}" rx="2.5" fill="#ffffff" fill-opacity=".05"/>` +
      `<path d="M${n2(bx + 1.5)} ${n2(mid)}H${n2(bx + bw)}" stroke="#8A8F98" stroke-opacity=".7" stroke-width="3" stroke-linecap="round" stroke-dasharray="0 6" fill="none"/>`
  }

  const costAlt = cost ? `, about ${cost.replace(/^[~<]/, '')} (an estimate)` : ''
  const foundAlt = found ? ` ${st === 'done' ? 'Found: ' : ''}${found}${/[.!?…]$/.test(found) ? '' : '.'}` : ''
  const statAlt = waiting
    ? `Needs you: ${waitText}${/[.!?…]$/.test(waitText) ? '' : '.'} ${fmtClock(elapsed * 1000)} so far.`
    : `${STATUS_WORD[st]} ${fmtClock(elapsed * 1000)}.`
  const alt = clean(`Helper: ${title}. ${ROLE_WORD[role]}${model ? `, ${model}` : ''}. ${statAlt}${foundAlt} ${fmtTokens(tokens)} tokens${costAlt}.${activity && st === 'running' && !waiting ? ` Now: ${activity}.` : ''}`, found ? 700 : 400)
  return { svg: doc(W, H, defs, css, body), alt, height: H }
}

export function helpersHeaderSvg(list: Helper[], o: { width: number }): Out {
  const W = clampW(o?.width)
  const H = 30
  const all = Array.isArray(list) ? list.filter(Boolean) : []
  const count = (s: HelperStatus): number => all.filter((x) => statusOf(x.status) === s).length
  const counted: [string, number][] = []
  // running helpers blocked on the person are counted first, as "needs you"
  const needs = all.filter((x) => statusOf(x.status) === 'running' && x.waiting === true).length
  if (needs) counted.push([`${needs} ${needs === 1 ? 'needs' : 'need'} you`, needs])
  if (count('running') - needs) counted.push([`${count('running') - needs} working`, count('running') - needs])
  if (count('done')) counted.push([`${count('done')} done`, count('done')])
  if (count('failed')) counted.push([`${count('failed')} failed`, count('failed')])
  if (count('stopped')) counted.push([`${count('stopped')} stopped`, count('stopped')])
  const parts = counted.map((c) => c[0])
  const rest = all.length ? parts.join(' · ') : 'none yet'
  const x0 = 8
  const headW = textWidth('Helpers', 15, true) + textWidth(' · ', 14)
  // status dots on the right, only when the words still fit beside them
  let dots = all.slice(0, 8)
  if (headW + textWidth(rest, 14) > W - x0 - 8 - dots.length * 18 - 10) dots = []
  const dotsW = dots.length * 18
  const room = W - x0 - 8 - dotsW - (dotsW ? 10 : 0)
  // Too long: leave whole parts off the end and count them ("2 more"), so no word is cut.
  let restT = rest
  if (textWidth(rest, 14) > room - headW) {
    restT = ''
    for (let k = counted.length - 1; k >= 1 && !restT; k--) {
      const more = counted.slice(k).reduce((a, c) => a + c[1], 0)
      const t = [...parts.slice(0, k), `${more} more`].join(' · ')
      if (textWidth(t, 14) <= room - headW) restT = t
    }
    if (!restT) restT = fit(rest, 14, false, room - headW)
  }
  let body = `<text x="${x0}" y="19" font-size="15"><tspan class="b" fill="${INK}">Helpers</tspan>` +
    (restT ? `<tspan fill="${INK3}" font-size="14"> · </tspan><tspan fill="${INK2}" font-size="14">${esc(restT)}</tspan>` : '') + '</text>'
  dots.forEach((hx, i) => {
    const cx = W - 8 - dotsW + i * 18 + 9
    const st = statusOf(hx.status)
    const rc = ROLE_COLOURS[roleOf(hx.role)]
    if (st === 'running' && hx.waiting === true) body += needsBadge(cx, 14, 6.5)
    else if (st === 'running') body += `<circle cx="${cx}" cy="14" r="6" fill="${rc}"/><circle cx="${cx}" cy="14" r="2.2" fill="${GLASS}" fill-opacity=".55"/>`
    else body += badge(cx, 14, st, 6.5)
  })
  body += `<rect x="${x0}" y="${H - 1.5}" width="${W - 2 * x0}" height="1" fill="#ffffff" fill-opacity=".1"/>`
  const alt = all.length ? `Helpers: ${parts.join(', ')}` : 'Helpers: none yet'
  return { svg: doc(W, H, '', '', body), alt, height: H }
}

/** Every crab pose and costume on one sheet (for the preview gallery; not used by the mod). */
export function crabSheetSvg(o: { width: number }): Out {
  const W = clampW(o?.width)
  const poses: Pose[] = ['asleep', 'listening', 'thinking', 'working', 'waiting', 'done', 'error', 'sad', 'stopped']
  const roles: Role[] = ['explorer', 'reviewer', 'tester', 'developer', 'designer', 'planner', 'general']
  const p = 4
  const cell = 12 * p + 40
  const perRow = Math.max(1, Math.floor((W - 16) / cell))
  const items: { label: string; svg: string }[] = []
  for (const pose of poses) items.push({ label: pose, svg: crab(pose, CRAB_ORANGE, p, null, false) })
  for (const r of roles) items.push({ label: r, svg: crab('working', ROLE_COLOURS[r], p, r === 'general' ? null : r, false) })
  const rowH = 3 * p + 8 * p + 46
  const rows = Math.ceil(items.length / perRow)
  const H = rows * rowH + 10
  let body = ''
  items.forEach((it, i) => {
    const cx = 8 + (i % perRow) * cell + 20
    const cy = 10 + Math.floor(i / perRow) * rowH + 3 * p + 14
    body += `<g transform="translate(${cx},${cy})">${it.svg}</g>` +
      `<text x="${cx + 6 * p}" y="${cy + 8 * p + 18}" font-size="13" fill="${INK2}" text-anchor="middle">${esc(it.label)}</text>`
  })
  return { svg: doc(W, H, '', '', body), alt: 'Crab poses and costumes', height: H }
}
