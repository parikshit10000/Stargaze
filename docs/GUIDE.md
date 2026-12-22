# The guide

Everything about Claude Read Aloud + Live Feedback, in one place. The short
version, with install steps, is the [README](../README.md).

## Contents

- [What you get](#what-you-get)
- [The parts](#the-parts)
- [More on installing](#more-on-installing)
- [Settings](#settings)
- [Turn a part off](#turn-a-part-off)
- [After a Claude Code update](#after-a-claude-code-update)
- [Tests](#tests)
- [Read aloud: full guide](#read-aloud-full-guide)
- [What the patch changes](#what-the-patch-changes)
- [Troubleshooting](#troubleshooting)

## What you get

| | Feature | What it does |
| --- | --- | --- |
| 🔊 | **Read aloud** | Reads Claude's last reply, a part you highlight, or your own draft. Pause, go back 10 s, skip 10 s, stop. |
| 🖍️ | **Follow-along highlight** | The word being read is highlighted in the chat, so your eyes can follow your ears. |
| 🦀 | **Status strip** | A small crab whose body says what is happening, with real facts beside it. |
| 🧑‍🤝‍🧑 | **Helper cards** | One card per helper agent: what it does, its model, its time, its tokens and cost. |
| 🌌 | **Sky** | A quiet star field behind the chat (dark themes only). More stars as the chat fills up. A soft green aurora when the whole task list is done. |
| 🔔 | **Needs you** | When Claude waits for you, the status bar says so, and the taskbar button blinks once if the window is in the back. |

### The status strip

The crab stands in one fixed spot. Its body says what is happening. The words
beside it say what Claude really did. A bar shows only when Claude keeps a
to-do list.

<img src="preview/strip-hammer.png" alt="Status strip: Working, editing extension.js, read 4 files, changed 2, 1 step failed. The crab hammers." width="480">

A yellow "!" always means "you".

<img src="preview/strip-plan.png" alt="Status strip: Needs you, plan is ready. The crab holds up a list, with a yellow exclamation mark." width="480">

| The crab | What it means | Do I need to do anything? |
| --- | --- | --- |
| waves, with a "!" | Claude needs an answer | **Yes** |
| holds up a list, with a "!" | a plan is ready | **Yes** |
| light bulb in a cloud, book, hammer, screen, magnifying glass | thinking, reading, changing files, running a command, searching | No |
| cheers | done | Read the reply |
| slumps under a rain cloud | something failed; if it stays, the whole turn failed | Only if it stays |
| dizzy, with stars | the same step failed 3 times, or 3 loop rounds did | Have a look |
| sleeps by a clock | a loop waits for its next check | No |
| both claws up | your turn | When you like |
| nightcap | your turn, quiet for 10 minutes | When you like |
| pause sign | you pressed Stop | When you like |

**Loops:** "Next check 2:30" counts down. Each round leaves a mark: small dot
quiet, big dot changed, cross failed. Quiet rounds are not read aloud. The
strip only watches a loop. It never stops one.

<img src="preview/strip-loop-wait.png" alt="Status strip: Next check 2:29, 8 rounds, 6 quiet, 2 changed. The crab sleeps by a clock." width="480">

**How much longer:** after the clock. "12 min left of your 20 min" when you gave
a time limit. "Likely under 10 min more" is learned from your past jobs: about
4 in 5 stay under it. It can go up on a long job. The job lengths stay on your
computer.

<img src="preview/strip-eta-likely.png" alt="Status strip: Working, 1:20, likely under 10 min more" width="480">

**Other chats:** a row of small crabs, one for each other open chat.

<img src="preview/strip-others.png" alt="Status strip with small crabs for other chats; one waves" width="480">

### Plans and easier reading

- When a plan is ready its main points are read aloud. **Read the plan** reads
  all of it. The plan tab has its own speaker.
- Point at a paragraph and press the speaker beside it to read from there.
- The **switch with a speaker** beside the message box turns "Always read aloud"
  on or off for **this chat**. The item in the bottom bar does it for all chats.
- **Send a message and the old reply stops.** You only hear what is new.
- **Aa** beside the message box: speed, short or full, easy read, and focus.

### Helper cards

When Claude sends out helpers, each one gets a card, with the same crab
poses as the strip.

<img src="preview/cards-480.png" alt="Helper cards: explore the codebase, review the change, run the tests (done)" width="480">

A finished card says what the helper found, like "Found: the bug in
live-server.js". Cards hold still while helpers work. The Helpers pane
opens by itself only where it sits beside the chat. Elsewhere, press the
**Helpers** button or type `/helpers`.

<img src="preview/cards-found.png" alt="Helper cards that say what each helper found" width="480">

### How full the chat is

The star sky shows how full the chat is (see below). The strip adds no
words for it until the chat is 85% full. Then, when Claude is not busy,
the note says "chat nearly full" and a **Make room** button shows (VS Code
and the desktop app). It runs `/compact`.

<img src="preview/strip-ready-full.png" alt="Status strip: Ready, your turn, chat nearly full" width="480">

A "Chat 46% full" chip with a pixel weather icon is in the gallery as an
option. It is off by default.

### The sky

The sky shows how full the chat is. A few stars when it is fresh. A
Milky Way when it is about 70% full. A warm tint near the limit.

<img src="preview/sky-ctx70.png" alt="Star field behind the chat at 70 percent full, with a faint Milky Way" width="480">

When the whole task list is done, a soft green aurora crosses the top,
with up to three meteors where they cross no text. Then it goes still again.
The sky waits until the strip's own "Done" hop is over: one thing moves at
a time.

<img src="preview/sky-shower.png" alt="Green aurora after all tasks are done" width="480">

The sky drifts slowly, a little quicker while Claude works. It comes to rest
when Claude needs you, while you type or dictate, and while a reply is read
aloud. It never flashes, and it stops moving if your system asks for reduced motion.

## The parts

| Part | Where | What it is |
| --- | --- | --- |
| **read-aloud** | this folder | Claude Code plugin. The voice engine and the `/read-aloud:*` commands. |
| **live-feedback** | `mods/live-feedback/` | Claude Code mod. The status strip and the helper cards. |
| **read-aloud-controls** | `mods/read-aloud-controls/` | Claude Code mod. Read-aloud buttons above the prompt **in the terminal**. |
| **Companion extension** | `vscode-extension/` | VS Code / Cursor extension. Buttons, hotkeys, settings panel, the in-chat speaker, the sky, "needs you" alerts. |

You can install any mix. The voice needs the **read-aloud** plugin.
## More on installing

The install steps are in the [README](../README.md#install). Some more detail:

- From a local copy, give the folder path to `marketplace add` instead.
- Inside Claude Code you can type the same as `/plugin marketplace add …`
  and `/plugin install …`.
- Start a new Claude Code session (or run `/reload-plugins`) to see them.
- `npm run build:vsix` builds the extension file too. Or install it with
  `code --install-extension <file>.vsix`.

The extension finds the installed read-aloud plugin by itself. It reads
Claude Code's own plugin list: a local-folder marketplace first, then the
newest installed version. If it finds nothing, it says: "Install the voice:
claude plugin install read-aloud@claude-read-aloud" (add the marketplace
first, as in the README's step 2). You can also set `claudeReadAloud.script` to the path
of `speak.py`.

### The in-chat buttons and the sky

VS Code gives no way to add a button inside another extension's panel. So
the extension adds a small script to the Claude Code panel on your machine.
This is opt-in.

1. Open the Command Palette (**Ctrl+Shift+P**).
2. Run **"Claude Read Aloud: Install in-chat button"**.
3. Read the note, confirm, then reload the window.

This adds the speaker buttons beside the mic, right-click **Read aloud**,
the follow-along highlight, and the sky. Undo it any time with
**"Claude Read Aloud: Remove in-chat button"**. Read
[what the patch changes](#what-the-patch-changes) before you turn it on.

## Settings

Open **Settings** and search for `claudeReadAloud`, or use the **Read
Aloud** section inside Claude Code's sidebar (it has a **Background**
part for the sky).

| Setting | Default | What it does |
| --- | --- | --- |
| `claudeReadAloud.sky.enabled` | on | Show the star sky behind the chat. |
| `claudeReadAloud.sky.animations` | on | Let the sky move (meteors, light streaks). Off = still stars only. |
| `claudeReadAloud.sky.dim` | 0 | Dim the sky, in percent (0 to 80). |
| `claudeReadAloud.notify.statusBar` | on | Show "Needs you" and "Done" in the status bar. |
| `claudeReadAloud.notify.flashTaskbar` | on | Blink the taskbar button once when Claude needs you and the window is in the back (Windows). |
| `claudeReadAloud.composerButton` | off | Keep the in-chat patch on. Set by the install command. |
| `claudeReadAloud.python` | empty | Which Python to use. Empty = `python` on Windows, `python3` elsewhere. |
| `claudeReadAloud.script` | empty | Path to `speak.py`. Empty = find the installed plugin. |

## Turn a part off

| Part | How to turn it off |
| --- | --- |
| Read aloud | `claude plugin disable read-aloud@claude-read-aloud` |
| Status strip and helper cards | `claude plugin disable live-feedback@claude-read-aloud` |
| Terminal read-aloud buttons | Press **×** on the row (type `/readaloud` to bring it back), or `claude plugin disable read-aloud-controls@claude-read-aloud` |
| Sky | Set `claudeReadAloud.sky.enabled` to off, or use the **Background** switch in the Read Aloud panel |
| Sky movement only | Set `claudeReadAloud.sky.animations` to off |
| Status bar alerts | Set `claudeReadAloud.notify.statusBar` to off |
| Taskbar blink | Set `claudeReadAloud.notify.flashTaskbar` to off |
| In-chat patch (buttons, highlight, sky) | Run **"Claude Read Aloud: Remove in-chat button"**, then reload |
| Companion extension | Uninstall it from the Extensions view (the in-chat patch is undone after a restart) |

Use `enable` in place of `disable` to turn a plugin back on.

## After a Claude Code update

A Claude Code update replaces the panel files, so the in-chat patch is gone.

1. When VS Code starts, the companion extension checks the panel.
2. If the patch is missing and you had it on, it puts it back by itself.
3. It then says "Read-aloud panel extras updated. Reload to see them."
   Click **Reload Window**.

The same happens once when a new version of this extension brings new
buttons or sky code. Until you reload, the in-chat buttons and the sky are missing. Everything
else keeps working: the hotkeys, the status bar button, and both mods.
The mods use Claude Code's official mod API, so updates do not remove them.

## Tests

First run `npm install` once. It fetches jsdom, the one test tool the
buttons and sky checks need. Then run `npm test`.

| Command | What it checks |
| --- | --- |
| `npm test` | everything below |
| `npm run test:mods` | validates and tests both mods, and the marketplace file |
| `npm run test:art` | the drawing code (`art.ts`): every state, width and odd input |
| `npm run test:buttons` | the in-chat buttons script (jsdom) |
| `npm run test:sky` | the sky script (jsdom) |
| `npm run test:server` | the companion's local server routes |
| `npm run test:patcher` | the patcher: build, apply to a fake copy, revert |
| `npm run test:live` | end to end: real server, real sky, real strip, in Chromium; saves `vscode-extension/test/out/live-*.png` (add `-- --update-docs` to refresh `docs/preview/live-*.png`) |
| `npm run preview` | draws every strip and card state to `docs/preview/` (one picture per state, 320, 480 and 800 px wide stacked), plus one gallery page `docs/preview/index.html` (needs Chromium) |
| `npm run build:vsix` | builds the companion extension's `.vsix` |

The pictures (`npm run preview`, `npm run test:live`) need Chromium. They
find Playwright's Chromium by themselves, or the one `CHROME_PATH` names.
To get it: `npx playwright install chromium`.

# Read aloud: full guide

The rest of this page is the guide for the read-aloud part. It comes from
the original project, updated for this fork.

<img src="../assets/composer-button.png" alt="Read aloud speaker button inside the chat input, beside the microphone" width="730">

If you work with Claude Code all day, you read all day — and at some point you
stop absorbing and start skimming. Listening shifts the load from your eyes to
your ears: you take in the whole answer, keep your eyes on the code it
describes, and reply better. And when reading itself is the hard part — low
vision, dyslexia, screen fatigue — it makes Claude Code usable at all.

Free out of the box: system voices with zero setup, or one command installs
[Kokoro], a genuinely good local neural voice — no account, no key, 54 voices.

**[▶ Watch the 30-second demo](../assets/demo.webm)**

## Use

| | |
| --- | --- |
| `/read-aloud:speak` | read the last reply aloud |
| `/read-aloud:speak-stop` | stop |
| `/read-aloud:speak-auto on` | read **every** reply automatically (off by default) |
| `/read-aloud:speak-auto short` | read only the first few sentences of every reply |
| `/read-aloud:speak-status` | show provider, voice, and where the config lives |
| `/read-aloud:voice` | pick a voice: list, try, set |
| `/read-aloud:voice-setup` | one-time install of the free Kokoro neural voice |

**On Linux, run `/read-aloud:voice-setup` first.** macOS and Windows system
voices are decent out of the box; Linux's stock voice is espeak, which is not.
One command and ~340MB later you have a genuinely pleasant local voice, free
forever — the plugin will remind you once if you skip this.

(Type `/speak` and let completion fill the namespace — commands are listed
under their plugin name.)

Long replies start speaking in ~1–3 seconds regardless of length: text is
split at sentence boundaries into ramped chunks (small first — its size *is*
the time-to-first-sound), and each next chunk is made while the previous
one plays, so there are no gaps.

### In the terminal

With **read-aloud-controls** installed, a row of buttons sits above the
prompt in the terminal: **Read reply** (`r`), **Read my draft** (`d`), and
while reading **Pause** (`p`), **⏪ 10s** (`b`), **10s ⏩** (`f`) and
**Stop** (`s`). It shows only in the terminal; the VS Code panel has its own
speaker buttons.

## The Windows reader

On Windows the reader plays the audio itself (through Windows' own wave
player), so it can:

- **pause and resume** mid-sentence,
- **go back or skip 10 seconds**,
- **pause when you start dictating**: when a microphone comes on (a
  dictation app, a call), the reading pauses. Turn this off with
  `speak.py --set-dictation ignore` (or the switch in the Read Aloud panel).

From a shell: `speak.py --toggle`, `--pause`, `--resume`, `--back`,
`--forward`, `--stop`.

## Voices

| Provider | Cost | Setup |
| --- | --- | --- |
| `system` *(default)* | free | none — uses macOS `say`, Linux speech-dispatcher, or Windows SAPI |
| `kokoro` | free | **`/read-aloud:voice-setup`** — local neural voice, 54 voices, no account (one-time ~340MB download) |
| `openrouter` | free model by default | set `OPENROUTER_API_KEY` — Fish Audio voices (default model `fish-audio/s3-pro:free`; paid models too) with exact word timings for the highlight |
| `speechify` | ~$10 / 1M chars | set `SPEECHIFY_API_KEY` |
| `elevenlabs` | from ~$5/mo | set `ELEVENLABS_API_KEY` |
| `openai` | ~$15 / 1M chars | set `OPENAI_API_KEY` |
| `command` | free | any local engine ([Piper], [Kokoro], …) via a command template |

Config lives at `~/.config/claude-read-aloud/config.json`
(`%APPDATA%\claude-read-aloud\config.json` on Windows):

```json
{
  "provider": "openrouter",
  "voice": "",
  "speed": 1.0,
  "auto_read": false
}
```

`voice` is the provider's own voice name/id (macOS: `say -v '?'` lists yours;
cloud providers list voices in their consoles). For `openrouter` with Fish
Audio, `voice` is a Fish voice reference id from fish.audio, and `""` means
the default voice; `model` picks another OpenRouter speech model. Put API keys
in environment variables (`api_keys` in the file also works, but the
environment is safer and wins).

Other settings in the same file:

| Key | Default | What it does |
| --- | --- | --- |
| `auto_read` | `false` | `true` = read every reply, `"short"` = first lines only |
| `auto_sentences` | `3` | how many sentences `"short"` reads |
| `pause_on_dictation` | `true` | pause when a microphone comes on (Windows) |
| `audio_latency` | `0.15` | seconds from player to ear; the highlight waits this long |
| `max_chars` | `12000` | hard cap, ~14 minutes of speech |

A local neural engine plugs in through `command` — `{text}` is replaced with
the text to speak; add `{out}` if your engine writes a WAV for the plugin to
play (that's what enables gapless chunking):

```json
{
  "provider": "command",
  "command": "piper -m /path/to/voice.onnx -f {out}"
}
```

## Follow-along highlight

While a reply is read, the word being spoken is highlighted in the chat.
With OpenRouter / Fish Audio the timings are exact (the voice service says
when each word starts). With other voices they are estimated from word
length and punctuation, which keeps the highlight within a word or two.
It needs the in-chat patch.

## The fine print that saves you a support ticket

- **Auto-read is off by default, on purpose.** A working session produces hours
  of speech per day (we measured 4+). Try `/speak-auto short` first: you hear
  the opening lines of each reply and can ask for the rest.
- **Replies cap at 12,000 characters** (~14 minutes) and say so when cut.
  Code blocks are spoken as "code omitted" — nobody wants JSON read aloud.
- **Stop always works mid-sentence**: `/speak-stop`, or the button/hotkey below.
- **A new reading replaces the old one.** Two voices at once are unlistenable.
- Speechify's WAV arrives with broken (streaming) header sizes; the plugin
  repairs them — if you ever hear a burst of static with another tool, that's
  what it was.

## Buttons and hotkeys in VS Code

The companion extension adds, safely and update-proof:

- a status-bar **Read aloud** button (bottom-left, under the chat input),
- a toolbar icon on the Claude Code panel,
- hotkeys (⌘⌥ in place of Ctrl+Alt on macOS):

| Keys | Does |
| --- | --- |
| **Ctrl+Alt+S** | read the last reply |
| **Ctrl+Alt+X** | stop |
| **Ctrl+Alt+P** | pause or resume |
| **Ctrl+Alt+,** | back 10 seconds |
| **Ctrl+Alt+.** | forward 10 seconds |

- the settings panel, voice picker, right-click menu, and in-chat buttons below.

See [the README's install steps](../README.md#install) for how
to install it.

The status-bar button sits bottom-left, directly under the chat input, and the
toolbar icon rides on the Claude Code panel itself:

<img src="../assets/status-bar.png" alt="Read aloud button in the VS Code status bar" width="368">
<img src="../assets/toolbar-icon.png" alt="Speaker icon in the Claude Code panel toolbar" width="300">

## In-chat buttons + right-click "Read aloud"

The two triggers that actually feel native — and, in daily use, the ones you
end up reaching for:

- **Speaker buttons inside the chat box, right next to the mic.** Click one
  and it reads the reply you're looking at — the visible conversation in that
  pane, never another tab's and never a transcript from somewhere else.
  Highlight text first and it reads *that*. The speaker on a reply and the one
  beside Send are **linked**: they are one control, so both show the same
  state (reading, paused) and either one pauses or stops.
- **A Draft button** reads what you typed in the message box, before you send.
- **Back and stop** controls sit beside them while a reading plays.
- **Highlight any text in the chat → right-click → "Read aloud"** in the same
  menu as copy/paste.

The speaker sits right where your eyes already are, next to the mic:

<img src="../assets/composer-button.png" alt="Read aloud speaker button inside the chat input, beside the microphone" width="730">

Highlight, right-click, and it's in the same menu as copy and paste:

<img src="../assets/context-menu.png" alt="Right-click menu on highlighted text showing Read aloud below Cut, Copy, and Paste" width="700">

The extension offers this once on startup (a small toast); or run
**"Claude Read Aloud: Install in-chat button"** from the Command Palette,
confirm, reload. Undo any time with **"Remove in-chat button"**.

### Settings panel and voice picker

A **Read Aloud** section lives inside Claude Code's own sidebar: current voice
with test, provider switcher, speed, auto-read, dictation pause, the in-chat
button toggle, and the **Background** (sky) switches.
**Change voice…** opens a searchable picker of the current provider's voices —
selecting one saves it and plays a sample in that voice immediately.

<img src="../assets/settings-panel.png" alt="Read Aloud settings panel inside the Claude Code sidebar" width="319">
<img src="../assets/voice-picker.png" alt="Voice picker listing Kokoro voices, michael highlighted" width="600">

### What the patch changes

VS Code offers no way to put a button inside another extension's webview, so
this works by *patching two files of the installed Claude Code extension* on
your machine:

- `webview/index.js` gets a script **appended** (never spliced — an upstream
  change can stop it matching, but can't corrupt the bundle). The script has
  two parts, each in its own safety wrapper so one cannot break the other:
  the buttons (speaker, draft, highlight, right-click capture) and the sky.
  Both only **add** things on top; nothing in the panel is removed, moved or
  restyled. If the sky hits any error, it removes itself.
- `extension.js`'s Content-Security-Policy gains **one** directive,
  `connect-src http://127.0.0.1:48777`, so the panel can reach this
  extension's local server. That is a real, if small, widening of the webview
  sandbox — one localhost port — and it's the entire reason this is opt-in
  rather than default.

Originals are backed up beside each file (`*.cra-orig`) and restored exactly on
removal: **"Remove in-chat button"** does it right away, and uninstalling the
extension does it after the editor restarts. By hand, copy each `*.cra-orig`
back over its file, or reinstall Claude Code. **Every Claude Code update wipes the patch**; the extension notices on
startup and re-applies it, asking you to reload (see
[After a Claude Code update](#after-a-claude-code-update)). Worst case, the
buttons and sky disappear until the next reload — the hotkeys and status-bar
button never depend on it. If you previously hand-patched these files with
something else, revert that first; the patcher refuses to stack two
injections.

This is a local mod, in the same spirit as browser extensions that add
buttons to websites. It never leaves your machine. The *right* fix is
Anthropic shipping a TTS affordance natively — if you want that, add your
voice to a feature request on
[anthropics/claude-code](https://github.com/anthropics/claude-code/issues).

## How it decides what to read

- `/speak` and auto-read use the session's own transcript (hooks receive the
  exact path — never a guess).
- The VS Code button scopes to the window's workspace, so a busier session in
  another project can't hijack what gets read.
- The in-chat speaker reads the newest visible reply in its own pane, or the
  text you highlighted.

## Troubleshooting

- **No sound at all.** Run `/read-aloud:speak-status`. Check the provider and
  that its key is set. Try `provider: "system"` to rule out the service.
- **"needs an API key".** Set the key named in the message (for example
  `OPENROUTER_API_KEY`) in your environment, then restart VS Code or the
  terminal so it sees the new value.
- **The in-chat buttons or sky are gone.** Claude Code probably updated.
  Reload the window. If they are still gone, run **"Install in-chat button"**
  again.
- **The terminal buttons are gone.** You may have pressed **×**. Type
  `/readaloud` to bring them back.
- **The terminal buttons say the plugin is not installed.** Install it:
  `claude plugin install read-aloud@claude-read-aloud`.
- **The reading stops when I talk.** That is the dictation pause. Turn it off
  with `speak.py --set-dictation ignore`.
- **The sky is too bright.** Raise `claudeReadAloud.sky.dim`, or turn off
  `claudeReadAloud.sky.animations` for still stars.

## Credits and license

MIT. See [LICENSE](../LICENSE) and [NOTICE](../NOTICE).

- Based on claude-read-aloud by Michael Gifford (MIT).
- Changes in this fork by parikshit10000.
- Ideas and recipes from other projects are credited in [NOTICE](../NOTICE).

[Piper]: https://github.com/rhasspy/piper
[Kokoro]: https://github.com/thewh1teagle/kokoro-onnx
