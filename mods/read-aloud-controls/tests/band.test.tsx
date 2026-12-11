import { expect, test } from 'claude-code/testing'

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
