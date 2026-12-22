import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Reader } from '../types'
import { joinPath, speakCandidates } from './paths'

// Read-aloud controls for the TERMINAL band above the prompt.
// The VS Code / Cursor panel has its own speaker buttons (the companion
// extension), so on every other surface this mod draws nothing.

const IDLE: Reader = { phase: 'idle', chunk: 0, chunks: 0 }
const reader = atom({ plugin: 'read-aloud-controls', key: 'reader' } as const, IDLE)
const isHidden = atom({ plugin: 'read-aloud-controls', key: 'isHidden' } as const, false)
// Are this chat's replies read by themselves? speak.py's settings file says.
const isAlways = atom({ plugin: 'read-aloud-controls', key: 'isAlways' } as const, false)

// %TEMP% paths the reader publishes its state to and reads commands from.
const files = { state: '', cmd: '', config: '' }

// The reader: python + speak.py, found once per session (see paths.ts).
const found: { python: string; speak: Promise<string | null> | undefined } = {
  python: 'python',
  speak: undefined,
}

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return JSON.parse(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/** One lookup, shared: a second press while it runs waits for the same answer. */
function findReader($: EngineInterface): Promise<string | null> {
  found.speak ??= lookForReader($)
  return found.speak
}

async function lookForReader($: EngineInterface): Promise<string | null> {
  try {
    const m = await $.session.machine()
    found.python = m.sysname === 'Windows_NT' ? 'python' : 'python3'
  } catch {}

  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? (home ? joinPath(home, '.claude') : '')
  const pluginsDir = configDir ? joinPath(configDir, 'plugins') : ''
  const list = speakCandidates({
    pluginRoot: $.plugin.root,
    installedPlugins: pluginsDir ? await readJson($, joinPath(pluginsDir, 'installed_plugins.json')) : undefined,
    knownMarketplaces: pluginsDir ? await readJson($, joinPath(pluginsDir, 'known_marketplaces.json')) : undefined,
  })
  for (const p of list) {
    try {
      if (await $.fs.exists(p)) return p
    } catch {}
  }
  return null
}

function same(a: Reader, b: Reader): boolean {
  return a.phase === b.phase && a.chunk === b.chunk && a.chunks === b.chunks
}

function statusText(r: Reader): string | undefined {
  if (r.phase === 'idle') return undefined
  if (r.phase === 'loading') return '🔊 getting voice…'
  return r.phase === 'paused' ? '⏸ reading paused' : '🔊 reading'
}

async function speak($: EngineInterface, args: string[]): Promise<void> {
  const script = await findReader($)
  if (!script) {
    $.ui.toast('Read aloud: the read-aloud plugin is not installed. Run: claude plugin install read-aloud@claude-read-aloud')
    return
  }
  try {
    const r = await $.process.run([found.python, script, ...args], { timeoutMs: 20_000 })
    if (r.exitCode !== 0) {
      const why = (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.exitCode}`
      $.ui.toast(`Read aloud: ${why}`)
    }
  } catch (err) {
    $.ui.toast(`Read aloud could not start: ${String(err).slice(0, 120)}`)
  }
}

// Pause, resume, back and forward go straight to the running reader's command file.
async function tell($: EngineInterface, word: string): Promise<void> {
  if (files.cmd) {
    try {
      await $.fs.write(files.cmd, word)
      return
    } catch {}
  }
  await speak($, [`--${word}`])
}

let pollTimer: Timer | undefined

async function poll($: EngineInterface, showStatus: boolean): Promise<void> {
  let next = IDLE
  try {
    if (files.state && (await $.fs.exists(files.state))) {
      const s = JSON.parse(await $.fs.read(files.state))
      if (s && typeof s.state === 'string') {
        next = { phase: s.state, chunk: Number(s.chunk ?? 0), chunks: Number(s.chunks ?? 0) }
      }
    }
  } catch {}
  const was = await read($, reader)
  if (!same(was, next)) {
    await update($, reader, () => next)
    if (showStatus) $.ui.status(statusText(next))
  }
}

async function pollAlways($: EngineInterface): Promise<void> {
  if (!files.config) return
  const cfg = (await readJson($, files.config)) as { auto_read?: unknown; chats?: Record<string, unknown> } | undefined
  if (!cfg) return // none yet, or being written: keep what is shown
  const own = cfg.chats?.[await $.session.id()] // this chat's own switch, else the one for all
  const next = typeof own === 'boolean' ? own : Boolean(cfg.auto_read)
  if ((await read($, isAlways)) !== next) await update($, isAlways, () => next)
}

async function toggleAlways($: EngineInterface): Promise<void> {
  await pollAlways($)
  await speak($, ['--auto', (await read($, isAlways)) ? 'off' : 'last', '--chat', await $.session.id()])
  await pollAlways($)
}

// speak.py's config_path().
async function configFile($: EngineInterface): Promise<string> {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  let isWindows = false
  try {
    isWindows = (await $.session.machine()).sysname === 'Windows_NT'
  } catch {}
  const base = isWindows
    ? (await $.env.get('APPDATA')) || home
    : (await $.env.get('XDG_CONFIG_HOME')) || (home && joinPath(home, '.config'))
  return base ? joinPath(joinPath(base, 'claude-read-aloud'), 'config.json') : ''
}

async function readReply($: EngineInterface): Promise<void> {
  const { transcriptPath } = await $.session.info()
  await speak($, transcriptPath ? ['--transcript', transcriptPath, '--detach'] : ['--detach'])
}

async function readDraft($: EngineInterface): Promise<void> {
  const { text } = await $.prompt.read()
  if (!text.trim()) {
    $.ui.toast('Read aloud: the message box is empty')
    return
  }
  await speak($, ['--text', text, '--detach'])
}

// The folder speak.py writes its state to: Python's tempfile.gettempdir()
// order. TMPDIR (macOS sets it), then TEMP, then TMP; with none of them,
// /tmp on macOS and Linux. Windows always sets TEMP.
async function tempDir($: EngineInterface): Promise<string> {
  // Spelled out: the mod API lists the variables a module reads.
  const tmpdir = await $.env.get('TMPDIR')
  if (tmpdir) return tmpdir
  const temp = await $.env.get('TEMP')
  if (temp) return temp
  const tmp = await $.env.get('TMP')
  if (tmp) return tmp
  try {
    if ((await $.session.machine()).sysname !== 'Windows_NT') return '/tmp'
  } catch {}
  return ''
}

async function hide($: EngineInterface, value: boolean): Promise<void> {
  await update($, isHidden, () => value)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const tmp = (await tempDir($)).replace(/[\\/]+$/, '')
    if (tmp) {
      files.state = joinPath(tmp, 'claude-read-aloud.state')
      files.cmd = joinPath(tmp, 'claude-read-aloud.cmd')
    }
    files.config = await configFile($)
    // The status line is terminal furniture too: the panel shows its own.
    let onTerminal = true
    try {
      onTerminal = (await $.session.surfaces()).includes('terminal')
    } catch {}
    // Off the terminal this mod draws nothing, so it reads nothing either.
    pollTimer?.cancel()
    let beat = 0
    pollTimer = onTerminal
      ? $.clock.every(500, () => {
          void poll($, true)
          if (beat++ % 4 === 0) void pollAlways($)
        })
      : undefined
    // /readaloud brings the row back after × hid it.
    await $.command.register({ name: 'readaloud', description: 'Show the read-aloud buttons again' })
    return started
  })

  on('session.end', async ($, e, next) => {
    // /clear, /resume and /branch swap the chat inside this process, and no
    // session.start follows: keep watching the reader, or the row goes dead.
    if (e.reason !== 'clear' && e.reason !== 'resume') {
      pollTimer?.cancel()
      pollTimer = undefined
    }
    return next(e)
  })

  on('command.run', { command: 'readaloud' }, async $ => {
    await hide($, false)
    return { text: 'Read-aloud buttons are back above the prompt.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // Terminal only: the VS Code panel has its own speaker buttons.
    if (e.surface !== 'terminal') return next(e)
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)

    const r = await read($, reader)
    const { Box, Button, Text } = $.ui.resolve(e)
    const always = (
      <Button
        key="always"
        label={(await read($, isAlways)) ? 'Stop reading this chat aloud' : 'Always read this chat aloud'}
        hotkey="a"
        onPress={() => toggleAlways($)}
      />
    )

    if (r.phase === 'idle') {
      return (
        <Box>
          <Text dimColor>🔊 </Text>
          <Button key="reply" label="Read reply" hotkey="r" variant="primary" onPress={() => readReply($)} />
          <Text> </Text>
          <Button key="draft" label="Read my draft" hotkey="d" onPress={() => readDraft($)} />
          <Text> </Text>
          {always}
          <Text> </Text>
          <Button key="hide" label="×" role="dismiss" onPress={() => hide($, true)} />
        </Box>
      )
    }

    const where = r.chunks > 1 ? ` part ${r.chunk + 1}/${r.chunks}` : ''
    const label =
      r.phase === 'loading' ? '⏳ Getting voice…' : r.phase === 'paused' ? `⏸ Paused${where}` : `🔊 Reading${where}`
    const ready = r.phase !== 'loading'

    return (
      <Box>
        <Text color={r.phase === 'paused' ? 'yellow' : 'green'}>{label} </Text>
        {ready ? (
          <Button
            key="toggle"
            label={r.phase === 'paused' ? '▶ Resume' : '⏸ Pause'}
            hotkey="p"
            variant="primary"
            onPress={() => tell($, 'toggle')}
          />
        ) : null}
        {ready ? <Text> </Text> : null}
        {ready ? <Button key="back" label="⏪ 10s" hotkey="b" onPress={() => tell($, 'back')} /> : null}
        {ready ? <Text> </Text> : null}
        {ready ? <Button key="fwd" label="10s ⏩" hotkey="f" onPress={() => tell($, 'forward')} /> : null}
        {ready ? <Text> </Text> : null}
        <Button key="stop" label="⏹ Stop" hotkey="s" onPress={() => speak($, ['--stop'])} />
        <Text> </Text>
        {always}
      </Box>
    )
  })
}
