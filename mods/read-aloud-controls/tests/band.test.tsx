import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { joinPath, speakCandidates, tidyPath } from '../hooks/paths'

const BAND = { plugin: 'read-aloud-controls', component: 'AbovePrompt' } as const
const PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
}
const PLAYING = { value: { value: { phase: 'playing', chunk: 0, chunks: 3 }, version: 0 } }

// The terminal gets the buttons.
test('idle shows Read reply and Read my draft on the terminal', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  expect(await ui.find({ key: 'reply' })).toBeDefined()
  expect(await ui.find({ key: 'draft' })).toBeDefined()
  expect(await ui.find({ key: 'toggle' })).toBeUndefined()
  await ui.unmount()
})

test('playing shows pause, back, forward and stop on the terminal', async ($, on) => {
  on('state.get', (_, e, next) => (e.key === 'reader' ? PLAYING : next(e)))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  for (const key of ['toggle', 'back', 'fwd', 'stop']) expect(await ui.find({ key })).toBeDefined()
  expect(await ui.find({ key: 'reply' })).toBeUndefined()
  await ui.unmount()
})

test('× hides the row on the terminal', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  await ui.press({ key: 'hide' })
  expect(await ui.find({ key: 'reply' })).toBeUndefined()
  await ui.unmount()
})

// Every other surface has its own speaker buttons: draw nothing there.
for (const surface of ['desktop', 'vscode'] as const) {
  test(`draws nothing on ${surface}`, async $ => {
    const ui = await $.ui.mount({ ...BAND, surface, props: PROPS })
    expect(await ui.find({ key: 'reply' })).toBeUndefined()
    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  })

  test(`draws nothing on ${surface} while reading`, async ($, on) => {
    on('state.get', (_, e, next) => (e.key === 'reader' ? PLAYING : next(e)))
    const ui = await $.ui.mount({ ...BAND, surface, props: PROPS })
    expect(await ui.find({ key: 'toggle' })).toBeUndefined()
    await ui.unmount()
  })
}

// Finding speak.py.
test('speak.py is looked for in this repo first, then the installed plugin', async () => {
  const list = speakCandidates({
    pluginRoot: 'C:\\repo\\mods\\read-aloud-controls',
    installedPlugins: {
      plugins: { 'read-aloud@claude-read-aloud': [{ installPath: 'C:\\cache\\read-aloud\\0.4.0' }] },
    },
    knownMarketplaces: { 'claude-read-aloud': { installLocation: 'C:\\mk\\claude-read-aloud' } },
  })
  expect(list).toEqual([
    'C:\\repo\\scripts\\speak.py',
    'C:\\cache\\read-aloud\\0.4.0\\scripts\\speak.py',
    'C:\\mk\\claude-read-aloud\\scripts\\speak.py',
  ])
})

test('speak.py search copes with missing or odd plugin lists', async () => {
  expect(speakCandidates({ pluginRoot: '/home/a/repo/mods/read-aloud-controls' })).toEqual([
    '/home/a/repo/scripts/speak.py',
  ])
  expect(
    speakCandidates({ pluginRoot: '', installedPlugins: { plugins: { 'read-aloud@claude-read-aloud': 'x' } }, knownMarketplaces: 7 }),
  ).toEqual([])
  expect(joinPath('/tmp/', 'a.state')).toBe('/tmp/a.state')
  expect(tidyPath('C:\\a\\b\\..\\c')).toBe('C:\\a\\c')
})

test('Read reply runs speak.py from beside this mod with the session transcript', async ($, on) => {
  const runs: string[][] = []
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('session.info', () => ({ value: { transcriptPath: 'T.jsonl' } }) as never)
  on('session.machine', () => ({ value: { sysname: 'Linux' } }) as never)
  on('env.get', () => ({ value: undefined }))
  // Only the repo's own scripts/speak.py exists (two folders above this mod).
  const looked: string[] = []
  on('fs.exists', (_, e) => {
    looked.push(e.path)
    return { value: /scripts[\\/]speak\.py$/.test(e.path) }
  })
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  await ui.press({ key: 'reply' })
  expect(runs.length).toBe(1)
  const argv = runs[0] ?? []
  expect(argv[0]).toBe('python3')
  expect(looked[0]).toBe(argv[1])
  expect(String(argv[1]).includes('mods')).toBe(false)
  expect(String(argv[1]).replace(/\\/g, '/')).toMatch(/\/scripts\/speak\.py$/)
  expect(argv.slice(2)).toEqual(['--transcript', 'T.jsonl', '--detach'])
  await ui.unmount()
})

// The reader writes its state to Python's temp folder: TMPDIR, then TEMP,
// then TMP, then /tmp off Windows. The band must look in the same place.
function readerWorld(on: On, env: Record<string, string>, sysname: string) {
  const clock = mock.clock(on, { now: 1_000_000 })
  const looked: string[] = []
  const raw: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('session.machine', () => ({ value: { sysname } }) as never)
  on('command.register', () => ({ value: { command: 'readaloud' } }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('env.get', (_, e) => ({ value: env[e.name] }))
  on('fs.exists', (_, e) => {
    // On Windows the kit hands a POSIX path over as C:\\tmp\\...: compare
    // without the drive and with / only (raw keeps the path as given).
    raw.push(e.path)
    looked.push(e.path.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/'))
    return { value: e.path.replace(/\\/g, '/').endsWith('/claude-read-aloud.state') }
  })
  on('fs.read', (_, e) => ({
    value: e.path.endsWith('claude-read-aloud.state') ? JSON.stringify({ state: 'playing', chunk: 1, chunks: 3 }) : '',
  }))
  return { clock, looked, raw }
}

// A loose `$` type keeps the helper short; the kit still checks each call.
type Engine = any // eslint-disable-line @typescript-eslint/no-explicit-any

async function startAndPoll($: Engine, clock: { advance: (ms: number) => Promise<void> }) {
  await $.session.start({ cwd: '/home/a', surface: 'terminal', isInteractive: true })
  await clock.advance(600)
}

test('macOS: with only TMPDIR set, the playing row shows', async ($, on) => {
  // macOS gives TMPDIR with a trailing slash.
  const w = readerWorld(on, { TMPDIR: '/var/folders/xy/abc/T/' }, 'Darwin')
  await startAndPoll($, w.clock)
  expect(w.looked).toContain('/var/folders/xy/abc/T/claude-read-aloud.state')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  for (const key of ['toggle', 'back', 'fwd', 'stop']) expect(await ui.find({ key })).toBeDefined()
  expect(await ui.find({ key: 'reply' })).toBeUndefined()
  await ui.unmount()
})

test('TMPDIR comes before TEMP, as in Python', async ($, on) => {
  const w = readerWorld(on, { TMPDIR: '/a/tmpdir', TEMP: '/b/temp', TMP: '/c/tmp' }, 'Linux')
  await startAndPoll($, w.clock)
  expect(w.looked).toContain('/a/tmpdir/claude-read-aloud.state')
  expect(w.looked.some(p => p.startsWith('/b/') || p.startsWith('/c/'))).toBe(false)
})

test('Linux with no temp variables: /tmp', async ($, on) => {
  const w = readerWorld(on, {}, 'Linux')
  await startAndPoll($, w.clock)
  expect(w.looked).toContain('/tmp/claude-read-aloud.state')
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  expect(await ui.find({ key: 'toggle' })).toBeDefined()
  await ui.unmount()
})

test('Windows: TEMP, as before', async ($, on) => {
  const w = readerWorld(on, { TEMP: 'C:\\Users\\a\\AppData\\Local\\Temp\\' }, 'Windows_NT')
  await startAndPoll($, w.clock)
  expect(w.raw).toContain('C:\\Users\\a\\AppData\\Local\\Temp\\claude-read-aloud.state')
})

test('a second press while the reader is still being looked for does not say "not installed"', async ($, on) => {
  const runs: string[][] = []
  const toasts: string[] = []
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string; message?: string }).text ?? (e as { message?: string }).message))
    return { value: undefined } as never
  })
  on('session.info', () => ({ value: { transcriptPath: 'T.jsonl' } }) as never)
  on('session.machine', () => ({ value: { sysname: 'Linux' } }) as never)
  on('env.get', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: /scripts[\\/]speak\.py$/.test(e.path) }))
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  await Promise.all([ui.press({ key: 'reply' }), ui.press({ key: 'reply' })])
  expect(toasts).toEqual([])
  expect(runs.length).toBe(2)
  await ui.unmount()
})

test('one button turns always reading on and off, for this chat', async ($, on) => {
  const runs: string[][] = []
  let saved: Record<string, unknown> = { auto_read: true, chats: { other: false } }
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    saved = { auto_read: true, chats: { other: false, me: !e.argv.includes('off') } }
    return { value: { exitCode: 0, stdout: '', stderr: '' } } as never
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['terminal'] }) as never)
  on('session.machine', () => ({ value: { sysname: 'Linux' } }) as never)
  on('command.register', () => ({ value: { command: 'readaloud' } }) as never)
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/a' : undefined }))
  on('fs.exists', (_, e) => ({ value: /speak\.py$|config\.json$/.test(e.path) }))
  on('fs.read', () => ({ value: JSON.stringify(saved) }))
  on('session.id', () => ({ value: 'me' }) as never)
  await startAndPoll($, clock)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal', props: PROPS })
  const label = async () => ((await ui.find({ key: 'always' })) as { props?: { label?: string } } | undefined)?.props?.label
  expect(await label()).toBe('Stop reading this chat aloud')
  await ui.press({ key: 'always' })
  expect(await label()).toBe('Always read this chat aloud')
  await ui.press({ key: 'always' })
  expect(await label()).toBe('Stop reading this chat aloud')
  expect(runs.map(r => r.slice(2))).toEqual([['--auto', 'off', '--chat', 'me'], ['--auto', 'last', '--chat', 'me']])
  await ui.unmount()
})
