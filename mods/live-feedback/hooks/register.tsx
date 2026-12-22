// live-feedback: events -> state atoms -> drawings, and a post to the
// companion server on 127.0.0.1:48777 (see docs/DESIGN.md).
//
// Traps kept in mind here: atom refs use literal strings; no variable is
// ever named like the JSX factory; drawn state lives in atoms; render
// hooks only read.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import { STATE_COLOURS, fmtClock, fmtTokens, helperCardSvg, helpersHeaderSvg, shortModel, stripSvg } from './art'
import type { Helper, HelperStatus, LiveEvent, LivePayload, Mood, Phase, Role, Step, StripModel, WaitingFor } from './model'
import type { LiveState, TaskItem } from '../types'

type E$ = EngineInterface

const PANE = 'helpers'
const LIVE_URL = 'http://127.0.0.1:48777/live'
const POST_GAP_MS = 250
const RETRY_MS = 10_000
const DONE_FADE_MS = 20_000
const DONE_STILL_MS = 1_700
const STOPPED_SHOW_MS = 20_000
const HELPER_MISSES = 5
const NOW_HOLD_MS = 1_500
const ERROR_SHOW_MS = 6_000
const REFRESH_MS = 2_000
const IDLE_GRACE_MS = 1_500
const MAX_HELPERS = 30
const MAX_CARDS = 8
// A post the companion missed is sent again RETRY_MS + this later.
const OWED_EXTRA_MS = 250
// At most this many catch-up posts in a row with no answer (about a minute),
// so a machine with no companion is not asked forever.
const OWED_MAX = 6
// One redraw this long into a wait on the person ("since 14:02" may show).
const WAIT_REDRAW_MS = 60_000
// This long after a turn ends with no new one, the idle crab dozes off.
const DOZE_MS = 10 * 60_000
// The "Make room" button shows from this chat fill (percent) on.
const ROOM_PCT = 85
const FOUND_MAX = 70
// A turn Claude Code starts by itself this soon after the last one ended goes on from it.
const CONTINUE_MS = 10 * 60_000
// A helper's permission prompt shows as Needs you at most this long with no news.
const HELPER_ASK_MAX_MS = 10 * 60_000

const INITIAL: LiveState = {
  phase: 'idle',
  mood: 'neutral',
  moodAge: 0,
  turnStartedAt: null,
  tasks: null,
  step: null,
  stepsSeen: [],
  files: [],
  contextPct: null,
  touched: false,
  turn: 0,
  paneTurn: -1,
}

// Change a tag when its value's fields change: it declines what an older
// version stored, which outlives a reload.
const live = atom({ plugin: 'live-feedback', key: 'live' } as const, INITIAL, { shape: 'live-2' })
const helpers = atom({ plugin: 'live-feedback', key: 'helpers' } as const, [] as Helper[], { shape: 'helpers-1' })
const tick = atom({ plugin: 'live-feedback', key: 'tick' } as const, 0)
// The band reads only these counts, not the helper list: a running helper's
// token refresh (every 2 s) then redraws the Helpers pane but not the strip.
const counts = atom({ plugin: 'live-feedback', key: 'counts' } as const, { running: 0, total: 0 })

// ---------------------------------------------------------------- pure parts

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const RUN_TOOLS = new Set(['Bash', 'PowerShell'])
const TASK_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'])
const STEP_ORDER: Step[] = ['think', 'read', 'edit', 'run', 'reply']
const STEP_WORD: Record<Step, string> = { think: 'Think', read: 'Read', edit: 'Edit', run: 'Run', reply: 'Reply' }

// Real frustration only, as phrases: a bare "again", "undo", "revert", "no" or
// "why is" is an ordinary request ("Run the tests again", "Add an undo button").
const BAD_WORDS = new RegExp(
  [
    String.raw`\bstill (broken|failing|not working|wrong)\b`,
    String.raw`\b(doesn['’]t|didn['’]t|does not|did not) work\b`,
    String.raw`\bnot working\b`,
    String.raw`\b(that['’]s|it['’]s|this is) wrong\b`,
    String.raw`\b(broken|failing) again\b`,
    String.raw`\bugh\b`,
    String.raw`\bwhy (is|does|did) (it|this|that) still\b`,
    String.raw`^\s*no[,!]`, // a leading "No," or "No!"
  ].join('|'),
  'i',
)
const GOOD_WORDS = /\b(thanks|thank you|great|perfect|works|nice|awesome|love it)\b/i

// Origins of a prompt the person wrote: the mood is read only from these.
// Notifications, peers, schedules and plugin messages are machine text.
const PERSON_ORIGINS = new Set(['composer', 'bridge', 'sdk', 'slack-ping', 'unclassified'])

/** True when the person typed this prompt (not a notification, peer or plugin message). */
export function isTypedByPerson(e: { isMeta?: true; origin?: { kind: string; asUser?: boolean } }): boolean {
  if (e.isMeta) return false
  const o = e.origin
  if (!o) return true
  if (o.kind === 'plugin') return o.asUser === true
  return PERSON_ORIGINS.has(o.kind)
}

/** The mood after the person's prompt: their words set it, else it fades after 2 turns. */
export function moodFrom(text: string, last: Mood, age: number): { mood: Mood; moodAge: number } {
  // When both match ("No thanks, it works great"), the kind words win.
  if (GOOD_WORDS.test(text)) return { mood: 'good', moodAge: 0 }
  if (BAD_WORDS.test(text)) return { mood: 'bad', moodAge: 0 }
  const next = age + 1
  return next >= 2 ? { mood: 'neutral', moodAge: next } : { mood: last, moodAge: next }
}

/** The costume a helper crab wears, from its type and description. */
export function roleFrom(type: string | undefined, description: string | undefined): Role {
  const t = `${type ?? ''} ${description ?? ''}`.toLowerCase()
  if (/\bexplore\b|search|find/.test(t)) return 'explorer'
  if (/review|audit|verif|check/.test(t)) return 'reviewer'
  if (/\btests?\b|testing|\bqa\b/.test(t)) return 'tester'
  if (/design|\bui\b|look/.test(t)) return 'designer'
  if (/\bplan|architect/.test(t)) return 'planner'
  if (/build|implement|\bfix|write|code/.test(t)) return 'developer'
  return 'general'
}

export function waitingFrom(w: string | undefined): WaitingFor {
  if (w === 'permission prompt') return 'permission'
  if (w === 'input needed' || w === 'dialog open') return 'question'
  return 'other'
}

const NOW_MAX = 60
const WAIT_MAX = 80

/** The last part of a path, either slash. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(x => x.length > 0)
  return parts[parts.length - 1] ?? path
}

/** At most `max` characters, cut at a whole word where one is near. */
function cut(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  let head = t.slice(0, max - 1)
  const space = head.lastIndexOf(' ')
  if (t[max - 1] !== ' ' && space >= max / 2) head = head.slice(0, space)
  return `${head.trimEnd()}…`
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim().length > 0 ? v : undefined)

function pathOf(input: Record<string, unknown>): string | undefined {
  return str(input.file_path) ?? str(input.notebook_path) ?? str(input.path)
}

/** An MCP server's name, as the person knows it ("mcp__plugin_figma_figma__x" -> "figma"). */
function mcpServer(tool: string): string {
  const server = tool.slice('mcp__'.length).split('__')[0] ?? ''
  const m = /^plugin_(.+)$/.exec(server)
  const name = m ? (m[1] ?? '').split('_').pop() ?? server : server
  return name || 'a tool'
}

/**
 * What Claude is doing, in plain words, for a main-agent tool call.
 * undefined keeps the phrase already shown (a to-do update, an unknown tool).
 * A shell command is never shown raw: only its own description.
 */
export function nowPhrase(tool: string, input: Record<string, unknown>): string | undefined {
  const path = pathOf(input)
  const file = path ? baseName(path) : undefined
  let text: string | undefined
  if (tool === 'Read') text = file ? `Reading ${file}` : 'Reading a file'
  else if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') text = file ? `Editing ${file}` : 'Editing a file'
  else if (tool === 'Write') text = file ? `Writing ${file}` : 'Writing a file'
  else if (tool === 'Bash' || tool === 'PowerShell') text = firstLine(str(input.description), NOW_MAX) ?? 'Running a command'
  else if (tool === 'Grep' || tool === 'Glob' || tool === 'LS') text = 'Searching the code'
  else if (tool === 'WebSearch') text = str(input.query) ? `Looking up "${cut(String(input.query), 30)}" online` : 'Looking something up online'
  else if (tool === 'WebFetch') text = 'Reading a web page'
  else if (tool === 'Agent' || tool === 'Task') text = 'Sending out a helper'
  else if (tool.startsWith('mcp__')) text = `Using ${mcpServer(tool)}`
  return text === undefined ? undefined : cut(text, NOW_MAX)
}

/** What a wait on the person is asking, in plain words; undefined for the plain "Needs you". */
export function waitPhrase(tool: string, input: Record<string, unknown>, waitingFor: WaitingFor): string | undefined {
  let text: string | undefined
  if (tool === 'AskUserQuestion') {
    const qs = Array.isArray(input.questions) ? (input.questions as { header?: unknown; question?: unknown }[]) : []
    const q = qs[0]
    const said = q ? str(q.header) ?? (str(q.question) ? cut(String(q.question), 50) : undefined) : undefined
    text = said ? `Claude asks: ${said}` : undefined
  } else if (tool === 'ExitPlanMode') text = 'OK to start on the plan?'
  else if (waitingFor === 'permission') {
    const path = pathOf(input)
    const file = path ? baseName(path) : undefined
    if (tool === 'Bash' || tool === 'PowerShell') {
      const d = firstLine(str(input.description), 60)
      text = d ? `OK to run: ${d.replace(/[.?!…]+$/, '')}?` : 'OK to run a command?'
    } else if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') text = file ? `OK to edit ${file}?` : 'OK to edit a file?'
    else if (tool === 'Write') text = file ? `OK to write ${file}?` : 'OK to write a file?'
    else if (tool === 'Read') text = file ? `OK to read ${file}?` : 'OK to read a file?'
    else if (tool === 'Grep' || tool === 'Glob' || tool === 'LS') text = 'OK to search files?'
    else if (tool === 'Agent' || tool === 'Task') text = 'OK to send out a helper?'
    else if (tool === 'Skill') {
      const skill = skillName(input)
      text = skill ? `OK to use the ${skill} skill?` : 'OK to use a skill?'
    } else if (tool === 'WebFetch') text = 'OK to open a web page?'
    else if (tool === 'WebSearch') text = str(input.query) ? `OK to look up "${cut(String(input.query), 30)}" online?` : 'OK to look something up online?'
    else if (tool.startsWith('mcp__')) text = `OK to use ${mcpServer(tool)}?`
    else text = 'OK to go ahead?' // never the raw tool name
  }
  return text === undefined ? undefined : cut(text, WAIT_MAX)
}

/** A skill's short name ("read-aloud:speak" -> "speak"), or undefined. */
function skillName(input: Record<string, unknown>): string | undefined {
  const raw = str(input.skill) ?? str(input.command)
  if (!raw) return undefined
  const name = (raw.trim().replace(/^\//, '').split(/\s+/)[0] ?? '').split(':').pop() ?? ''
  const plain = name.replace(/[^\w.-]/g, '')
  return plain.length > 0 ? cut(plain, 30) : undefined
}

/**
 * A step that failed while Claude works on, in plain words. Never the raw
 * tool name: the person did not ask for "Bash".
 */
export function snagText(tool: string, input: Record<string, unknown>): string {
  const path = pathOf(input)
  const file = path ? baseName(path) : undefined
  if (tool === 'Bash' || tool === 'PowerShell') return "That command didn't work"
  if (EDIT_TOOLS.has(tool)) return file ? cut(`Couldn't change ${file}`, NOW_MAX) : "Couldn't change a file"
  if (tool === 'Read') return file ? cut(`Couldn't open ${file}`, NOW_MAX) : "Couldn't open a file"
  if (tool === 'Grep' || tool === 'Glob' || tool === 'LS') return 'Search found nothing'
  if (tool === 'WebFetch' || tool === 'WebSearch') return "A web page didn't open"
  return "One step didn't work"
}

/** A URL as a name: its last path part ("page.html"), else its host. */
function urlName(url: string): string {
  const rest = url.replace(/^[a-z]+:\/\//i, '').replace(/[?#].*$/, '')
  const parts = rest.split('/').filter(x => x.length > 0)
  return (parts.length > 1 ? parts[parts.length - 1] : parts[0]) ?? url
}

/** Markdown and long names out of one line of text: links keep their words, paths their file name. */
function plainText(text: string): string {
  return text
    .replace(/<\/?[a-z][\w-]*[^>]*>/gi, ' ') // tags
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1') // reference links
    .replace(/`+([^`]*)`+/g, '$1') // inline code
    .replace(/\*\*|__|\*|~~/g, '') // emphasis
    .replace(/\bhttps?:\/\/[^\s)<>\]]+?(?=[.,;:!?]*(?:\s|$))/gi, urlName)
    .replace(/(?:[A-Za-z]:)?(?:[\w.~@-]*[\\/])+[\w@-]+(?:\.[\w@-]+)*/g, p =>
      /\.\w{1,8}$/.test(p) || /^(?:[\\/]|\.{1,2}[\\/]|~[\\/]|[A-Za-z]:)/.test(p) ? baseName(p) : p,
    )
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * What a helper found, from its final report, in plain words for its card:
 * the first sentence, markdown out, URLs and paths cut to file names, at most
 * 70 characters at a whole word. A helper that failed or was stopped:
 * "Stopped early". Kept in the mod: never posted.
 */
export function foundFrom(status: 'completed' | 'failed' | 'stopped', text: string | undefined): string | undefined {
  if (status !== 'completed') return 'Stopped early'
  if (!text) return undefined
  const block: string[] = []
  let heading: string | undefined
  let inFence = false
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    if (/^(```|~~~)/.test(line)) {
      if (block.length > 0) break
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const isHeading = /^#{1,6}(\s|$)/.test(line)
    const isRule = /^([-*_]\s*){3,}$/.test(line) || /^\|?[\s:|-]+\|[\s:|-]*$/.test(line)
    const isItem = /^(?:[-*+]|\d+[.)])\s+/.test(line)
    if (line === '' || isHeading || isRule || (isItem && block.length > 0)) {
      if (block.length > 0) break
      if (isHeading) heading ??= line.replace(/^#+\s*/, '')
      continue
    }
    block.push(line.replace(/^(?:>\s*)+/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/^\|\s*|\s*\|$/g, ''))
  }
  const plain = plainText(block.length > 0 ? block.join(' ') : heading ?? '')
  if (!plain) return undefined
  const sentence = (/^.+?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain).replace(/\.$/, '')
  return cut(sentence, FOUND_MAX) || undefined
}

/** A width in columns, or undefined while the surface has not measured it (0). */
const cols = (n?: number): number | undefined => (typeof n === 'number' && n > 0 ? n : undefined)

/** The clock time a wait began, as the person reads it ("14:02", "2:02 PM"). */
function clockText(at: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(at))
  } catch {
    const d = new Date(at)
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

function stepOf(tool: string): Step | null {
  if (READ_TOOLS.has(tool)) return 'read'
  if (EDIT_TOOLS.has(tool)) return 'edit'
  if (RUN_TOOLS.has(tool)) return 'run'
  return null
}

function addStep(seen: Step[], step: Step): Step[] {
  return seen.includes(step) ? seen : [...seen, step]
}

function doneCount(tasks: TaskItem[] | null): number {
  return tasks ? tasks.filter(t => t.status === 'completed').length : 0
}

function allDone(tasks: TaskItem[] | null): boolean {
  return tasks !== null && tasks.length > 0 && tasks.every(t => t.status === 'completed')
}

const isActive = (p: Phase): boolean => p === 'thinking' || p === 'working' || p === 'waiting'

/** The strip's data, as art.ts draws it. `session` is the $.session id (the strip's id for the sky). */
export function stripModel(s: LiveState, c: { running: number; total: number }, now: number, session?: string): StripModel {
  const stopped = s.phase === 'idle' && s.stopped === true
  // The receipt: Done, and the quiet idle after it (never after a Stop).
  const isReceipt = s.phase === 'done' || (s.phase === 'idle' && !stopped && typeof s.lastTurnMs === 'number')
  const changed = isReceipt ? [...new Set(s.files.map(baseName))].slice(0, 8) : []
  const since = s.phase === 'waiting' && typeof s.waitingSince === 'number' ? s.waitingSince : undefined
  return {
    ...((s.phase === 'thinking' || s.phase === 'working') && s.nowText ? { nowText: s.nowText } : {}),
    ...(s.phase === 'waiting' && s.waitingText ? { waitingText: s.waitingText } : {}),
    ...(stopped ? { stopped: true } : {}),
    ...(changed.length > 0 ? { changedFiles: changed } : {}),
    ...(session ? { session } : {}),
    ...(since !== undefined ? { waitingSince: since, waitingSinceText: clockText(since) } : {}),
    ...(s.phase === 'idle' && s.dozing === true ? { dozing: true } : {}),
    contextPct: s.contextPct,
    phase: s.phase,
    waitingFor: s.waitingFor,
    mood: s.mood,
    turnStartedAt: s.turnStartedAt,
    now,
    lastTurnMs: s.lastTurnMs,
    tasks: s.tasks ? s.tasks.map(t => ({ label: t.label, status: t.status })) : null,
    step: s.step,
    stepsSeen: s.stepsSeen,
    helpers: { running: c.running, total: c.total },
    filesChanged: s.files.length,
    errorText: s.errorText,
  }
}

/** Line 1 of the strip in plain words (the terminal draws this; art.ts draws its own). */
export function headline(m: StripModel): string {
  const since = m.turnStartedAt === null ? '' : ` · ${fmtClock(Math.max(0, m.now - m.turnStartedAt))}`
  const doing = m.nowText ? ` · ${m.nowText}` : ''
  switch (m.phase) {
    case 'thinking':
      return `Thinking${since}${doing}`
    case 'working':
      return `Working${since}${doing}`
    case 'waiting': {
      // A minute into a wait, say since when: someone back at the screen sees how long it waited.
      const waited =
        m.waitingSinceText && typeof m.waitingSince === 'number' && m.now - m.waitingSince >= WAIT_REDRAW_MS ? ` · since ${m.waitingSinceText}` : ''
      if (m.waitingText) return `Needs you · ${m.waitingText}${waited}`
      return m.waitingFor === 'permission'
        ? `Needs you · approve a step${waited}`
        : m.waitingFor === 'question'
          ? `Needs you · answer a question${waited}`
          : `Needs you${waited}`
    }
    case 'done': {
      const took = m.lastTurnMs === undefined ? '' : ` · took ${fmtClock(m.lastTurnMs)}`
      return `Done${took}${filesWords(m.filesChanged)}`
    }
    case 'error':
      return `Something went wrong${m.errorText ? ` · ${m.errorText}` : ''}`
    default:
      if (m.stopped) return 'Stopped · as you asked'
      // The same words as the drawn strip: the person's turn, with the quiet receipt after a Done.
      return `Ready · your turn${typeof m.lastTurnMs === 'number' ? ` · last: ${fmtClock(m.lastTurnMs)}${filesWords(m.filesChanged)}` : ''}`
  }
}

const filesWords = (n: number): string => (n > 0 ? ` · ${n} file${n === 1 ? '' : 's'} changed` : '')

/** Line 2: "Task 4 of 7 · Writing tests", or the step trail. */
export function subline(m: StripModel): string {
  if (m.errorText && (m.phase === 'working' || m.phase === 'thinking')) return `× ${m.errorText}`
  if (m.tasks && m.tasks.length > 0) {
    const total = m.tasks.length
    const done = m.tasks.filter(t => t.status === 'completed').length
    if (done === total) return `All ${total} tasks done`
    const nowIdx = m.tasks.findIndex(t => t.status === 'in_progress')
    const idx = nowIdx >= 0 ? nowIdx : m.tasks.findIndex(t => t.status !== 'completed')
    const current = m.tasks[idx]
    return `Task ${Math.min(done + 1, total)} of ${total}${current ? ` · ${current.label}` : ''}`
  }
  const seen = STEP_ORDER.filter(s => m.stepsSeen.includes(s))
  return seen.map(s => STEP_WORD[s]).join(' → ')
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))

/** The drawing's width in px: `bodyColumns`, else the viewport's columns, else 60; a 0 is "not measured yet". */
function artWidth(bodyColumns: number | undefined, viewportColumns: number | undefined): number {
  const columns = cols(bodyColumns) ?? cols(viewportColumns) ?? 60
  return clamp(Math.round(columns * 7.2), 280, 1600)
}

function helperStatusOf(taskStatus: string, status: string): HelperStatus {
  if (taskStatus === 'completed' || status === 'completed') return 'done'
  if (taskStatus === 'failed' || status === 'failed') return 'failed'
  if (taskStatus === 'killed' || status === 'killed') return 'stopped'
  return 'running'
}

function firstLine(text: string | undefined, max = 80): string | undefined {
  const line = (text ?? '').split(/\r?\n/).map(x => x.trim()).find(x => x.length > 0)
  if (!line) return undefined
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// ------------------------------------------------------------- module state

// Not drawn, so module variables are fine here (a reload starts them over).
let sessionId = ''
let cwd = ''
let seq = 0
let lastPostAt = 0
let downUntil = 0
let postTimer: Timer | undefined
let fadeTimer: Timer | undefined
let errorTimer: Timer | undefined
let idleTimer: Timer | undefined
let tickTimer: Timer | undefined
let refreshTimer: Timer | undefined
let stillTimer: Timer | undefined
let stopTimer: Timer | undefined
// A step phrase that came while the last one was younger than 1.5 s: shown
// when that one is old enough, if nothing newer replaced it by then.
let heldTimer: Timer | undefined
let heldNow: { phrase: string; turn: number } | undefined
// A catch-up post after the companion missed one (it was away or reloading).
let owedTimer: Timer | undefined
let owedLeft = OWED_MAX
let waitTimer: Timer | undefined
let dozeTimer: Timer | undefined
// Does this session have /compact? Asked once per session, when the chat is nearly full.
let canCompact: boolean | undefined
let compactAsk: Promise<boolean> | undefined
let isMakingRoom = false
// Whether the surface docks a pane beside the chat (from the last render's
// viewport). Only then does the Helpers pane open by itself.
let isFullscreen: boolean | undefined
// The main agent's tool call in flight, for "OK to edit extension.js?" when a
// permission wait comes up during it. Cleared when the call settles.
let pending: { tool: string; input: Record<string, unknown> } | undefined
// Does the session draw anywhere? A -p run, the SDK or a workflow has no
// screen: then nothing is posted. A render hook seen once settles it.
let screenSeen = false
let screenCache: { at: number; has: boolean } | undefined
const SCREEN_CACHE_MS = 5_000
const misses = new Map<string, number>()
// Helpers $.agent.list() has named at least once.
const named = new Set<string>()
// Helpers this mod closed for want of a report: a late report may still settle them.
const autoClosed = new Set<string>()
// Helpers whose token count came from $.agent.list(); their turn usage is not
// added on top (two different measures), see turn.complete.
const listTokens = new Set<string>()
// The person typed something that did not start a strip turn itself (a prompt
// queued mid-turn, a slash command): the next turn is theirs, a fresh one.
let freshNext = false
// When a helper last finished (ms): a turn after it reads what it found.
let helperDoneAt = 0
// A helper's permission prompt the strip shows as Needs you (classic.PermissionRequest).
let helperAsk: { agentId: string; text: string; since: number } | undefined
let helperAskTimer: Timer | undefined

async function now($: E$): Promise<number> {
  try {
    return await $.clock.now()
  } catch {
    return Date.now()
  }
}

// ---- posting to the companion: fire-and-forget, coalesced, quiet when absent

/**
 * True when the session has a screen: a render hook has run, or
 * $.session.surfaces() names one (read at most every 5 s). Fails open: a
 * Claude Code with no surfaces(), or one that throws, posts as before.
 */
async function hasScreen($: E$): Promise<boolean> {
  if (screenSeen) return true
  const at = await now($)
  if (screenCache && at - screenCache.at < SCREEN_CACHE_MS) return screenCache.has
  let has = true
  try {
    const surfaces: unknown = await $.session.surfaces() // throws where this Claude Code has none
    has = !Array.isArray(surfaces) || surfaces.length > 0
  } catch {
    has = true
  }
  screenCache = { at, has }
  return has
}

async function buildPayload($: E$, event?: LiveEvent): Promise<LivePayload> {
  const s = await read($, live)
  const list = await read($, helpers)
  if (!sessionId) sessionId = await $.session.id().catch(() => '')
  if (!cwd) cwd = await $.session.cwd().catch(() => '')
  seq += 1
  const payload: LivePayload = {
    v: 1,
    session: sessionId || 'unknown', // the companion refuses an empty session
    cwd,
    seq,
    phase: s.phase,
    mood: s.mood,
    contextPct: s.contextPct,
    tasks: s.tasks && s.tasks.length > 0 ? { done: doneCount(s.tasks), total: s.tasks.length } : null,
    helpers: list.map(x => ({ id: x.id, role: x.role, status: x.status, tokens: x.tokens })),
    filesChanged: s.files.length,
    turnStartedAt: s.turnStartedAt,
  }
  if (s.phase === 'waiting' && s.waitingFor) payload.waitingFor = s.waitingFor
  if (s.phase === 'waiting' && s.waitingText) payload.waitingText = s.waitingText
  // The same value the strip draws as "took 2:14" (the status bar's "Done · 2:14").
  if (s.phase === 'done' && typeof s.lastTurnMs === 'number') payload.lastTurnMs = s.lastTurnMs
  if (event) payload.event = event
  return payload
}

/**
 * The companion did not get the latest picture (it was away, or a post was
 * held back): send it once more after the back-off. post() always carries
 * the full latest state. At most OWED_MAX in a row with no answer.
 */
function owe($: E$): void {
  if (owedTimer || owedLeft <= 0) return
  owedLeft -= 1
  owedTimer = $.clock.after(RETRY_MS + OWED_EXTRA_MS, () => {
    owedTimer = undefined
    void post($)
  })
}

async function sendNow($: E$, event?: LiveEvent): Promise<void> {
  const at = await now($)
  if (at < downUntil) {
    owe($) // the companion is away: try again at most every 10 s, and once after
    return
  }
  if (!(await hasScreen($))) return // a run with no screen: nobody to show it to
  lastPostAt = at
  const body = JSON.stringify(await buildPayload($, event))
  void $.http
    .fetch(LIVE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      timeoutMs: 1500,
    })
    .then(r => {
      const isTaken = r.status >= 200 && r.status < 500
      downUntil = isTaken ? 0 : at + RETRY_MS
      if (isTaken) owedLeft = OWED_MAX
      else owe($)
    })
    .catch(() => {
      downUntil = at + RETRY_MS
      try {
        owe($)
      } catch {
        // a timer is a nicety
      }
    })
}

/** Posts the latest state: at once for an event, else at most every 250 ms. */
async function post($: E$, event?: LiveEvent): Promise<void> {
  try {
    if (event) {
      postTimer?.cancel()
      postTimer = undefined
      await sendNow($, event)
      return
    }
    if (postTimer) return // a post is already due and will carry the latest
    const wait = lastPostAt + POST_GAP_MS - (await now($))
    if (wait <= 0) {
      await sendNow($)
      return
    }
    postTimer = $.clock.after(wait, () => {
      postTimer = undefined
      void sendNow($).catch(() => {})
    })
  } catch {
    // never let posting break a hook
  }
}

/**
 * Keep the band's helper counts in step with the list; writes only on a change.
 * "N helpers done" counts this turn's helpers only (seen live: "1 helper done"
 * stayed on a later prompt that used none). Running ones always count.
 */
async function syncCounts($: E$): Promise<void> {
  const list = await read($, helpers)
  let since = 0
  try {
    since = (await read($, live)).turnStartedAt ?? 0
  } catch {
    since = 0
  }
  const running = list.filter(x => x.status === 'running').length
  const total = list.filter(x => x.status === 'running' || x.startedAt >= since).length
  await update($, counts, c => (c.running === running && c.total === total ? c : { running, total }))
}

/**
 * The session is over (closed, /clear, exit): tell the companion at once,
 * awaited, inside session.end's short budget, so "Needs you" and the sky's
 * glow do not linger for the server's 30 minutes.
 */
async function sendEnded($: E$): Promise<void> {
  if (!(await hasScreen($))) return // no screen: nothing was shown, so nothing to clear
  if (!sessionId) sessionId = await $.session.id().catch(() => '')
  seq += 1
  const s = await read($, live).catch(() => INITIAL)
  const payload: LivePayload = {
    v: 1,
    session: sessionId || 'unknown',
    cwd,
    seq,
    phase: 'idle',
    mood: 'neutral',
    contextPct: s.contextPct,
    tasks: null,
    helpers: [],
    filesChanged: 0,
    turnStartedAt: null,
  }
  await $.http.fetch(LIVE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: 700,
  })
}

function cancelTimers(): void {
  for (const t of [postTimer, fadeTimer, errorTimer, idleTimer, refreshTimer, stillTimer, stopTimer, owedTimer, waitTimer, dozeTimer]) t?.cancel()
  postTimer = fadeTimer = errorTimer = idleTimer = refreshTimer = stillTimer = stopTimer = owedTimer = waitTimer = dozeTimer = undefined
  dropHeld()
  stopTick()
}

/** Forget a held-back step phrase: a newer one was shown, or the turn moved on. */
function dropHeld(): void {
  heldTimer?.cancel()
  heldTimer = undefined
  heldNow = undefined
}

/**
 * A phrase came while the current one is younger than 1.5 s: keep it, and
 * show it once the current one is old enough, if the turn is still busy and
 * nothing newer replaced it. One timer: a later held phrase replaces this one.
 */
function holdPhrase($: E$, phrase: string, waitMs: number, turn: number): void {
  heldNow = { phrase, turn }
  if (heldTimer) return // already due: it shows the newest held phrase
  heldTimer = $.clock.after(Math.max(0, waitMs), () => {
    heldTimer = undefined
    const held = heldNow
    heldNow = undefined
    if (!held) return
    void (async () => {
      const at = await now($)
      await update($, live, (s): LiveState =>
        s.turn !== held.turn || (s.phase !== 'thinking' && s.phase !== 'working') || s.nowText === held.phrase
          ? s
          : { ...s, nowText: held.phrase, nowAt: at },
      )
    })().catch(() => {})
  })
}

/** Redraw this plugin's drawings once (a fresh clock), with no state change. */
function redraw($: E$): void {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // an older Claude Code: the next change redraws anyway
  }
}

/** One redraw a minute into a wait on the person, so the strip can say since when. */
function waitLater($: E$, since: number): void {
  waitTimer?.cancel()
  waitTimer = $.clock.after(WAIT_REDRAW_MS, () => {
    waitTimer = undefined
    void (async () => {
      const s = await read($, live)
      if (s.phase === 'waiting' && s.waitingSince === since) redraw($)
    })().catch(() => {})
  })
}

function stopWaitTimer(): void {
  waitTimer?.cancel()
  waitTimer = undefined
}

/** Ten quiet minutes after a turn ends, the idle crab dozes off (one redraw). */
function dozeLater($: E$, turn: number): void {
  dozeTimer?.cancel()
  dozeTimer = $.clock.after(DOZE_MS, () => {
    dozeTimer = undefined
    void update($, live, (s): LiveState => (s.turn !== turn || s.phase !== 'idle' || s.dozing === true ? s : { ...s, dozing: true })).catch(
      () => {},
    )
  })
}

/** Is /compact there to run? Asked once per session; a failed ask is asked again later. */
async function checkCompact($: E$): Promise<void> {
  if (canCompact !== undefined) return
  compactAsk ??= $.command.list().then(list => list.some(c => c.name === 'compact'))
  try {
    canCompact = await compactAsk
  } catch {
    compactAsk = undefined
  }
}

/** The "Make room" button: run /compact once; a second press while it runs does nothing. */
function makeRoom($: E$): void {
  if (isMakingRoom) return
  isMakingRoom = true
  try {
    void $.command
      .run({ command: 'compact' })
      .catch(() => {})
      .finally(() => {
        isMakingRoom = false
      })
  } catch {
    isMakingRoom = false
  }
}

// ---- what the session already holds

/** How full the chat is (percent), or null before the first reading. */
async function readContextPct($: E$): Promise<number | null> {
  try {
    const c = (await $.session.usage()).context
    if (typeof c.percent === 'number') return c.percent
    return typeof c.tokens === 'number' && c.window > 0 ? Math.round((c.tokens / c.window) * 100) : null
  } catch {
    return null
  }
}

/** True when the chat already has prompts (a resumed one). Unknown counts as no: the strip stays hidden. */
async function hasHistory($: E$): Promise<boolean> {
  try {
    return (await $.session.turns()) > 0
  } catch {
    return false
  }
}

// ---- timers

function stopTick(): void {
  tickTimer?.cancel()
  tickTimer = undefined
}

function syncTick($: E$, phase: Phase): void {
  if (isActive(phase)) {
    if (!tickTimer) tickTimer = $.clock.every(1000, () => void update($, tick, n => (n + 1) % 1_000_000).catch(() => {}))
  } else stopTick()
}

function fadeLater($: E$, turn: number): void {
  fadeTimer?.cancel()
  fadeTimer = $.clock.after(DONE_FADE_MS, () => {
    fadeTimer = undefined
    void (async () => {
      let faded = false
      await update($, live, (s): LiveState => {
        if (s.phase !== 'done' || s.turn !== turn) return s
        faded = true
        return { ...s, phase: 'idle' }
      })
      if (faded) await post($)
    })().catch(() => {})
  })
}

/**
 * The Done hop and confetti play for 1.6 s. One redraw at 1.7 s, with a fresh
 * clock, draws the still crowned crab, so the panel stops repainting it.
 */
function stillLater($: E$, turn: number): void {
  stillTimer?.cancel()
  stillTimer = $.clock.after(DONE_STILL_MS, () => {
    stillTimer = undefined
    void (async () => {
      const s = await read($, live)
      if (s.phase === 'done' && s.turn === turn) await update($, tick, n => (n + 1) % 1_000_000)
    })().catch(() => {})
  })
}

/** "Stopped · as you asked" rests 20 s, then the plain resting strip. */
function unstopLater($: E$, turn: number): void {
  stopTimer?.cancel()
  stopTimer = $.clock.after(STOPPED_SHOW_MS, () => {
    stopTimer = undefined
    void (async () => {
      let isChanged = false
      await update($, live, (s): LiveState => {
        if (!s.stopped || s.turn !== turn) return s
        isChanged = true
        return { ...s, stopped: undefined }
      })
      if (isChanged) await post($)
    })().catch(() => {})
  })
}

function showError($: E$, text: string): void {
  errorTimer?.cancel()
  errorTimer = $.clock.after(ERROR_SHOW_MS, () => {
    errorTimer = undefined
    void update($, live, (s): LiveState => (s.phase === 'error' || s.errorText !== text ? s : { ...s, errorText: undefined })).catch(
      () => {},
    )
  })
}

async function refreshHelpers($: E$): Promise<void> {
  let infos: Awaited<ReturnType<E$['agent']['list']>> = []
  try {
    infos = await $.agent.list()
  } catch {
    return
  }
  const byId = new Map(infos.map(a => [a.id, a]))
  const at = await now($)
  const ended = new Set<string>()
  // What the companion is sent of each helper: post only when that moved.
  const posted = (list: Helper[]): string => list.map(x => `${x.id}:${x.status}:${x.tokens}`).join('|')
  const before = posted(await read($, helpers))
  await update($, helpers, (list): Helper[] => {
    let isChanged = false
    const next = list.map((x): Helper => {
      if (x.status !== 'running') return x
      const info = byId.get(x.agentId ?? x.id)
      if (!info) {
        const missed = (misses.get(x.id) ?? 0) + 1
        misses.set(x.id, missed)
        if (missed < HELPER_MISSES) return x
        // Gone from the list and no report came: close it, not "running" forever.
        misses.delete(x.id)
        autoClosed.add(x.id)
        ended.add(x.id)
        isChanged = true
        return { ...x, status: 'stopped', endedAt: at }
      }
      misses.delete(x.id)
      named.add(x.id)
      if (typeof info.tokenCount === 'number') listTokens.add(x.id)
      const status = helperStatusOf(info.taskStatus, info.status)
      const tokens = info.tokenCount ?? x.tokens
      const samples =
        info.tokenSamples && info.tokenSamples.length >= 2
          ? info.tokenSamples.slice(-24)
          : tokens !== x.tokens || x.samples.length === 0
            ? [...x.samples, tokens].slice(-24)
            : x.samples
      const label = firstLine(info.label)
      const activity = label && label !== x.title ? label : x.activity
      const out: Helper = {
        ...x,
        tokens,
        samples,
        status,
        model: x.model ?? info.model,
        cost: info.cost?.usd ?? x.cost,
        activity,
        ...(status !== 'running' ? { endedAt: x.endedAt ?? at } : {}),
      }
      if (status !== 'running') ended.add(x.id)
      if (JSON.stringify(out) !== JSON.stringify(x)) isChanged = true
      return out
    })
    return isChanged ? next : list
  })
  if (ended.size > 0) {
    helperDoneAt = await now($).catch(() => helperDoneAt)
    await syncCounts($)
  }
  if (helperAsk && ended.has(helperAsk.agentId)) await endHelperAsk($)
  for (const _id of ended) await post($, 'helper-done')
  const list = await read($, helpers)
  const tracked = list.filter(x => x.status === 'running')
  if (tracked.length === 0) {
    refreshTimer?.cancel()
    refreshTimer = undefined
  } else if (!tickTimer) {
    // Claude's own turn is over but a helper still runs: the one-second tick
    // is off, so move it here, so the pane's plain-text clock keeps going.
    // (The strip reads the tick only while Done, and a Done or idle strip
    // draws the same bytes again: no repaint.)
    await update($, tick, n => (n + 1) % 1_000_000)
  }
  // A helper that ended was posted above with its event; else post only a real change.
  if (ended.size === 0 && posted(list) !== before) await post($)
}

/**
 * At the end of Claude's own turn: close each running helper that can never
 * report (no agentId) or that $.agent.list() has never named, asked once more
 * now so a helper sent out a moment ago is not closed. agent.report stays the
 * main signal; this only stops a card saying "running" forever.
 */
async function closeUnreported($: E$): Promise<void> {
  const before = await read($, helpers)
  if (!before.some(x => x.status === 'running')) return
  let canList = true
  try {
    const ids = new Set((await $.agent.list()).map(a => a.id))
    for (const x of before) if (ids.has(x.agentId ?? x.id)) named.add(x.id)
  } catch {
    canList = false // no list to judge by: close only the ones with no agentId
  }
  const at = await now($)
  let closed = 0
  await update($, helpers, (list): Helper[] =>
    list.map((x): Helper => {
      if (x.status !== 'running') return x
      if (x.agentId !== undefined && (!canList || named.has(x.id))) return x
      closed += 1
      autoClosed.add(x.id)
      misses.delete(x.id)
      return { ...x, status: 'stopped', endedAt: at }
    }),
  )
  if (closed > 0) await syncCounts($)
  if (!(await read($, helpers)).some(x => x.status === 'running')) {
    refreshTimer?.cancel()
    refreshTimer = undefined
  }
}

function startRefresh($: E$): void {
  if (refreshTimer) return
  refreshTimer = $.clock.every(REFRESH_MS, () => void refreshHelpers($).catch(() => {}))
}

async function openPane($: E$): Promise<void> {
  try {
    await $.ui.open(isFullscreen === true ? { id: PANE, title: 'Helpers' } : { id: PANE, title: 'Helpers', rows: 12 })
  } catch {
    // a surface with no panes, or another plugin holds the id
  }
}

/**
 * Line 2 when a turn Claude Code starts by itself (a helper's finish note, no
 * typed prompt) goes on from the last one, else undefined (a fresh turn). It
 * goes on when the last turn ended with an answer CONTINUE_MS ago or less, or
 * ended while a helper still ran. Pure.
 */
export function continuePhrase(s: LiveState, list: Helper[], at: number, doneAt = 0): string | undefined {
  if ((s.phase !== 'done' && s.phase !== 'idle') || s.stopped === true) return undefined
  if (s.turnStartedAt === null || typeof s.lastTurnMs !== 'number' || !Number.isFinite(s.lastTurnMs)) return undefined
  const endAt = s.turnStartedAt + s.lastTurnMs
  const finished = doneAt > endAt || list.some(h => h.startedAt <= endAt && h.endedAt !== undefined && h.endedAt > endAt)
  const ranOn = finished || list.some(h => h.status === 'running' && h.startedAt <= endAt)
  if (!ranOn && at - endAt > CONTINUE_MS) return undefined
  return finished ? 'Reading what the helper found' : 'Picking up where it left off'
}

function dropHelperAsk(): void {
  helperAsk = undefined
  helperAskTimer?.cancel()
  helperAskTimer = undefined
}

/**
 * A helper asks the person (a permission prompt), even after Claude's own turn
 * is Done: Needs you, as a main wait. Not over a wait already shown.
 */
async function askFromHelper($: E$, ask: { agentId: string; text: string; since: number }): Promise<boolean> {
  let isNew = false
  await update($, live, (s): LiveState => {
    // Claude's own wait shows first. One that began after Done or idle is not
    // Claude's own (its session.state came before this): the helper's words win.
    if (s.phase === 'waiting' && helperAsk === undefined && s.beforeWait !== 'done' && s.beforeWait !== 'idle') return s
    isNew = s.phase !== 'waiting'
    return {
      ...s,
      phase: 'waiting',
      waitingFor: 'permission',
      waitingText: ask.text,
      waitingSince: s.phase === 'waiting' ? s.waitingSince ?? ask.since : ask.since,
      beforeWait: s.phase === 'waiting' ? s.beforeWait : s.phase,
      touched: true,
    }
  })
  const s = await read($, live)
  if (s.phase !== 'waiting' || s.waitingText !== ask.text) return false
  helperAsk = ask // the newest helper prompt: its answer ends the wait
  helperAskTimer?.cancel()
  helperAskTimer = $.clock.after(HELPER_ASK_MAX_MS, () => void endHelperAsk($).catch(() => {})) // never stuck
  syncTick($, 'waiting')
  if (isNew) waitLater($, ask.since)
  await post($, isNew ? 'needs-you' : undefined)
  return true
}

/** The helper's prompt is answered (or gone): back to what the strip showed before, Done with its same time. */
async function endHelperAsk($: E$, agentId?: string): Promise<boolean> {
  if (!helperAsk || (agentId !== undefined && helperAsk.agentId !== agentId)) return false
  dropHelperAsk()
  let back = undefined as Phase | undefined
  await update($, live, (s): LiveState => {
    if (s.phase !== 'waiting') return s
    back = s.beforeWait === undefined || s.beforeWait === 'waiting' ? 'idle' : s.beforeWait
    return { ...s, phase: back, waitingFor: undefined, waitingText: undefined, waitingSince: undefined, beforeWait: undefined }
  })
  if (back === undefined) return false
  stopWaitTimer()
  syncTick($, back)
  if (back === 'done') {
    const s = await read($, live)
    fadeLater($, s.turn)
    stillLater($, s.turn)
  }
  await post($)
  return true
}

/** A new turn of Claude's: the timer starts, the trail starts at Think. */
async function startTurn($: E$, text: string | undefined, fresh = text !== undefined): Promise<void> {
  const at = await now($)
  dropHelperAsk() // a new turn shows Claude's own work
  for (const t of [fadeTimer, idleTimer, stillTimer, stopTimer, waitTimer, dozeTimer]) t?.cancel()
  fadeTimer = idleTimer = stillTimer = stopTimer = waitTimer = dozeTimer = undefined
  dropHeld()
  const isFresh = fresh || freshNext
  freshNext = false
  let goesOn: string | undefined
  if (!isFresh) {
    try {
      goesOn = continuePhrase(await read($, live), await read($, helpers), at, helperDoneAt)
    } catch {
      goesOn = undefined // fail quiet: a fresh turn
    }
  }
  await update($, live, (s): LiveState => {
    // Same turn, gone on: keep the clock, files and trail from the typed prompt.
    if (goesOn !== undefined && s.turnStartedAt !== null && (s.phase === 'done' || s.phase === 'idle') && s.stopped !== true) {
      return {
        ...s,
        phase: 'thinking',
        waitingFor: undefined,
        waitingText: undefined,
        waitingSince: undefined,
        dozing: undefined,
        nowText: goesOn,
        nowAt: at,
        stopped: undefined,
        beforeWait: undefined,
        // lastTurnMs stays: if this goes-on turn ends with no answer, the last time is kept (turn.complete sets the full span)
        step: 'think',
        errorText: undefined,
        tasks: allDone(s.tasks) ? null : s.tasks,
        touched: true,
        turn: s.turn + 1,
      }
    }
    const mood = text === undefined ? { mood: s.mood, moodAge: s.moodAge } : moodFrom(text, s.mood, s.moodAge)
    return {
      ...s,
      ...mood,
      phase: 'thinking',
      waitingFor: undefined,
      waitingText: undefined,
      waitingSince: undefined,
      dozing: undefined,
      nowText: undefined,
      nowAt: undefined,
      stopped: undefined,
      beforeWait: undefined,
      turnStartedAt: at,
      lastTurnMs: undefined,
      step: 'think',
      stepsSeen: ['think'],
      files: [],
      errorText: undefined,
      tasks: allDone(s.tasks) ? null : s.tasks,
      touched: true,
      turn: s.turn + 1,
    }
  })
  await syncCounts($).catch(() => {}) // last turn's finished helpers drop off the chip
  syncTick($, 'thinking')
  await post($)
}


// ------------------------------------------------------------------ register

export const register: Register = on => {
  // ---- events

  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    sessionId = await $.session.id().catch(() => '')
    const contextPct = await readContextPct($)
    // A resumed chat shows the Ready strip at once; a brand-new one stays hidden.
    const resumed = await hasHistory($)
    cancelTimers()
    misses.clear()
    listTokens.clear()
    named.clear()
    autoClosed.clear()
    freshNext = false
    helperDoneAt = 0
    pending = undefined
    screenSeen = false
    screenCache = undefined
    owedLeft = OWED_MAX
    canCompact = undefined
    compactAsk = undefined
    if (contextPct !== null && contextPct >= ROOM_PCT) await checkCompact($).catch(() => {})
    dropHelperAsk()
    await update($, live, (): LiveState => ({ ...INITIAL, contextPct, touched: resumed }))
    await update($, helpers, () => [])
    await update($, counts, () => ({ running: 0, total: 0 }))
    if (resumed) dozeLater($, 0)
    try {
      await $.command.register({ name: 'helpers', description: 'Show the Helpers pane: the subagents Claude has sent out' })
    } catch {
      // the command is a nicety; the band's Helpers button opens the pane too
    }
    // A new session replaces whatever an old one left on the companion.
    await post($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    try {
      cancelTimers()
      // A post that fails from now on owes nothing: a catch-up must not bring
      // back the picture of a session that ended (a new one sets this again).
      owedLeft = 0
      await sendEnded($)
    } catch {
      // the companion is away, or the budget ran out: its 30-minute limit still applies
    }
    if (e.reason === 'clear') {
      // /clear: the process goes on under a new session id with no
      // session.start, so start this mod's picture over here.
      try {
        misses.clear()
        listTokens.clear()
        named.clear()
        autoClosed.clear()
        pending = undefined
        canCompact = undefined
        compactAsk = undefined
        owedLeft = OWED_MAX // the process goes on as a new session
        dropHelperAsk()
        await update($, live, (s): LiveState => ({ ...INITIAL, contextPct: s.contextPct }))
        await update($, helpers, () => [])
        await update($, counts, () => ({ running: 0, total: 0 }))
      } catch {
        // a reset is a nicety
      }
      sessionId = ''
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // /resume and /branch swap the chat inside this process: no session.start
  // comes, and Claude Code has reset $.state. Take up the new chat here.
  on('classic.SessionStart', { source: ['resume', 'fork'] }, async ($, e, next) => {
    try {
      sessionId = '' // the next post reads the new chat's id
      owedLeft = OWED_MAX // session.end stopped the catch-ups
      misses.clear()
      named.clear()
      listTokens.clear()
      autoClosed.clear()
      freshNext = false
      helperDoneAt = 0
      dropHelperAsk()
      const contextPct = await readContextPct($)
      if (contextPct !== null && contextPct >= ROOM_PCT) await checkCompact($).catch(() => {})
      let turn: number | undefined
      await update($, live, (s): LiveState => {
        if (isActive(s.phase)) return s
        turn = s.turn
        return { ...s, contextPct: contextPct ?? s.contextPct, touched: true }
      })
      if (turn !== undefined) dozeLater($, turn)
      await post($)
    } catch {
      // observe only
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // A screen joined (say the VS Code panel, after a start with none): look
  // again, and send the current picture once so it does not wait for a change.
  on('session.attach', async ($, e, next) => {
    try {
      screenCache = undefined
      // Someone came back to look: the crab wakes, and may doze off again later.
      let turn: number | undefined
      await update($, live, (s): LiveState => {
        if (s.phase !== 'idle' || !s.touched) return s
        turn = s.turn
        return s.dozing === true ? { ...s, dozing: undefined } : s
      })
      if (turn !== undefined) dozeLater($, turn)
      await post($)
    } catch {
      // observe only
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'helpers' }, async $ => {
    await openPane($)
    return { text: 'Helpers pane opened.' }
  })

  on('prompt.submit', async ($, e, next) => {
    try {
      const s = await read($, live)
      const typed = isTypedByPerson(e)
      if (e.turnId !== undefined && isActive(s.phase)) {
        // Typed while Claude works: it joins the running turn; only the mood moves.
        if (typed) {
          freshNext = true // when it runs as its own turn, that turn is the person's
          await update($, live, (x): LiveState => ({ ...x, ...moodFrom(e.text, x.mood, x.moodAge) }))
          await post($)
        }
      } else if (e.command === undefined) {
        // A notification or a peer's message starts a turn too, but its words are not the person's.
        await startTurn($, typed ? e.text : undefined, typed)
      } else if (typed) {
        freshNext = true // a typed command that runs a model turn starts a fresh one
      }
    } catch {
      // the prompt goes on whatever happens here
    }
    return next(e)
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  // A turn starts. Usually prompt.submit already started the strip's turn; a
  // prompt typed while Claude worked joins that turn and gets no
  // prompt.submit turn of its own, so when it runs as the next turn, the
  // strip starts over here (timer, files, step trail). The mood was set at
  // prompt.submit. Observe only.
  on('turn.start', async ($, e, next) => {
    const r = await next(e)
    try {
      if (e.agentId === undefined) {
        const s = await read($, live)
        if (!isActive(s.phase)) await startTurn($, undefined)
      }
    } catch {
      // the turn goes on whatever happens here
    }
    return r
  }).catch(($, e, next) => next(e))

  on('session.state', async ($, e, next) => {
    try {
      if (e.status === 'waiting') {
        let isNew = false
        const at = await now($)
        const waitingFor = waitingFrom(e.waitingFor)
        const asked = pending ? waitPhrase(pending.tool, pending.input, waitingFor) : undefined
        await update($, live, (s): LiveState => {
          isNew = s.phase !== 'waiting'
          return {
            ...s,
            phase: 'waiting',
            waitingFor,
            waitingText: helperAsk !== undefined && s.phase === 'waiting' ? s.waitingText : asked, // a helper's prompt keeps its words
            waitingSince: s.phase === 'waiting' ? s.waitingSince ?? at : at,
            beforeWait: s.phase === 'waiting' ? s.beforeWait : s.phase,
            turnStartedAt: s.turnStartedAt ?? null,
            touched: true,
          }
        })
        syncTick($, 'waiting')
        if (isNew) waitLater($, at)
        await post($, isNew ? 'needs-you' : undefined)
      } else if (e.status === 'busy' && (await endHelperAsk($))) {
        // a helper's prompt was answered: the strip is back as it was (Done stays Done)
      } else if (e.status === 'busy') {
        const s = await read($, live)
        if (s.phase === 'waiting') {
          const back: Phase = s.beforeWait === 'working' ? 'working' : s.stepsSeen.length > 1 ? 'working' : 'thinking'
          await update($, live, (x): LiveState => ({
            ...x,
            phase: back,
            waitingFor: undefined,
            waitingText: undefined,
            waitingSince: undefined,
            beforeWait: undefined,
          }))
          stopWaitTimer()
          syncTick($, back)
          await post($)
        } else if (!isActive(s.phase) && !(await read($, helpers)).some(h => h.status === 'running')) {
          // Busy with no turn shown: a turn with no prompt.submit. While a helper
          // runs, busy can be the helper's own work (after the person answered
          // its prompt): Claude's real turn still comes through turn.start.
          await startTurn($, undefined)
        }
      } else {
        // idle: turn.complete settles the phase; if it never comes (a command
        // that ran no model turn), go quiet after a short grace.
        await endHelperAsk($) // a helper's prompt is over too
        const s = await read($, live)
        if (isActive(s.phase)) {
          const turn = s.turn
          idleTimer?.cancel()
          idleTimer = $.clock.after(IDLE_GRACE_MS, () => {
            idleTimer = undefined
            void (async () => {
              let isChanged = false
              await update($, live, (x): LiveState => {
                if (!isActive(x.phase) || x.turn !== turn) return x
                isChanged = true
                return {
                  ...x,
                  phase: 'idle',
                  waitingFor: undefined,
                  waitingText: undefined,
                  waitingSince: undefined,
                  nowText: undefined,
                  beforeWait: undefined,
                }
              })
              if (isChanged) {
                dropHeld()
                stopWaitTimer()
                syncTick($, 'idle')
                dozeLater($, turn)
                await post($)
              }
            })().catch(() => {})
          })
        }
      }
    } catch {
      // observe only
    }
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    try {
      if (e.changed.includes('context')) {
        const c = e.context
        const pct =
          typeof c.percent === 'number'
            ? c.percent
            : typeof c.tokens === 'number' && c.window > 0
              ? Math.round((c.tokens / c.window) * 100)
              : null
        if (pct !== null) {
          // Nearly full: learn (once a session) whether "Make room" can run /compact.
          if (pct >= ROOM_PCT) await checkCompact($).catch(() => {})
          await update($, live, (s): LiveState => (s.contextPct === pct ? s : { ...s, contextPct: pct }))
          await post($)
        }
      }
    } catch {
      // observe only
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const isMain = e.agentId === undefined
    let taskEvent: LiveEvent | undefined
    const input = e as unknown as Record<string, unknown>
    const mine = isMain ? { tool, input } : undefined
    if (mine) pending = mine
    try {
      if (!isMain) await endHelperAsk($, e.agentId) // the helper goes on: its prompt was answered
      const step = stepOf(tool)
      const at = await now($)
      const path =
        typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : undefined
      const phrase = isMain ? nowPhrase(tool, input) : undefined
      let hold: { phrase: string; waitMs: number; turn: number } | undefined
      let isPhraseSettled = false
      await update($, live, (s): LiveState => {
        hold = undefined
        isPhraseSettled = false
        let out: LiveState = { ...s, touched: true }
        if (isMain && s.phase !== 'waiting') {
          out.phase = 'working'
          if (out.turnStartedAt === null) out.turnStartedAt = at
          if (step) {
            out.step = step
            out.stepsSeen = addStep(s.stepsSeen, step)
          }
        }
        // A new phrase replaces one at least 1.5 s old, so the words do not
        // flicker; a newer one is held back and shown when that one is old enough.
        if (phrase !== undefined) {
          if (phrase === s.nowText) isPhraseSettled = true
          else if (s.nowAt === undefined || s.nowText === undefined || at - s.nowAt >= NOW_HOLD_MS) {
            out.nowText = phrase
            out.nowAt = at
            isPhraseSettled = true
          } else hold = { phrase, waitMs: NOW_HOLD_MS - (at - s.nowAt), turn: s.turn }
        }
        if (EDIT_TOOLS.has(tool) && path && !s.files.includes(path)) out.files = [...s.files, path]
        // A helper's own to-do list is private to it: only Claude's list is drawn.
        if (isMain && tool === 'TodoWrite' && Array.isArray(input.todos)) {
          const todos = input.todos as { content?: string; status?: string; activeForm?: string }[]
          const tasks: TaskItem[] = todos.map(t => ({
            label: (t.status === 'in_progress' ? t.activeForm || t.content : t.content || t.activeForm) ?? 'Task',
            status: t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending',
          }))
          if (doneCount(tasks) > doneCount(s.tasks) && s.tasks !== null) taskEvent = 'task-done'
          out = { ...out, tasks: tasks.length > 0 ? tasks : null }
        }
        if (isMain && tool === 'TaskUpdate' && typeof input.taskId === 'string' && s.tasks) {
          const id = input.taskId
          const status = input.status as string | undefined
          if (status === 'deleted') {
            const left = s.tasks.filter(t => t.id !== id)
            out = { ...out, tasks: left.length > 0 ? left : null }
          } else {
            const tasks = s.tasks.map(t => {
              if (t.id !== id) return t
              const st = status === 'completed' || status === 'in_progress' || status === 'pending' ? status : t.status
              const subject = typeof input.subject === 'string' ? input.subject : t.label
              const label = st === 'in_progress' && typeof input.activeForm === 'string' ? input.activeForm : subject
              return { ...t, status: st, label }
            })
            if (doneCount(tasks) > doneCount(s.tasks)) taskEvent = 'task-done'
            out = { ...out, tasks }
          }
        }
        return out
      })
      const held = hold as { phrase: string; waitMs: number; turn: number } | undefined
      if (held) holdPhrase($, held.phrase, held.waitMs, held.turn)
      else if (isPhraseSettled) dropHeld() // the newest phrase is on show: an older held one is stale
      syncTick($, (await read($, live)).phase)
      await post($, taskEvent)
    } catch {
      // never stand in the way of a tool call
    }

    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } finally {
      if (mine && pending === mine) pending = undefined
    }

    try {
      if (!isMain) await endHelperAsk($, e.agentId) // the asked step ran or was refused: answered
      if (ran.deny === undefined && ran.isError === true) {
        const text = snagText(tool, input) // plain words, never the tool's name
        await update($, live, (s): LiveState => ({ ...s, errorText: text }))
        showError($, text)
        await post($)
      } else if (isMain && ran.deny === undefined && TASK_TOOLS.has(tool)) {
        const result = ran.result as Record<string, unknown> | undefined
        if (tool === 'TaskCreate' && result && typeof result.task === 'object' && result.task !== null) {
          const task = result.task as { id?: string; subject?: string }
          const label = task.subject ?? (typeof input.subject === 'string' ? input.subject : 'Task')
          await update($, live, (s): LiveState => ({
            ...s,
            tasks: [...(s.tasks ?? []).filter(t => t.id !== task.id), { id: task.id, label, status: 'pending' }],
          }))
          await post($)
        } else if (tool === 'TaskList' && result && Array.isArray(result.tasks)) {
          const items = result.tasks as { id: string; subject: string; status: TaskItem['status'] }[]
          await update($, live, (s): LiveState => {
            const old = new Map((s.tasks ?? []).map(t => [t.id, t]))
            const tasks: TaskItem[] = items.map(t => ({
              id: t.id,
              status: t.status,
              label: t.status === 'in_progress' ? old.get(t.id)?.label ?? t.subject : t.subject,
            }))
            return { ...s, tasks: tasks.length > 0 ? tasks : null }
          })
          await post($)
        }
      }
    } catch {
      // the result goes back as it came
    }
    return ran
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  // A helper (an event with agent_id) asks for permission: the person blocks
  // the work now, even after Claude's own turn is Done. Observe only: the
  // request goes on first and is never answered here.
  on('classic.PermissionRequest', async ($, e, next) => {
    const r = await next(e)
    try {
      const agentId = e.agent_id
      // Answered below (a settings hook or mod): no prompt shows.
      if (typeof agentId === 'string' && agentId !== '' && r?.decision === undefined && r?.block === undefined) {
        const input = e.tool_input !== null && typeof e.tool_input === 'object' ? (e.tool_input as Record<string, unknown>) : {}
        const asked = waitPhrase(String(e.tool_name), input, 'permission') ?? 'OK to go ahead?'
        await askFromHelper($, { agentId, text: `A helper asks: ${asked}`, since: await now($) })
      }
    } catch {
      // the request goes on whatever happens here
    }
    return r
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    try {
      if (r.deny === undefined) {
        const at = await now($)
        const helper: Helper = {
          id: r.agentId ?? (e.tool_use_id || `helper-${at}`),
          agentId: r.agentId,
          title: firstLine(e.description, 60) ?? 'Helper',
          role: roleFrom(e.subagentType, e.description),
          type: e.subagentType,
          model: r.model,
          status: 'running',
          startedAt: at,
          tokens: 0,
          samples: [],
        }
        await update($, helpers, (list): Helper[] => [...list.filter(x => x.id !== helper.id), helper].slice(-MAX_HELPERS))
        let shouldOpen = false
        await update($, live, (s): LiveState => {
          shouldOpen = s.paneTurn !== s.turn
          return shouldOpen ? { ...s, paneTurn: s.turn, touched: true } : { ...s, touched: true }
        })
        // Unasked, the pane opens only where it docks beside the chat. In the
        // narrow VS Code panel, or the terminal's main screen, it would push
        // the chat away: there the band's "Helpers" button and /helpers open it.
        if (shouldOpen && isFullscreen === true) void openPane($)
        await syncCounts($)
        startRefresh($)
        await post($, 'helper-start')
      }
    } catch {
      // the helper runs whatever happens here
    }
    return r
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  on('agent.report', async ($, e, next) => {
    try {
      await endHelperAsk($, e.agentId) // a helper that finished asks nothing more
      const at = await now($)
      const status: HelperStatus = e.status === 'completed' ? 'done' : e.status
      // What it found, for its card only (never posted).
      const found = foundFrom(e.status, e.text)
      let isChanged = false
      await update($, helpers, (list): Helper[] => {
        let isListChanged = false
        const settled = list.map(x => {
          if ((x.agentId ?? x.id) !== e.agentId) return x
          let out = x
          // A helper this mod closed for want of news may still report: the report wins.
          if ((x.status === 'running' || autoClosed.has(x.id)) && x.status !== status) {
            isChanged = true
            autoClosed.delete(x.id)
            out = { ...out, status, endedAt: x.status === 'running' ? at : x.endedAt ?? at }
          }
          // The list may have settled it first: the report still says what it found.
          const fits = e.status === 'completed' ? out.status === 'done' : out.status !== 'done'
          if (found !== undefined && fits && out.found !== found) out = { ...out, found }
          if (out !== x) isListChanged = true
          return out
        })
        return isListChanged ? settled : list
      })
      if (isChanged) {
        helperDoneAt = at
        await syncCounts($)
        await post($, 'helper-done')
      }
    } catch {
      // the report goes on
    }
    return next(e)
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  on('turn.complete', async ($, e, next) => {
    try {
      if (e.agentId !== undefined) {
        const u = e.usage
        if (u) {
          // $.agent.list()'s tokenCount is the one measure shown. Only a helper
          // the list never counted falls back to summing its turns' usage.
          const add = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
          await update($, helpers, (list): Helper[] =>
            list.map(x => {
              if ((x.agentId ?? x.id) !== e.agentId) return x
              if (listTokens.has(x.id)) return x.model ? x : { ...x, model: u.model }
              return { ...x, tokens: x.tokens + add, samples: [...x.samples, x.tokens + add].slice(-24), model: x.model ?? u.model }
            }),
          )
          await post($)
        }
      } else {
        const at = await now($)
        idleTimer?.cancel()
        idleTimer = undefined
        pending = undefined
        const asking = helperAsk
        dropHelperAsk()
        dropHeld()
        stopWaitTimer()
        await closeUnreported($).catch(() => {})
        const s = await read($, live)
        dozeLater($, s.turn)
        if (e.reason === 'answer') {
          const lastTurnMs = s.turnStartedAt !== null ? Math.max(0, at - s.turnStartedAt) : e.durationMs
          const isAllDone = allDone(s.tasks) && (s.tasks?.length ?? 0) >= 2
          await update($, live, (x): LiveState => ({
            ...x,
            phase: 'done',
            waitingFor: undefined,
            waitingText: undefined,
            waitingSince: undefined,
            dozing: undefined,
            nowText: undefined,
            nowAt: undefined,
            beforeWait: undefined,
            lastTurnMs,
            step: 'reply',
            stepsSeen: addStep(x.stepsSeen, 'reply'),
            touched: true,
          }))
          syncTick($, 'done')
          fadeLater($, s.turn)
          stillLater($, s.turn)
          await post($, isAllDone ? 'tasks-done' : 'reply-done')
          // A helper's prompt is still up: Needs you again, Done shows once it is answered.
          if (asking) await askFromHelper($, asking)
        } else if (e.reason === 'aborted') {
          // The person pressed Stop: that is their choice, not a failure.
          // A calm grey idle, no event (no red wash, no status-bar cue).
          await update($, live, (x): LiveState => ({
            ...x,
            phase: 'idle',
            stopped: true,
            waitingFor: undefined,
            waitingText: undefined,
            waitingSince: undefined,
            dozing: undefined,
            nowText: undefined,
            nowAt: undefined,
            beforeWait: undefined,
            errorText: undefined,
            lastTurnMs: undefined,
            files: [],
            touched: true,
          }))
          errorTimer?.cancel()
          errorTimer = undefined
          syncTick($, 'idle')
          unstopLater($, s.turn)
          await post($)
        } else {
          const errorText = e.reason === 'refusal' ? 'Claude could not help with that' : 'the request failed'
          await update($, live, (x): LiveState => ({
            ...x,
            phase: 'error',
            waitingFor: undefined,
            waitingText: undefined,
            waitingSince: undefined,
            dozing: undefined,
            nowText: undefined,
            nowAt: undefined,
            beforeWait: undefined,
            errorText,
            lastTurnMs: x.turnStartedAt !== null ? Math.max(0, at - x.turnStartedAt) : e.durationMs,
            touched: true,
          }))
          syncTick($, 'error')
          await post($, 'error')
        }
      }
    } catch {
      // the answer stands as it came
    }
    return next(e)
  })

  // ---- drawing (read only: no state is written here)

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface) screenSeen = true // this session draws somewhere: posts are seen
    // Read before any early return: a hidden band still says whether panes dock.
    if (e.viewport?.isFullscreen !== undefined) isFullscreen = e.viewport.isFullscreen
    if (e.props.hasSurvey) return next(e)
    const s = await read($, live)
    if (s.phase === 'idle' && !s.touched) return next(e)
    const c = await read($, counts)

    if (e.surface === 'terminal') {
      await read($, tick) // redraw the terminal's timer once a second while busy
      const m = stripModel(s, c, await now($), sessionId || undefined)
      const { Box, Text, Progress } = $.ui.resolve(e)
      const colour = s.mood === 'bad' && s.phase !== 'error' ? STATE_COLOURS.bad : STATE_COLOURS[s.phase]
      // Idle: awake at "your turn" (›), asleep (z) only after ten quiet minutes.
      const mark = m.stopped ? '‖' : { idle: m.dozing ? 'z' : '›', thinking: '…', working: '»', waiting: '!', done: '✓', error: '×' }[s.phase]
      const running = m.helpers.running
      const total = m.tasks?.length ?? 0
      return (
        <Box flexDirection="column">
          <Text color={colour} bold={s.phase !== 'idle'} dimColor={s.phase === 'idle'}>
            {mark} {headline(m)}
            {running > 0 ? ` · ${running} helper${running === 1 ? '' : 's'}` : ''}
          </Text>
          {s.phase !== 'idle' && total > 0 && (
            <Progress
              label={subline(m)}
              value={m.tasks ? m.tasks.filter(t => t.status === 'completed').length : 0}
              max={total}
              valueText={`${m.tasks ? m.tasks.filter(t => t.status === 'completed').length : 0} of ${total} done`}
              color={colour}
            />
          )}
          {s.phase !== 'idle' && total === 0 && m.stepsSeen.length > 0 && !m.errorText && <Text dimColor>{subline(m)}</Text>}
          {/* A step that failed while Claude works on is a calm note; red is for a turn that ended in error. */}
          {isActive(s.phase) && s.phase !== 'waiting' && m.errorText && <Text dimColor>× {m.errorText}</Text>}
        </Box>
      )
    }

    // While Done, the tick moves once, 1.7 s in (stillLater): this redraw,
    // with a fresh clock, draws the still crab. Busy phases never read it here.
    if (s.phase === 'done') await read($, tick)
    const m = stripModel(s, c, await now($), sessionId || undefined)
    const art = stripSvg(m, { width: artWidth(e.props.bodyColumns, e.viewport?.columns) })
    const { Box, Svg, Button } = $.ui.resolve(e)
    // "Make room": the chat is nearly full and Claude is not mid-turn.
    const canMakeRoom = canCompact === true && (s.contextPct ?? 0) >= ROOM_PCT && (s.phase === 'idle' || s.phase === 'done')
    return (
      <Box flexDirection="column">
        <Svg source={art.svg} alt={art.alt} />
        {(c.total > 0 || canMakeRoom) && (
          <Box flexDirection="row" gap={1}>
            {c.total > 0 && (
              <Button key="helpers" label={c.running > 0 ? `Helpers · ${c.running} working` : 'Helpers'} onPress={() => openPane($)} />
            )}
            {canMakeRoom && <Button key="room" label="Make room" onPress={() => makeRoom($)} />}
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface) screenSeen = true
    const list = await read($, helpers)
    if (e.viewport?.isFullscreen !== undefined) isFullscreen = e.viewport.isFullscreen
    // A running card's clock is plain text (the card is a still picture): while
    // one runs, the one-second tick redraws the pane so the clock moves even
    // when its tokens do not. Finished cards come out byte for byte the same.
    if (list.some(x => x.status === 'running')) await read($, tick)
    // A helper waiting on the person's answer: its card says so (amber, still).
    // Reading the strip state redraws the pane when that wait starts or ends.
    const ask = (await read($, live)).phase === 'waiting' ? helperAsk : undefined
    const cardOf = <T extends { status: string; id: string; agentId?: string }>(x: T): T =>
      ask && x.status === 'running' && (x.agentId ?? x.id) === ask.agentId
        ? { ...x, waiting: true, waitingText: ask.text.replace(/^A helper asks: /, '') }
        : x
    const at = await now($)
    const shown = [...list].reverse().slice(0, MAX_CARDS).map(cardOf)

    if (e.surface === 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      const running = list.filter(x => x.status === 'running').length
      const word = { running: 'working', done: 'done', failed: 'failed', stopped: 'stopped' } as const
      return (
        <Box flexDirection="column">
          {list.length === 0 && <Text dimColor>No helpers yet. They show here when Claude sends some out.</Text>}
          {list.length > 0 && (
            <Text bold>
              {running} working · {list.length - running} finished
            </Text>
          )}
          {shown.map(x => (
            <Text color={x.status === 'running' ? STATE_COLOURS.working : x.status === 'done' ? STATE_COLOURS.done : x.status === 'stopped' ? STATE_COLOURS.idle : STATE_COLOURS.error}>
              {x.title} · {shortModel(x.model)} · {fmtClock((x.endedAt ?? at) - x.startedAt)} · {fmtTokens(x.tokens)} tokens ·{' '}
              {word[x.status]}
              {x.status !== 'running' && x.found ? ` · ${x.found}` : ''}
              {'waiting' in x && x.waiting ? ' · needs you' : ''}
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Svg, Text } = $.ui.resolve(e)
    const width = artWidth(e.props.bodyColumns, e.viewport?.columns)
    if (list.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No helpers yet. They show here when Claude sends some out.</Text>
        </Box>
      )
    }
    const header = helpersHeaderSvg(list.map(cardOf), { width })
    return (
      <Box flexDirection="column">
        <Svg source={header.svg} alt={header.alt} />
        {shown.map(x => {
          const card = helperCardSvg(x, { width, now: at })
          return <Svg source={card.svg} alt={card.alt} />
        })}
      </Box>
    )
  })
}
