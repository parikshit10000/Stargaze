import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { etaOf, limitIn, paceOf, readPast, withJob } from '../hooks/eta'
import type { PastJob } from '../hooks/eta'
import { foundFrom, isTestRun, isTypedByPerson, limitFrom, nextFrom, snagText, stripModel, waitPhrase } from '../hooks/register'

// Hooks registered with `on` here sit beneath the plugin and stand for the
// engine: each `$` call is answered `{ value }`, each event by its own result.

const PLUGIN = 'live-feedback'
const START = 1_000_000

const BAND = {
  plugin: PLUGIN,
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 12,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 12 },
    view: {},
  },
} as const

const PANE = {
  plugin: PLUGIN,
  component: 'Pane',
  requestId: 'helpers',
  props: {
    title: 'Helpers',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const ALL = ['terminal', 'desktop', 'vscode'] as const
const DRAWN = ['desktop', 'vscode'] as const

type Posted = Record<string, unknown> & { seq: number; phase: string; event?: string }
type Agent = { id: string; status: string; taskStatus: string; tokenCount: number; tokenSamples: number[]; label: string; cost?: { usd: number } }

function world(on: On, opts: { fetchFails?: boolean; surfaces?: string[]; turns?: number } = {}) {
  const posts: Posted[] = []
  const requests: { url: string; method?: string; timeoutMs?: number }[] = []
  const opens: string[] = []
  const agents: Agent[] = []
  let spawned = 0
  const state: {
    fetchFails: boolean
    /** What $.session.surfaces() answers; left out, the kit's own answer. */
    surfaces: string[] | undefined
    /** A spawn whose result names no agentId. */
    noAgentId: boolean
    /** While set, a tool call waits on it (a permission prompt is up). */
    gate: Promise<void> | undefined
    listCalls: number
    /** The next this many posts are refused outright (the companion is reloading). */
    rejectNext: number
    /** What Claude reads when the person closes its question. */
    refusal: string
    /** What $.command.list() names. */
    commands: string[]
    /** Commands run through $.command.run. */
    ran: string[]
    /** What $.session.id() answers. */
    sessionId: string
    /** Other chats, as GET /sessions names them. */
    chats: { session: string; title: string; pose: string; phase: string; at: number }[]
    sessionAsks: number
    /** Bodies posted to /speak and /open. */
    spoken: string[]
    opened: string[]
    toasts: string[]
    /** Loop tools that reached the engine, by name. */
    loopCalls: string[]
    /** What CronList answers. */
    jobs: { id: string; recurring?: boolean; nextFireAt?: number }[]
  } = {
    fetchFails: opts.fetchFails ?? false,
    surfaces: opts.surfaces,
    noAgentId: false,
    gate: undefined,
    listCalls: 0,
    rejectNext: 0,
    refusal: '',
    commands: ['compact', 'clear', 'helpers'],
    ran: [],
    sessionId: 'sess-1',
    chats: [],
    sessionAsks: 0,
    spoken: [],
    opened: [],
    toasts: [],
    loopCalls: [],
    jobs: [],
  }
  const clock = mock.clock(on, { now: START })
  if (opts.surfaces) on('session.surfaces', () => ({ value: (state.surfaces ?? []) as never }))

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: state.sessionId }))
  // Prompts already in the transcript. Left out: the kit's own answer (none).
  if (opts.turns !== undefined) on('session.turns', () => ({ value: opts.turns as number }))
  on('classic.SessionStart', () => ({}))
  on('session.cwd', () => ({ value: 'C:/work/app' }))
  on('session.usage', () => ({
    value: { startedAt: START, context: { window: 200_000, tokens: 20_000, percent: 10 }, rateLimits: [] },
  }))
  on('command.register', () => ({ value: { command: 'helpers' } }))
  on('ui.open', (_, e) => {
    opens.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('agent.list', () => {
    state.listCalls += 1
    return { value: agents as never }
  })
  on('ui.toast', (_, e) => {
    state.toasts.push(String((e as { text?: string }).text))
    return { value: undefined } as never
  })
  on('http.fetch', (_, e) => {
    const route = e.url.replace('http://127.0.0.1:48777', '')
    if (route !== '/live') {
      if (route === '/sessions') state.sessionAsks += 1
      if (state.fetchFails) throw new Error('connection refused')
      if (route === '/speak') state.spoken.push(String(e.init?.body))
      if (route === '/open') state.opened.push(String(e.init?.body))
      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ sessions: state.chats }) } }
    }
    requests.push({ url: e.url, method: e.init?.method, timeoutMs: e.init?.timeoutMs })
    if (state.rejectNext > 0) {
      state.rejectNext -= 1
      throw new Error('connection refused')
    }
    if (state.fetchFails) return { value: { status: 503, ok: false, headers: {}, text: '' } }
    posts.push(JSON.parse(String(e.init?.body)) as Posted)
    return { value: { status: 204, ok: true, headers: {}, text: '' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('classic.Stop', () => ({}))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('command.list', () => ({ value: state.commands.map(name => ({ name, description: name, source: 'builtin' })) as never }))
  on('command.run', (_, e) => {
    state.ran.push(e.command)
    return { text: 'ok' }
  })
  on('agent.report', (_, e) => ({ text: e.text }))
  on('classic.PermissionRequest', () => ({})) // no settings hook answers: the prompt shows
  on('agent.spawn', () => {
    spawned += 1
    return state.noAgentId ? { model: 'claude-haiku-4-5' } : { model: 'claude-haiku-4-5', agentId: `agent-${spawned}` }
  })
  on('tool.call', async (_, e) => {
    if (state.gate) await state.gate
    if (String(e.tool) === 'Bash' && String((e as { command?: string }).command).includes('fail')) {
      return { isError: true, result: 'exit 1', text: 'exit 1' }
    }
    if (String(e.tool) === 'AskUserQuestion' && state.refusal) return { isError: true, result: 'refused', text: state.refusal }
    if ((e as { old_string?: string }).old_string === 'fail') return { isError: true, result: 'no match', text: 'no match' }
    const loopTool = String(e.tool)
    if (['ScheduleWakeup', 'CronCreate', 'CronDelete', 'CronList'].includes(loopTool)) {
      const input = e as unknown as Record<string, unknown>
      state.loopCalls.push(loopTool)
      if (loopTool === 'CronList') return { result: { jobs: state.jobs } }
      if (loopTool === 'CronCreate') return { result: { id: 'job-1', humanSchedule: 'every 5 minutes', recurring: input.recurring !== false } }
      if (loopTool === 'ScheduleWakeup' && input.stop === true) return { result: { scheduledFor: 0, clampedDelaySeconds: 0, wasClamped: false, stopped: true, cancelledWakeups: 1 } }
      return { result: {} }
    }
    if (String(e.tool) === 'TaskCreate') {
      const subject = (e as { subject?: string }).subject ?? 'Task'
      return { result: { task: { id: `t-${subject.length}`, subject } } }
    }
    return { result: {} }
  })
  return { posts, requests, opens, agents, clock, state, events: () => posts.flatMap(x => (x.event ? [x.event] : [])) }
}

type World = ReturnType<typeof world>

async function begin($: Engine, w: World) {
  await $.session.start({ cwd: 'C:/work/app', surface: 'vscode', isInteractive: true })
  await w.clock.settle()
}

// A loose `$` type keeps the helpers short; the kit's own typing still checks each call site.
type Engine = any // eslint-disable-line @typescript-eslint/no-explicit-any

const submit = ($: Engine, text: string) => $.prompt.submit({ text, wait: false })
const state = ($: Engine, status: 'busy' | 'waiting' | 'idle', waitingFor?: string) =>
  $.session.state(waitingFor ? { status, waitingFor } : { status })
const finish = ($: Engine, reason: 'answer' | 'aborted' | 'refusal' | 'error', extra: Record<string, unknown> = {}) =>
  $.turn.complete({
    answer: 'ok',
    durationMs: 1000,
    isAborted: reason === 'aborted',
    turnId: 'turn-1',
    reason,
    ...(reason === 'refusal' ? { refusal: { category: null, explanation: null } } : {}),
    ...extra,
  })
const spawn = ($: Engine, description: string, subagentType = 'general-purpose') =>
  $.agent.spawn({
    tool_use_id: `tu-${description}`,
    prompt: description,
    description,
    subagentType,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })

type Viewport = { columns: number; rows: number; isFullscreen?: boolean }

/** Mounts the band on a surface and reads what it drew. */
async function band($: Engine, surface: (typeof ALL)[number], o: { viewport?: Viewport; bodyColumns?: number } = {}) {
  const ui = await $.ui.mount({
    ...BAND,
    props: { ...BAND.props, ...(o.bodyColumns !== undefined ? { bodyColumns: o.bodyColumns } : {}) },
    ...(o.viewport ? { viewport: o.viewport } : {}),
    surface,
  })
  const texts = (await ui.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  const svg = await ui.find({ type: 'Svg' })
  const button = await ui.find({ type: 'Button', key: 'helpers' })
  const room = await ui.find({ type: 'Button', key: 'room' })
  const progress = await ui.find({ text: /Task \d+ of \d+/ })
  const buttons = (await ui.findAll({ type: 'Button' })).map((x: { props: { label?: unknown } }) => String(x.props.label))
  await ui.unmount()
  return {
    text: texts.join('\n'),
    alt: svg ? String(svg.props.alt) : undefined,
    svg: svg ? String(svg.props.source) : undefined,
    hasButton: button !== undefined,
    buttonLabel: button ? String(button.props.label) : undefined,
    hasRoom: room !== undefined,
    progress: progress?.text,
    buttons,
  }
}

/** A surface that docks panes beside the chat (the terminal's fullscreen layout, a wide desktop). */
const DOCKS: Viewport = { columns: 160, rows: 48, isFullscreen: true }
/** The narrow VS Code panel, or the terminal's main screen: a pane would push the chat away. */
const INLINE: Viewport = { columns: 60, rows: 40, isFullscreen: false }

const viewBoxWidth = (svg: string | undefined) => Number(/viewBox="0 0 ([\d.]+) /.exec(svg ?? '')?.[1])

const last = (w: World) => w.posts[w.posts.length - 1] as Posted

test('the band stays hidden until something happens, on every surface', async ($, on) => {
  const w = world(on)
  await begin($, w)
  for (const surface of ALL) {
    const b = await band($, surface)
    expect(b.alt).toBeUndefined()
    expect(b.text).not.toMatch(/Resting|Ready|Thinking|Working/)
  }
})

test('a turn: thinking, working with real facts, done, then a quiet idle strip', async ($, on) => {
  const w = world(on)
  await begin($, w)

  await submit($, 'add a pause button')
  await state($, 'busy')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  expect(last(w).turnStartedAt).toBe(START)
  expect((await band($, 'terminal')).text).toMatch(/Thinking · 0:00/)
  for (const surface of DRAWN) {
    const b = await band($, surface)
    expect(b.alt).toMatch(/^Claude status:/)
    expect(b.hasButton).toBe(false)
  }

  await w.clock.advance(4400)
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/speak.py' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/extension.js', old_string: 'a', new_string: 'b' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/extension.js', old_string: 'b', new_string: 'c' })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('working')
  expect(last(w).filesChanged).toBe(1)
  const working = await band($, 'terminal')
  expect(working.text).toMatch(/Working · 0:05/)
  expect(working.text).toMatch(/Read 1 file · changed 1 file · ran 1 command/)

  // 300 + 4400 + 300 + 7000 = 12.0 s; the clock rounds down like the in-SVG timer.
  await w.clock.advance(7000)
  await finish($, 'answer')
  await state($, 'idle')
  await w.clock.settle()
  expect(last(w).phase).toBe('done')
  expect(last(w).event).toBe('reply-done')
  expect((await band($, 'terminal')).text).toMatch(/Done · took 0:12 · 1 file changed/)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/^Claude status:/)

  await w.clock.advance(20_100)
  expect(last(w).phase).toBe('idle')
  const idle = await band($, 'terminal')
  expect(idle.text).toMatch(/› Ready · your turn · last: 0:12 · 1 file changed/)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/^Claude status:/)
})

test('needs you: permission, question and other waits, one cue each', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await state($, 'busy')
  await $.tool.call({ tool: 'Bash', command: 'ls' })

  const cases = [
    ['permission prompt', 'permission', /Needs you · approve a step/],
    ['input needed', 'question', /Needs you · answer a question/],
    ['dialog open', 'question', /Needs you · answer a question/],
    ['sandbox request', 'other', /Needs you$/m],
  ] as const
  for (const [raw, word, line] of cases) {
    await state($, 'waiting', raw)
    await w.clock.settle()
    expect(last(w).phase).toBe('waiting')
    expect(last(w).waitingFor).toBe(word)
    expect(last(w).event).toBe('needs-you')
    expect((await band($, 'terminal')).text).toMatch(line)
    for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/^Claude status:/)
    await state($, 'busy')
    await w.clock.advance(300)
    expect(last(w).phase).toBe('working')
    expect(last(w).waitingFor).toBeUndefined()
  }
  expect(w.events().filter(x => x === 'needs-you')).toHaveLength(4)
})

test('tasks from TodoWrite are counted; the whole list done is one big moment', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'build it')
  type Status = 'pending' | 'in_progress' | 'completed'
  const todos = (s: [string, Status]) => ({ content: s[0], activeForm: `${s[0]}ing`, status: s[1] })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [todos(['Plan', 'in_progress']), todos(['Write tests', 'pending']), todos(['Ship', 'pending'])],
  })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 0, total: 3 })
  expect((await band($, 'terminal')).progress).toMatch(/Task 1 of 3 · Planing/)

  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Plan', activeForm: 'Planning', status: 'completed' },
      { content: 'Write tests', activeForm: 'Writing tests', status: 'in_progress' },
      { content: 'Ship', activeForm: 'Shipping', status: 'pending' },
    ],
  })
  await w.clock.settle()
  expect(last(w).event).toBe('task-done')
  expect(last(w).tasks).toEqual({ done: 1, total: 3 })
  expect((await band($, 'terminal')).progress).toMatch(/Task 2 of 3 · Writing tests/)

  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Plan', activeForm: 'Planning', status: 'completed' },
      { content: 'Write tests', activeForm: 'Writing tests', status: 'completed' },
      { content: 'Ship', activeForm: 'Shipping', status: 'completed' },
    ],
  })
  await finish($, 'answer')
  await w.clock.settle()
  expect(last(w).event).toBe('tasks-done')
  expect(w.events().filter(x => x === 'task-done')).toHaveLength(2)

  // A finished list is cleared by the next prompt.
  await submit($, 'next thing')
  await w.clock.advance(300)
  expect(last(w).tasks).toBeNull()
})

test('tasks from TaskCreate and TaskUpdate', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'TaskCreate', subject: 'Read', description: 'read the code' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Fix it', description: 'fix the bug' })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 0, total: 2 })
  await $.tool.call({ tool: 'TaskUpdate', taskId: 't-4', status: 'in_progress', activeForm: 'Reading the code' })
  await w.clock.advance(300)
  expect((await band($, 'terminal')).progress).toMatch(/Task 1 of 2 · Reading the code/)
  await $.tool.call({ tool: 'TaskUpdate', taskId: 't-4', status: 'completed' })
  await w.clock.settle()
  expect(last(w).event).toBe('task-done')
  expect(last(w).tasks).toEqual({ done: 1, total: 2 })
  await $.tool.call({ tool: 'TaskUpdate', taskId: 't-6', status: 'deleted' })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 1, total: 1 })
})

test('helpers: none, one, five; the pane opens once a turn; reports and refreshes', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await band($, 'desktop', { viewport: DOCKS }) // panes dock beside the chat here

  // None: no button, and the pane says so.
  for (const surface of DRAWN) expect((await band($, surface)).hasButton).toBe(false)
  for (const surface of ALL) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /No helpers yet/ }))?.text).toMatch(/No helpers yet/)
    await ui.unmount()
  }

  // One.
  await spawn($, 'Explore the codebase', 'Explore')
  await w.clock.settle()
  expect(last(w).event).toBe('helper-start')
  expect(last(w).helpers).toEqual([{ id: 'agent-1', role: 'explorer', status: 'running', tokens: 0 }])
  expect(w.opens).toEqual(['helpers'])
  for (const surface of DRAWN) expect((await band($, surface)).hasButton).toBe(true)
  expect((await band($, 'terminal')).hasButton).toBe(false)
  expect((await band($, 'terminal')).text).toMatch(/1 helper/)

  // The 2-second refresh reads tokens and cost from $.agent.list().
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 12_345, tokenSamples: [], label: 'Reading src/a.ts', cost: { usd: 0.03 } })
  await w.clock.advance(2100)
  expect(last(w).helpers).toEqual([{ id: 'agent-1', role: 'explorer', status: 'running', tokens: 12_345 }])

  // Five: the pane opened once this turn, newest first.
  for (const d of ['Review the change', 'Run the tests', 'Design the look', 'Plan the work']) await spawn($, d)
  await w.clock.settle()
  expect(w.opens).toEqual(['helpers'])
  const roles = (last(w).helpers as { role: string }[]).map(x => x.role)
  expect(roles).toEqual(['explorer', 'reviewer', 'tester', 'designer', 'planner'])
  for (const surface of DRAWN) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.findAll({ type: 'Svg' })).toHaveLength(6) // header + 5 cards
    await ui.unmount()
  }
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const rows = (await term.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  expect(rows[0]).toMatch(/5 working · 0 finished/)
  expect(rows[1]).toMatch(/^Plan the work/)
  expect(rows[5]).toMatch(/^Explore the codebase · Haiku 4\.5 .* 12k tokens · working/)
  await term.unmount()

  // A report marks it done; a helper's own turn adds its tokens.
  await $.agent.report({ agentId: 'agent-2', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.settle()
  expect(last(w).event).toBe('helper-done')
  await finish($, 'answer', { agentId: 'agent-3', usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-sonnet-5' } })
  await w.clock.advance(300)
  const hs = last(w).helpers as { id: string; status: string; tokens: number }[]
  expect(hs.find(x => x.id === 'agent-2')?.status).toBe('done')
  expect(hs.find(x => x.id === 'agent-3')?.tokens).toBe(1500)

  // The Helpers button opens the pane.
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'helpers' })
  await ui.unmount()
  expect(w.opens).toEqual(['helpers', 'helpers'])

  // A new turn opens it again on its first helper.
  await finish($, 'answer')
  await submit($, 'more')
  await spawn($, 'Fix the bug')
  await w.clock.settle()
  expect(w.opens).toHaveLength(3)
})

test("a running helper card's clock moves with no news from the helper", async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 500, tokenSamples: [], label: 'Reading src/a.ts' })
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const card = async () => String((await ui.findAll({ type: 'Svg' }))[1]?.props.alt)
  const first = await card()
  expect(first).toMatch(/Working 0:0\d/)
  // Nothing changes for 5 s (no new tokens): the still card still shows the time going on.
  await w.clock.advance(5000)
  const later = await card()
  expect(later).not.toBe(first)
  expect(later).toMatch(/Working 0:0[5-9]/)
  // Claude's own turn ends while the helper runs on: the clock still moves (every 2 s).
  await finish($, 'answer')
  await w.clock.advance(2500) // past the Done picture's own one redraw (1.7 s)
  const afterTurn = await card()
  await w.clock.advance(4100)
  expect(await card()).not.toBe(afterTurn)
  // Once it is done, the card stands still.
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Found it.' })
  w.agents.length = 0
  await w.clock.settle()
  const done = await card()
  await w.clock.advance(5000)
  expect(await card()).toBe(done)
  await ui.unmount()
})

test('error reasons end the turn in the error state; a failed tool only shows a note', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const cases = [
    ['refusal', /Something went wrong · Claude could not help with that/],
    ['error', /Something went wrong · the request failed/],
  ] as const
  for (const [reason, line] of cases) {
    await submit($, 'try')
    await finish($, reason)
    await w.clock.settle()
    expect(last(w).phase).toBe('error')
    expect(last(w).event).toBe('error')
    expect((await band($, 'terminal')).text).toMatch(line)
    for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/^Claude status:/)
  }

  await submit($, 'again please')
  await $.tool.call({ tool: 'Bash', command: 'fail now' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('working')
  expect(last(w).event).toBeUndefined()
})

test('mood comes from the words, and fades after two turns', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const moodAfter = async (text: string) => {
    await submit($, text)
    await w.clock.advance(300)
    return last(w).mood
  }
  expect(await moodAfter('add a button')).toBe('neutral')
  expect(await moodAfter("no, it still doesn't work")).toBe('bad')
  expect(await moodAfter('look at the log')).toBe('bad')
  expect(await moodAfter('and the config')).toBe('neutral')
  expect(await moodAfter('why does it crash')).toBe('neutral') // a plain question
  expect(await moodAfter('why is it still slow')).toBe('bad')
  expect(await moodAfter('thanks, perfect')).toBe('good')
})

test('mood: only real frustration reads as bad; kind words win', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const moodOf = async (text: string) => {
    // Two neutral prompts first, so a mood left from the last case has faded.
    for (const filler of ['one', 'two']) {
      await submit($, filler)
      await w.clock.advance(300)
    }
    await submit($, text)
    await w.clock.advance(300)
    return last(w).mood
  }
  for (const text of [
    'Run the tests again please',
    'No worries, carry on',
    'Add an undo button',
    'Why is the sky blue? Explain the CSS',
    'Revert-safe migration plan please',
    'Is there no simpler way?',
    'nothing happens when I click',
  ]) {
    expect([text, await moodOf(text)]).toEqual([text, 'neutral'])
  }
  expect(await moodOf('No thanks, it works great')).toBe('good')
  for (const text of ["it still doesn't work", "No, that's wrong", 'ugh, broken again', 'No! not that file', 'it is still failing']) {
    expect([text, await moodOf(text)]).toEqual([text, 'bad'])
  }
  expect(await moodOf("thanks, but it still doesn't work")).toBe('good') // both match: kind words win
})

test('the post to /live: its shape, rising seq, one per 250 ms, events at once', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.session.measure({ context: { window: 200_000, tokens: 92_000, percent: 46 }, rateLimits: [], changed: ['context'] })
  await submit($, 'go')
  await w.clock.advance(300)

  const p = last(w)
  expect(Object.keys(p).sort()).toEqual(
    ['contextPct', 'cwd', 'filesChanged', 'helpers', 'mood', 'phase', 'pose', 'seq', 'session', 'tasks', 'title', 'turnStartedAt', 'v'].sort(),
  )
  expect(p).toMatchObject({ v: 1, session: 'sess-1', cwd: 'C:/work/app', contextPct: 46, phase: 'thinking', tasks: null, helpers: [], filesChanged: 0 })
  expect(w.requests[0]).toEqual({ url: 'http://127.0.0.1:48777/live', method: 'POST', timeoutMs: 1500 })
  const seqs = w.posts.map(x => x.seq)
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
  expect(new Set(seqs).size).toBe(seqs.length)

  // A burst of changes posts once, with the latest.
  const before = w.posts.length
  await $.tool.call({ tool: 'Read', file_path: 'a' })
  await $.tool.call({ tool: 'Edit', file_path: 'b', old_string: 'x', new_string: 'y' })
  await $.tool.call({ tool: 'Edit', file_path: 'c', old_string: 'x', new_string: 'y' })
  await w.clock.settle()
  expect(w.posts.length - before).toBeLessThanOrEqual(1)
  await w.clock.advance(300)
  expect(last(w).filesChanged).toBe(2)
  expect(w.posts.length - before).toBeLessThanOrEqual(2)

  // An event goes at once.
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w)).toMatchObject({ phase: 'waiting', waitingFor: 'permission', event: 'needs-you' })
})

test('with no companion, posts back off to one try per 10 s and nothing is shown', async ($, on) => {
  const w = world(on, { fetchFails: true })
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(1000) // the first loss is tried again at once
  const tries = w.requests.length
  expect(tries).toBeGreaterThanOrEqual(1)
  for (let i = 0; i < 6; i++) {
    await $.tool.call({ tool: 'Read', file_path: `f${i}` })
    await w.clock.advance(400)
  }
  expect(w.requests.length).toBe(tries) // still inside the 10 s back-off
  await w.clock.advance(10_000)
  await $.tool.call({ tool: 'Read', file_path: 'later' })
  await w.clock.advance(400)
  expect(w.requests.length).toBe(tries + 1)
  // and the strip itself is unaffected
  expect((await band($, 'terminal')).text).toMatch(/Working/)
})

// ---- review fixes

test('a helper\'s own to-do list never replaces Claude\'s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'build it')
  const pending = (c: string) => ({ content: c, activeForm: c, status: 'pending' as const })
  await $.tool.call({ tool: 'TodoWrite', todos: [pending('a'), pending('b'), pending('c')] })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 0, total: 3 })
  const done = (c: string) => ({ content: c, activeForm: c, status: 'completed' as const })
  await $.tool.call({ tool: 'TodoWrite', agentId: 'agent-9', todos: [done('x'), done('y')] })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 0, total: 3 })
  expect(w.events()).not.toContain('task-done')
  await finish($, 'answer')
  await w.clock.settle()
  expect(last(w).event).toBe('reply-done')
})

test('machine-made prompts do not set the mood', async ($, on) => {
  expect(isTypedByPerson({})).toBe(true)
  expect(isTypedByPerson({ origin: { kind: 'composer' } })).toBe(true)
  expect(isTypedByPerson({ isMeta: true, origin: { kind: 'composer' } })).toBe(false)
  expect(isTypedByPerson({ origin: { kind: 'task-notification' } })).toBe(false)
  expect(isTypedByPerson({ origin: { kind: 'peer' } })).toBe(false)
  expect(isTypedByPerson({ origin: { kind: 'plugin' } })).toBe(false)
  expect(isTypedByPerson({ origin: { kind: 'plugin', asUser: true } })).toBe(true)
  const w = world(on)
  await begin($, w)
  await ($ as Engine).prompt.submit({ text: '<task-notification>Background agent finished. No errors.</task-notification>', wait: false, isMeta: true })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  expect(last(w).mood).toBe('neutral')
})

test('a new session posts at once; an ending session tells the companion', async ($, on) => {
  const w = world(on)
  await begin($, w)
  expect(w.posts.length).toBe(1)
  expect(last(w).phase).toBe('idle')
  await submit($, 'go')
  await spawn($, 'Explore the codebase', 'Explore')
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w).phase).toBe('waiting')
  await ($ as Engine).session.end({ reason: 'clear', sessionId: 'sess-1', resume: { sessionId: 'sess-1' } })
  await w.clock.settle()
  expect(last(w).phase).toBe('idle')
  expect(last(w).helpers).toEqual([])
  expect(last(w).tasks).toBeNull()
  for (const surface of DRAWN) expect((await band($, surface)).hasButton).toBe(false)
})

test('a failed step shows on line 2 while Claude works on', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'run it')
  await $.tool.call({ tool: 'Bash', command: 'fail now' })
  await w.clock.advance(300)
  expect((await band($, 'terminal')).text).toMatch(/× That command didn't work/)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/That command didn't work/)
  for (const surface of ALL) expect(JSON.stringify(await band($, surface))).not.toMatch(/Bash/)
  await w.clock.advance(6100)
  expect((await band($, 'terminal')).text).not.toMatch(/didn't work/)
})

test('helper tokens: one measure, not two added together', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 40_000, tokenSamples: [], label: 'Reading' })
  await w.clock.advance(2100)
  expect((last(w).helpers as { tokens: number }[])[0]?.tokens).toBe(40_000)
  await ($ as Engine).turn.complete({
    answer: 'ok', durationMs: 1000, isAborted: false, turnId: 'h-1', reason: 'answer', agentId: 'agent-1',
    usage: { input_tokens: 600, output_tokens: 5000, cache_creation_input_tokens: 38_000, model: 'claude-haiku-4-5' },
  })
  await w.clock.settle()
  expect((last(w).helpers as { tokens: number }[])[0]?.tokens).toBe(40_000)
})

// ---- round 1

test('pressing Stop is calm: idle, "Stopped · as you asked", no error, gone after 20 s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'do the thing')
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/a.ts', old_string: 'a', new_string: 'b' })
  await w.clock.advance(300)
  const before = w.posts.length
  await finish($, 'aborted')
  await state($, 'idle')
  await w.clock.advance(300)
  const after = w.posts.slice(before)
  expect(after.length).toBeGreaterThanOrEqual(1)
  expect(last(w).phase).toBe('idle')
  expect(after.every(x => x.event === undefined)).toBe(true) // no red wash in the sky, no status-bar cue
  expect(last(w).filesChanged).toBe(0)
  const term = await band($, 'terminal')
  expect(term.text).toMatch(/Stopped · as you asked/)
  expect(term.text).not.toMatch(/Something went wrong|it was stopped/)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/^Claude status:/)

  // 20 s on, the plain "your turn" strip (no receipt after a Stop), posted once more.
  await w.clock.advance(20_100)
  expect((await band($, 'terminal')).text).toMatch(/› Ready · your turn$/m)
  expect((await band($, 'terminal')).text).not.toMatch(/Stopped|last:/)

  // A new prompt clears it at once.
  await submit($, 'again')
  await finish($, 'aborted')
  await w.clock.advance(300)
  expect((await band($, 'terminal')).text).toMatch(/Stopped · as you asked/)
  await submit($, 'go on')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  expect((await band($, 'terminal')).text).not.toMatch(/Stopped/)

  // A refusal is still the red error.
  await finish($, 'refusal')
  await w.clock.settle()
  expect(last(w)).toMatchObject({ phase: 'error', event: 'error' })
})

test('a run with no screen (claude -p, the SDK) posts nothing; a screen that attaches gets one post', async ($, on) => {
  const w = world(on, { surfaces: [] })
  await begin($, w)
  await submit($, 'go')
  await state($, 'busy')
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/a.ts' })
  await w.clock.advance(6000) // past the 5 s cache, still no screen
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/a.ts', old_string: 'a', new_string: 'b' })
  await finish($, 'answer')
  await state($, 'idle')
  await w.clock.advance(1000)
  expect(w.requests).toHaveLength(0)

  // The VS Code panel attaches: it gets the current picture, once.
  w.state.surfaces = ['vscode']
  await ($ as Engine).session.attach({ surface: 'vscode', clientId: 'vscode:default' })
  await w.clock.advance(300)
  expect(w.requests).toHaveLength(1)
  expect(last(w).phase).toBe('done')
})

test('a session drawn in the terminal posts as before', async ($, on) => {
  const w = world(on, { surfaces: ['terminal'] })
  await begin($, w)
  expect(w.requests).toHaveLength(1)
  await submit($, 'go')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  await finish($, 'answer')
  await w.clock.settle()
  expect(last(w).event).toBe('reply-done')
})

test('no screen: the end of the session posts nothing either', async ($, on) => {
  const w = world(on, { surfaces: [] })
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(300)
  expect(w.requests).toHaveLength(0)
  await ($ as Engine).session.end({ reason: 'other', sessionId: 'sess-1' })
  await w.clock.settle()
  expect(w.requests).toHaveLength(0)
})

test('no screen by the roster, but a surface asked to draw: posts go out', async ($, on) => {
  const w = world(on, { surfaces: [] })
  await begin($, w)
  await submit($, 'go')
  await band($, 'vscode') // a surface asked to draw: the session has a screen
  await $.tool.call({ tool: 'Read', file_path: 'x' })
  await w.clock.advance(300)
  expect(w.requests.length).toBeGreaterThanOrEqual(1)
  expect(last(w).phase).toBe('working')
})

test('a helper with no agentId is closed when Claude\'s turn ends', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  w.state.noAgentId = true
  await spawn($, 'Explore the codebase', 'Explore')
  await w.clock.settle()
  expect((await band($, 'terminal')).text).toMatch(/1 helper/)
  await finish($, 'answer')
  await submit($, 'next')
  await w.clock.advance(300)
  const hs = last(w).helpers as { status: string }[]
  expect(hs).toHaveLength(1)
  expect(hs[0]?.status).toBe('stopped')
  expect((await band($, 'terminal')).text).not.toMatch(/1 helper/)
})

test('a helper the list stops naming is closed after 5 misses, and the refresh stops', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 100, tokenSamples: [], label: 'Reading' })
  await w.clock.advance(2100)
  expect((last(w).helpers as { status: string }[])[0]?.status).toBe('running')
  w.agents.length = 0 // gone from the list, and no report ever comes
  for (let i = 0; i < 4; i++) await w.clock.advance(2000)
  expect((last(w).helpers as { status: string }[])[0]?.status).toBe('running')
  await w.clock.advance(2000)
  expect(last(w).event).toBe('helper-done')
  expect((last(w).helpers as { status: string }[])[0]?.status).toBe('stopped')
  expect((await band($, 'terminal')).text).not.toMatch(/1 helper/)
  const calls = w.state.listCalls
  await w.clock.advance(10_000)
  expect(w.state.listCalls).toBe(calls)

  // A late report still settles it.
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.settle()
  expect((last(w).helpers as { status: string }[])[0]?.status).toBe('done')
})

test('the Done strip goes still after its hop: one redraw at 1.7 s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(3000)
  await finish($, 'answer')
  await w.clock.settle()
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const source = async () => String((await ui.find({ type: 'Svg' }))?.props.source)
  const first = await source()
  expect(first).toMatch(/\.jump\{animation/)
  await w.clock.advance(1000)
  expect(await source()).toBe(first) // no redraw yet
  await w.clock.advance(700)
  const still = await source()
  expect(still).not.toBe(first)
  expect(still).not.toMatch(/\.jump\{animation/)
  expect(still).not.toMatch(/confetti|class="cf/)
  await w.clock.advance(5000)
  expect(await source()).toBe(still) // and no more
  await ui.unmount()
})

test('plain words: what Claude is doing now', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const cases: [Record<string, unknown>, string][] = [
    [{ tool: 'Read', file_path: 'C:/work/app/speak.py' }, 'Reading speak.py'],
    [{ tool: 'Edit', file_path: 'C:\\work\\app\\extension.js', old_string: 'a', new_string: 'b' }, 'Editing extension.js'],
    [{ tool: 'MultiEdit', file_path: '/w/a/b.ts', edits: [] }, 'Editing b.ts'],
    [{ tool: 'NotebookEdit', notebook_path: '/w/n.ipynb', new_source: 'x' }, 'Editing n.ipynb'],
    [{ tool: 'Write', file_path: '/w/new.md', content: 'x' }, 'Writing new.md'],
    [{ tool: 'Bash', command: 'npm test', description: 'Run the tests\nand more' }, 'Run the tests'],
    [{ tool: 'PowerShell', command: 'Get-ChildItem' }, 'Running a command'],
    [{ tool: 'Grep', pattern: 'x' }, 'Searching the code'],
    [{ tool: 'Glob', pattern: '*.ts' }, 'Searching the code'],
    [{ tool: 'WebSearch', query: 'svg animation performance in webviews today' }, 'Looking up "svg animation performance in…" online'],
    [{ tool: 'WebFetch', url: 'https://example.com', prompt: 'x' }, 'Reading a web page'],
    [{ tool: 'Agent', description: 'x', prompt: 'x' }, 'Sending out a helper'],
    [{ tool: 'mcp__claude-vscode__getDiagnostics' }, 'Using claude-vscode'],
    [{ tool: 'mcp__plugin_figma_figma__use_figma' }, 'Using figma'],
  ]
  for (const [input, want] of cases) {
    await w.clock.advance(1600) // a phrase stays at least 1.5 s
    await $.tool.call(input as never)
    const text = (await band($, 'terminal')).text
    expect([input.tool, text.split('\n')[0]?.replace(/^.*Working · \d+:\d\d · /, '')]).toEqual([input.tool, want])
  }
  // A to-do update keeps the phrase.
  await w.clock.advance(1600)
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'a', activeForm: 'a', status: 'in_progress' }] })
  expect((await band($, 'terminal')).text).toMatch(/· Using figma/)
  // A phrase younger than 1.5 s is not replaced at once: the newer one waits its turn.
  await $.tool.call({ tool: 'Read', file_path: '/w/one.ts' })
  await w.clock.advance(1600)
  await $.tool.call({ tool: 'Read', file_path: '/w/two.ts' })
  await w.clock.advance(500)
  await $.tool.call({ tool: 'Read', file_path: '/w/three.ts' })
  expect((await band($, 'terminal')).text).toMatch(/· Reading two\.ts/)
  await w.clock.advance(900)
  expect((await band($, 'terminal')).text).toMatch(/· Reading two\.ts/)
  await w.clock.advance(200) // two.ts is 1.6 s old now
  expect((await band($, 'terminal')).text).toMatch(/· Reading three\.ts/)
  // Cleared when the turn ends.
  await finish($, 'answer')
  expect((await band($, 'terminal')).text).not.toMatch(/Reading/)
})

test('a raw command never shows: "Running a command"', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'clean up')
  const gate = { open: () => {} }
  w.state.gate = new Promise<void>(r => (gate.open = r))
  const call = $.tool.call({ tool: 'Bash', command: 'rm -rf x' })
  await w.clock.advance(300)
  expect((await band($, 'terminal')).text).toMatch(/Working · \d:\d\d · Running a command/)
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w).waitingText).toBe('OK to run a command?')
  const term = await band($, 'terminal')
  expect(term.text).toMatch(/Needs you · OK to run a command\?/)
  const drawn = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const svg = String((await drawn.find({ type: 'Svg' }))?.props.source)
  await drawn.unmount()
  gate.open()
  w.state.gate = undefined
  await state($, 'busy')
  await call
  await finish($, 'answer')
  await w.clock.settle()
  for (const text of [JSON.stringify(w.posts), term.text, svg, (await band($, 'terminal')).text]) expect(text).not.toMatch(/rm -rf/)
})

test('"Needs you" says what it asks: an edit, a run, a question', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const waitDuring = async (input: Record<string, unknown>, raw: string) => {
    const gate = { open: () => {} }
    w.state.gate = new Promise<void>(r => (gate.open = r))
    const call = $.tool.call(input as never)
    await w.clock.advance(300)
    await state($, 'waiting', raw)
    await w.clock.settle()
    const seen = { posted: last(w).waitingText, text: (await band($, 'terminal')).text, alt: (await band($, 'desktop')).alt }
    gate.open()
    w.state.gate = undefined
    await state($, 'busy')
    await call
    await w.clock.advance(300)
    expect(last(w).waitingText).toBeUndefined() // cleared when the wait ends
    return seen
  }
  const edit = await waitDuring({ tool: 'Edit', file_path: 'C:/a/b/extension.js', old_string: 'a', new_string: 'b' }, 'permission prompt')
  expect(edit.posted).toBe('OK to edit extension.js?')
  expect(edit.text).toMatch(/Needs you · OK to edit extension\.js\?/)
  expect((await waitDuring({ tool: 'Bash', command: 'npm test', description: 'Run the tests' }, 'permission prompt')).posted).toBe('OK to run: Run the tests?')
  expect((await waitDuring({ tool: 'Write', file_path: '/w/new.md', content: 'x' }, 'permission prompt')).posted).toBe('OK to write new.md?')
  expect((await waitDuring({ tool: 'WebFetch', url: 'https://x.y', prompt: 'p' }, 'permission prompt')).posted).toBe('OK to open a web page?')
  expect((await waitDuring({ tool: 'WebSearch', query: 'crab facts' }, 'permission prompt')).posted).toBe('OK to look up "crab facts" online?')
  expect((await waitDuring({ tool: 'ExitPlanMode', plan: 'x' }, 'permission prompt')).posted).toBe('OK to start on the plan?')
  const unknown = await waitDuring({ tool: 'SomeTool' }, 'permission prompt')
  expect(unknown.posted).toBe('OK to go ahead?') // never the raw tool name
  expect(JSON.stringify(unknown)).not.toMatch(/SomeTool/)
  const read = await waitDuring({ tool: 'Read', file_path: 'C:/work/app/extension.js' }, 'permission prompt')
  expect(read.posted).toBe('OK to read extension.js?')
  expect(read.alt).toMatch(/OK to read extension\.js\?/)
  const ask = await waitDuring(
    { tool: 'AskUserQuestion', questions: [{ header: 'Colour', question: 'Which colour should the strip use?', options: [] }] },
    'input needed',
  )
  expect(ask.posted).toBe('Claude asks: Colour')
  expect(ask.text).toMatch(/Needs you · Claude asks: Colour/)
  const long = await waitDuring(
    { tool: 'AskUserQuestion', questions: [{ question: 'Which of these three colours should the status strip use from now on?', options: [] }] },
    'dialog open',
  )
  expect(long.posted).toBe('Claude asks: Which of these three colours should the status…')
  // A wait with no tool in flight stays the plain words.
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w).waitingText).toBeUndefined()
  expect((await band($, 'terminal')).text).toMatch(/Needs you · approve a step/)
})

// ---- round 2

test('the Helpers pane opens by itself only where it docks beside the chat', async ($, on) => {
  const w = world(on)
  await begin($, w)

  // No viewport said yet: unknown, so it stays shut; the button opens it.
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  await w.clock.settle()
  expect(w.opens).toEqual([])
  for (const surface of DRAWN) expect((await band($, surface)).hasButton).toBe(true)

  // The narrow VS Code panel (or the terminal's main screen): still shut.
  await finish($, 'answer')
  await submit($, 'again')
  await band($, 'vscode', { viewport: INLINE })
  await spawn($, 'Review the change')
  await spawn($, 'Check the docs')
  await w.clock.settle()
  expect(w.opens).toEqual([])
  // While helpers run, the button says how many.
  expect((await band($, 'vscode', { viewport: INLINE })).buttonLabel).toBe('Helpers · 2 working')

  // Docked beside the chat: once a turn, however many helpers.
  await finish($, 'answer')
  await submit($, 'and more')
  await band($, 'desktop', { viewport: DOCKS })
  await spawn($, 'Run the tests')
  await spawn($, 'Design the look')
  await w.clock.settle()
  expect(w.opens).toEqual(['helpers'])
  await finish($, 'answer')
  await submit($, 'next turn')
  await spawn($, 'Plan the work')
  await w.clock.settle()
  expect(w.opens).toEqual(['helpers', 'helpers'])
})

test('a width of 0 columns is "not measured yet": the default width is drawn', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const zero = await band($, 'desktop', { bodyColumns: 0 })
  const sixty = await band($, 'desktop', { bodyColumns: 60 })
  expect(viewBoxWidth(sixty.svg)).toBe(432)
  expect(viewBoxWidth(zero.svg)).toBe(viewBoxWidth(sixty.svg))
  // A measured viewport stands in when the body has no width yet.
  const wide = await band($, 'desktop', { bodyColumns: 0, viewport: { columns: 100, rows: 40 } })
  expect(viewBoxWidth(wide.svg)).toBe(720)
})

test('a step phrase held back shows once the last one has had its 1.5 s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/extension.js' })
  await w.clock.advance(600)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run the tests' })
  expect((await band($, 'desktop')).alt).toMatch(/Reading extension\.js/)
  await w.clock.advance(1500)
  const later = await band($, 'desktop')
  expect(later.alt).toMatch(/Run the tests/)
  expect(later.alt).not.toMatch(/Reading extension/)

  // A held phrase never shows after the turn ended.
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/a.ts' })
  await w.clock.advance(200)
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/b.ts' })
  await finish($, 'answer')
  await w.clock.advance(3000)
  expect((await band($, 'desktop')).alt).not.toMatch(/Reading b\.ts/)
})

test('permission questions use plain words, never a tool name', () => {
  const ask = (tool: string, input: Record<string, unknown> = {}) => waitPhrase(tool, input, 'permission')
  expect(ask('Read', { file_path: 'C:\\work\\app\\extension.js' })).toBe('OK to read extension.js?')
  expect(ask('Read')).toBe('OK to read a file?')
  for (const t of ['Grep', 'Glob', 'LS']) expect(ask(t, { pattern: 'x' })).toBe('OK to search files?')
  for (const t of ['Agent', 'Task']) expect(ask(t, { description: 'x' })).toBe('OK to send out a helper?')
  expect(ask('Skill', { skill: 'read-aloud:speak' })).toBe('OK to use the speak skill?')
  expect(ask('Skill', { command: '/voice-setup' })).toBe('OK to use the voice-setup skill?')
  expect(ask('Skill')).toBe('OK to use a skill?')
  for (const t of ['SomeTool', 'KillShell', 'NotebookRead', 'BashOutput']) expect(ask(t)).toBe('OK to go ahead?')
  expect(ask('mcp__plugin_figma_figma__use_figma')).toBe('OK to use figma?')
})

test('a prompt queued while Claude worked starts a fresh strip turn when it runs', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'build it')
  await state($, 'busy')
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/a.ts', old_string: 'a', new_string: 'b' })
  await w.clock.advance(5000)
  // Typed while Claude works: it joins the running turn (no new strip turn yet).
  await ($ as Engine).prompt.submit({ text: 'and add a test', wait: false, turnId: 'turn-1' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('working')
  expect(last(w).filesChanged).toBe(1)
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('done')

  // The queued prompt runs as the next turn: the strip starts over.
  await w.clock.advance(2000)
  const at = START + 5000 + 300 + 300 + 2000
  await ($ as Engine).turn.start({ text: 'and add a test', turnId: 'turn-2' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  expect(last(w).turnStartedAt).toBe(at)
  expect(last(w).filesChanged).toBe(0)
  expect((await band($, 'terminal')).text).toMatch(/Thinking · 0:00/)

  // A turn already under way is left alone, and so is a helper's own turn.
  await ($ as Engine).turn.start({ text: '', turnId: 'turn-3' })
  await ($ as Engine).turn.start({ text: 'x', turnId: 'turn-4', agentId: 'agent-1' })
  await w.clock.advance(300)
  expect(last(w).turnStartedAt).toBe(at)
})

// Seen on the real Cursor panel: one typed prompt, a background helper, Claude's
// turn ends, the helper finishes and Claude Code starts a turn by itself. That
// turn goes on from the typed prompt: the clock, files and trail stay.
test('a turn Claude Code starts after a helper finishes goes on from the typed prompt', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'why does the strip reset?')
  await state($, 'busy')
  await w.clock.advance(300)
  const t0 = last(w).turnStartedAt as number
  expect(t0).toBeGreaterThan(0)
  await spawn($, 'Explore the strip code', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 500, tokenSamples: [], label: 'Listing files' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/a.ts', old_string: 'a', new_string: 'b' })
  await w.clock.advance(5000)
  // "The helper is still listing... I'll send the reply when it finishes": the turn ends.
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('done')
  await w.clock.advance(40_000)
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Found it.' })
  w.agents.length = 0
  await w.clock.advance(300)

  // The helper's finish note starts a new main turn: no typed prompt.
  await ($ as Engine).prompt.submit({ text: '<task-notification>Background agent finished.</task-notification>', wait: false, isMeta: true })
  await ($ as Engine).turn.start({ text: '<task-notification>Background agent finished.</task-notification>', turnId: 'turn-2' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('thinking')
  expect(last(w).turnStartedAt).toBe(t0)
  expect(last(w).filesChanged).toBe(1)
  const going = await band($, 'terminal')
  expect(going.text).toMatch(/Thinking · 0:4\d · Reading what the helper found/)
  expect(going.text).not.toMatch(/Reading your message/)
  for (const surface of DRAWN) expect((await band($, surface)).alt ?? '').not.toMatch(/Reading your message/)

  await w.clock.advance(3000)
  await finish($, 'answer')
  await w.clock.advance(300)
  // Typed prompt to the final Done: 300 + 5000 + 300 + 40000 + 300 + 300 + 3000 ms.
  expect(last(w).phase).toBe('done')
  expect(last(w).lastTurnMs).toBe(49_200)
  expect((await band($, 'terminal')).text).toMatch(/Done · took 0:49 · 1 file changed/)
  await w.clock.advance(30_000)
  expect((await band($, 'terminal')).text).toMatch(/Ready · your turn · last: 0:49/)

  // Long after, with no helper: a turn Claude Code starts is a fresh one again.
  await w.clock.advance(11 * 60_000)
  await ($ as Engine).turn.start({ text: '<task-notification>x</task-notification>', turnId: 'turn-3' })
  await w.clock.advance(300)
  expect(last(w).turnStartedAt).not.toBe(t0)
  expect(last(w).filesChanged).toBe(0)
})

test('live screen: the person answers a helper\'s prompt (busy, idle) and the finish note still goes on from the typed prompt', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'count the pictures')
  await state($, 'busy')
  await w.clock.advance(300)
  const t0 = last(w).turnStartedAt as number
  await spawn($, 'Count PNG files', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 500, tokenSamples: [], label: 'Waiting' })
  await w.clock.advance(120_000)
  await finish($, 'answer') // "Waiting on the count."
  await state($, 'idle')
  await w.clock.advance(60_000) // the strip fades to "Ready · your turn · last: 2:00"
  // The person answers the helper's prompt minutes later: the helper's own work makes the session busy, then idle.
  await w.clock.advance(5 * 60_000)
  await state($, 'busy')
  await w.clock.advance(1000)
  expect(last(w).turnStartedAt).toBe(t0) // the helper's work is not a turn of Claude's
  await state($, 'idle')
  await w.clock.advance(5000)
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: '59 PNG files.' })
  w.agents.length = 0
  await w.clock.advance(300)
  // The finish note (origin task-notification) starts Claude's real follow-up turn.
  await ($ as Engine).prompt.submit({ text: '<task-notification>done</task-notification>', wait: false, origin: { kind: 'task-notification' } } as never)
  await ($ as Engine).turn.start({ text: '<task-notification>done</task-notification>', turnId: 'turn-2' })
  await w.clock.advance(2000)
  expect(last(w).turnStartedAt).toBe(t0)
  expect((await band($, 'terminal')).text).toMatch(/Reading what the helper found/)
  await finish($, 'answer')
  await w.clock.advance(300)
  const took = last(w).lastTurnMs as number
  expect(took).toBeGreaterThan(8 * 60_000) // the whole wait, not "0:02"
})

test('live screen: last turn\'s finished helper does not show on the next typed prompt', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the docs', 'Explore')
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Done.' })
  await w.clock.advance(300)
  await finish($, 'answer')
  await w.clock.advance(300)
  expect((await band($, 'desktop')).alt ?? '').toMatch(/1 helper finished/)
  await w.clock.advance(60_000)
  await submit($, 'now something with no helpers')
  await w.clock.advance(300)
  expect((await band($, 'desktop')).alt ?? '').not.toMatch(/helper/)
})

test('a turn Claude Code starts soon after a turn with no helper picks up where it left off', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(2000)
  const t0 = last(w).turnStartedAt as number
  expect(t0).toBeGreaterThan(0)
  await finish($, 'answer')
  await w.clock.advance(5000)
  await ($ as Engine).turn.start({ text: '', turnId: 'turn-2' })
  await w.clock.advance(300)
  expect(last(w).turnStartedAt).toBe(t0)
  expect((await band($, 'terminal')).text).toMatch(/Thinking · 0:07 · Picking up where it left off/)
  // A real typed prompt still starts fresh.
  await finish($, 'answer')
  await w.clock.advance(300)
  await submit($, 'now the next thing')
  await w.clock.advance(300)
  expect(last(w).turnStartedAt).not.toBe(t0)
  expect((await band($, 'terminal')).text).toMatch(/Thinking · 0:00/)
})

test('a post the companion missed is sent again once, with the latest state', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(300)
  const sent = w.posts.length
  w.state.rejectNext = 2 // the companion is reloading: the quick second try is lost too
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  await w.clock.advance(750)
  expect(w.posts.length).toBe(sent) // that one was lost
  await w.clock.advance(10_000)
  expect(w.posts.length).toBe(sent)
  await w.clock.advance(250)
  expect(w.posts.length).toBe(sent + 1)
  expect(last(w).phase).toBe('waiting')
  expect(last(w).waitingFor).toBe('permission')
  // Taken: nothing more is owed.
  await w.clock.advance(30_000)
  expect(w.posts.length).toBe(sent + 1)
})

test('with no companion at all, catch-up posts stop after about a minute', async ($, on) => {
  const w = world(on, { fetchFails: true })
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(300)
  for (let i = 0; i < 20; i++) await w.clock.advance(10_000)
  const tries = w.requests.length
  expect(tries).toBeLessThanOrEqual(8)
  await w.clock.advance(120_000)
  expect(w.requests.length).toBe(tries)
})

test('a step that fails mid-turn says so in plain words', async ($, on) => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['Bash', { command: 'x' }, "That command didn't work"],
    ['PowerShell', {}, "That command didn't work"],
    ['Edit', { file_path: 'src/a.ts' }, "Couldn't change a.ts"],
    ['Write', { file_path: 'C:\\w\\notes.md' }, "Couldn't change notes.md"],
    ['MultiEdit', {}, "Couldn't change a file"],
    ['NotebookEdit', { notebook_path: '/w/n.ipynb' }, "Couldn't change n.ipynb"],
    ['Read', { file_path: '/w/speak.py' }, "Couldn't open speak.py"],
    ['Grep', {}, 'Search found nothing'],
    ['Glob', {}, 'Search found nothing'],
    ['LS', {}, 'Search found nothing'],
    ['WebFetch', {}, "A web page didn't open"],
    ['WebSearch', {}, "A web page didn't open"],
    ['mcp__x__y', {}, "One step didn't work"],
    ['SomeTool', {}, "One step didn't work"],
  ]
  for (const [tool, input, want] of cases) expect([tool, snagText(tool, input)]).toEqual([tool, want])

  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'Edit', file_path: 'src/a.ts', old_string: 'fail', new_string: 'b' })
  await w.clock.advance(300)
  const term = await band($, 'terminal')
  expect(term.text).toMatch(/Couldn't change a\.ts/)
  expect((await band($, 'desktop')).alt).toMatch(/Couldn't change a\.ts/)
  expect(term.text).not.toMatch(/\bEdit\b/)
  expect(last(w).phase).toBe('working') // a note, not a phase change
})

test('done posts carry lastTurnMs, the same as the strip says', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(134_000)
  await finish($, 'answer')
  await w.clock.settle()
  expect(last(w)).toMatchObject({ phase: 'done', event: 'reply-done', lastTurnMs: 134_000 })
  expect((await band($, 'terminal')).text).toMatch(/took 2:14/)
  expect((await band($, 'desktop')).alt).toMatch(/2:14/)
  // Not on other phases.
  await submit($, 'more')
  await w.clock.advance(300)
  expect(last(w).lastTurnMs).toBeUndefined()
})

test('the strip model carries the session id, the chat fill and the wait time', async ($, on) => {
  const base = {
    phase: 'waiting', mood: 'neutral', moodAge: 0, turnStartedAt: START, tasks: null, step: null, stepsSeen: [],
    files: [], contextPct: 46, touched: true, turn: 1, paneTurn: -1, waitingFor: 'permission', waitingSince: START + 5000,
  } as const
  const m = stripModel(base as never, { running: 0, total: 0 }, START + 9000, 'sess-1')
  expect(m.session).toBe('sess-1')
  expect(m.contextPct).toBe(46)
  expect(m.waitingSince).toBe(START + 5000)
  expect(m.waitingSinceText).toMatch(/\d{1,2}.\d\d/)
  expect(stripModel({ ...base, phase: 'working' } as never, { running: 0, total: 0 }, START).waitingSince).toBeUndefined()
  expect(stripModel({ ...base, phase: 'idle', dozing: true } as never, { running: 0, total: 0 }, START).dozing).toBe(true)
  expect(stripModel({ ...base, phase: 'done', dozing: true } as never, { running: 0, total: 0 }, START).dozing).toBeUndefined()
  expect(stripModel(base as never, { running: 0, total: 0 }, START).session).toBeUndefined()

  // Drawn: the strip carries this session's id, so each panel's sky follows its own session.
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  for (const surface of DRAWN) expect((await band($, surface)).svg).toContain('cra-s-sess-1')
})

test('a wait keeps when it began, and redraws once a minute in', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(4000)
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect((await band($, 'terminal')).text).not.toMatch(/since/)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const source = async () => String((await ui.find({ type: 'Svg' }))?.props.source)
  const first = await source()
  await w.clock.advance(59_000)
  expect(await source()).toBe(first) // the in-SVG timer runs by itself: no redraws
  await w.clock.advance(1_100)
  expect(await source()).not.toBe(first) // one redraw, a minute in
  const second = await source()
  // The terminal says since when (the time the wait began, in the person's own clock format).
  const since = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(START + 4000))
  expect((await band($, 'terminal')).text).toContain(`Needs you · approve a step · since ${since}`)
  await w.clock.advance(60_000)
  expect(await source()).toBe(second) // and only one
  await ui.unmount()
  // A new wait starts its own clock.
  await state($, 'busy')
  await w.clock.settle()
  expect((await band($, 'terminal')).text).not.toMatch(/since/)
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect((await band($, 'terminal')).text).not.toMatch(/since/)
})

test('ten quiet minutes after a turn the crab dozes; a new prompt wakes it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(2000)
  await finish($, 'answer')
  await w.clock.advance(9 * 60_000)
  const awake = /› Ready · your turn · last: 0:02/
  expect((await band($, 'terminal')).text).toMatch(awake)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const before = String((await ui.find({ type: 'Svg' }))?.props.source)
  await w.clock.advance(61_000)
  expect((await band($, 'terminal')).text).toMatch(/z Ready · your turn · last: 0:02/)
  // Exactly one redraw: the dozing picture is drawn and then left alone.
  const dozing = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(dozing).not.toBe(before) // the crab fell asleep
  await w.clock.advance(30 * 60_000)
  expect(String((await ui.find({ type: 'Svg' }))?.props.source)).toBe(dozing)
  await ui.unmount()
  // A screen joining wakes it too (and it may doze again later).
  await ($ as Engine).session.attach({ surface: 'vscode', clientId: 'vscode:default' })
  await w.clock.settle()
  expect((await band($, 'terminal')).text).toMatch(awake)
  await w.clock.advance(10 * 60_000 + 1000)
  expect((await band($, 'terminal')).text).toMatch(/z Ready/)
  await submit($, 'wake up')
  await w.clock.settle()
  expect((await band($, 'terminal')).text).toMatch(/Thinking/)
})

test('a helper\'s card says what it found', async ($, on) => {
  expect(foundFrom('completed', '## Result\nFound the bug in `src/live-server.js` at line 40. More text.')).toMatch(/^Found the bug in live-server\.js/)
  expect(foundFrom('completed', 'See [the docs](https://example.com/docs/page.html) and **C:\\work\\app\\speak.py** now.')).toBe('See the docs and speak.py now')
  expect(foundFrom('completed', 'Read https://example.com/a/b/notes.html. Then more.')).toBe('Read notes.html')
  expect(foundFrom('completed', '- 3 bugs in the parser\n- 1 in the lexer')).toBe('3 bugs in the parser')
  expect(foundFrom('completed', 'and/or stays as it is.')).toBe('and/or stays as it is')
  const long = foundFrom('completed', 'The status strip draws every phase with a calm colour and the crab walks the bar while Claude works on')
  expect(long!.length).toBeLessThanOrEqual(70)
  expect(long).toMatch(/…$/)
  expect(long).not.toMatch(/\s…$/)
  expect(foundFrom('completed', '')).toBeUndefined()
  expect(foundFrom('failed', 'boom')).toBe('Stopped early')
  expect(foundFrom('stopped', undefined)).toBe('Stopped early')

  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  await spawn($, 'Review the change')
  await w.clock.settle()
  await $.agent.report({
    agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed',
    text: '## Result\nFound the bug in `src/live-server.js` at line 40. More text.',
  })
  // The list said "done" first: the report still fills in what it found.
  w.agents.push({ id: 'agent-2', status: 'completed', taskStatus: 'completed', tokenCount: 10, tokenSamples: [], label: 'x' })
  await w.clock.advance(2100)
  await $.agent.report({ agentId: 'agent-2', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'Looks good.' })
  await w.clock.settle()
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const rows = (await term.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  await term.unmount()
  expect(rows.find(x => x.startsWith('Explore the codebase'))).toMatch(/· done · Found the bug in live-server\.js at line 40$/)
  expect(rows.find(x => x.startsWith('Review the change'))).toMatch(/· done · Looks good$/)
  // Never sent to the companion.
  expect(JSON.stringify(w.posts)).not.toMatch(/Found the bug|found/)
})

test('"Make room" shows when the chat is nearly full and Claude is not mid-turn', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const measure = (percent: number) =>
    $.session.measure({ context: { window: 200_000, tokens: percent * 2000, percent }, rateLimits: [], changed: ['context'] })
  await submit($, 'go')
  await measure(90)
  await w.clock.advance(300)
  for (const surface of DRAWN) expect((await band($, surface)).hasRoom).toBe(false) // working
  await finish($, 'answer')
  await w.clock.settle()
  for (const surface of DRAWN) expect((await band($, surface)).hasRoom).toBe(true) // done
  expect((await band($, 'terminal')).hasRoom).toBe(false)
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await ui.press({ key: 'room' })
  await ui.unmount()
  await w.clock.settle()
  expect(w.state.ran).toEqual(['compact'])
  await w.clock.advance(20_100) // done fades to idle: still there
  expect((await band($, 'desktop')).hasRoom).toBe(true)
  await measure(60)
  await w.clock.settle()
  expect((await band($, 'desktop')).hasRoom).toBe(false)
})

test('"Make room" stays away when the session has no /compact', async ($, on) => {
  const w = world(on)
  w.state.commands = ['clear']
  await begin($, w)
  await submit($, 'go')
  await $.session.measure({ context: { window: 200_000, tokens: 190_000, percent: 95 }, rateLimits: [], changed: ['context'] })
  await finish($, 'answer')
  await w.clock.settle()
  expect((await band($, 'desktop')).hasRoom).toBe(false)
})

test('a running helper with nothing new is not posted every 2 s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look around')
  await spawn($, 'Explore the codebase', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 500, tokenSamples: [], label: 'Reading' })
  await w.clock.advance(2100)
  const before = w.posts.length
  await w.clock.advance(2000)
  await w.clock.advance(2000)
  expect(w.posts.length).toBe(before)
  const agent = w.agents[0]
  if (agent) agent.tokenCount = 900
  await w.clock.advance(2000)
  expect(w.posts.length).toBe(before + 1)
  expect((last(w).helpers as { tokens: number }[])[0]?.tokens).toBe(900)
})

// ---- a helper's permission prompt (live screen, 2026-12-12)

test('a helper asks for permission after Claude is Done: Needs you, then Done again with the same time', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'look at the docs')
  await spawn($, 'Explore the docs', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 100, tokenSamples: [], label: 'Explore the docs' })
  await w.clock.advance(120_000)
  await finish($, 'answer')
  await w.clock.settle()
  expect(last(w).phase).toBe('done')
  expect((await band($, 'terminal')).text).toMatch(/Done · took 2:00/)

  await w.clock.advance(3000)
  const r = await $.classic.PermissionRequest({
    agent_id: 'agent-1',
    agent_type: 'Explore',
    tool_name: 'Glob',
    tool_input: { pattern: '**/*.md', path: 'C:/work/app/docs/preview' },
  })
  await w.clock.settle()
  expect(r.decision).toBeUndefined() // observe only: never answers
  expect(last(w)).toMatchObject({ phase: 'waiting', waitingFor: 'permission', waitingText: 'A helper asks: OK to search files?', event: 'needs-you' })
  expect((await band($, 'terminal')).text).toMatch(/Needs you · A helper asks: OK to search files\?/)
  expect(w.events().filter(x => x === 'needs-you')).toHaveLength(1)
  // The helper's own card says it waits for the person (amber, still).
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const alts = async () => (await pane.findAll({ type: 'Svg' })).map((x: { props: { alt?: unknown } }) => String(x.props.alt)).join(' | ')
  expect(await alts()).toMatch(/Needs you: OK to search files\?/)

  // The person says Yes: the helper's step runs.
  await $.tool.call({ tool: 'Glob', pattern: '**/*.md', agentId: 'agent-1' } as never)
  await w.clock.advance(300)
  expect(await alts()).not.toMatch(/Needs you/)
  await pane.unmount()
  expect(last(w).phase).toBe('done')
  expect(last(w).waitingText).toBeUndefined()
  expect((await band($, 'terminal')).text).toMatch(/Done · took 2:00/)
})

test('a helper prompt never sticks: its end, a busy session or 10 quiet minutes clear it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await spawn($, 'Explore', 'Explore')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 1, tokenSamples: [], label: 'Explore' })
  await w.clock.advance(5000)
  await finish($, 'answer')
  await w.clock.settle()
  const ask = () => $.classic.PermissionRequest({ agent_id: 'agent-1', tool_name: 'Bash', tool_input: { command: 'ls', description: 'List files' } })

  // The session says busy again once it is answered.
  await ask()
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w).waitingText).toBe('A helper asks: OK to run: List files?') // the helper's words stay
  await state($, 'busy')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('done')

  // No news at all: cleared after 10 minutes.
  await ask()
  await w.clock.settle()
  expect(last(w).phase).toBe('waiting')
  await w.clock.advance(10 * 60_000 + 1000)
  expect(last(w).phase).not.toBe('waiting')

  // The helper finishes.
  await ask()
  await w.clock.settle()
  expect(last(w).phase).toBe('waiting')
  await $.agent.report({ agentId: 'agent-1', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.advance(300)
  expect(last(w).phase).not.toBe('waiting')
})

test('Claude\'s own permission wait works as before; its own PermissionRequest changes nothing; a helper waits its turn', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'read it')
  const gate = { open: () => {} }
  w.state.gate = new Promise<void>(r => (gate.open = r))
  const call = $.tool.call({ tool: 'Read', file_path: 'C:/work/app/README.md' })
  await w.clock.advance(300)
  await $.classic.PermissionRequest({ tool_name: 'Read', tool_input: { file_path: 'C:/work/app/README.md' } })
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(last(w)).toMatchObject({ phase: 'waiting', waitingFor: 'permission', waitingText: 'OK to read README.md?', event: 'needs-you' })
  expect((await band($, 'terminal')).text).toMatch(/Needs you · OK to read README\.md\?/)
  // A helper asking meanwhile does not take over Claude's own wait.
  await $.classic.PermissionRequest({ agent_id: 'agent-7', tool_name: 'Glob', tool_input: {} })
  await w.clock.settle()
  expect(last(w).waitingText).toBe('OK to read README.md?')
  gate.open()
  w.state.gate = undefined
  await state($, 'busy')
  await call
  await w.clock.advance(300)
  expect(last(w).phase).toBe('waiting')
  expect(last(w).waitingText).toMatch(/^A helper asks/)
  await $.agent.report({ agentId: 'agent-7', subagentType: 'x', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.advance(300)
  expect(last(w).phase).toBe('working')
  expect(w.events().filter(x => x === 'needs-you')).toHaveLength(2)
})

test('a resumed chat shows the quiet Ready strip right away', async ($, on) => {
  const w = world(on, { turns: 3 })
  await begin($, w)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toContain('Ready · your turn')
  expect((await band($, 'terminal')).text).toContain('Ready · your turn')
})

test('a chat with no prompts yet keeps the band hidden', async ($, on) => {
  const w = world(on, { turns: 0 })
  await begin($, w)
  for (const surface of ALL) {
    const b = await band($, surface)
    expect(b.alt).toBeUndefined()
    expect(b.text).toBe('')
  }
})

test('/resume and /branch: the Ready strip shows and posts carry the new chat id', async ($, on) => {
  const w = world(on)
  await begin($, w)
  for (const [source, id] of [['resume', 'sess-2'], ['fork', 'sess-3']] as const) {
    await ($ as Engine).session.end({ reason: 'resume', sessionId: w.state.sessionId, resume: { sessionId: w.state.sessionId } })
    w.state.sessionId = id
    await ($ as Engine).classic.SessionStart({ source })
    await w.clock.advance(300)
    expect((await band($, 'vscode')).alt).toContain('Ready · your turn')
    expect(last(w).session).toBe(id)
  }
})

test("a helper's own to-do list never changes Claude's list", async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'Do the work')
  const call = ($ as Engine).tool.call
  await call({ tool: 'TaskCreate', tool_use_id: 'a', subject: 'Mine' })
  await call({ tool: 'TaskCreate', tool_use_id: 'b', subject: 'Theirs only', agentId: 'agent-1' })
  await call({ tool: 'TaskUpdate', tool_use_id: 'c', taskId: 't-4', status: 'completed', agentId: 'agent-1' })
  await w.clock.advance(300)
  expect(last(w).tasks).toEqual({ done: 0, total: 1 })
})

// ---- facts, poses, loops, plans, other chats

const poseNow = (w: World) => last(w).pose
const press = async ($: Engine, key: string) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'vscode' })
  await ui.press({ key })
  await ui.unmount()
}
const wake = ($: Engine, noop: boolean, delaySeconds = 120) =>
  $.tool.call({ tool: 'ScheduleWakeup', delaySeconds, reason: 'check again', prompt: '/loop check', noop })
const trigger = ($: Engine) => $.prompt.submit({ text: '/loop check', wait: false, origin: { kind: 'scheduled-trigger' } })
const text = async ($: Engine) => (await band($, 'terminal')).text
/** One loop round, from its trigger to its end. */
async function round($: Engine, w: World, noop: boolean, reason: 'answer' | 'error' = 'answer') {
  await trigger($)
  await wake($, noop)
  await finish($, reason)
  await w.clock.advance(300)
}

test('facts: distinct files, commands and failed steps of Claude itself, until the next prompt', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  for (const f of ['a.ts', 'a.ts', 'b.ts']) await $.tool.call({ tool: 'Read', file_path: `C:/work/app/${f}` })
  await $.tool.call({ tool: 'Read', file_path: 'C:/work/app/helper.ts', agentId: 'agent-1' } as never)
  await $.tool.call({ tool: 'Write', file_path: 'C:/work/app/c.ts', content: 'x' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/d.ts', old_string: 'fail', new_string: 'x' })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'fail' })
  expect(await text($)).toMatch(/Read 2 files · changed 1 file · ran 2 commands · 2 steps failed/)
  await submit($, 'next')
  expect(await text($)).not.toMatch(/Read 2|failed/)
})

test('the pose follows the step, moves with its words, and holds 1.5 s', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const cases = [
    [{ tool: 'Read', file_path: 'a' }, 'read'],
    [{ tool: 'Edit', file_path: 'a', old_string: 'x', new_string: 'y' }, 'hammer'],
    [{ tool: 'Bash', command: 'ls' }, 'type'],
    [{ tool: 'Grep', pattern: 'x' }, 'search'],
    [{ tool: 'WebFetch', url: 'https://x.y', prompt: 'p' }, 'search'],
    [{ tool: 'Agent', description: 'x', prompt: 'x' }, 'think'],
  ] as const
  for (const [input, pose] of cases) {
    await w.clock.advance(1600)
    await $.tool.call(input as never)
    await w.clock.advance(300)
    expect([input.tool, poseNow(w)]).toEqual([input.tool, pose])
  }
  await w.clock.advance(1600)
  await $.tool.call({ tool: 'Read', file_path: 'a' })
  await w.clock.advance(400)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await w.clock.advance(300)
  expect(poseNow(w)).toBe('read')
  await w.clock.advance(1200)
  expect(poseNow(w)).toBe('type')
})

test('passed tests cheer and a failed step slumps, for two seconds', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'Bash', command: 'npm test' })
  await w.clock.advance(300)
  expect(poseNow(w)).toBe('cheer')
  await w.clock.advance(2000)
  expect(poseNow(w)).toBe('type')
  await $.tool.call({ tool: 'Bash', command: 'fail' })
  await w.clock.advance(300)
  expect(poseNow(w)).toBe('slump')
})

test('only a command that plainly ran tests, with its own result, counts as tests', () => {
  for (const command of ['npm test', 'cd app && npx vitest run', 'python -m pytest -q 2>&1', 'cargo test', 'npm run test:queue', 'claude plugin test mods/x'])
    expect([command, isTestRun({ command })]).toEqual([command, true])
  expect(isTestRun({ command: 'node checks/all.mjs', description: 'Run the unit tests' })).toBe(true)
  for (const command of ['npm test | tail -5', 'npm test || true', 'npm test; echo ok', 'npm test &', 'cat test.log', 'npm install', 'git commit -m "npm test"', 'pytest --collect-only', 'npm test && git push'])
    expect([command, isTestRun({ command })]).toEqual([command, false])
  expect(isTestRun({ command: 'npm test', run_in_background: true })).toBe(false)
  expect(isTestRun({ command: 'node x', description: 'Write the tests' })).toBe(false)
})

test('no news for 3 minutes is said while Claude works, never while it waits on the person', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await w.clock.advance(170_000)
  expect(await text($)).not.toMatch(/No news/)
  await w.clock.advance(11_000)
  expect(await text($)).toMatch(/No news for 3 min/)
  await w.clock.advance(60_000)
  expect(await text($)).toMatch(/No news for 4 min/)
  await $.tool.call({ tool: 'Glob', pattern: 'x', agentId: 'agent-1' } as never) // a helper's step is news too
  expect(await text($)).not.toMatch(/No news/)
  await state($, 'waiting', 'permission prompt')
  await w.clock.advance(10 * 60_000)
  expect(await text($)).not.toMatch(/No news/)
})

test('the same step failing three times in a row is said', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const bad = () => $.tool.call({ tool: 'Bash', command: 'fail' })
  await bad()
  await bad()
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await bad()
  await bad()
  expect(await text($)).not.toMatch(/Same step/)
  await bad()
  expect(await text($)).toMatch(/Same step failed 3 times/)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(await text($)).not.toMatch(/Same step/)
})

test('an edit that failed is not counted as a changed file', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/bad.ts', old_string: 'fail', new_string: 'x' })
  await $.tool.call({ tool: 'Edit', file_path: 'C:/work/app/good.ts', old_string: 'a', new_string: 'b' })
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(w.posts.at(-1)?.filesChanged).toBe(1)
})

test('a usage limit is gone once its reset time has passed', async () => {
  const s = { phase: 'idle', mood: 'neutral', turnStartedAt: null, tasks: null, step: null, stepsSeen: [], files: [], contextPct: 1, limit: { pct: 82, resets: '3:00 PM', until: START } }
  const at = (now: number) => stripModel(s as never, { running: 0, total: 0 }, now).limit
  expect(at(START - 1)).toEqual({ pct: 82, resets: '3:00 PM' })
  expect(at(START)).toBeUndefined()
})

test('the usage limit shows from 75%, the highest window', async ($, on) => {
  expect(limitFrom([{ percentUsed: 74.9 }], START)).toBeUndefined()
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  const measure = (five: number) =>
    $.session.measure({
      context: { window: 200_000, tokens: 1, percent: 1 },
      rateLimits: [{ kind: 'five_hour', percentUsed: five, resetsAt: new Date(START + 3_600_000).toISOString() }, { kind: 'seven_day', percentUsed: 76 }],
      changed: ['rateLimits'],
    })
  await measure(82.5)
  expect(await text($)).toMatch(/82% of your usage limit · resets \d/)
  await measure(20)
  expect(await text($)).toMatch(/76% of your usage limit$/m)
})

test('a self-paced loop: rounds are counted by what Claude said of them, and a typed prompt is not a round', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'watch the build')
  await wake($, false)
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(await text($)).toMatch(/Loop on · next check at \d/)
  expect(await text($)).toMatch(/1 round: 1 changed/)

  await trigger($)
  expect(await text($)).toMatch(/Round 2/)
  await wake($, true, 5) // the engine waits at least a minute
  const before = w.events().length
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(poseNow(w)).toBe('clock') // straight back to its nap
  expect(w.events().length).toBe(before) // nothing new sets off nothing
  await w.clock.advance(3000)
  expect(poseNow(w)).toBe('clock')
  expect(await text($)).toMatch(/2 rounds: 1 quiet, 1 changed/)

  await submit($, 'how is it going?')
  expect(await text($)).not.toMatch(/Round \d/) // his own question, between two rounds
  await finish($, 'answer')
  expect(await text($)).toMatch(/2 rounds:/)
  for (const surface of DRAWN) expect((await band($, surface)).buttons).toEqual([]) // watched, never touched

  // Claude ends it.
  await trigger($)
  await $.tool.call({ tool: 'ScheduleWakeup', stop: true })
  await finish($, 'answer')
  expect(await text($)).not.toMatch(/Loop on|round/)
  expect(w.state.loopCalls).toEqual(['ScheduleWakeup', 'ScheduleWakeup', 'ScheduleWakeup']) // Claude's own only
})

test('a fixed loop: changed when a file changed, else checked; a one-shot reminder is no loop', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'remind me at 3')
  await $.tool.call({ tool: 'CronCreate', cron: '0 15 1 1 *', prompt: 'x', recurring: false })
  await finish($, 'answer')
  expect(await text($)).not.toMatch(/Loop on/)

  w.state.jobs = [{ id: 'job-1', recurring: true, nextFireAt: START + 300_000 }]
  await submit($, 'check every 5 minutes')
  await $.tool.call({ tool: 'CronCreate', cron: '*/5 * * * *', prompt: 'x', recurring: true })
  await finish($, 'answer')
  await trigger($)
  await $.tool.call({ tool: 'Edit', file_path: 'a.ts', old_string: 'x', new_string: 'y' })
  await finish($, 'answer')
  expect(await text($)).toMatch(/Loop on · next check at \d/)
  expect(await text($)).toMatch(/2 rounds: 1 checked, 1 changed/)
  await finish($, 'aborted') // Stop ends the turn, not the job
  await w.clock.advance(21_000)
  expect(await text($)).toMatch(/Loop on/)
  await submit($, 'stop it')
  await $.tool.call({ tool: 'CronDelete', id: 'job-1' })
  await finish($, 'answer')
  expect(await text($)).not.toMatch(/Loop on/)
})

test('three failed rounds in a row warn once and leave the loop on', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'watch')
  await wake($, false)
  await finish($, 'answer')
  for (let i = 0; i < 4; i++) await round($, w, false, 'error')
  expect(w.state.toasts.filter(x => /3 loop rounds failed/.test(x))).toHaveLength(1)
  expect(await text($)).toMatch(/4 rounds failed in a row · 5 rounds: 1 changed, 4 failed/)
  await round($, w, false)
  expect(await text($)).not.toMatch(/failed in a row/)
})

test('Stop drops a self-paced loop only when its wakeup is gone; /clear drops it; a round that never comes ends it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const start = async () => {
    await submit($, 'watch')
    await wake($, false, 600)
  }
  const isOn = async () => /Loop on|Round \d/.test(await text($))
  await start()
  await finish($, 'aborted')
  expect(await isOn()).toBe(false)
  await start()
  w.state.jobs = [{ id: 'w', nextFireAt: START + 600_000 }]
  await finish($, 'aborted')
  await w.clock.advance(21_000) // "Stopped · as you asked" shows first
  expect(await isOn()).toBe(true)
  await ($ as Engine).session.end({ reason: 'clear', sessionId: 'sess-1' })
  await submit($, 'hello')
  expect(await isOn()).toBe(false)
  await start()
  await finish($, 'answer')
  await w.clock.advance(14 * 60_000)
  expect(await isOn()).toBe(true)
  await w.clock.advance(2 * 60_000)
  expect(await isOn()).toBe(false)
})

test('a loop with nothing left scheduled is over', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'watch')
  await wake($, false)
  await ($ as Engine).classic.Stop({ stop_hook_active: false, session_crons: [] })
  await finish($, 'answer')
  expect(await text($)).not.toMatch(/Loop on/)
})

test('the loop survives a reload of the mod', async ($, on) => {
  const w = world(on, { turns: 2 })
  await begin($, w)
  await submit($, 'watch')
  await wake($, true)
  await finish($, 'answer')
  await begin($, w) // a reload runs session.start again
  expect(await text($)).toMatch(/Loop on · next check at/)
  expect(await text($)).toMatch(/1 round: 1 quiet/)
})

test('a ready plan holds up the list, and "Read the plan" sends its text to the reader', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'plan it')
  const gate = { open: () => {} }
  w.state.gate = new Promise<void>(res => (gate.open = res))
  const call = $.tool.call({ tool: 'ExitPlanMode', plan: '# The plan' } as never)
  await w.clock.advance(300)
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(poseNow(w)).toBe('plan')
  expect((await band($, 'vscode')).buttons).toContain('Read the plan')
  await press($, 'plan')
  await w.clock.settle()
  expect(w.state.spoken).toEqual(['# The plan'])
  w.state.fetchFails = true // the companion went away
  await state($, 'waiting', 'permission prompt')
  await w.clock.advance(11_000)
  expect((await band($, 'vscode')).buttons).not.toContain('Read the plan')
  gate.open()
  w.state.gate = undefined
  await state($, 'busy')
  await call
})

test('"Where was I?" after ten minutes away: asked, changed, next; it survives a reload and goes at the next prompt', async ($, on) => {
  expect(nextFrom('Done.\n\n**Next:** run `npm test`.')).toBe('run npm test.')
  expect(nextFrom('## Next steps:\n1. Ship it\n2. Rest')).toBe('Ship it')
  expect(nextFrom('The next: thing is odd')).toBeUndefined()
  const w = world(on, { turns: 1 })
  await begin($, w)
  await submit($, 'Fix the **login** page so that people can sign in with their phone number again\nmore detail')
  await $.tool.call({ tool: 'Edit', file_path: 'a.ts', old_string: 'x', new_string: 'y' })
  await finish($, 'answer', { answer: 'Fixed.\nNext: check it on your phone' })
  await w.clock.advance(9 * 60_000)
  expect(await text($)).not.toMatch(/You asked/)
  await begin($, w)
  await w.clock.advance(61_000)
  const line = /You asked: Fix the login page so that people can sign in with their… · 1 file changed · Next: check it on your phone/
  expect(await text($)).toMatch(line)
  await ($ as Engine).session.attach({ surface: 'vscode', clientId: 'vscode:default' })
  expect(await text($)).toMatch(line)
  await submit($, 'go on')
  await finish($, 'answer')
  await w.clock.advance(21_000)
  expect(await text($)).not.toMatch(/You asked/)
})

test('other chats: asked for every 5 s at most and only while drawn; only the ones that wait get a button', async ($, on) => {
  const w = world(on)
  const chat = (session: string, pose: string, phase = 'working') => ({ session, title: `Chat ${session}`, pose, phase, at: START })
  w.state.chats = [chat('sess-1', 'wave', 'waiting'), chat('b', 'ready', 'idle'), chat('c', 'asleep', 'idle'), chat('d', 'type'), chat('e', 'wave', 'waiting'), chat('f', 'plan', 'waiting')]
  await begin($, w)
  await w.clock.advance(20_000)
  expect(w.state.sessionAsks).toBe(0) // nothing drawn yet
  await submit($, 'go')
  await band($, 'vscode')
  await w.clock.advance(5000)
  expect(w.state.sessionAsks).toBe(1)
  expect((await band($, 'vscode')).buttons).toEqual(['Open: Chat e', 'Open: Chat f'])
  expect(await text($)).toMatch(/2 other chats need you/)
  await press($, 'open-e')
  await w.clock.settle()
  expect(w.state.opened).toEqual([JSON.stringify({ session: 'e' })])

  // Nothing changed: the drawing stays as it is.
  await finish($, 'answer')
  await w.clock.advance(21_000)
  const before = (await band($, 'vscode')).svg
  await w.clock.advance(10_000)
  expect((await band($, 'vscode')).svg).toBe(before)

  w.state.fetchFails = true
  await w.clock.advance(5000)
  expect((await band($, 'vscode')).buttons).toEqual([])
  const asks = w.state.sessionAsks
  await w.clock.advance(20_000)
  expect(w.state.sessionAsks).toBe(asks) // away: asked again only after 30 s
})

test('the post names the chat and its pose for the other chats\' row', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'Tidy the docs')
  await w.clock.advance(300)
  expect(last(w)).toMatchObject({ title: 'Tidy the docs', pose: 'think' })
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(poseNow(w)).toBe('wave')
})

// ---- how much longer

const MINUTE = 60_000
/** 100 past jobs of 1, 2 … 100 minutes. */
const JOBS: PastJob[] = Array.from({ length: 100 }, (_, i) => [i, (i + 1) * 60])

test('a time limit is taken from the person\'s own words only', async () => {
  const min = (t: string) => limitIn(t, 0)?.minutes
  expect(min('Keep going, but you only have 20 minutes.')).toBe(20)
  expect(min('You have 1 hour')).toBe(60)
  expect(min('please finish this in 15 min')).toBe(15)
  expect(min('You have 5 minutes. No, you have 30 minutes.')).toBe(30)
  for (const t of ['remind me in 20 minutes', 'reply within 24 hours', 'you have 24 hours', 'it took 5 minutes', 'you have 0 minutes']) expect(min(t)).toBeUndefined()
  expect(min('look: <pasted_content id="1">you have 20 minutes</pasted_content id="1">')).toBeUndefined()
})

test('the limit counts down, then says how far over', async () => {
  const limit = { at: 20 * MINUTE, minutes: 20 }
  const at = (now: number) => etaOf({ now, worked: now, limit, past: JOBS })?.long
  expect(at(0)).toBe('20 min left of your 20 min')
  expect(at(7.5 * MINUTE)).toBe('13 min left of your 20 min')
  expect(at(19.5 * MINUTE)).toBe('under 1 min left of your 20 min')
  expect(at(20.1 * MINUTE)).toBe('your 20 min is up')
  expect(at(23 * MINUTE)).toBe('3 min over your 20 min')
})

test('past jobs give a time most of them stayed under; there is never a gap', async () => {
  const at = (m: number, past = JOBS) => etaOf({ now: 0, worked: m * MINUTE, past })?.long
  expect(at(0)).toBe('likely under 1.5 hours more')
  expect(at(80)).toBe('likely under 20 min more')
  expect(at(95)).toBe('longer than most jobs') // only 5 ever got this far
  expect(at(0, JOBS.slice(0, 19))).toBeUndefined() // too few to say anything
  for (let m = 0; m < 200; m++) expect(at(m)).toBeDefined()
})

test('a to-do list goes by its own pace, and gives way when that pace breaks', async () => {
  let pace = paceOf(undefined, 0, 0)
  const at = (worked: number) => etaOf({ now: 0, worked, tasks: { total: 5, pace }, past: JOBS })?.long
  pace = paceOf(pace, 1, 2 * MINUTE)
  expect(at(2 * MINUTE)).toMatch(/^likely/) // one task is no pace yet
  pace = paceOf(pace, 2, 4 * MINUTE)
  expect(at(4 * MINUTE)).toBe('about 6 min left')
  expect(at(5 * MINUTE)).toBe('about 5 min left')
  expect(at(11 * MINUTE)).toMatch(/^likely/)
})

test('a job that goes on is kept once, and a broken store is an empty one', async () => {
  expect(withJob([[1, 5], [2, 9]], 2, 30.4)).toEqual([[1, 5], [2, 30]])
  expect(withJob(Array.from({ length: 300 }, (_, i): PastJob => [i, 1]), 999, 2).length).toBe(300)
  expect(readPast({ a: 1 })).toEqual([])
  expect(readPast([[1, 2], 'x', [3]])).toEqual([[1, 2]])
})

test('the strip shows the time left, learns from the finished job, and leaves waits out', async ($, on) => {
  const w = world(on)
  const kept: { value: unknown; version: number } = { value: JOBS, version: 1 }
  on('store.get', (_, e) => ((e as { isVersioned?: boolean }).isVersioned ? { ...kept } : { value: kept.value }) as never)
  on('store.set', (_, e) => {
    kept.value = (e as { value: unknown }).value
    kept.version += 1
    return { value: { isSet: true, version: kept.version } } as never
  })
  await begin($, w)
  await submit($, 'Tidy the docs')
  await w.clock.settle()
  expect((await band($, 'vscode')).svg).toContain('under 1.5 hours')
  await submit($, 'You only have 10 minutes')
  await w.clock.advance(65_000)
  expect((await band($, 'vscode')).svg).toContain('9 min left')
  await state($, 'waiting', 'permission prompt')
  await w.clock.advance(60_000)
  expect((await band($, 'vscode')).svg).not.toContain('min left')
  await state($, 'busy')
  await w.clock.advance(5_000)
  await finish($, 'answer')
  await w.clock.settle()
  const job = (kept.value as PastJob[]).at(-1)
  expect(job?.[1]).toBeGreaterThan(60)
  expect(job?.[1]).toBeLessThan(80) // 130 s by the clock, a minute of it spent waiting
  expect((await band($, 'vscode')).svg).not.toContain('min left')
})

// ---- faults found in the review of 22 Dec

const asksFor = ($: Parameters<Parameters<typeof test>[1]>[0], agent_id: string | undefined, command: string, description: string) =>
  $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command, description }, ...(agent_id ? { agent_id, agent_type: 'Explore' } : {}) })
const says = async ($: Parameters<Parameters<typeof test>[1]>[0]) => (await band($, 'terminal')).text

test('two helpers ask: when one is gone the other still needs you', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await spawn($, 'One')
  await spawn($, 'Two')
  for (const id of ['agent-1', 'agent-2']) w.agents.push({ id, status: 'running', taskStatus: 'running', tokenCount: 1, tokenSamples: [], label: id })
  await finish($, 'answer')
  await asksFor($, 'agent-1', 'rm -r old', 'Delete the old folder')
  await asksFor($, 'agent-2', 'ls', 'List files')
  await w.clock.settle()
  expect(await says($)).toContain('Delete the old folder') // the first to ask
  await $.agent.report({ agentId: 'agent-2', subagentType: 'x', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.settle()
  expect(await says($)).toContain('Delete the old folder')
  await $.agent.report({ agentId: 'agent-1', subagentType: 'x', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'ok' })
  await w.clock.settle()
  expect(await says($)).not.toContain('Needs you')
})

test('a helper that asks during your answer to Claude gets its turn after it', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await spawn($, 'One')
  w.agents.push({ id: 'agent-1', status: 'running', taskStatus: 'running', tokenCount: 1, tokenSamples: [], label: 'x' })
  await asksFor($, undefined, 'npm test', 'Run the tests')
  await state($, 'waiting', 'permission prompt')
  await asksFor($, 'agent-1', 'rm -r old', 'Delete the old folder')
  await w.clock.settle()
  expect(await says($)).toContain('Run the tests')
  await state($, 'busy')
  await w.clock.settle()
  expect(await says($)).toMatch(/Needs you.*Delete the old folder/)
})

test('Needs you names the step that asks, not the last one started', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  let open = (): void => {}
  w.state.gate = new Promise<void>(r => (open = r))
  const first = $.tool.call({ tool: 'Read', file_path: 'C:/other/secret.txt' })
  await w.clock.advance(50)
  const second = $.tool.call({ tool: 'Read', file_path: 'C:/work/app/notes.md' })
  await w.clock.advance(50)
  await $.classic.PermissionRequest({ tool_name: 'Read', tool_input: { file_path: 'C:/other/secret.txt' } })
  await state($, 'waiting', 'permission prompt')
  await w.clock.settle()
  expect(await says($)).toContain('secret.txt')
  expect(await says($)).not.toContain('notes.md')
  open()
  await first
  await second
})

test('a time limit is for its own job, in the words people use', async ($, on) => {
  const min = (t: string) => limitIn(t, 0)?.minutes
  expect(min('You have around 1 hour to come to a conclusion')).toBe(60)
  expect(min('you have about an hour')).toBe(60)
  expect(min('you have half an hour')).toBe(30)
  expect(min('you have up to 30 minutes')).toBe(30)
  expect(min('Why are the tests done in 10 minutes?')).toBeUndefined()
  expect(min('How are you? You have 10 minutes')).toBe(10)
  const w = world(on)
  await begin($, w)
  await submit($, 'You have 60 minutes. Tidy the docs')
  await w.clock.advance(120_000)
  expect((await band($, 'vscode')).svg).toContain('left')
  await finish($, 'answer')
  await submit($, 'what is 2+2?')
  await w.clock.advance(6_000)
  expect((await band($, 'vscode')).svg).not.toContain('left of your')
  expect((await band($, 'vscode')).svg).not.toContain('min left')
})

test('words after a slash command are the job: its limit and what you asked', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'What is the weather')
  await finish($, 'answer')
  await w.clock.advance(60_000)
  await $.prompt.submit({ text: '/tidy You have 60 minutes. Fix the login page', command: 'tidy', wait: false })
  await $.turn.start({ turnId: 'turn-2' })
  await w.clock.advance(6_000)
  expect((await band($, 'vscode')).svg).toContain('min left')
  await finish($, 'answer')
  await w.clock.advance(11 * MINUTE)
  expect(await says($)).toContain('Fix the login page')
  expect(await says($)).not.toContain('weather')
})

test('words after a command that ran nothing are not brought back later', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.prompt.submit({ text: '/model opus please', command: 'model', wait: false })
  await submit($, 'Fix the login page')
  await finish($, 'answer')
  await w.clock.advance(1000)
  await $.turn.start({ turnId: 'turn-9' })
  await finish($, 'answer')
  await w.clock.advance(11 * MINUTE)
  expect(await says($)).toContain('Fix the login page')
})

test('two helpers are over at idle: a third helper that asks is shown', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  for (const n of ['One', 'Two', 'Three']) await spawn($, n)
  for (const id of ['agent-1', 'agent-2', 'agent-3']) w.agents.push({ id, status: 'running', taskStatus: 'running', tokenCount: 1, tokenSamples: [], label: id })
  await finish($, 'answer')
  await asksFor($, 'agent-1', 'rm -r old', 'Delete the old folder')
  await asksFor($, 'agent-2', 'ls', 'List files')
  await state($, 'idle')
  await w.clock.advance(20_000)
  await asksFor($, 'agent-3', 'ls', 'Third thing')
  await w.clock.settle()
  expect(await says($)).toContain('Needs you')
})

const CLOSED = "The user doesn't want to proceed with this tool use. The tool use was rejected. STOP what you are doing and wait for the user to tell you how to proceed."
const SAID_NO = "The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said: use tea"

test('a question closed with no answer: a calm Stopped, no cheer, nothing failed', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'ask me')
  w.state.refusal = CLOSED
  await state($, 'waiting', 'input needed')
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
  await finish($, 'answer', { answer: '' })
  await state($, 'idle')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('idle')
  expect(poseNow(w)).toBe('stopped')
  expect(await text($)).toMatch(/Stopped · as you asked/)
  expect(await text($)).not.toMatch(/Done|failed/)
  expect(w.events().filter(x => x !== 'needs-you')).toEqual([])
})

test('No with a word on what to do instead: Claude goes on, its answer is Done and nothing failed', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'ask me')
  w.state.refusal = SAID_NO
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
  await finish($, 'answer')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('done')
  expect(await text($)).not.toMatch(/failed/)
})

test('one lost post is sent again within a second; only a second loss waits', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await submit($, 'go')
  await w.clock.advance(300)
  await state($, 'waiting', 'input needed')
  await w.clock.advance(300)
  expect(last(w).phase).toBe('waiting')
  w.state.rejectNext = 1
  await finish($, 'aborted')
  await w.clock.advance(1000)
  expect(last(w).phase).toBe('idle')
})
