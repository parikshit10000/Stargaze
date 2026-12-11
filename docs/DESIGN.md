# Live feedback — design and contracts

This repo is one project with three parts that work together inside the
Claude Code panel in VS Code / Cursor:

| Part | Folder | What it is | Survives a Claude Code update? |
|---|---|---|---|
| Read aloud | `./` (scripts, skills, hooks) | Claude Code plugin: reads replies aloud | yes |
| Live feedback | `mods/live-feedback/` | Claude Code **mod** (plugin with a hooks module): status strip + helper cards | yes (official mod API) |
| Companion | `vscode-extension/` | VS Code extension: buttons, local server on `127.0.0.1:48777`, and an add-only patch of the panel (speaker buttons + **sky**) | the patch is re-applied by the extension after an update |
| Read-aloud controls | `mods/read-aloud-controls/` | small mod: read-aloud controls in the **terminal** band | yes |

## Ground rules (from the owner, do not break)

1. **Add, never replace.** Nothing the panel already has is removed, moved,
   hidden or restyled: messages, tool cards, the message box, the context
   wheel, mic and send buttons stay stock. Our layers sit on top
   (`pointer-events: none`) or beside.
2. If any part fails it must fail **quiet and stock**: a mod hook that
   throws is skipped by Claude Code; the sky catches its own errors and
   removes itself; the server ignores bad posts.
3. Nothing leaves the machine. The only network is `127.0.0.1:48777`.
4. Accessibility: the owner is dyslexic and has ADHD. Plain short words,
   one cue at a time, colour always paired with a shape, everything still
   under `prefers-reduced-motion`, nothing flashes faster than 3 times a
   second.
5. No code copied from repos without a licence (`ssc1999/claude-mods` has
   none: ideas only). MIT/Apache code may be adapted with a credit line.

## The look (agreed picture, minus the reef)

Target: a glass status strip with a glowing border in the state colour,
"Working · 2:14", a **segmented** bar (one segment per task) with gradient
fill, an orange pixel crab on the leading edge, a chip "2 helpers", and a
line "Task 4 of 7 · Writing tests". Helper cards: costume crab, title,
model badge, timer, "12k tokens · $0.03", sparkline, bar in the crab's
colour; a done card has a tick and a full green bar.

State colours (pair each with a shape):

| Phase | Colour | Shape / pose |
|---|---|---|
| idle | `#8A8F98` | crab asleep (closed eyes, "z") |
| listening (typing; sky only) | warm white | — |
| thinking | `#B7A4F5` | crab still, three thought dots |
| working | `#D97757` | crab walks the bar, claws busy |
| waiting / needs you | `#E0A23A` | crab stops, holds a "!" sign |
| done | `#4CB782` | crab hops once, tiny crown, confetti |
| error | `#E5484D` | crab with an "x" sign |
| mood bad | `#6E86B8` | crab droops (lower eyes, claws down) |

Motion rules: animate only while something is pending; still when finished.
Breathing 3–4 s on a sine curve. State changes 300–400 ms. The "done"
settle overshoots about 10% (spring bounce ≤ 0.25). Animate `transform`
and `opacity` only. Stars do not twinkle.

Text: system font stack `"Segoe UI", system-ui, -apple-system, sans-serif`
(SVG drawn as an image cannot load web fonts). Strip text ≥ 13 px, helper
card text ≥ 13 px (one size larger than the picture).

## Part 1: the mod `mods/live-feedback`

Files:
- `.claude-plugin/plugin.json` — name `live-feedback`.
- `hooks/hooks.json` — `{ "modules": ["./register.tsx"] }`.
- `hooks/model.ts` — shared types (already written; read it first).
- `hooks/art.ts` — **pure** SVG drawing. No `claude-code` imports, no
  clocks, no randomness: same input → byte-identical output. This matters:
  the VS Code panel skips a redraw when the SVG text is unchanged, so CSS
  animations inside keep running.
- `hooks/register.tsx` — events → state atoms → `ui.render` trees; posts
  to the companion.
- `types/` — `PluginState` declarations as the plugin-authoring docs ask.
- `tests/*.test.tsx` — `claude plugin test` tests.
- `tools/preview.mjs` — renders every state to `docs/preview/index.html`
  and PNGs (Chromium), for humans to judge.

Mod API reference (read before coding):
`C:/Users/ASUS/AppData/Local/Temp/claude/bundled-skills/2.1.345/2c0818acddfa502a0816a4a3031ed4fa/plugin-authoring/`
(`reference.md`, `look.md`, `types/claude-code.d.ts`, `examples/`).
Known traps:
- Atom refs need **literal** `plugin` and `key` strings
  (`atom({ plugin: 'live-feedback', key: 'phase' } as const, init)`).
- JSX uses the global factory `h`. **Never name a variable `h`.**
- `$.ui.resolve(e)` gives `Box`, `Text`, `Button`, `Svg`, `Progress`, …;
  the table differs per surface. Terminal has no `Svg`.
- VS Code (`e.surface === 'vscode'`) draws `Svg` as an image: CSS and SMIL
  animation run; no hover; no clicks inside it. It does not draw `Image`,
  backdrops, theme styles or sounds.
- An `Svg` with a `viewBox` and no width/height fills the row's width.
  Size the viewBox to the real width so text keeps its size:
  `width = clamp(round(bodyColumns * 7.2), 280, 900)` px, where
  `bodyColumns = e.props.bodyColumns ?? e.viewport?.columns ?? 60`.
- Panes dock beside the chat at ≥ 800 px; narrower they open inline above
  the prompt. Open with `rows` ≤ 12 when not fullscreen.

### Events → state (register.tsx)

| Event | Effect |
|---|---|
| `session.start` | reset; read `$.session.usage()` for context %; register command `helpers`; post once (a new session replaces the old picture) |
| `session.end` | post `{phase: idle, helpers: [], tasks: null}` at once (awaited, inside the hook's budget); on reason `clear` also reset the atoms |
| `prompt.submit` | `turnStartedAt = now`, phase `thinking`, `stepsSeen=['think']`, files changed = 0, clear a finished task list, mood from `e.text` (see Mood) only when the person typed it (not `isMeta`, not a notification/peer/plugin origin) |
| `session.state` | `busy` → `thinking`/`working` (keep the finer one); `waiting` → phase `waiting`, `waitingFor` from `e.waitingFor` (`permission prompt` → permission, `input needed`/`dialog open` → question, else other), event `needs-you`; `idle` → see `turn.complete` |
| `tool.call` | phase `working`; step from tool (`Read/Grep/Glob/LS/WebFetch/WebSearch` → read, `Edit/Write/MultiEdit/NotebookEdit` → edit and add `e.file_path` to the changed set, `Bash/PowerShell` → run, `TodoWrite` → update tasks from `e.todos`, `Task*`/`TaskCreate`/`TaskUpdate` → update tasks when the shape allows; a helper's own `TodoWrite` (`e.agentId` set) is ignored); `await next(e)` and if the result `isError` → errorText for 6 s (not a phase change unless the turn ends) |
| `agent.spawn` | `r = await next(e)`; add a Helper (`id = r.agentId ?? e.tool_use_id`, model `r.model`, role from type/description); open the Helpers pane the first time in a turn; event `helper-start` |
| `agent.report` | helper status (`completed` → done, `failed`, `stopped`); event `helper-done` |
| `turn.complete` | main agent (no `e.agentId`): `reason` `answer` → phase `done` + `lastTurnMs`, event `reply-done` (or `tasks-done` when all tasks are complete and there were ≥ 2); `aborted`/`refusal`/`error` → phase `error` + event `error`. With `e.agentId`: set the helper's model; add usage tokens only for a helper `$.agent.list()` never gave a `tokenCount` (one measure, not two) |
| `session.measure` | `contextPct` from `e.context.percent` (or tokens/window × 100) |
| every 2 s while any helper runs | refresh helpers from `$.agent.list()` (tokens, cost, activity, status); stop the timer when none run |

Task item completion → event `task-done`. Done fades to idle after 20 s
(strip shows "Done · took 2:14 · 3 files changed" until then; after that a
quiet idle strip, one line, crab asleep). Never invent a percentage: with
no task list the bar shows the step trail Think → Read → Edit → Run → Reply.

Mood (no model call): `bad` when the prompt matches words like
`no|wrong|still (broken|failing|not)|doesn't work|didn't work|not working|again|ugh|why (is|does|did)|broken|undo|revert`
(case-insensitive, whole words); `good` for `thanks|thank you|great|perfect|works|nice|awesome|love it`;
otherwise keep the last mood, decaying to neutral after 2 turns.

Role from helper type/description: `Explore`/search/find → explorer;
review/audit/verify/check → reviewer; test/qa → tester;
design/ui/look → designer; plan/architect → planner;
build/implement/fix/write/code → developer; else general.

### Drawing (ui.render)

- `AbovePrompt` (the band): one `Svg` strip from `stripSvg(model, {width})`,
  then on non-terminal surfaces a `Button key="helpers" label="Helpers"`
  row when any helper exists this session. On the terminal draw a compact
  `Text`/`Progress` version (no Svg there). Hide entirely
  (`return next(e)`) when idle and nothing happened yet this session.
- `Pane` id `helpers`, title `Helpers`: `helpersHeaderSvg(list)` then one
  `helperCardSvg(helper)` per helper (newest first, at most 8), on the
  terminal plain `Text` rows.
- Every Svg passes `alt` (art.ts returns it). The strip's alt starts with
  `Claude status:` — the sky finds the strip by this prefix
  (`img[alt^="Claude status:"]`). Do not change the prefix.

### art.ts API (exact)

```ts
export function stripSvg(m: StripModel, o: { width: number }): { svg: string; alt: string; height: number }
export function helperCardSvg(x: Helper, o: { width: number; now: number }): { svg: string; alt: string; height: number }
export function helpersHeaderSvg(list: Helper[], o: { width: number }): { svg: string; alt: string; height: number }
export function shortModel(model?: string): string           // "claude-opus-5-5" -> "Opus 5.5"
export function fmtClock(ms: number): string                 // 134000 -> "2:14"
export function fmtTokens(n: number): string                 // 12345 -> "12k"
export const STATE_COLOURS: Record<Phase | 'bad', string>
```

- Output is a complete `<svg xmlns=… viewBox="0 0 W H">` with no
  width/height attributes, an inline `<style>`, and `@media
  (prefers-reduced-motion: reduce) { * { animation: none !important } }`.
- **Timer without redraws**: the "2:14" is drawn as digit columns, each a
  vertical strip of glyphs moved by a CSS `steps()` animation (seconds
  ones: 10 steps / 10 s; seconds tens: 6 steps / 60 s; minutes ones:
  10 steps / 600 s; minutes tens: 6 steps / 3600 s), with
  `animation-delay: -<elapsed>s` where `elapsed = (now - turnStartedAt)/1000`.
  Clip with a `clipPath`. Only in thinking/working/waiting; done shows the
  static `lastTurnMs`.
- Pixel crab: our own 12×8 design (not copied), drawn with `<rect>`s on a
  pixel grid, poses: asleep, listening, thinking, working (walk: 2-frame
  leg swap via `steps(2)`), waiting ("!" sign), done (hop + crown +
  confetti, once, `animation-iteration-count: 1`), error ("x" sign),
  sad (droop). Costumes for helper roles: explorer hat, reviewer glasses,
  tester chef hat, developer cap, designer beret, planner mortarboard,
  general none. Crab sits on the bar's leading edge and never covers text.
- Bar: segments = tasks (max 12 drawn; more → one continuous bar with
  ticks), completed segments filled with a gradient in the state colour,
  the in-progress one with a moving shimmer (working only), a small flag
  planted at each finished segment's end.
- Strip text: line 1 `Working · 2:14` (or `Thinking`, `Needs you · approve
  a step`, `Needs you · answer a question`, `Done · took 2:14 · 3 files
  changed`, `Something went wrong · <errorText>`), right side chip
  `2 helpers` (only when > 0). Line 2 under the bar: `Task 4 of 7 ·
  Writing tests` or the step trail. Truncate long text with `…` by
  character budget (no text measurement available).
- Glass card: rounded rect, dark translucent fill
  (`rgba(20,22,30,.72)`), 1 px border in the state colour at 60%, an outer
  glow (`filter: drop-shadow`) that breathes only while thinking/waiting.
- Heights: strip ≈ 82 px (idle 50 px; more air between line 1, the bar and line 2 for reading); helper card ≈ 88 px; header ≈ 30 px.
- Every loop (crab legs, sway, shimmer, thought dots, breathing glow) takes
  `animation-delay: -(elapsed % period)s`, so a redraw continues the cycle.
  The Done hop and confetti play only within 1.6 s of the turn's end.
  Reduced motion stops everything except the timer's digit columns.
- Escape every text you place (`& < > " '`).

## Part 2: the companion server (`vscode-extension/extension.js`)

Existing routes stay unchanged (`/status`, `/words`, `/pause`, `/resume`,
`/toggle`, `/back`, `/forward`, `/speak`, `/stop`, `/selection`). Add:

```
POST /live      body: LivePayload (model.ts), ≤ 60 KB, JSON
  → 204. Bad JSON or v !== 1 → 400, state unchanged.
  Keeps `state` = the payload of the session that posted last
  (v1 limitation: several windows share the port; last writer wins).
  Must be Content-Type application/json, and not from a web page (Origin
  http(s)/file/null → 403). CORS is answered only for vscode-webview:// origins.
  If payload.event: push {id, kind: event, at: Date.now(), session} into a
  ring buffer of 50; id rises from 1 for the extension's lifetime.
  Duplicate guard: ignore a post whose (session, seq) is ≤ the last seen.

GET /live?since=N
  → 200 { state: LivePayload|null, events: [{id,kind,at,session}] with id > N,
          lastId, config: { enabled, animations, dim, flash }, now }
  `state` is null when no post came in the last 30 min.
```

Settings (package.json `contributes.configuration`, all with plain
descriptions): `claudeReadAloud.sky.enabled` (bool, default true),
`claudeReadAloud.sky.animations` (bool, true), `claudeReadAloud.sky.dim`
(number 0–80, default 0: percent to dim the sky),
`claudeReadAloud.notify.statusBar` (bool, true),
`claudeReadAloud.notify.flashTaskbar` (bool, true).

Extras driven by `/live` posts:
- Cues are kept per session (several Claude tabs/windows post to one server).
- Status bar item: `$(bell) Needs you` with the warning background while
  any fresh session's phase is `waiting`; `$(check) Done · 2:14` for 10 s after `done`;
  hidden otherwise. Click focuses the Claude Code panel (find the right
  command id in Claude Code's own `package.json`).
- Taskbar flash (Windows only): when phase becomes `waiting` and
  `vscode.window.state.focused` is false, flash this window's taskbar
  button (FlashWindowEx through a short PowerShell `Add-Type`, the window
  found by walking up from `process.pid` to the first ancestor with a
  main window). Never steal focus. At most once per (session, waiting spell); one PowerShell flasher at a time.
- Read Aloud side panel: a "Background" section with three controls —
  Sky on/off, Animations on/off, Dim slider — bound to the settings.

## Part 3: the patch (`vscode-extension/patch-composer-button.py`)

- The injected script moves out of the Python string into files:
  `vscode-extension/inject/buttons.js` (today's v5 script, byte-for-byte
  the same apart from being in its own file) and
  `vscode-extension/inject/sky.js` (new). The patcher builds
  `INJECTION = MARKER + buttons.js + "\n;" + sky.js`, each wrapped in its
  own IIFE with its own try/catch so one cannot break the other.
- Marker becomes `/* claude-read-aloud composer v6 */` in the patcher and
  `claude-read-aloud composer v6` in `extension.js`; `ensurePatched()`
  then re-applies it once.
- Everything else stays: `.cra-orig` backups, `--revert`, `--status`,
  the CSP widening for `connect-src http://127.0.0.1:48777`, the
  FOREIGN-patch refusal.
- The panel's CSP already allows `style-src 'unsafe-inline'` and
  `img-src data:`. No new CSP change.

## Part 4: the sky (`vscode-extension/inject/sky.js`)

Runs inside the Claude Code webview. Dark themes only
(`body.vscode-dark`); light and high-contrast themes → do nothing.

Layer: one `div#cra-sky` (`position: fixed; left:0; right:0; top:0;
bottom: <height from the composer form's top to the bottom>`,
`pointer-events: none; z-index: 2147483000; mix-blend-mode: screen;
aria-hidden="true"`; `contain: strict`). Screen blending only lightens, so
text stays readable and the panel's own CSS is untouched. Recompute the
bottom from `form` (the composer: `form` that contains
`[role="textbox"]`) with a `ResizeObserver`; if no composer is found, the
sky covers the whole panel.

Data: poll `GET /live?since=lastId` every 1 s while `!document.hidden`
(back off to 5 s after 10 failures; on failure keep the last picture).
Read `config` from the same reply. `enabled:false` → remove the layer.

Stars by context (`contextPct`, 0–100; null → 10):
- A fixed seed (mulberry32, seed 0xC1A0DE) makes 320 stars once: x,y in
  0–1 of the layer, size class (1 px 70%, 1.5 px 24%, 2.2 px 6%),
  brightness 0.35–0.9. Show the first `N = 14 + round(pct * 2.6)` stars.
  Stars never move; when N grows the new ones fade in once (1.2 s).
- Draw stars as one SVG data-URI background (rebuilt only when N changes).
- ≥ 65%: a faint Milky Way band (diagonal, soft, opacity ramps 0 → .28 at
  100%). ≥ 80%: warm tint (amber radial wash, low opacity). ≥ 95%: red tint.
- `dim` setting scales the whole layer's opacity down.

Body language, driven by `state.phase`, `state.mood` and events:
| Cue | When | Look |
|---|---|---|
| floor light — his turn | phase idle/done/waiting, or typing | soft warm glow along the composer's top edge |
| floor light — Claude's turn | thinking/working | the glow moves up to the strip (`img[alt^="Claude status:"]`, else 80 px above the composer) |
| breathing | thinking | sky brightness swells 0.85 ↔ 1 on a 4 s sine |
| flow | working | a thin light streak every 20–30 s (deterministic schedule), in the band 40–160 px above the strip |
| needs you | waiting | amber breathing glow at the floor (3.6 s), everything else paused |
| shooting star | event `reply-done` | one meteor (Magic UI meteor recipe, MIT: `rotate(215deg) translateX(-500px)`, 1.2 s) |
| small spark | event `task-done` | one short faint meteor |
| shower + aurora | event `tasks-done` | 10 meteors staggered over 3 s + a green-teal aurora wave across the top, 4 s, then gone |
| error | event `error` | sky dims to 60% for 600 ms with a single faint red wash |
| mood bad | `mood: 'bad'` | cooler (blue wash) and 15% dimmer until mood changes |
| helper constellations | `state.helpers` | one small constellation per helper (4–6 stars seeded by helper id), placed only where none of its stars lands on text, the header or a control (`elementsFromPoint`; hidden while text scrolls under it); running → slow pulse; done → its lines draw in (stroke-dashoffset) and it stays bright for the turn; failed/stopped → fades out. At most 6. |

Stop when touched: while the composer textbox has input events (or the
dictation/mic is active — the buttons script already detects this; expose
a tiny `window.__craListening` flag or a DOM event `cra:listening`), pause
every running animation (`animation-play-state: paused`), drop pending
moments, and show only the "his turn" floor light. Resume 1.5 s after the
last keystroke.

Reduced motion (`prefers-reduced-motion: reduce`) or `animations:false`:
no meteors, no breathing, no streaks; state colours/tints and stars only.

Safety: wrap everything in try/catch; on any thrown error remove
`#cra-sky` and stop polling. Never touch elements we did not create
except reading positions and the textbox's input events (passive
listeners). Animate only `transform` and `opacity`.

## Testing

- `claude plugin validate mods/live-feedback` and
  `claude plugin test mods/live-feedback` pass.
- `node mods/live-feedback/tools/preview.mjs` writes
  `docs/preview/index.html` and PNGs of every state at 320 / 480 / 800 px
  (Chromium: `C:\Users\ASUS\AppData\Local\ms-playwright\chromium-1252\chrome-win64\chrome.exe --headless --screenshot`).
  Look at the PNGs.
- jsdom tests (jsdom is not vendored: run with
  `NODE_PATH=<folder with node_modules/jsdom>`; in this machine's dev
  session that is `C:\Users\ASUS\AppData\Local\Temp\claude\s\495047761173\scratchpad\jt\node_modules`):
  `node vscode-extension/test/buttons.test.js` (the 42 read-aloud checks,
  must stay green) and `node vscode-extension/test/sky.test.js`.
- `python vscode-extension/test/test_patcher.py`: builds INJECTION from
  the inject files, checks marker v6, applies to a temp copy of a fake
  extension, reverts.
- `node vscode-extension/test/server.test.js`: starts the server routes
  (without VS Code: factor the route handler so it can be required with a
  stubbed `vscode`), posts payloads, checks `/live` replies and events.
