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
// - only the crab moves, one motion per pose; idle poses are still pictures.
// The crab is our own pixel design.
import type { Facts, Helper, HelperStatus, Loop, OtherChat, Phase, Pose, Role, Round, Step, StripModel, Task } from './model'

export const STATE_COLOURS: Record<Phase | 'bad', string> = {
  idle: '#8A8F98', thinking: '#B7A4F5', working: '#D97757', waiting: '#E0A23A',
  done: '#4CB782', error: '#E5484D', bad: '#6E86B8',
}

/** Crab colour per helper role (the main crab is always orange). */
export const ROLE_COLOURS: Record<Role, string> = {
  explorer: '#3FB8AF', reviewer: '#A98BF5', tester: '#5CC98A', developer: '#E8875C',
  designer: '#EF7FB1', planner: '#6FA8F2', general: '#D6A77A',
}

const INK = '#F3F4F6'      // main text
const INK2 = '#C9CDD5'     // second text
const INK3 = '#A6ACB8'     // quiet text (at least 4.5:1 on the brightest glass)
const GLASS = '#14161E'
const NIGHT = '#6A63E8'    // the night-sky corner of the glass

type Out = { svg: string; alt: string; height: number }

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

// One unit is one crab pixel: the body stands on x 1..11, y 2..8. Props reach
// from x -5.6 to 20.6 and y -5.6 to 9.7, so every pose fits one fixed spot.
const REACH = { left: 5.6, right: 20.6, top: 5.6, bottom: 9.8 }

/** C claw, B body, H shine, S shade, L leg, K eye, W eye glint, M mouth. */
type Palette = { C: string; B: string; H: string; S: string; L: string; K: string; W: string; M: string }
const EYES = { K: '#1E1411', W: '#FFF6EC', M: '#5A2416' }
const CRAB: Palette = { C: '#EE8262', B: '#E8704C', H: '#F2AD96', S: '#A24E35', L: '#BE5C3E', ...EYES }
const crabPalette = (c: string): Palette => ({ C: lighten(c, 0.14), B: c, H: lighten(c, 0.42), S: darken(c, 0.3), L: darken(c, 0.18), ...EYES })

const box = (x: number, y: number, w: number, h: number, fill: string): string =>
  `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${fill}"/>`

/** Pixel rows as merged horizontal runs, each cell `p` wide, from (x, y). */
function pixels(rows: string[], pal: Record<string, string>, p: number, x = 0, y = 0): string {
  let out = ''
  rows.forEach((row, r) => {
    let c = 0
    while (c < row.length) {
      const ch = row.charAt(c)
      let e = c + 1
      while (e < row.length && row.charAt(e) === ch) e++
      const fill = pal[ch]
      if (fill) out += box(x + c * p, y + r * p, (e - c) * p, p, fill)
      c = e
    }
  })
  return out
}

// ---- body parts (P is the crab's palette)
const torso = (P: Palette, dy = 0, legs = true): string =>
  box(3, 2 + dy, 6, 1, P.B) + box(2, 3 + dy, 8, 3, P.B) + box(3, 2 + dy, 2, 1, P.H) + box(1, 5 + dy, 1, 1, P.S) + box(10, 5 + dy, 1, 1, P.S) + box(2, 6 + dy, 8, 1, P.S) +
  (legs ? [1, 3, 8, 10].map((x) => box(x, 7 + dy, 1, 1, P.L)).join('') : '')
const eye = (P: Palette, x: number, y: number): string => box(x, y, 1, 2, P.K) + box(x, y, 0.5, 0.5, P.W)
const eyes = (P: Palette, dx = 0, dy = 0): string => eye(P, 4 + dx, 3 + dy) + eye(P, 7 + dx, 3 + dy)
const wideEyes = (P: Palette, dy = 0): string => [3.5, 6.5].map((x) => box(x, 2.5, 2, 2.2, P.W) + box(x + 0.5, 3 + dy, 1, 1.2, P.K)).join('')
const shutEyes = (P: Palette): string => [3.5, 6.5].map((x) => box(x, 5.2, 2, 0.5, P.K)).join('')
const flatMouth = (P: Palette): string => box(5, 5.2, 2, 0.45, P.M)
const smile = (P: Palette): string => box(5, 5, 2, 0.6, P.M)
const oMouth = (P: Palette): string => box(5.5, 5, 1, 0.9, P.M)
const claw = (P: Palette, x: number, y: number): string => box(x, y, 1, 1, P.C) + box(x + 2, y, 1, 1, P.C) + box(x, y + 1, 3, 1, P.C)
const fist = (P: Palette, x: number, y: number): string => box(x, y, 2, 2, P.C)
const leftUp = (P: Palette): string => claw(P, 0, 0) + box(1, 3, 1, 1, P.C) + box(1, 2, 1, 1, P.C)
const rightUp = (P: Palette): string => claw(P, 9, 0) + box(10, 3, 1, 1, P.C) + box(10, 2, 1, 1, P.C)
const armsLow = (P: Palette): string => box(1, 4, 1, 1, P.C) + box(10, 4, 1, 1, P.C)
const armsFlat = (P: Palette): string => box(-0.6, 7, 2.4, 1, P.C) + box(10.2, 7, 2.4, 1, P.C)
/** Two pictures shown in turn. The first is the still one. */
const flip = (a: string, b: string): string => `<g class="f1">${a}</g><g class="f2" opacity="0">${b}</g>`

// ---- props
const zzz = (x: number, y: number): string => [[0, 0, 0.33], [1.6, -1.7, 0.415], [3.6, -3.6, 0.52]]
  .map(([a = 0, b = 0, s = 0]) => pixels(['ZZZZ', '..Z.', '.Z..', 'ZZZZ'], { Z: '#C9D3F5' }, s, x + a, y + b)).join('')
const LINES_Y = [5.4, 6.2, 7, 7.8]
const book = (): string => box(1.5, 5, 9, 4, '#3F6FD0') + box(2, 4.6, 3.8, 3.9, '#FFFDF4') + box(6.2, 4.6, 3.8, 3.9, '#FFFDF4') + box(5.8, 4.9, 0.4, 4, '#27488F') +
  LINES_Y.map((y, i) => box(2.5, y, i === 3 ? 1.6 : 2.7, 0.32, '#8D97AE')).join('') +
  `<g class="page">${LINES_Y.map((y, i) => box(6.7, y, i === 2 ? 1.6 : 2.7, 0.32, '#8D97AE')).join('')}</g>`
const hammerAt = (P: Palette, turn: number): string => `<g transform="rotate(${turn} 12 4)">` +
  box(11.6, -2.6, 0.9, 6.8, '#C58B4C') + box(9.9, -4.2, 4.3, 2.1, '#AEB9CB') + box(9.9, -2.5, 4.3, 0.4, '#7F8BA0') + box(14.2, -3.8, 0.6, 1.3, '#7F8BA0') + fist(P, 11.1, 2.6) + '</g>'
const nail = (d: number): string => box(14.6, 7, 5.4, 1.9, '#A87443') + box(14.6, 7, 5.4, 0.5, '#C58B4C') + box(16.8, 5.2 + d, 0.6, 1.9 - d, '#D5DCE8') + box(16.3, 4.9 + d, 1.6, 0.45, '#EEF2F8')
/** The screen faces the person: a prompt mark, and lines that fill as it types. */
const screen = (typed: number): string => box(12.4, -2.6, 8.2, 8, '#97A3BD') + box(13, -2, 7, 6.6, '#1B2436') + box(15.6, 5.4, 1.8, 1.7, '#7F8BA0') + box(14, 7.1, 5, 0.8, '#97A3BD') +
  pixels(['G..', '.G.', 'G..'], { G: '#8FE3B4' }, 0.55, 13.6, -1.3) + box(15.6, -0.8, typed, 0.6, '#8FE3B4') + box(13.6, 1.2, 4.6, 0.6, '#C9D3F5') + box(13.6, 2.6, 3.2, 0.6, '#C9D3F5')
const keys = (): string => box(7.6, 8.1, 6.2, 0.9, '#C9D3F5') + box(8, 8.35, 5.4, 0.35, '#7F8BA0')
/** A list held up for the person to look at. */
const planBoard = (): string => box(0.6, -5.4, 10.8, 7.2, '#A87443') + box(1.2, -4.7, 9.6, 6, '#FFFDF4') + box(4.4, -5.6, 3.2, 1.3, '#AEB9CB') +
  [-3.6, -1.8, 0].map((y, i) => box(1.8, y, 1.1, 1.1, '#3F6FD0') + box(2.1, y + 0.3, 0.5, 0.5, '#FFFDF4') + box(3.6, y + 0.3, i === 1 ? 4.6 : 6.2, 0.5, '#6E7A94')).join('')
/** The yellow "!": only where the person has to act. */
const bang = (): string => '<rect x="-5.6" y="-4.4" width="3.6" height="4.8" rx=".9" fill="#F4B740"/>' + box(-3.3, 0.2, 1, 1, '#F4B740') + box(-4.25, -3.6, 0.9, 2, '#3A2503') + box(-4.25, -1, 0.9, 0.8, '#3A2503')
const cloud = (): string => '<g shape-rendering="auto" fill="#F4F6FF"><circle cx="13.9" cy="-1.9" r="2.1"/><circle cx="16.4" cy="-3.1" r="2.5"/><circle cx="18.5" cy="-1.8" r="2"/><circle cx="16.3" cy="-1" r="2.2"/><circle cx="12.7" cy="1.3" r=".8"/><circle cx="11.3" cy="2.5" r=".5"/></g>'
const alarmClock = (x: number, y: number): string => box(x + 0.3, y - 0.9, 1.5, 1, '#D7A335') + box(x + 3.2, y - 0.9, 1.5, 1, '#D7A335') +
  `<g shape-rendering="auto"><circle cx="${n2(x + 2.5)}" cy="${n2(y + 2.7)}" r="2.75" fill="#F2BE4A"/><circle cx="${n2(x + 2.5)}" cy="${n2(y + 2.7)}" r="2.05" fill="#FFFDF4"/></g>` +
  box(x + 2.3, y + 1.3, 0.42, 1.6, '#2B3246') + box(x + 2.3, y + 2.5, 1.4, 0.42, '#2B3246') + box(x + 0.6, y + 5, 0.7, 0.7, '#D7A335') + box(x + 3.7, y + 5, 0.7, 0.7, '#D7A335')
const CONFETTI: [number, number, string][] = [
  [-1, -3, '#F6CB4C'], [2, -5, '#5CC98A'], [6, -5.6, '#6FA8F2'], [10, -5, '#EF7FB1'], [13, -3, '#B7A4F5'],
  [-2, 1, '#6FA8F2'], [14, 1, '#F6CB4C'], [4, -3.4, '#EF7FB1'], [8.4, -3.4, '#F6CB4C'],
]
const star = (x: number, y: number): string => pixels(['..Y..', '..Y..', 'YYYYY', '.YYY.', '.Y.Y.'], { Y: '#F6CB4C' }, 0.42, x, y)
const wavingArm = (P: Palette, turn: number): string => `<g transform="rotate(${turn} 10.5 4)">${box(10.2, -1, 1, 5, P.C)}${claw(P, 9.2, -3.4)}${box(9.2, -1.6, 3, 0.7, P.C)}</g>`

/** One loop, `t` seconds into it: "name 3s ease-in-out -1.2s infinite". */
const loopCss = (name: string, period: number, ease: string, t: number, plus = 0): string => `animation:${name} ${period}s ${ease} ${phaseAt(t, period, plus)} infinite`
const flipCss = (period: number) => (t: number): string =>
  `.f1{${loopCss('fa', period, 'steps(1)', t)}}.f2{${loopCss('fb', period, 'steps(1)', t)}}@keyframes fa{0%{opacity:1}50%,100%{opacity:0}}@keyframes fb{0%{opacity:0}50%,100%{opacity:1}}`
const FADE = '@keyframes fade{0%,100%{opacity:.35}50%{opacity:1}}'

type PoseArt = {
  /** What the pose means, in one to three words. */
  says: string
  draw: (P: Palette) => string
  /** The pose's one motion, `t` seconds in; none means it always holds still. */
  move?: (t: number) => string
}

/** Every pose, once. The strip, the helper cards and the chat row all draw from here. */
export const POSES: Record<Pose, PoseArt> = {
  think: {
    says: 'thinking',
    draw: (P) => box(0.6, 5, 1.4, 1, P.C) + box(-0.4, 5.6, 1.6, 1.4, P.C) + torso(P) + eyes(P, 0.6, -0.7) + box(5.4, 4.8, 1.6, 0.45, P.M) + box(9.6, 5, 1.6, 1, P.C) + box(6.6, 5.6, 3.2, 1.2, P.C) + box(6.6, 5, 0.7, 0.8, P.C) +
      cloud() + `<g class="d0">${pixels(['.YYY.', 'YYYYY', 'YYYYY', '.YYY.'], { Y: '#F0A500' }, 0.6, 14.8, -4.3)}</g>` + box(15.7, -1.9, 1.2, 0.9, '#7F8BA0'),
    move: (t) => `.d0{${loopCss('glow', 2, 'ease-in-out', t)}}@keyframes glow{0%,100%{opacity:.6}50%{opacity:1}}`,
  },
  read: {
    says: 'reading',
    draw: (P) => armsLow(P) + torso(P) + box(3.9, 3.6, 1.2, 1, P.K) + box(6.9, 3.6, 1.2, 1, P.K) + box(3.7, 3.1, 1.6, 0.4, P.S) + box(6.7, 3.1, 1.6, 0.4, P.S) + book() + fist(P, 0.3, 5.6) + fist(P, 9.7, 5.6),
    move: (t) => `.page{${loopCss('fade', 3, 'ease-in-out', t)}}${FADE}`,
  },
  hammer: {
    says: 'changing files',
    draw: (P) => box(10, 3.4, 1.6, 1, P.C) + leftUp(P) + torso(P) + eyes(P, 0.6, 0.3) + flatMouth(P) +
      flip(hammerAt(P, -14) + nail(0), hammerAt(P, 62) + nail(0.8) + box(15.2, 3.4, 0.5, 1, '#FFE08A') + box(18.6, 3.6, 0.5, 1, '#FFE08A') + box(19.3, 5, 1, 0.5, '#FFE08A')),
    move: flipCss(0.8),
  },
  type: {
    says: 'running a command',
    draw: (P) => box(0.6, 5, 1.4, 1, P.C) + torso(P) + eyes(P, 1, 0) + flatMouth(P) + keys() +
      flip(screen(1.4) + fist(P, 8, 5.7) + fist(P, 11, 6.6), screen(3.6) + fist(P, 8, 6.6) + fist(P, 11, 5.7)),
    move: flipCss(0.6),
  },
  search: {
    says: 'searching',
    draw: (P) => leftUp(P) + torso(P) + eye(P, 3.6, 3) + flatMouth(P) +
      '<g class="scan"><g shape-rendering="auto"><circle cx="8" cy="3.7" r="3.3" fill="#A9DDF8" stroke="#D7A335" stroke-width=".9"/></g>' +
      box(6.7, 2.3, 2.7, 2.9, '#FFFFFF') + box(7.5, 2.8, 1.5, 1.9, P.K) + box(7.6, 2.9, 0.6, 0.6, '#FFFFFF') +
      `<path d="M10.4 6.2l3 3" stroke="#A87443" stroke-width="1.5"/>${fist(P, 11, 6.3)}</g>`,
    move: (t) => `.scan{${loopCss('scan', 3, 'ease-in-out', t)}}@keyframes scan{0%,100%{transform:translateX(-.6px)}50%{transform:translateX(.6px)}}`,
  },
  cheer: {
    says: 'done',
    draw: (P) => CONFETTI.map(([x, y, c]) => box(x, y, 0.8, 0.8, c)).join('') + '<g class="jump">' +
      claw(P, -1.2, -3.4) + box(0, -1.4, 1, 3.2, P.C) + box(0.6, 1.6, 1, 1.8, P.C) + claw(P, 10.2, -3.4) + box(11, -1.4, 1, 3.2, P.C) + box(10.4, 1.6, 1, 1.8, P.C) + torso(P) +
      [3.2, 6.8].map((x) => box(x, 3.9, 0.6, 0.9, P.K) + box(x + 0.4, 3.2, 1.2, 0.75, P.K) + box(x + 1.4, 3.9, 0.6, 0.9, P.K)).join('') + box(4.6, 5, 2.8, 0.5, P.M) + box(5, 5.45, 2, 0.75, '#EF8E8E') + '</g>',
    // two jumps, then still: the panel redraws a finished turn soon after
    move: (t) => `.jump{animation:jump .8s cubic-bezier(.3,.7,.4,1) -${n2(t)}s 2 both}@keyframes jump{0%,100%{transform:translateY(0)}45%{transform:translateY(-1.6px)}}`,
  },
  slump: {
    says: 'something failed',
    draw: (P) => box(0, 6, 1, 1, P.C) + box(-1.6, 7, 3, 1, P.C) + box(11, 6, 1, 1, P.C) + box(10.6, 7, 3, 1, P.C) + torso(P, 1, false) +
      box(3.8, 5.1, 1.3, 0.9, P.K) + box(6.9, 5.1, 1.3, 0.9, P.K) + box(3.4, 4.3, 1.6, 0.45, P.S) + box(7, 4.3, 1.6, 0.45, P.S) +
      box(5, 6.4, 2, 0.4, P.M) + box(4.6, 6.75, 0.5, 0.5, P.M) + box(6.9, 6.75, 0.5, 0.5, P.M) + `<g class="tear">${box(3.9, 6.2, 0.7, 1.1, '#8FD0FF')}</g>` +
      pixels(['..GGGG....', '.GGGGGGGG.', 'GGGGGGGGGG', 'GGGGGGGGGG'], { G: '#7D88A6' }, 0.66, 2.6, -1.8) + box(4.3, 1.2, 0.4, 0.9, '#8FD0FF') + box(6.2, 1.5, 0.4, 0.9, '#8FD0FF') + box(8, 1.2, 0.4, 0.9, '#8FD0FF'),
    move: (t) => `.tear{${loopCss('tear', 2.4, 'ease-in', t)}}@keyframes tear{0%{opacity:0}20%{opacity:1}100%{opacity:0;transform:translateY(1.6px)}}`,
  },
  wave: {
    says: 'needs you',
    draw: (P) => claw(P, -1.2, 2.2) + box(0.6, 4, 1.4, 1, P.C) + torso(P) + wideEyes(P) + box(4.75, 4.9, 2.5, 1.2, P.M) + box(5.25, 5.6, 1.5, 0.5, '#EF8E8E') +
      flip(wavingArm(P, -16), wavingArm(P, 24)) + bang(),
    move: flipCss(0.8),
  },
  plan: {
    says: 'plan ready',
    draw: (P) => bang() + planBoard() + torso(P) + wideEyes(P) + box(5, 5.1, 2, 0.7, P.M) + box(0, 1.6, 1, 3.4, P.C) + box(0.4, 4, 1.8, 1, P.C) + box(11, 1.6, 1, 3.4, P.C) + box(9.8, 4, 1.8, 1, P.C) + fist(P, -0.6, 0) + fist(P, 10.6, 0),
  },
  clock: {
    says: 'waiting for the next check',
    draw: (P) => armsFlat(P) + torso(P, 1, false) + shutEyes(P) + zzz(8.6, 1.6) + alarmClock(14, 2.4),
  },
  dizzy: {
    says: 'going in circles',
    draw: (P) => box(0, 4.4, 2, 1, P.C) + claw(P, -1.6, 3.4) + box(10, 4.4, 2, 1, P.C) + claw(P, 10.6, 3.4) + `<g class="wob">${torso(P)}` +
      [3.4, 6.6].map((x) => pixels(['K...K', '.K.K.', '..K..', '.K.K.', 'K...K'], { K: P.K }, 0.4, x, 2.7)).join('') + `${oMouth(P)}</g>` + star(-0.6, -1.6) + star(4.9, -3.2) + star(10.4, -1.6),
    move: (t) => `.wob{transform-origin:6px 8px;${loopCss('wob', 1.6, 'ease-in-out', t)}}@keyframes wob{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}`,
  },
  ready: { says: 'your turn', draw: (P) => leftUp(P) + rightUp(P) + torso(P) + eyes(P) + smile(P) },
  asleep: {
    says: 'resting',
    draw: (P) => armsFlat(P) + torso(P, 1, false) + shutEyes(P) + zzz(10.4, 1.6) + pixels(['...NNNN...', '..NNNNNN..', '.NNNNNNNNW', '.WWWWWWWWW'], { N: '#4C62B8', W: '#EEF2FF' }, 0.62, 2.6, 0.9),
  },
  stopped: {
    says: 'stopped by you',
    draw: (P) => leftUp(P) + torso(P) + eyes(P) + flatMouth(P) + box(11, 2, 0.6, 5, '#C8B9A6') + fist(P, 10.2, 4) +
      '<path d="M9.2-3.8h4.2l2 2v3.4l-2 2H9.2l-2-2v-3.4z" fill="#8E97A8" stroke="#EEF0F3" stroke-width=".5" shape-rendering="auto"/>' + box(9.7, -1.7, 1.1, 3, '#FFFFFF') + box(11.8, -1.7, 1.1, 3, '#FFFFFF'),
  },
}

const has = (k: unknown): k is Pose => typeof k === 'string' && Object.prototype.hasOwnProperty.call(POSES, k)

/** What the crab's body says for this strip. Pure; the first rule that fits wins. */
export function poseOf(m: StripModel): Pose {
  // a finished round is not a finished job, so a loop never cheers between rounds
  const loopWaits = !!m.loop && (m.phase === 'done' || (m.phase === 'idle' && m.loop.nextAt != null))
  if (m.phase === 'waiting') return m.planReady ? 'plan' : 'wave'
  if (m.phase === 'error') return 'slump'
  if ((m.repeats ?? 0) >= 3 || (m.loop?.failedInRow ?? 0) >= 3) return 'dizzy'
  if (m.reaction && !(loopWaits && m.reaction === 'cheer')) return m.reaction
  if (m.phase === 'thinking' || m.phase === 'working') return m.doing ?? 'think'
  if (m.stopped && m.phase === 'idle') return 'stopped'
  if (loopWaits) return 'clock'
  if (m.phase === 'done') return 'cheer'
  return m.dozing ? 'asleep' : 'ready'
}

/** The crab with (0,0) of its grid at (x, y), `u` px per crab pixel. */
const crab = (pose: Pose, P: Palette, x: number, y: number, u: number): string =>
  `<g transform="translate(${n2(x)},${n2(y)}) scale(${n2(u)})" shape-rendering="crispEdges">${POSES[pose].draw(P)}</g>`

/** Negative delay that puts a loop of `period` s at `t` s into its cycle. */
const phaseAt = (t: number, period: number, plus = 0): string => `-${n2(((t % period) + period) % period + plus)}s`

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

/** `isFixed`: the picture names a size of its own (twice its width, so it still fills the row). */
function doc(W: number, H: number, defs: string, css: string, body: string, isFixed = false): string {
  return `<svg xmlns="http://www.w3.org/2000/svg"${isFixed ? ` width="${2 * W}" height="${2 * H}"` : ''} viewBox="0 0 ${W} ${H}">` +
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
function glass(x: number, y: number, w: number, h: number, col: string, glowOpacity: number, id = ''): string {
  const r = 12
  const box = `x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" rx="${r}"`
  return `<g${id ? ` id="${id}"` : ''} opacity="${n2(glowOpacity)}"><rect ${box} fill="none" stroke="${col}" stroke-width="3" filter="url(#blur)"/></g>` +
    `<rect ${box} fill="${GLASS}" fill-opacity=".72"/>` +
    `<rect ${box} fill="url(#tint)"/>` +
    `<rect ${box} fill="url(#night)"/>` +
    `<rect ${box} fill="url(#sheen)"/>` +
    `<rect x="${n2(x + 0.5)}" y="${n2(y + 0.5)}" width="${n2(w - 1)}" height="${n2(h - 1)}" rx="${r - 0.5}" fill="none" stroke="${col}" stroke-opacity=".6"/>` +
    `<rect x="${n2(x + r)}" y="${n2(y + 1)}" width="${n2(w - 2 * r)}" height="1" fill="url(#rim)"/>`
}

const chipWidth = (label: string, iconW: number, size = 13.5): number => 20 + (iconW ? iconW + 6 : 0) + textWidth(label, size)
/** A pill-shaped chip with its right edge at `right`. */
function chip(right: number, cy: number, label: string, size: number, icon: string, iconW: number): string {
  const w = chipWidth(label, iconW, size)
  const x = right - w
  return `<rect x="${n2(x)}" y="${n2(cy - 12)}" width="${n2(w)}" height="24" rx="12" fill="#ffffff" fill-opacity=".06" stroke="#ffffff" stroke-opacity=".16"/>` +
    (iconW ? `<g transform="translate(${n2(x + 10)},${n2(cy - 6)})">${icon}</g>` : '') +
    `<text x="${n2(x + 10 + (iconW ? iconW + 6 : 0))}" y="${n2(cy + size * 0.35)}" font-size="${size}" fill="${INK2}">${esc(label)}</text>`
}

// ---------------------------------------------------------------- timer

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
 *
 * `down` counts to 0:00 and stops there: the same columns played in reverse,
 * each for just enough turns to end on its 0.
 */
function timer(x: number, y: number, size: number, elapsed: number, fill: string, down = false): { svg: string; css: string; width: number } {
  const dw = 0.539 * size
  const cw = 0.217 * size
  const L = Math.round(size * 1.25 * 100) / 100
  const S = Math.floor(elapsed)
  // +0.05 s keeps each step boundary off a float edge (12 s must read 12, not 11)
  const at = Math.floor(elapsed * 10) / 10 + (down ? 0.043 : 0.05)
  const run = (period: number): string => {
    if (!down) return `-${n2(at)}s infinite`
    const turns = Math.ceil(at / period)
    return `-${n2(turns * period - at)}s ${turns} reverse both`
  }
  const col = (cx: number, glyphs: string[], cur: number, cls: string, clip = 'tclip', colon = false): string =>
    `<g transform="translate(${n2(cx)},0)" clip-path="url(#${clip})"><g class="${cls}" transform="translate(0,${n2(-cur * L)})">` +
    glyphs.map((g, i) => `<text x="${n2(dw / 2)}" y="${n2(i * L)}" text-anchor="middle">${g}</text>` +
      (colon ? `<text x="${n2(dw + cw / 2)}" y="${n2(i * L)}" text-anchor="middle">:</text>` : '')).join('') +
    '</g></g>'
  // played in reverse, a column can start a turn just past its last digit: that digit is there twice
  const ten = (down ? '01234567899' : '0123456789').split('')
  const six = (down ? '0123455' : '012345').split('')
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
    `.tso{animation:ta 10s steps(10) ${run(10)}}.tst{animation:tb 60s steps(6) ${run(60)}}` +
    `.tmo{animation:ta 600s steps(10) ${run(600)}}.tmt{animation:tb 3600s steps(6) ${run(3600)}}` +
    // the hours column is spared by the reduced-motion rule as a .tmt (see RM); this rule wins by weight
    `.tmt.thr{animation:ta 36000s steps(10) ${run(36000)}}` +
    `.tsh{animation:tsh 36000s step-end ${run(36000)}}`
  return { svg, css, width }
}

// ---------------------------------------------------------------- strip

const PHASES: Phase[] = ['idle', 'thinking', 'working', 'waiting', 'done', 'error']
/** What Claude does now, when nobody gave better words. */
const STEP_WORDS: Record<Step, string> = { think: 'Thinking it through', read: 'Reading', edit: 'Changing files', run: 'Running a command', reply: 'Writing the answer' }
const SEP = ' · '
const WARM = '#F2B061'     // a step failed, or bad news that needs no action yet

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

/** One segment per task: solid when done, outlined and half lit now, faint later. */
function taskBar(tasks: Task[], phase: Phase, x: number, y: number, w: number, h: number, col: string): string {
  const n = tasks.length
  const gap = w / n >= 8 ? 3 : w / n >= 4 ? 1 : 0
  const sw = (w - gap * (n - 1)) / n
  return `<g class="tasks">${tasks.map((t, i) => {
    const at = `x="${n2(x + i * (sw + gap))}" y="${n2(y)}" width="${n2(sw)}" height="${n2(h)}" rx="${n2(Math.min(h / 2, sw / 2))}"`
    if (t.status === 'completed') return `<rect ${at} fill="${lighten(col, 0.1)}"/>`
    if (t.status === 'in_progress' && phase !== 'done') return `<rect ${at} fill="${lighten(col, 0.55)}" fill-opacity=".45" stroke="${lighten(col, 0.6)}"/>`
    return `<rect ${at} fill="#ffffff" fill-opacity=".16"/>`
  }).join('')}</g>`
}

type Counted = [string, boolean] // words, and whether it is bad news

/** "Read 4 files", "changed 2", "ran 3 commands", "1 step failed": zeros left out, first word capital. */
function factWords(f: Facts): Counted[] {
  const out: Counted[] = []
  if (f.read) out.push([`read ${plural(f.read, 'file', 'files')}`, false])
  if (f.changed) out.push([f.read ? `changed ${f.changed}` : `changed ${plural(f.changed, 'file', 'files')}`, false])
  if (f.ran) out.push([`ran ${plural(f.ran, 'command', 'commands')}`, false])
  if (f.failed) out.push([`${plural(f.failed, 'step', 'steps')} failed`, true])
  const first = out[0]
  if (first) first[0] = first[0].charAt(0).toUpperCase() + first[0].slice(1)
  return out
}

/** The facts that fit in `max` px. Commands go first, then files read: changes and failures stay longest. */
function factsThatFit(f: Facts, size: number, max: number): Counted[] {
  for (const g of [f, { ...f, ran: 0 }, { ...f, ran: 0, read: 0 }, { ...f, ran: 0, read: 0, changed: 0 }]) {
    const w = factWords(g)
    if (w.length && partsWidth(factParts(w), size) <= max) return w
  }
  return []
}

// ---- a line of words, made of parts

type Part = { t: string; fill: string; b?: 'b' | 's6'; mark?: 'x' | 'snag' | '→' }
const markW = (p: Part, size: number): number => (p.mark === 'x' ? size * 0.62 + 5 : p.mark === 'snag' ? size * 0.95 + 6 : 0)
const partW = (p: Part, size: number): number => markW(p, size) + textWidth(p.t, size, !!p.b)
const partsWidth = (parts: Part[], size: number): number => parts.reduce((a, p) => a + partW(p, size), 0)
const joined = (parts: Part[], sep = SEP): Part[] => parts.flatMap((p, i) => (i ? [{ t: sep, fill: INK3 }, p] : [p]))
const factParts = (f: Counted[]): Part[] => joined(f.map(([t, bad]) => (bad ? { t, fill: WARM, b: 's6', mark: 'x' } : { t, fill: INK2 })))

/** A small x, for a failure: the shape that goes with the warm colour. */
function crossMark(cx: number, cy: number, r: number, fill = WARM): string {
  return `<path class="fail" d="M${n2(cx - r)} ${n2(cy - r)}l${n2(2 * r)} ${n2(2 * r)}m0 ${n2(-2 * r)}l${n2(-2 * r)} ${n2(2 * r)}" stroke="${fill}" stroke-width="2.2" stroke-linecap="round" fill="none"/>`
}

/** Draws the parts from `x`, cut with an ellipsis at `max` px. */
function runs(parts: Part[], x: number, y: number, size: number, max: number): { svg: string; w: number } {
  let svg = ''
  let open = false
  let at = 0
  for (const p of parts) {
    const mw = markW(p, size)
    const t = fit(p.t, size, !!p.b, max - at - mw)
    if (!t) break
    if (mw) {
      if (open) svg += '</text>'
      open = false
      const my = y - size * 0.34
      svg += p.mark === 'x' ? crossMark(x + at + size * 0.31, my, size * 0.25) : snagMark(x + at, my - size * 0.38, size * 0.095)
      at += mw
    }
    if (!open) svg += `<text x="${n2(x + at)}" y="${n2(y)}" font-size="${size}">`
    open = true
    svg += `<tspan${p.b ? ` class="${p.b}"` : ''} fill="${p.fill}">${esc(t)}</tspan>`
    at += textWidth(t, size, !!p.b)
    if (t !== p.t) break
  }
  return { svg: svg + (open ? '</text>' : ''), w: at }
}

// ---- loops

const ROUNDS: Round[] = ['quiet', 'checked', 'changed', 'failed']
const ROUND_STEP = 14

type LoopView = { fixed: boolean; round: number; nextAt: number | null; rounds: Round[]; failedInRow: number }

function cleanLoop(l: unknown): LoopView | null {
  if (!l || typeof l !== 'object') return null
  const o = l as Partial<Loop>
  const fixed = o.kind === 'fixed'
  return {
    fixed,
    round: Math.max(1, Math.round(num(o.round, 1))),
    nextAt: typeof o.nextAt === 'number' && Number.isFinite(o.nextAt) ? o.nextAt : null,
    // a fixed-time loop does not say whether anything was new, so it never reads "quiet"
    rounds: (Array.isArray(o.rounds) ? o.rounds : []).filter((r) => ROUNDS.includes(r)).slice(-24).map((r) => (fixed && r === 'quiet' ? 'checked' : r)),
    failedInRow: Math.max(0, Math.round(num(o.failedInRow))),
  }
}

/** "8 rounds: 6 quiet, 2 changed". */
function roundWords(l: LoopView): [string, string] {
  const n = l.rounds.length
  const head = `${l.round > 24 && n === 24 ? 'last ' : ''}${plural(n, 'round', 'rounds')}`
  const counts = ROUNDS.map((k) => [l.rounds.filter((r) => r === k).length, k] as const).filter(([c]) => c > 0)
  return [head, counts.map(([c, k]) => `${c} ${k}`).join(', ')]
}

/** One mark per round, told apart by shape: small dot quiet, ring checked, big dot changed, cross failed. */
function roundMark(r: Round, cx: number, cy: number): string {
  if (r === 'failed') return crossMark(cx, cy, 3.4)
  if (r === 'changed') return `<circle class="r-changed" cx="${n2(cx)}" cy="${n2(cy)}" r="5" fill="#8FE3B4"/>`
  if (r === 'checked') return `<circle class="r-checked" cx="${n2(cx)}" cy="${n2(cy)}" r="3.6" fill="none" stroke="${INK2}" stroke-width="1.6"/>`
  return `<circle class="r-quiet" cx="${n2(cx)}" cy="${n2(cy)}" r="2.2" fill="${INK3}"/>`
}

/** The row of round marks and its summary, newest at the right, as many as fit. */
function loopRow(l: LoopView, x: number, y: number, size: number, max: number): string {
  const [head, counts] = roundWords(l)
  const bad: Part[] = l.failedInRow >= 3 ? [{ t: `${l.failedInRow} rounds failed in a row`, fill: WARM, b: 's6' }] : []
  const badShort: Part[] = bad.map((p) => ({ ...p, t: `${l.failedInRow} failed in a row` }))
  const options: Part[][] = [
    ...(bad.length ? [bad, badShort] : [[{ t: `${head}: `, fill: INK, b: 's6' } as Part, { t: counts, fill: INK2 }], [{ t: counts, fill: INK2 }]]),
    [{ t: head, fill: INK2 }],
  ]
  // the words come first; the marks take what is left, at least five of them
  const least = Math.min(5, l.rounds.length) * ROUND_STEP + 8
  const words = options.find((o) => partsWidth(o, size) + least <= max) ?? []
  const n = Math.min(l.rounds.length, Math.max(0, Math.floor((max - partsWidth(words, size) - 8) / ROUND_STEP)))
  const shown = l.rounds.slice(l.rounds.length - n)
  const marks = shown.map((r, i) => roundMark(r, x + 5 + i * ROUND_STEP, y - size * 0.34)).join('')
  return `<g class="rounds">${marks}</g>` + runs(words, x + n * ROUND_STEP + 8, y, size, max - n * ROUND_STEP - 8).svg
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
  return `<g class="wx-${w}" shape-rendering="crispEdges">${pixels(WEATHER[w], WEATHER_PAL, 1)}</g>`
}

/**
 * A step that failed while Claude carries on: a small amber bent arrow
 * ("went round it"), pixel style, 10 x 8 cells. Calm, not the red X.
 */
const SNAG_ROWS = ['AA........', 'AA........', 'AA....A...', 'AA....AA..', 'AAAAAAAAA.', 'AAAAAAAAAA', '......AA..', '......A...']
const SNAG_COLOUR = '#E8A945'
function snagMark(x: number, y: number, p: number): string {
  return `<g class="snag" transform="translate(${n2(x)},${n2(y)})" shape-rendering="crispEdges">${pixels(SNAG_ROWS, { A: SNAG_COLOUR }, p)}</g>`
}

/** The session id as the strip carries it: letters, digits and dashes, at most 40 (live-server.js uses the same rule). */
function sidOf(session: unknown): string {
  return typeof session === 'string' ? session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) : ''
}

/** A drawn part's box in strip pixels (for the overlap tests; the mod does not need it). */
export type Box = { kind: 'text' | 'chip' | 'crab' | 'bar' | 'chats'; x0: number; y0: number; x1: number; y1: number }

/** Sizes by strip width. `u` is one crab pixel; the crab's body is 10 of them wide. */
type Sizes = { u: number; uIdle: number; busyH: number; idleH: number; fs: [number, number, number]; pad: number }
const sizesFor = (W: number): Sizes =>
  W >= 560 ? { u: 6, uIdle: 4.6, busyH: 108, idleH: 76, fs: [19, 16, 14.5], pad: 13 }
    : W >= 400 ? { u: 4.4, uIdle: 4.2, busyH: 98, idleH: 70, fs: [16.5, 14.5, 13.5], pad: 9 }
      : { u: 3.4, uIdle: 3.4, busyH: 94, idleH: 66, fs: [15.5, 14, 13], pad: 7 }

/** The other open chats, as small still crabs at the right end, drawn around y = 0. Waving ones come first and get an amber frame. */
function chatRow(list: OtherChat[], more: number, right: number, room: number, tall: boolean): { svg: string; w: number; h: number } {
  const chats = [...list].sort((a, b) => Number(needsYou(b.pose)) - Number(needsYou(a.pose)))
  const total = chats.length + more
  const u = tall ? 2.2 : 1.5
  const restW = tall ? 30 : 24
  const cellOf = (titled: boolean): number => (titled ? 88 : Math.ceil(26.2 * u) + 4)
  const fits = (n: number, titled: boolean): boolean => n * cellOf(titled) + (total > n ? restW : 0) <= room
  let n = Math.min(6, chats.length)
  const titled = tall && fits(n, true)
  while (n > 0 && !fits(n, titled)) n--
  if (!n) return { svg: '', w: 0, h: 0 }
  const cell = cellOf(titled)
  const rest = total - n
  const w = n * cell + (rest ? restW : 0)
  const art = 15.4 * u
  const h = art + (titled ? 20 : 0) + 6
  const top = -h / 2
  const x0 = right - w
  let svg = ''
  chats.slice(0, n).forEach((c, i) => {
    const x = x0 + i * cell
    if (needsYou(c.pose)) svg += `<rect class="calls" x="${n2(x + 1)}" y="${n2(top)}" width="${n2(cell - 2)}" height="${n2(h)}" rx="8" fill="${NEEDS_YOU}" fill-opacity=".18" stroke="${NEEDS_YOU}" stroke-width="1.5"/>`
    svg += crab(c.pose, CRAB, x + cell / 2 - 7.5 * u, top + 3 + REACH.top * u, u)
    if (titled) {
      svg += `<text x="${n2(x + cell / 2)}" y="${n2(top + art + 17)}" font-size="13" text-anchor="middle" fill="${needsYou(c.pose) ? INK : INK2}">${esc(fit(c.title, 13, false, cell - 8))}</text>`
    }
  })
  if (rest) svg += `<text x="${n2(right)}" y="5" font-size="14" text-anchor="end" class="s6" fill="${INK2}">+${rest}</text>`
  return { svg, w, h }
}
const needsYou = (p: Pose): boolean => p === 'wave' || p === 'plan'

function cleanChats(o: unknown): { chats: OtherChat[]; more: number } {
  const v = (o ?? {}) as Partial<NonNullable<StripModel['others']>>
  const chats = (Array.isArray(v.chats) ? v.chats : []).filter((c) => c && has(c.pose)).map((c) => ({ session: '', title: clean(c.title, 60) || 'Chat', pose: c.pose }))
  return { chats, more: Math.max(0, Math.round(num(v.more))) }
}

/** The strip while Claude waits for the person, in a panel at least this wide: two lines, this high. */
const LOW_FROM = 660
const LOW_H = 68

/** One line under the first: how to draw it, and at what size. */
type Row = { size: number; draw: (x: number, y: number, max: number) => string }

export function stripSvg(m: StripModel, o: { width: number; boxes?: Box[] }): Out {
  const boxes: Box[] = Array.isArray(o?.boxes) ? o.boxes : []
  const W = clampW(o?.width)
  const mm = (m ?? {}) as Partial<StripModel>
  const phase: Phase = PHASES.includes(mm.phase as Phase) ? (mm.phase as Phase) : 'idle'
  const idle = phase === 'idle'
  const busy = phase === 'thinking' || phase === 'working'
  const picked = poseOf({ ...mm, phase } as StripModel)
  const pose: Pose = has(picked) ? picked : 'ready'
  const stopped = idle && mm.stopped === true
  const now = num(mm.now)
  const start = typeof mm.turnStartedAt === 'number' && Number.isFinite(mm.turnStartedAt) ? mm.turnStartedAt : null
  const elapsed = start != null ? Math.max(0, (now - start) / 1000) : 0
  const lastTook = typeof mm.lastTurnMs === 'number' && Number.isFinite(mm.lastTurnMs) ? Math.max(0, mm.lastTurnMs) : null
  const tasks = cleanTasks(mm.tasks)
  const running = Math.max(0, Math.round(num(mm.helpers?.running)))
  const helpersTotal = Math.max(running, Math.round(num(mm.helpers?.total)))
  const loop = cleanLoop(mm.loop)
  const loopWaits = !!loop && !stopped && (phase === 'done' || (idle && loop.nextAt != null))
  const col = STATE_COLOURS[loopWaits ? 'idle' : phase]
  const sid = sidOf(mm.session)

  // ---- facts
  const fileList = Array.isArray(mm.changedFiles)
    ? Array.from(new Set(mm.changedFiles.map((f) => clean(f, 200).split('/').pop() ?? '').filter(Boolean)))
    : null
  const count = (v: unknown): number => Math.max(0, Math.round(num(v)))
  const files = Math.max(count(mm.filesChanged), fileList ? fileList.length : 0)
  const facts: Facts = { read: count(mm.facts?.read), changed: Math.max(count(mm.facts?.changed), files), ran: count(mm.facts?.ran), failed: count(mm.facts?.failed) }
  const factAlt = factWords(facts).map(([t]) => t).join(', ')
  const pct = typeof mm.contextPct === 'number' && Number.isFinite(mm.contextPct) ? Math.round(clamp(mm.contextPct, 0, 100)) : null
  const nearlyFull = pct != null && pct >= 85 && (phase === 'done' || (idle && !stopped)) ? 'chat nearly full' : ''

  // ---- what is going on, in words
  const nowText = busy ? clean(mm.nowText, 200) || (phase === 'thinking' ? 'Reading your message' : STEP_WORDS[mm.step as Step] ?? 'Working on it') : ''
  const eta = busy && mm.eta ? { long: clean(mm.eta.long, 60), short: clean(mm.eta.short, 40) } : null
  const stepError = busy ? clean(mm.errorText, 200) : ''
  const quiet = busy ? count(mm.quietMin) : 0
  const repeats = busy ? count(mm.repeats) : 0
  const alarm = repeats >= 3 ? `Same step failed ${repeats} times` : quiet >= 3 ? `No news for ${quiet} min` : ''
  const lowerNow = nowText.charAt(0).toLowerCase() + nowText.slice(1)

  // ---- the wait
  const waitingText = phase === 'waiting' ? clean(mm.waitingText, 200) : ''
  const planReady = phase === 'waiting' && mm.planReady === true
  const askShort = planReady ? 'plan is ready' : mm.waitingFor === 'permission' ? 'Yes or No?' : mm.waitingFor === 'question' ? 'pick an answer' : ''
  const question = waitingText.replace(/^Claude asks:\s*/i, '') ||
    (planReady ? 'Is this plan OK?' : mm.waitingFor === 'permission' ? 'Approve a step' : mm.waitingFor === 'question' ? 'Answer a question' : 'Take a look')
  const askWhere = planReady ? 'say Yes, or ask for changes' : mm.waitingFor === 'permission' ? 'choose Yes or No in the chat' : mm.waitingFor === 'question' ? 'pick an answer in the chat' : ''
  // The wait's own clock ticks for a minute, then holds still.
  const waitStart = phase === 'waiting' && typeof mm.waitingSince === 'number' && Number.isFinite(mm.waitingSince) ? mm.waitingSince : start
  const waitS = waitStart != null ? Math.max(0, (now - waitStart) / 1000) : 0
  const waitLong = phase === 'waiting' && mm.waitingSince != null && waitS >= 60
  const sinceText = clean(mm.waitingSinceText, 24)
  const waitWords = waitLong ? (sinceText ? `Waiting since ${sinceText}` : 'Still waiting') : 'Waiting'

  // ---- line 1: the state and its clock
  let title = { idle: 'Ready', thinking: 'Thinking', working: 'Working', waiting: 'Needs you', done: 'Done', error: 'Something went wrong' }[phase]
  let detail = ''
  let clock: { at: number; down: boolean } | null = busy ? { at: elapsed, down: false } : null
  if (phase === 'waiting') detail = askShort
  if (phase === 'done' && lastTook != null) detail = fmtClock(lastTook)
  if (idle) detail = stopped ? 'as you asked' : 'your turn'
  if (stopped) title = 'Stopped'
  if (loop && busy) title = `Round ${loop.round}`
  if (loop && loopWaits && loop.nextAt == null) {
    title = 'Loop on'
    detail = W < 400 ? 'waiting' : 'waiting for the next round'
  } else if (loop?.nextAt != null && loopWaits) {
    const left = (loop.nextAt - now) / 1000
    title = 'Next check'
    detail = left <= 0 ? 'any moment now' : left >= 36000 ? `in about ${Math.round(left / 3600)} hours` : ''
    if (!detail) clock = { at: left, down: true }
  } else if (loop && idle && !stopped) detail = 'your turn, the loop is on'

  // ---- layout
  const z = sizesFor(W)
  const [fs1, fs2, fs3] = z.fs
  const recap = idle && !stopped && !loop && mm.recap ? mm.recap : null
  const stackRecap = !!recap && W < 720
  // cheering needs headroom, and a stacked recap needs a third line
  const small = (idle || loopWaits) && pose !== 'cheer' && !stackRecap
  // While a card asks the person, the chat panel gives a wide picture little
  // height and shrinks a taller one, words and all: a low strip stays big.
  const low = phase === 'waiting' && W >= LOW_FROM
  const H = low ? LOW_H : small ? z.idleH : z.busyH + (stackRecap && W < 400 ? 14 : 0)
  const M = 4
  const u = low ? Math.min(z.u, (H - 2 * M) / (REACH.top + REACH.bottom)) : small ? z.uIdle : z.u
  // One fixed spot: the crab's grid starts here in every state.
  const crabX = M + z.pad + REACH.left * z.u
  const originX = crabX + 6 * (z.u - u)
  const above = small ? 4.6 : REACH.top
  const originY = M + (H - 2 * M - (above + REACH.bottom) * u) / 2 + above * u
  const x0 = Math.round(crabX + REACH.right * z.u) + 12
  let x1 = W - M - 14
  boxes.push({ kind: 'crab', x0: crabX - REACH.left * z.u, y0: originY - above * u, x1: crabX + REACH.right * z.u, y1: originY + REACH.bottom * u })

  let defs = glassDefs(col)
  // the crab moves only while something is going on, and once as a turn ends well
  const doneAge = phase === 'done' && start != null && lastTook != null ? (now - start - lastTook) / 1000 : Infinity
  const moves = busy || (phase === 'waiting' && !waitLong) || (pose === 'cheer' ? doneAge > -1 && doneAge < 1.65 : mm.reaction != null && phase === 'done')
  let css = moves ? POSES[pose].move?.(pose === 'cheer' && phase === 'done' ? Math.max(0, doneAge) : elapsed) ?? '' : ''
  let body = glass(M, M, W - 2 * M, H - 2 * M, col, small ? 0.25 : 0.6, sid ? `cra-s-${sid}` : '') + crab(pose, CRAB, originX, originY, u)

  // ---- the other chats, at the right end
  const wide = W >= 560
  const { chats, more } = cleanChats(mm.others)
  // a narrow busy strip has them beside line 1 only; else they take the whole height
  const beside = !wide && !small
  const row = chats.length ? chatRow(chats, more, wide ? x1 : x1 + 6, wide ? x1 - x0 - Math.min(300, (x1 - x0) * 0.6) : (x1 - x0) * 0.4, wide) : null
  let x1Top = x1
  if (row?.w) {
    x1Top = wide ? x1 - row.w - 16 : x1 + 6 - row.w - 8
    if (!beside) x1 = x1Top
      }
  const max = x1 - x0

  // ---- the lines under line 1
  const rows: Row[] = []
  const words = (size: number, parts: Part[]): void => { if (parts.length) rows.push({ size, draw: (x, y, w) => runs(parts, x, y, size, w).svg }) }
  const plain = (t: string, fill = INK2): Part => ({ t, fill })
  // How much longer: after the clock on line 1, in the longest words that leave
  // the chips their room; a panel too narrow for that has it first on the last line.
  const line1Used = partsWidth([{ t: title, fill: INK, b: 'b' as const }], fs1) + textWidth(SEP, fs1) + (clock ? Math.max(timerWidth(clock.at, fs1), 4 * 0.539 * fs1 + 0.217 * fs1) : 0)
  const chipsNeed = (mm.limit && num(mm.limit.pct) >= 75 ? 100 : 0) + (running > 0 || helpersTotal > 0 ? 105 : 0)
  const etaFits = (t: string, spare: number): boolean => line1Used + textWidth(SEP + t, fs1) + spare <= x1Top - x0
  const etaTop = !eta ? '' : [eta.long, eta.short].find((t) => t && etaFits(t, chipsNeed)) ?? (etaFits(eta.short, 0) ? eta.short : '')
  const etaLow: Part[] = eta && !etaTop ? [{ t: eta.short, fill: INK }] : []
  const factsAt = (size: number, w = max): Part[] => factParts(factsThatFit(facts, size, w))
  /** Words that must be read whole: a second line when one is not enough. True when it took two. */
  const wrapped = (size: number, p: Part): boolean => {
    if (partW(p, size) <= max) { words(size, [p]); return false }
    const all = p.t.split(' ')
    let k = 1
    while (k < all.length && textWidth(all.slice(0, k + 1).join(' '), size, !!p.b) <= max) k++
    words(size, [{ ...p, t: all.slice(0, k).join(' ') }])
    words(size, [{ ...p, t: all.slice(k).join(' ') }])
    return true
  }
  const loopLine = (size: number): void => { if (loop?.rounds.length) rows.push({ size, draw: (x, y, w) => loopRow(loop, x, y, size, w) }) }
  let barTasks: Task[] | null = null
  const pushTasks = (list: Task[]): void => {
    const [a, b] = taskLine(list, phase)
    words(fs3, joined([...etaLow, { t: a, fill: INK, b: 's6' as const }, ...(b ? [plain(b)] : [])]))
    barTasks = list
  }
  if (busy) {
    const main: Part[] = repeats >= 3 ? [{ t: alarm, fill: WARM, b: 's6', mark: 'x' }, plain(SEP + nowText)]
      : quiet >= 3 ? [{ t: alarm, fill: INK, b: 's6' }, plain(`${SEP}still ${lowerNow}`)]
        : stepError ? [{ t: stepError, fill: INK2, mark: 'snag' }] : [plain(nowText, INK)]
    const [lead, rest] = main
    const split = !!lead && !!rest && partsWidth(main, fs2) > max
    // with a task list or loop marks below, a wide strip has the facts after these words
    const shared = tasks || loop?.rounds.length
    const side = shared && wide ? factsAt(fs3, max - partsWidth(main, fs2) - 32) : []
    if (side.length) rows.push({ size: fs2, draw: (x, y, w) => runs(main, x, y, fs2, w).svg + runs(side, x + partsWidth(main, fs2) + 28, y, fs3, w).svg })
    else words(fs2, split && lead ? [lead] : main)
    if (split && rest) words(fs3, [...etaLow, ...(etaLow.length ? [plain(SEP, INK3)] : []), plain(rest.t.slice(SEP.length))])
    else if (tasks) pushTasks(tasks)
    else if (loop?.rounds.length) loopLine(fs3)
    else {
      const got = factsAt(fs3, max - (etaLow.length ? partsWidth(etaLow, fs3) + textWidth(SEP, fs3) : 0))
      words(fs3, [...etaLow, ...(etaLow.length && got.length ? [plain(SEP, INK3)] : []), ...got])
    }
  } else if (phase === 'waiting') {
    const drawWait = (x: number, y: number, w: number): string => {
        let used = runs([plain(waitWords, INK3)], x, y, fs3, w)
        let svg = used.svg
        if (!waitLong) {
          const t = timer(x + used.w + textWidth(' ', fs3), y, fs3, waitS, INK3)
          svg += t.svg
          css += t.css
          used = { svg, w: used.w + textWidth(' ', fs3) + t.width }
        }
        const where = [plain(SEP + askWhere, INK3)]
        return svg + (!low && askWhere && used.w + partsWidth(where, fs3) + 6 <= w ? runs(where, x + used.w, y, fs3, w - used.w).svg : '')
    }
    if (low) {
      // one line for both: the card itself holds the whole question
      const room = textWidth(`${waitWords} 00:00:00`, fs3) + 24
      const said: Part[] = [{ t: fit(question, fs2, true, max - room), fill: INK, b: 'b' }]
      rows.push({ size: fs2, draw: (x, y, w) => { const q = runs(said, x, y, fs2, w); return q.svg + drawWait(x + q.w + 18, y, w - q.w - 18) } })
    }
    // a question that needs two lines takes the clock's place
    else if (!wrapped(fs2, { t: question, fill: INK, b: 'b' })) rows.push({ size: fs3, draw: drawWait })
  } else if (phase === 'error') {
    if (!wrapped(fs2, plain(clean(mm.errorText, 200) || 'The turn ended early', lighten(STATE_COLOURS.error, 0.6)))) words(fs3, factsAt(fs3))
  } else if (loop && !stopped && (idle || loopWaits)) {
    if (loop.rounds.length) loopLine(fs2)
    else words(fs2, [plain('No rounds yet', INK3)])
  } else if (phase === 'done') {
    const got = factsAt(fs2)
    words(fs2, got.length ? got : fileList ? [plain('No files changed', INK3)] : [])
    if (tasks) pushTasks(tasks)
    else {
      const names = fileList?.length ? nameLine(fileList, files, fs3, max - (nearlyFull ? textWidth(SEP + nearlyFull, fs3) : 0)) : ''
      words(fs3, joined([names, nearlyFull].filter(Boolean).map((t) => plain(t, INK3))))
    }
  } else if (stopped) {
    words(fs2, [plain('Nothing is lost', INK3)])
  } else if (recap) {
    const asked = clean(recap.asked, 200)
    const next = clean(recap.next, 200)
    const changed = count(recap.changed) ? `Changed ${plural(count(recap.changed), 'file', 'files')}` : ''
    const arrow = plain(' → ', INK3)
    const pair = (a: string, t: string): Part[] => [{ t: `${a} `, fill: INK3 }, { t, fill: INK }]
    const tail = [...(changed ? [arrow, plain(changed, INK)] : []), ...(next ? [arrow, ...pair('Next:', next)] : [])]
    const cut = (w: number): Part[] => pair('You asked:', fit(asked, fs2, false, w - textWidth('You asked: ', fs2)))
    if (!stackRecap) words(fs2, [...cut(Math.max(max * 0.4, max - partsWidth(tail, fs2))), ...tail])
    else {
      words(fs2, cut(max))
      const under = [{ t: '→ ', fill: INK3 }, ...tail.slice(1)]
      if (partsWidth(under, fs2) <= max || !changed || !next) { if (tail.length) words(fs2, under) } else {
        words(fs2, under.slice(0, 2))
        words(fs2, [{ t: '→ ', fill: INK3 }, ...pair('Next:', next)])
      }
    }
  } else if (lastTook != null) {
    // narrow: "chat nearly full" outlasts the facts, and the facts outlast the time
    const last = plain(`Last: ${fmtClock(lastTook)}`, INK3)
    const full = nearlyFull ? [plain(nearlyFull)] : []
    const room = max - partsWidth(joined([last, ...full]), fs2) - textWidth(SEP, fs2)
    const got = factsThatFit(facts, fs2, room)
    const alone = got.length || full.length ? [] : factsThatFit(facts, fs2, max)
    words(fs2, alone.length ? factParts(alone) : [last, ...(got.length ? [plain(SEP, INK3), ...factParts(got)] : []), ...full.flatMap((p) => [plain(SEP, INK3), p])])
  } else if (nearlyFull) words(fs2, [plain('Chat nearly full')])

  // ---- line 1, its chips and the lines, as one block in the middle of the strip
  const barH = 6
  const gaps = rows.map((r) => r.size * 1.62)
  const block = fs1 * 0.72 + gaps.reduce((a, g) => a + g, 0) + (barTasks ? barH + 9 : 0)
  const y1 = Math.round((H - block) / 2 + fs1 * 0.72)
  const titleT = fit(title, fs1, true, x1Top - x0)
  const timerRoom = clock ? Math.max(timerWidth(clock.at, fs1), clock.down ? 0 : 4 * 0.539 * fs1 + 0.217 * fs1) : 0
  const clockGap = clock ? textWidth(clock.down ? ' ' : SEP, fs1) : 0
  const head: Part[] = [{ t: titleT, fill: INK, b: 'b' }]
  // a second word that would be cut is left out: the state itself always reads whole
  if (detail && partsWidth([...head, plain(SEP + detail)], fs1) <= x1Top - x0) head.push({ t: SEP, fill: INK3 }, plain(detail))
  const line1 = runs(head, x0, y1, fs1, x1Top - x0)
  body += line1.svg
  let used = line1.w
  if (clock) {
    if (!clock.down) body += `<text x="${n2(x0 + used)}" y="${y1}" font-size="${fs1}" fill="${INK3}">${SEP}</text>`
    const t = timer(x0 + used + clockGap, y1, fs1, clock.at, clock.down ? INK : INK2, clock.down)
    body += t.svg
    css += t.css
    used += clockGap + timerRoom
  }
  if (etaTop) {
    const said = runs([{ t: SEP, fill: INK3 }, plain(etaTop, INK2)], x0 + used, y1, fs1, x1Top - x0 - used)
    body += said.svg
    used += said.w
  }
  boxes.push({ kind: 'text', x0, y0: y1 - fs1 * 0.75, x1: x0 + used, y1: y1 + fs1 * 0.25 })

  // a long clock beside the chats wins the room; the alt text still names them
  if (row?.w && x0 + used + 2 < x1Top + 8) {
    const mid = beside ? Math.max(M + 15.5, y1 - fs1 * 0.33) : H / 2
    body += `<g class="chats" transform="translate(0,${n2(mid)})">${row.svg}</g>`
    boxes.push({ kind: 'chats', x0: W - M - (wide ? 14 : 8) - row.w, y0: mid - row.h / 2, x1: W - M - 6, y1: mid + row.h / 2 })
  }

  // chips at the right of line 1, the most useful first; one that does not fit is left out
  const limit = mm.limit && num(mm.limit.pct) >= 75 ? { pct: Math.round(clamp(num(mm.limit.pct), 0, 100)), resets: clean(mm.limit.resets, 24) } : null
  const usage = limit ? `Usage ${limit.pct}%` : ''
  const usageLong = limit?.resets ? `${usage} · resets ${limit.resets}` : usage
  const helperChip = running > 0 ? plural(running, 'helper', 'helpers') : helpersTotal > 0 && !idle ? `${plural(helpersTotal, 'helper', 'helpers')} done` : ''
  const crabIcon = crab('ready', CRAB, 0, 0, 1.5)
  const chips: [string[], string, number][] = []
  if (usage) chips.push([[usageLong, usage], '', 0])
  if (helperChip) chips.push([[helperChip], crabIcon, 18])
  // off unless asked for: the sky already shows how full the chat is
  if (pct != null && mm.chatChip === true) chips.push([[`Chat ${pct}% full`], weatherIcon(pct), 12])
  let right = x1Top
  const chipY = Math.max(M + 13, y1 - fs1 * 0.33)
  for (const [labels, icon, iconW] of chips) {
    const label = labels.find((t) => chipWidth(t, iconW) <= right - x0 - used - 12)
    if (!label) continue
    const made = chip(right, chipY, label, 13.5, icon, iconW)
    body += made
    boxes.push({ kind: 'chip', x0: right - chipWidth(label, iconW), y0: chipY - 12, x1: right, y1: chipY + 12 })
    right -= chipWidth(label, iconW) + 6
  }

  let y = y1
  rows.forEach((r, i) => {
    y += gaps[i] ?? 0
    body += r.draw(x0, Math.round(y), max)
    boxes.push({ kind: 'text', x0, y0: y - r.size * 0.75, x1, y1: y + r.size * 0.25 })
  })
  if (barTasks) {
    body += taskBar(barTasks, phase, x0, Math.round(y) + 9, max, barH, col)
    boxes.push({ kind: 'bar', x0, y0: Math.round(y) + 9, x1, y1: Math.round(y) + 9 + barH })
  }

  // ---- alt (full words, not cut)
  const clockAlt = !clock ? '' : clock.down ? ` in ${fmtClock(clock.at * 1000)}` : `, ${fmtClock(clock.at * 1000)} so far`
  const alts: string[] = []
  if (stopped) alts.push('Stopped, as you asked', 'Nothing is lost', 'Say what to do next')
  else if (phase === 'waiting') {
    const asks = waitingText || question
    alts.push(`Needs you · ${planReady ? 'plan is ready. ' : ''}${asks}${/[?.!:…]$/.test(asks) ? '' : '.'}${askWhere ? ` ${askWhere.charAt(0).toUpperCase()}${askWhere.slice(1)},` : ''} ${(waitLong ? waitWords : `${waitWords} ${fmtClock(waitS * 1000)}`).toLowerCase()}`)
  } else if (phase === 'done' && !loopWaits) alts.push(`Done${lastTook != null ? ` · took ${fmtClock(lastTook)}` : ''}`)
  else if (phase === 'error') alts.push(`${title} · ${clean(mm.errorText, 200) || 'The turn ended early'}`)
  else alts.push(`${title}${detail ? ` · ${detail}` : ''}${clockAlt}`)
  if (eta) alts.push(eta.long.charAt(0).toUpperCase() + eta.long.slice(1))
  if (busy) alts.push([alarm, stepError, alarm && quiet >= 3 && repeats < 3 ? `still ${lowerNow}` : nowText].filter(Boolean).join('. '))
  if (idle && !stopped && lastTook != null && !loop && !recap) alts.push(`Last reply took ${fmtClock(lastTook)}`)
  if (factAlt && !stopped) alts.push(factAlt)
  if (phase === 'done' && fileList?.length) alts.push(`Changed ${fileList.join(', ')}${files > fileList.length ? ` and ${files - fileList.length} more` : ''}`)
  if (tasks && !idle) { const [a, b] = taskLine(tasks, phase); alts.push(b ? `${a}: ${b}` : a) }
  if (loop?.rounds.length) { const [a, b] = roundWords(loop); alts.push(`${a}: ${b}`) }
  if (loop && loop.failedInRow >= 3) alts.push(`${loop.failedInRow} rounds failed in a row`)
  if (recap) alts.push(`You asked: ${clean(recap.asked, 200)}`, ...(count(recap.changed) ? [`Changed ${plural(count(recap.changed), 'file', 'files')}`] : []), ...(recap.next ? [`Next: ${clean(recap.next, 200)}`] : []))
  if (running > 0) alts.push(`${plural(running, 'helper', 'helpers')} working`)
  else if (helperChip && !stopped) alts.push(`${plural(helpersTotal, 'helper', 'helpers')} finished`)
  if (pct != null) alts.push(`Chat ${pct}% full`)
  if (usage) alts.push(usageLong)
  if (chats.length) alts.push(`Other chats: ${chats.map((c) => `${c.title}, ${POSES[c.pose].says}`).join('; ')}${more ? `; and ${more} more` : ''}`)
  const alt = clean(`Claude status: ${alts.map((a) => a.replace(/\.$/, '')).join('. ')}.`, 700)

  return { svg: doc(W, H, defs, css, body, low), alt, height: H }
}

/** "Changed a.js, b.js +3" without the first word: as many names as fit. */
function nameLine(names: string[], total: number, size: number, max: number): string {
  const more = (k: number): string => (total > k ? ` +${total - k}` : '')
  for (let k = names.length; k >= 1; k--) {
    const s = names.slice(0, k).join(', ') + more(k)
    if (textWidth(s, size) <= max) return s
  }
  return fit(names[0] ?? '', size, false, max - textWidth(more(1), size)) + more(1)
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

/** What a helper's crab does, by role; how it ended replaces that. */
const ROLE_POSE: Record<Role, Pose> = { explorer: 'search', reviewer: 'read', tester: 'type', developer: 'hammer', designer: 'hammer', planner: 'think', general: 'think' }
const END_POSE: Record<Exclude<HelperStatus, 'running'>, Pose> = { done: 'cheer', failed: 'slump', stopped: 'stopped' }

/** One helper's card: a still picture. Its clock is plain text that the pane's refresh moves. */
export function helperCardSvg(x: Helper, o: { width: number; now: number }): Out {
  const W = clampW(o?.width)
  const H = 88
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

  // The tick draws itself once, as the helper finishes. A card drawn later is a still picture.
  const tickAge = st === 'done' && hx.endedAt != null ? (now - endAt) / 1000 : Infinity
  const ticking = tickAge >= 0 && tickAge < 0.7

  const M = 4
  const u = 2.8
  const ax = 26
  const tx = 96
  const xr = W - M - 14
  const y1 = 29
  const y2 = 52
  const y3 = 73
  const fs = 16
  const fs2 = 14.5

  const defs = glassDefs(stCol) +
    `<linearGradient id="spark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rc}" stop-opacity=".35"/><stop offset="1" stop-color="${rc}" stop-opacity="0"/></linearGradient>` +
    `<radialGradient id="avatar"><stop offset="0" stop-color="${rc}" stop-opacity=".34"/><stop offset=".6" stop-color="${rc}" stop-opacity=".14"/><stop offset="1" stop-color="${rc}" stop-opacity="0"/></radialGradient>`
  let css = ''
  let body = glass(M, M, W - 2 * M, H - 2 * M, stCol, st === 'running' ? 0.35 : 0.5)

  // avatar: soft halo, the crab in its role's colour, status badge
  const crabTop = M + 6 + REACH.top * u + 12
  body += `<circle cx="${n2(ax + 6 * u)}" cy="${n2(crabTop + 3 * u)}" r="30" fill="url(#avatar)"/>`
  const pose: Pose = waiting ? 'wave' : st === 'running' ? ROLE_POSE[role] : END_POSE[st]
  body += crab(pose, crabPalette(rc), ax, crabTop, u)
  if (st !== 'running') body += badge(ax + 16 * u, crabTop + 8 * u - 2, st, 7, ticking)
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
    // plain text: the pane redraws it (the one-second tick) while a helper runs
    const c = fmtClock(elapsed * 1000)
    body += `<text x="${n2(cx2)}" y="${y2}" font-size="${fs2}" fill="#DADDE3">${c}</text>`
    cx2 += textWidth(c, fs2)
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

/** Every pose with its meaning on one sheet (for the preview gallery; not used by the mod). */
export function crabSheetSvg(o: { width: number }): Out {
  const W = clampW(o?.width)
  const u = 4
  const cell = 27 * u + 24
  const rowH = 15.4 * u + 40
  const perRow = Math.max(1, Math.floor((W - 16) / cell))
  const all = Object.keys(POSES).filter(has)
  let body = ''
  all.forEach((pose, i) => {
    const x = 8 + (i % perRow) * cell
    const y = 10 + Math.floor(i / perRow) * rowH
    body += crab(pose, CRAB, x + 10 + REACH.left * u, y + REACH.top * u, u) +
      `<text x="${n2(x + 10 + (REACH.left + 6) * u)}" y="${n2(y + 15.4 * u + 18)}" font-size="13" fill="${INK2}" text-anchor="middle">${esc(POSES[pose].says)}</text>`
  })
  const H = Math.ceil(all.length / perRow) * rowH + 10
  return { svg: doc(W, Math.ceil(H), '', '', body), alt: 'Crab poses', height: Math.ceil(H) }
}
