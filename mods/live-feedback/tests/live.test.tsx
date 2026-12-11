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

function world(on: On, opts: { fetchFails?: boolean; surfaces?: string[] } = {}) {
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
  } = { fetchFails: opts.fetchFails ?? false, surfaces: opts.surfaces, noAgentId: false, gate: undefined, listCalls: 0 }
  const clock = mock.clock(on, { now: START })
  if (opts.surfaces) on('session.surfaces', () => ({ value: (state.surfaces ?? []) as never }))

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
  on('agent.list', () => {
    state.listCalls += 1
    return { value: agents as never }
  })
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
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('agent.spawn', () => {
    spawned += 1
    return state.noAgentId ? { model: 'claude-haiku-4-5' } : { model: 'claude-haiku-4-5', agentId: `agent-${spawned}` }
  })
  on('tool.call', async (_, e) => {
    if (state.gate) await state.gate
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

  // 20 s on, the plain resting strip, posted once more.
  await w.clock.advance(20_100)
  expect((await band($, 'terminal')).text).toMatch(/Resting/)
  expect((await band($, 'terminal')).text).not.toMatch(/Stopped/)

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
  expect(first).toMatch(/class="hop/)
  await w.clock.advance(1000)
  expect(await source()).toBe(first) // no redraw yet
  await w.clock.advance(700)
  const still = await source()
  expect(still).not.toBe(first)
  expect(still).not.toMatch(/class="hop/)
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
  // A phrase younger than 1.5 s is not replaced.
  await $.tool.call({ tool: 'Read', file_path: '/w/one.ts' })
  await w.clock.advance(1600)
  await $.tool.call({ tool: 'Read', file_path: '/w/two.ts' })
  await w.clock.advance(500)
  await $.tool.call({ tool: 'Read', file_path: '/w/three.ts' })
  expect((await band($, 'terminal')).text).toMatch(/· Reading two\.ts/)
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
  expect((await waitDuring({ tool: 'SomeTool' }, 'permission prompt')).posted).toBe('OK to use SomeTool?')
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
