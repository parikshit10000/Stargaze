import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { isTypedByPerson } from '../hooks/register'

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

function world(on: On, opts: { fetchFails?: boolean } = {}) {
  const posts: Posted[] = []
  const requests: { url: string; method?: string; timeoutMs?: number }[] = []
  const opens: string[] = []
  const agents: Agent[] = []
  let spawned = 0
  const state = { fetchFails: opts.fetchFails ?? false }
  const clock = mock.clock(on, { now: START })

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.cwd', () => ({ value: 'C:/work/app' }))
  on('session.usage', () => ({
    value: { startedAt: START, context: { window: 200_000, tokens: 20_000, percent: 10 }, rateLimits: [] },
  }))
  on('command.register', () => ({ value: { command: 'helpers' } }))
  on('ui.open', (_, e) => {
    opens.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('agent.list', () => ({ value: agents as never }))
  on('http.fetch', (_, e) => {
    requests.push({ url: e.url, method: e.init?.method, timeoutMs: e.init?.timeoutMs })
    if (state.fetchFails) return { value: { status: 503, ok: false, headers: {}, text: '' } }
    posts.push(JSON.parse(String(e.init?.body)) as Posted)
    return { value: { status: 204, ok: true, headers: {}, text: '' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('agent.spawn', () => {
    spawned += 1
    return { model: 'claude-haiku-4-5', agentId: `agent-${spawned}` }
  })
  on('tool.call', (_, e) => {
    if (String(e.tool) === 'Bash' && String((e as { command?: string }).command).includes('fail')) {
      return { isError: true, result: 'exit 1', text: 'exit 1' }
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

/** Mounts the band on a surface and reads what it drew. */
async function band($: Engine, surface: (typeof ALL)[number]) {
  const ui = await $.ui.mount({ ...BAND, surface })
  const texts = (await ui.findAll({ type: 'Text' })).map((x: { text: string }) => x.text)
  const svg = await ui.find({ type: 'Svg' })
  const button = await ui.find({ type: 'Button', key: 'helpers' })
  const progress = await ui.find({ text: /Task \d+ of \d+/ })
  await ui.unmount()
  return {
    text: texts.join('\n'),
    alt: svg ? String(svg.props.alt) : undefined,
    hasButton: button !== undefined,
    progress: progress?.text,
  }
}

const last = (w: World) => w.posts[w.posts.length - 1] as Posted

test('the band stays hidden until something happens, on every surface', async ($, on) => {
  const w = world(on)
  await begin($, w)
  for (const surface of ALL) {
    const b = await band($, surface)
    expect(b.alt).toBeUndefined()
    expect(b.text).not.toMatch(/Resting|Thinking|Working/)
  }
})

test('a turn: thinking, working with a step trail, done, then a quiet idle strip', async ($, on) => {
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
  expect(working.text).toMatch(/Think → Read → Edit → Run/)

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
  expect(idle.text).toMatch(/Resting/)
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

test('tasks from TodoWrite fill the bar; the whole list done is one big moment', async ($, on) => {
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

test('error reasons end the turn in the error state; a failed tool only shows a note', async ($, on) => {
  const w = world(on)
  await begin($, w)
  const cases = [
    ['aborted', /Something went wrong · it was stopped/],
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
  expect(await moodAfter('why does it crash')).toBe('bad')
  expect(await moodAfter('thanks, perfect')).toBe('good')
  expect(await moodAfter('revert that')).toBe('bad')
  expect(await moodAfter('nothing happens')).toBe('bad') // "no" is a whole word only
})

test('the post to /live: its shape, rising seq, one per 250 ms, events at once', async ($, on) => {
  const w = world(on)
  await begin($, w)
  await $.session.measure({ context: { window: 200_000, tokens: 92_000, percent: 46 }, rateLimits: [], changed: ['context'] })
  await submit($, 'go')
  await w.clock.advance(300)

  const p = last(w)
  expect(Object.keys(p).sort()).toEqual(
    ['contextPct', 'cwd', 'filesChanged', 'helpers', 'mood', 'phase', 'seq', 'session', 'tasks', 'turnStartedAt', 'v'].sort(),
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
  await w.clock.advance(300)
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
  expect((await band($, 'terminal')).text).toMatch(/× A step failed: Bash/)
  for (const surface of DRAWN) expect((await band($, surface)).alt).toMatch(/A step failed: Bash/)
  await w.clock.advance(6100)
  expect((await band($, 'terminal')).text).not.toMatch(/A step failed/)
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
