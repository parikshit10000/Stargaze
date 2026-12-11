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
const ERROR_SHOW_MS = 6_000
const REFRESH_MS = 2_000
const IDLE_GRACE_MS = 1_500
const MAX_HELPERS = 30
const MAX_CARDS = 8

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
const live = atom({ plugin: 'live-feedback', key: 'live' } as const, INITIAL, { shape: 'live-1' })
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

const BAD_WORDS =
  /\b(no|wrong|still (broken|failing|not)|doesn['’]t work|didn['’]t work|not working|again|ugh|why (is|does|did)|broken|undo|revert)\b/i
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
  if (BAD_WORDS.test(text)) return { mood: 'bad', moodAge: 0 }
  if (GOOD_WORDS.test(text)) return { mood: 'good', moodAge: 0 }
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

/** The strip's data, as art.ts draws it. */
export function stripModel(s: LiveState, c: { running: number; total: number }, now: number): StripModel {
  return {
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
  switch (m.phase) {
    case 'thinking':
      return `Thinking${since}`
    case 'working':
      return `Working${since}`
    case 'waiting':
      return m.waitingFor === 'permission'
        ? 'Needs you · approve a step'
        : m.waitingFor === 'question'
          ? 'Needs you · answer a question'
          : 'Needs you'
    case 'done': {
      const took = m.lastTurnMs === undefined ? '' : ` · took ${fmtClock(m.lastTurnMs)}`
      const files = m.filesChanged > 0 ? ` · ${m.filesChanged} file${m.filesChanged === 1 ? '' : 's'} changed` : ''
      return `Done${took}${files}`
    }
    case 'error':
      return `Something went wrong${m.errorText ? ` · ${m.errorText}` : ''}`
    default:
      return 'Resting'
  }
}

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

function artWidth(columns: number | undefined): number {
  return clamp(Math.round((columns ?? 60) * 7.2), 280, 900)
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
let isFullscreen: boolean | undefined
const misses = new Map<string, number>()
// Helpers whose token count came from $.agent.list(); their turn usage is not
// added on top (two different measures), see turn.complete.
const listTokens = new Set<string>()

async function now($: E$): Promise<number> {
  try {
    return await $.clock.now()
  } catch {
    return Date.now()
  }
}

// ---- posting to the companion: fire-and-forget, coalesced, quiet when absent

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
  if (event) payload.event = event
  return payload
}

async function sendNow($: E$, event?: LiveEvent): Promise<void> {
  const at = await now($)
  if (at < downUntil) return // the companion is away: try again at most every 10 s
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
      downUntil = r.status >= 200 && r.status < 500 ? 0 : at + RETRY_MS
    })
    .catch(() => {
      downUntil = at + RETRY_MS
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

/** Keep the band's helper counts in step with the list; writes only on a change. */
async function syncCounts($: E$): Promise<void> {
  const list = await read($, helpers)
  const running = list.filter(x => x.status === 'running').length
  const total = list.length
  await update($, counts, c => (c.running === running && c.total === total ? c : { running, total }))
}

/**
 * The session is over (closed, /clear, exit): tell the companion at once,
 * awaited, inside session.end's short budget, so "Needs you" and the sky's
 * glow do not linger for the server's 30 minutes.
 */
async function sendEnded($: E$): Promise<void> {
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
  for (const t of [postTimer, fadeTimer, errorTimer, idleTimer, refreshTimer]) t?.cancel()
  postTimer = fadeTimer = errorTimer = idleTimer = refreshTimer = undefined
  stopTick()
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
  await update($, helpers, (list): Helper[] => {
    let isChanged = false
    const next = list.map(x => {
      if (x.status !== 'running') return x
      const info = byId.get(x.agentId ?? x.id)
      if (!info) {
        misses.set(x.id, (misses.get(x.id) ?? 0) + 1)
        return x
      }
      misses.delete(x.id)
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
  if (ended.size > 0) await syncCounts($)
  for (const _id of ended) await post($, 'helper-done')
  const list = await read($, helpers)
  const tracked = list.filter(x => x.status === 'running' && (misses.get(x.id) ?? 0) < 5)
  if (tracked.length === 0) {
    refreshTimer?.cancel()
    refreshTimer = undefined
  }
  if (ended.size === 0) await post($)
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

/** A new turn of Claude's: the timer starts, the trail starts at Think. */
async function startTurn($: E$, text: string | undefined): Promise<void> {
  const at = await now($)
  fadeTimer?.cancel()
  fadeTimer = undefined
  idleTimer?.cancel()
  idleTimer = undefined
  await update($, live, (s): LiveState => {
    const mood = text === undefined ? { mood: s.mood, moodAge: s.moodAge } : moodFrom(text, s.mood, s.moodAge)
    return {
      ...s,
      ...mood,
      phase: 'thinking',
      waitingFor: undefined,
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
  syncTick($, 'thinking')
  await post($)
}


// ------------------------------------------------------------------ register

export const register: Register = on => {
  // ---- events

  on('session.start', async ($, e, next) => {
    cwd = e.cwd
    sessionId = await $.session.id().catch(() => '')
    let contextPct: number | null = null
    try {
      const usage = await $.session.usage()
      const c = usage.context
      contextPct =
        typeof c.percent === 'number'
          ? c.percent
          : typeof c.tokens === 'number' && c.window > 0
            ? Math.round((c.tokens / c.window) * 100)
            : null
    } catch {
      // no reading yet
    }
    cancelTimers()
    misses.clear()
    listTokens.clear()
    await update($, live, (): LiveState => ({ ...INITIAL, contextPct }))
    await update($, helpers, () => [])
    await update($, counts, () => ({ running: 0, total: 0 }))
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
          await update($, live, (x): LiveState => ({ ...x, ...moodFrom(e.text, x.mood, x.moodAge) }))
          await post($)
        }
      } else if (e.command === undefined) {
        // A notification or a peer's message starts a turn too, but its words are not the person's.
        await startTurn($, typed ? e.text : undefined)
      }
    } catch {
      // the prompt goes on whatever happens here
    }
    return next(e)
  }).catch(($, e, next) => next(e)) // observe only: a failure here never blocks the event

  on('session.state', async ($, e, next) => {
    try {
      if (e.status === 'waiting') {
        let isNew = false
        await update($, live, (s): LiveState => {
          isNew = s.phase !== 'waiting'
          return {
            ...s,
            phase: 'waiting',
            waitingFor: waitingFrom(e.waitingFor),
            beforeWait: s.phase === 'waiting' ? s.beforeWait : s.phase,
            turnStartedAt: s.turnStartedAt ?? null,
            touched: true,
          }
        })
        syncTick($, 'waiting')
        await post($, isNew ? 'needs-you' : undefined)
      } else if (e.status === 'busy') {
        const s = await read($, live)
        if (s.phase === 'waiting') {
          const back: Phase = s.beforeWait === 'working' ? 'working' : s.stepsSeen.length > 1 ? 'working' : 'thinking'
          await update($, live, (x): LiveState => ({ ...x, phase: back, waitingFor: undefined, beforeWait: undefined }))
          syncTick($, back)
          await post($)
        } else if (!isActive(s.phase)) {
          await startTurn($, undefined)
        }
      } else {
        // idle: turn.complete settles the phase; if it never comes (a command
        // that ran no model turn), go quiet after a short grace.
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
                return { ...x, phase: 'idle', waitingFor: undefined, beforeWait: undefined }
              })
              if (isChanged) {
                syncTick($, 'idle')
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
    try {
      const step = stepOf(tool)
      const input = e as unknown as Record<string, unknown>
      const at = await now($)
      const path =
        typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : undefined
      await update($, live, (s): LiveState => {
        let out: LiveState = { ...s, touched: true }
        if (isMain && s.phase !== 'waiting') {
          out.phase = 'working'
          if (out.turnStartedAt === null) out.turnStartedAt = at
          if (step) {
            out.step = step
            out.stepsSeen = addStep(s.stepsSeen, step)
          }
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
        if (tool === 'TaskUpdate' && typeof input.taskId === 'string' && s.tasks) {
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
      syncTick($, (await read($, live)).phase)
      await post($, taskEvent)
    } catch {
      // never stand in the way of a tool call
    }

    const ran = await next(e)

    try {
      if (ran.deny === undefined && ran.isError === true) {
        const text = `A step failed: ${tool}`
        await update($, live, (s): LiveState => ({ ...s, errorText: text }))
        showError($, text)
        await post($)
      } else if (ran.deny === undefined && TASK_TOOLS.has(tool)) {
        const result = ran.result as Record<string, unknown> | undefined
        const input = e as unknown as Record<string, unknown>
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
        if (shouldOpen) void openPane($)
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
      const at = await now($)
      const status: HelperStatus = e.status === 'completed' ? 'done' : e.status
      let isChanged = false
      await update($, helpers, (list): Helper[] =>
        list.map(x => {
          if ((x.agentId ?? x.id) !== e.agentId || x.status !== 'running') return x
          isChanged = true
          return { ...x, status, endedAt: at }
        }),
      )
      if (isChanged) {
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
        const s = await read($, live)
        if (e.reason === 'answer') {
          const lastTurnMs = s.turnStartedAt !== null ? Math.max(0, at - s.turnStartedAt) : e.durationMs
          const isAllDone = allDone(s.tasks) && (s.tasks?.length ?? 0) >= 2
          await update($, live, (x): LiveState => ({
            ...x,
            phase: 'done',
            waitingFor: undefined,
            beforeWait: undefined,
            lastTurnMs,
            step: 'reply',
            stepsSeen: addStep(x.stepsSeen, 'reply'),
            touched: true,
          }))
          syncTick($, 'done')
          fadeLater($, s.turn)
          await post($, isAllDone ? 'tasks-done' : 'reply-done')
        } else {
          const errorText =
            e.reason === 'aborted' ? 'it was stopped' : e.reason === 'refusal' ? 'Claude could not help with that' : 'the request failed'
          await update($, live, (x): LiveState => ({
            ...x,
            phase: 'error',
            waitingFor: undefined,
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
    if (e.props.hasSurvey) return next(e)
    const s = await read($, live)
    if (s.phase === 'idle' && !s.touched) return next(e)
    const c = await read($, counts)
    const columns = e.props.bodyColumns ?? e.viewport?.columns ?? 60
    if (e.viewport?.isFullscreen !== undefined) isFullscreen = e.viewport.isFullscreen

    if (e.surface === 'terminal') {
      await read($, tick) // redraw the terminal's timer once a second while busy
      const m = stripModel(s, c, await now($))
      const { Box, Text, Progress } = $.ui.resolve(e)
      const colour = s.mood === 'bad' && s.phase !== 'error' ? STATE_COLOURS.bad : STATE_COLOURS[s.phase]
      const mark = { idle: 'z', thinking: '…', working: '»', waiting: '!', done: '✓', error: '×' }[s.phase]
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
          {isActive(s.phase) && s.phase !== 'waiting' && m.errorText && <Text color={STATE_COLOURS.error}>× {m.errorText}</Text>}
        </Box>
      )
    }

    const m = stripModel(s, c, await now($))
    const art = stripSvg(m, { width: artWidth(columns) })
    const { Box, Svg, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Svg source={art.svg} alt={art.alt} />
        {c.total > 0 && (
          <Box flexDirection="row">
            <Button key="helpers" label="Helpers" onPress={() => openPane($)} />
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const list = await read($, helpers)
    if (e.viewport?.isFullscreen !== undefined) isFullscreen = e.viewport.isFullscreen
    const at = await now($)
    const shown = [...list].reverse().slice(0, MAX_CARDS)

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
            <Text color={x.status === 'running' ? STATE_COLOURS.working : x.status === 'done' ? STATE_COLOURS.done : STATE_COLOURS.error}>
              {x.title} · {shortModel(x.model)} · {fmtClock((x.endedAt ?? at) - x.startedAt)} · {fmtTokens(x.tokens)} tokens ·{' '}
              {word[x.status]}
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Svg, Text } = $.ui.resolve(e)
    const width = artWidth(e.props.bodyColumns ?? e.viewport?.columns ?? 60)
    if (list.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No helpers yet. They show here when Claude sends some out.</Text>
        </Box>
      )
    }
    const header = helpersHeaderSvg(list, { width })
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
