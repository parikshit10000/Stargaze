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
| idle | `#8A8F98` | crab awake ("listening", eyes open) at "Ready · your turn"; asleep (closed eyes, "z") only when `dozing` (10 quiet minutes) |
| listening (typing; sky only) | warm white | — |
| thinking | `#B7A4F5` | crab still, three thought dots |
| working | `#D97757` | crab walks the bar, claws busy |
| waiting / needs you | `#E0A23A` | crab stops, holds a "!" sign |
| done | `#4CB782` | crab hops once, tiny crown, confetti |
| error | `#E5484D` | crab with an "x" sign |
| stopped (the person pressed Stop) | `#8A8F98` grey | crab with a pause sign "‖", "Stopped · as you asked"; never red |
| mood bad | `#6E86B8` | crab droops (lower eyes, claws down) |

Motion rules: animate only while something is pending; still when finished.
One thing moves at a time.
Breathing 3–4 s on a sine curve. State changes 300–400 ms. The "done"
settle overshoots about 10% (spring bounce ≤ 0.25). Animate `transform`
and `opacity` only. The sky's drift is the one exception to "one thing
moves": see docs/WHY.md, rule 10.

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

Mod API reference (read before coding): the plugin-authoring skill that
ships with Claude Code (`reference.md`, `look.md`, `types/claude-code.d.ts`,
`examples/`).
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
  `width = clamp(round(columns * 7.2), 280, 1600)` px, where
  `columns = cols(e.props.bodyColumns) ?? cols(e.viewport?.columns) ?? 60`
  and `cols(n)` is `n` when it is a number above 0, else undefined: a 0
  means "not measured yet", not "280 px".
- Panes dock beside the chat at ≥ 800 px; narrower they open inline above
  the prompt. Open with `rows` ≤ 12 when not fullscreen.
- `e.viewport.isFullscreen` says whether the surface docks a pane at all
  (absent = unknown). The mod opens a pane **unasked** only when it is
  `true`; it reads the value on every band and pane render, even a hidden one.

### Events → state (register.tsx)

| Event | Effect |
|---|---|
| `session.start` | reset; read `$.session.usage()` for context %; register command `helpers`; post once (a new session replaces the old picture) |
| `session.end` | post `{phase: idle, helpers: [], tasks: null}` at once (awaited, inside the hook's budget); on reason `clear` also reset the atoms |
| `session.attach` | a screen joined (say the VS Code panel): look for a screen again and post the current picture once; an idle crab wakes (`dozing` cleared) and may doze again 10 min later |
| `prompt.submit` | `turnStartedAt = now`, phase `thinking`, `stepsSeen=['think']`, files changed = 0, clear a finished task list, clear `stopped`, `nowText`, `waitingText`, `waitingSince`, `dozing` and the receipt (`lastTurnMs`, changed files), mood from `e.text` (see Mood) only when the person typed it (not `isMeta`, not a notification/peer/plugin origin). A prompt typed while Claude works (`e.turnId` set, phase busy) joins that turn: only the mood moves |
| `turn.start` | observe only (`next(e)` first, `.catch` passes on). Main loop (no `e.agentId`) and the phase is not thinking/working/waiting → start a new strip turn (as `prompt.submit` does, mood kept). This is how a prompt queued mid-turn gets its own timer, files and step trail when it runs. Repeating a start is safe |
| Turn with no typed prompt (a helper's finish note, `turn.start` or `busy` with nothing typed) | goes on from the last turn when that ended with an answer 10 min ago or less, or ended while a helper ran: `turnStartedAt`, files and trail kept, line 2 "Reading what the helper found" (a helper finished since) else "Picking up where it left off"; Done "took" and "last:" run from the typed prompt. A typed prompt, a prompt queued mid-turn or a typed command still starts fresh |
| `session.state` | `busy` → `thinking`/`working` (keep the finer one), clear `waitingText` and `waitingSince`; `waiting` → phase `waiting`, `waitingFor` from `e.waitingFor` (`permission prompt` → permission, `input needed`/`dialog open` → question, else other), `waitingText` from the tool call in flight (see Plain words), `waitingSince = now` (kept while the wait lasts), event `needs-you`, and **one** redraw 60 s into the wait (`$.ui.invalidate('ui.render')`, so the strip can say "waiting since 14:02"); `idle` → see `turn.complete` |
| `classic.PermissionRequest` | observe only (`next(e)` first, `.catch` passes on, never answers). A helper's request (`e.agent_id` set, nothing below answered it) joins a list, the oldest shown first; one that comes during Claude's own wait is shown after it → phase `waiting`, `waitingFor` permission, `waitingText` "A helper asks: " + the Plain words for `e.tool_name`, `beforeWait` = the phase before (done/idle/working), event `needs-you`. Over a Done turn end it stays (Done shows after). It ends on that helper's next `tool.call` or its result, `agent.report`, the helper list showing it ended, `session.state` busy/idle, a new turn, or 10 minutes with no news → back to `beforeWait` (Done keeps its took time) |
| `tool.call` | phase `working`; for the main agent, `nowText` (see Plain words) and the call is kept as "in flight" until `next(e)` settles; step from tool (`Read/Grep/Glob/LS/WebFetch/WebSearch` → read, `Edit/Write/MultiEdit/NotebookEdit` → edit and add `e.file_path` to the changed set, `Bash/PowerShell` → run, `TodoWrite` → update tasks from `e.todos`, `Task*`/`TaskCreate`/`TaskUpdate` → update tasks when the shape allows; a helper's own `TodoWrite` (`e.agentId` set) is ignored); `await next(e)` and if the result `isError` → errorText in plain words (see "A step that failed") for 6 s (not a phase change unless the turn ends) |
| `agent.spawn` | `r = await next(e)`; add a Helper (`id = r.agentId ?? e.tool_use_id`, model `r.model`, role from type/description); the first spawn of a turn marks the turn, and the Helpers pane opens by itself **only when `isFullscreen === true`** (docked beside the chat), so at most once a turn. In the narrow VS Code panel or the terminal's main screen (false or unknown) it stays shut: the band's Helpers button and `/helpers` open it; event `helper-start` |
| `agent.report` | helper status (`completed` → done, `failed`, `stopped`); event `helper-done`. The main signal: it also settles a helper the mod closed for want of news. It also sets `Helper.found` (see "What a helper found"), even when `$.agent.list()` settled the status first |
| `turn.complete` | main agent (no `e.agentId`): a turn that ends right after the person closed Claude's question counts as `aborted`, whatever `reason` says; first close helpers that never report (below); drop a held-back phrase and the wait's redraw; `dozing` set 10 min later (below). `reason` `answer` → phase `done` + `lastTurnMs` (posted too, as `LivePayload.lastTurnMs`), event `reply-done` (or `tasks-done` when all tasks are complete and there were ≥ 2), and one redraw 1.7 s later (the Done picture goes still). `aborted` (the person pressed Stop) → phase `idle`, `stopped: true`, no `lastTurnMs`, no changed files, no errorText and **no event** (no red wash, no status-bar cue); `stopped` clears on the next prompt or after 20 s. `refusal`/`error` → phase `error` + event `error`. With `e.agentId`: set the helper's model; add usage tokens only for a helper `$.agent.list()` never gave a `tokenCount` (one measure, not two) |
| `session.measure` | `contextPct` from `e.context.percent` (or tokens/window × 100); at ≥ 85 % ask `$.command.list()` once per session whether `compact` is there (for "Make room") |
| every 2 s while any helper runs | refresh helpers from `$.agent.list()` (tokens, cost, activity, status); post **only** when what is posted moved (a helper's status or tokens, or one ended); stop the timer when none run |
| `session.measure`, rate limits | the most used window goes to `limit` from 75 % on, with its reset time |
| `tool.call`, once it ran (main agent) | `seen`: distinct files read and changed, commands run, steps failed; a refused call counts nowhere. A failed step → slump; tests that passed → cheer |
| `classic.Stop`, `classic.UserPromptSubmit` | observe only: what is still scheduled (`session_crons`), the chat's title |
| 10 min after a turn ends | `dozing: true` (one redraw, like the Done fade), when the phase is idle and no new turn began. A new prompt, `turn.start` or `session.attach` clears it |

Task item completion → event `task-done`. Done fades to idle after 20 s
(strip shows "Done · took 2:14 · 3 files changed" until then; after that a
quiet idle strip, one line, crab awake; it dozes off 10 min after the turn).
Never invent a percentage: a count of tasks shows only when Claude keeps a
real task list.

**A helper with no report is closed, not "running" forever.** A running
helper that `$.agent.list()` stops naming is marked `stopped` after 5
misses in a row (10 s), with event `helper-done`. When Claude's own turn
ends, a running helper with no `agentId`, or one the list has never named
(asked once more right then), is marked `stopped` too. A late
`agent.report` still wins.

**Posts only when someone can see them.** Before each post the mod checks
that the session has a screen: a render hook has run, or
`$.session.surfaces()` is not empty (read at most every 5 s). A `claude -p`
run, the SDK or a workflow has no screen, so it posts nothing, not even the
`session.end` post. `session.attach` looks again and posts once. If
`surfaces()` is missing or throws, the mod posts as before (fail open).

**A missed post is sent again.** When a post fails (no answer, or a 5xx), or
is held back because the companion is in its 10 s back-off, the mod owes the
companion one catch-up: `RETRY_MS + 250` ms later (10.25 s) it posts again,
and a post always carries the full latest state (an event that was lost is
not replayed). So a companion that was reloading, or a window that took over
port 48777, gets the current picture without waiting for the next change.
At most 6 catch-ups in a row with no answer (about a minute), then the old
rule alone (one try per change, at most every 10 s), so a machine with no
companion is not asked forever; an answered post resets the count.

### Facts, loops and the rest of the strip's state

- **Facts** reset with the turn, as `files` does. They count what ran, so a
  number moves when a step ends, not when it starts.
- **`doing`** moves with `nowText`, in one hold of 1.5 s, so the words and
  the pose never disagree.
- **`reaction`** holds 2 s. Cheer is strict (`isTestRun`): the tests must be
  the last thing the command ran, with no pipe, `;`, `||` or background run
  that could hide a failure. A missed cheer is fine, a false one is not.
- **`quietMin`** counts from the last event of any kind, main or helper, from
  3 minutes on, one redraw a minute, only while thinking or working.
- **`repeats`**: the same tool with the same input failed again with no other
  step between.
- **Loop** (`LoopState`, survives a reload). Any `ScheduleWakeup` or a
  recurring `CronCreate` starts one; that turn is round 1. A prompt with origin
  `scheduled-trigger` starts the next round. A typed prompt is not a round.
  At the turn's end `noop: true` is `quiet`, `noop: false` is `changed`, an
  error is `failed`; a fixed loop says `changed` if a file changed, else
  `checked`. Next time: `scheduledFor`, or for a fixed loop `CronList`.
- **A loop ends** on `stop: true`, `CronDelete` of its last job, `/clear`,
  when nothing is scheduled at the end of a turn, or when a round is 5 minutes
  late. After a Stop by the person `CronList` is asked: a self-paced loop stays
  only if its wakeup is still listed.
- The mod only **watches** a loop. It has no button to stop one and never calls
  a tool that changes one: a loop cut off midway can break the person's work.
- A quiet round posts no event. Three failed rounds in a row show one toast.
- **Recap** comes from `memo` (last typed line, files changed, the reply's own
  "Next:" line), 10 minutes after the turn ended and not while a loop is on.
  `memo` is written with `lasts: 'transcript'`, so a resumed chat has it too.
  The engine finds that only when it is spelled out at the call.
- **Other chats**: `GET /sessions` every 5 s, only once the strip was drawn and
  while a screen is attached; after a failure, again in 30 s. Chats that wait
  on the person come first, then a steady order. `$.state` writes redraw even
  when the value is the same, so a write happens only on a change.
- `LivePayload.title` is the chat's title, else its first typed line;
  `LivePayload.pose` is `poseOf(stripModel(…))`.

### Plain words (StripModel `nowText`, `waitingText`)

`nowText` (thinking/working, at most 60 characters) says what Claude is
doing, from the main agent's tool call: Read → "Reading extension.js";
Edit/MultiEdit/NotebookEdit → "Editing …"; Write → "Writing …";
Bash/PowerShell → the call's own `description` (first line), else
"Running a command" (**never the raw command**); Grep/Glob/LS →
"Searching the code"; WebSearch → `Looking up "<query>" online`; WebFetch →
"Reading a web page"; Agent/Task → "Sending out a helper";
`mcp__<server>__…` → "Using <server>"; to-do tools keep the last phrase.
A new phrase replaces one only when that one is at least 1.5 s old, so the
words do not flicker. A newer phrase that comes sooner is **held back, not
dropped**: one timer shows it when the current one turns 1.5 s old, if the
turn is still thinking/working and nothing newer replaced it (a later held
phrase takes its place; a phrase shown directly drops it). The hold is
dropped on a new turn, when the turn ends and on a reset. Cleared on a new
prompt and when the turn ends.

`waitingText` (waiting, at most 80 characters) says what a wait asks, from
the tool call in flight when it began: "OK to edit extension.js?",
"OK to write notes.md?", "OK to read extension.js?" (Read), "OK to search
files?" (Grep/Glob/LS), "OK to send out a helper?" (Agent/Task), "OK to use
the speak skill?" (Skill: `input.skill` or `input.command`, the part after
the last `:`; else "OK to use a skill?"), "OK to run: Run the tests?" (else
"OK to run a command?"), "OK to open a web page?", `OK to look up "<q>"
online?`, "OK to start on the plan?" (ExitPlanMode), "OK to use <server>?"
(an MCP tool), any other tool "OK to go ahead?" (**never the raw tool
name**), and for AskUserQuestion "Claude asks: <header, or the question's
first 50 characters>". With no call in flight it is absent and the strip
says "Needs you · approve a step" as before. It goes to the companion as
`LivePayload.waitingText` (the status-bar tooltip). Cleared when the wait
ends.

**A step that failed** while Claude works on (`errorText`, 6 s, never the
tool's name): Bash/PowerShell "That command didn't work";
Edit/MultiEdit/Write/NotebookEdit "Couldn't change <file>" (else "a
file"); Read "Couldn't open <file>"; Grep/Glob/LS "Search found nothing";
WebFetch/WebSearch "A web page didn't open"; anything else "One step didn't
work". It is a calm note on line 2 (not red: red is only for phase
`error`); the terminal draws it dim.

**What a helper found** (`Helper.found`, kept in the mod, never in
`LivePayload`): from `agent.report`. `completed` → the first sentence of
`e.text` (headings, rules and fenced code skipped; a list's first item;
markdown out: `#`, `*`, backticks, links keep their words; URLs and paths
cut to file names; whitespace squashed; a final "." dropped), cut at a whole
word to 70 characters. `failed`/`stopped` → "Stopped early". Done cards
read "Found: <found>"; the terminal pane adds it to the helper's row.

### Done and the receipt (StripModel `changedFiles`, `stopped`)

`changedFiles`: the names (no folders) of files changed this turn, in
order, at most 8, for Done and for the idle strip after a Done. The idle
strip shows a quiet receipt when `phase === 'idle' && !stopped && typeof
lastTurnMs === 'number'`. `lastTurnMs` and the changed files live through
the Done → idle fade and are cleared by the next prompt or a Stop.

Mood (no model call): `bad` only for real frustration, as phrases
(case-insensitive): `still (broken|failing|not working|wrong)`,
`(doesn't|didn't|does not|did not) work`, `not working`,
`(that's|it's|this is) wrong`, `(broken|failing) again`, `ugh`,
`why (is|does|did) (it|this|that) still`, and a leading "No," or "No!".
A bare "again", "undo", "revert", "no" or "why is" is an ordinary request.
`good` for `thanks|thank you|great|perfect|works|nice|awesome|love it`;
when both match, `good` wins. Otherwise keep the last mood, decaying to
neutral after 2 turns.

Role from helper type/description: `Explore`/search/find → explorer;
review/audit/verify/check → reviewer; test/qa → tester;
design/ui/look → designer; plan/architect → planner;
build/implement/fix/write/code → developer; else general.

### Drawing (ui.render)

- `AbovePrompt` (the band): one `Svg` strip from `stripSvg(model, {width})`,
  then on non-terminal surfaces one row of buttons:
  - `Button key="helpers"` when any helper exists this session, labelled
    "Helpers", or "Helpers · 2 working" while some run;
  - `Button key="room" label="Make room"` only when `contextPct >= 85`, the
    phase is `idle` or `done` (never mid-turn), and `$.command.list()` has
    `compact` (asked once per session, at the first measure ≥ 85 %, and
    cached; a failed ask is asked again later). A press runs
    `$.command.run({ command: 'compact' })` with a quiet `.catch`; a second
    press while it runs does nothing;
  - `Button key="plan" label="Read the plan"` while a plan waits for a yes or
    no and the companion answers: posts the plan's text to `/speak`;
  - at most three `Open: <title>` buttons, only for chats that wait on the
    person: posts `{session}` to `/open`.
  On the terminal draw a compact `Text` version (no Svg, no bar, no buttons;
  line 2 is `subline()`, the same facts in words): line 1 adds `nowText`
  ("Working · 0:05 · Reading speak.py") or `waitingText` ("Needs you · OK to
  edit extension.js?", plus "· since 14:02" a minute into the wait); after a
  Stop it reads "‖ Stopped · as you asked"; idle reads like the drawn strip,
  "› Ready · your turn · last: 0:12 · 1 file changed" (the receipt only after
  a Done), with the mark `z` once dozing. Hide entirely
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
export function helperCardSvg(x: Helper, o: { width: number; now: number; moving?: boolean }): { svg: string; alt: string; height: number }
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
  **Past one hour**: an hours column and its colon (class `tmt thr`, 10
  steps / 36000 s) sit left of the minutes. The whole row (`tsh`) slides
  left inside an outer clip, a `step-end` keyframe over a 36000 s cycle
  (0% / 1.6667% / 10%), so the columns not needed yet are out of view and
  "59:59" turns into "1:00:00" with no redraw. `timerWidth()` gives the real
  width ("0:45", "12:34", "1:02:03") for the line layout. The reduced-motion
  rule is unchanged: the hours column is a `.tmt`, so it is spared too.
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
  changed`, `Something went wrong` with `<errorText>` on line 2), right side chip
  `2 helpers` (only when > 0). Line 2 under the bar: `Task 4 of 7 ·
  Writing tests` or the step trail. Truncate long text with `…` by
  character budget (no text measurement available), at a whole word.
  New words this round (all optional: with no field, the old words stay):
  - thinking/working with no task list: line 2 is `nowText`
    ("Reading speak.py"), or "Reading your message" while thinking with no
    words yet. Working with no words keeps the step trail.
  - waiting with `waitingText`: line 1 `Needs you · OK to edit
    extension.js?`; line 2 says where to answer, `Choose Yes or No in the
    chat` (permission) or `Pick an answer in the chat` (question), left of
    the timer. Under 440 px, or whenever line 1 would cut the question:
    line 1 `Needs you · Yes or No?` / `Needs you · pick an answer` / plain
    `Needs you` (crab with its "!" sign), and line 2 the question itself,
    bold, in INK, the whole width (no "Claude asks: "). When the question
    will not fit beside the clock on a narrow strip, the clock gives way
    (the alt keeps it).
  - waiting with `waitingSince`: the line-2 clock counts the **wait**, not
    the turn: `waiting 0:45`, ticking in the SVG, with the breathing glow.
    From 60 s it is a still picture (no animation CSS at all): `waiting
    since <waitingSinceText>`, or `still waiting` with no text. The mod
    redraws once at 60 s. With no `waitingSince`: the turn's clock as before.
  - a step that failed while Claude works on (thinking/working with
    `errorText`): grey INK2 words and a small amber pixel bent arrow (class
    `snag`, `#E8A945`), never the red X badge or pink text. The red look is
    for phase `error` only.
  - `contextPct` (a number) with `chatChip: true` (off by default: the owner
    decided on 11 Dec that the sky carries the fill, no words on the strip;
    the gallery shows the chip as an option): a glass chip `Chat 46% full` with a 12×12
    pixel weather icon in the crab's style: sun under 50, sun and cloud
    50–74, cloud 75–89, rain 90 and up. It sits at the far right (it stays
    put), the helpers chip beside it, from 440 px when both fit (always from
    480 px). Narrower: one chip, helpers while any run, else the chat chip
    from 70 %, else today's helpers chip, dropped when the words need the
    room. Without `chatChip`, nothing is drawn for the fill below 85 %.
    At 85 % and up, on Done and the idle receipt only, the receipt
    ends with ` · chat nearly full` (a file name gives way to "+1" before
    it does). Still (no animation). The alt adds "Chat 46% full."
  - helper cards with `found`: a done card's line 2 reads `Found: <found>`
    (escaped, cut at a word, inside the card); a failed or stopped card's
    line 2 is the found text ("Stopped early") in its status colour. Line 3
    then holds the model badge (when it fits), the status and time, then
    tokens and cost as room allows. The alt carries the full found text.
    Running cards ignore `found`.
  - running helper cards are **still pictures**: the crab stands, the bar
    is a short solid pill plus a dotted rest in the role colour ("not
    finished", no made-up amount), and the clock is plain `fmtClock` text.
    The pane reads the one-second tick while a helper runs, so that clock
    moves. `moving: true` draws the older moving card (bobbing crab,
    gliding pill, in-SVG timer), kept as a gallery alternative.
  - done with no task list and a `changedFiles` list: line 2
    `Changed extension.js, speak.py +3` (as many names as fit), or
    `No files changed`.
  - idle receipt (one line): `Ready · your turn · last: 2:14 · 3 files
    changed`; on a narrow strip the file part goes first, then the tail.
  - stopped (one line, grey): `Stopped · as you asked · nothing is lost`;
    the tail goes on a narrow strip. Alt: "Claude status: Stopped, as you
    asked. Nothing is lost. Say what to do next."
  The alt always carries the full words (all changed file names too).
- Glass card: rounded rect, dark translucent fill
  (`rgba(20,22,30,.72)`), 1 px border in the state colour at 60%, an outer
  glow (`filter: drop-shadow`) that breathes only while thinking/waiting
  (with `waitingSince`, only through the first minute of a wait).
- Heights: strip 84 px, 94 px from 560 px wide (idle 50 px, 56 px wide); helper card 100 px; header 30 px.
- Strip text: line 1 is 19 px and line 2 is 16 px from 560 px wide; 15.5 and 14 px when narrower. Quiet greys keep 4.5:1 on the brightest part of the glass.
- Error: line 1 is only `Something went wrong`; line 2 is always the reason, in light red.
- Done, waiting or error with no task list and nothing better to say: line 2 is a quiet recap of only the steps reached, `Think → Run → Reply`.
- Thinking or waiting with no task list (and an error before the first step): **one** track with a soft tip at the furthest step, not five pieces.
- Glass depth: a 1 px lit rim inside the top edge, a faint night-blue corner bottom right, a gloss on the finished bar parts with very faint constellations inside (none on error). All still.
- Border light (`beam`): thinking and working only. A soft ellipse goes round the card once in 8 s (12 s from 560 px wide), masked to the border line, moved by `transform` only.
- Comet (`gact`, `sp0..2`): the current task's piece has a soft tail and a bright head; while working, three small star sparks drift off the head over the empty track, on the shimmer's 1.8 s beat.
- Done (inside the same 1.6 s as the hop): `sweep`, one light across the bar in 0.6 s; `burst`, gold rays behind the crown, 0.9 s, 8% past, then gone. A soft gold glow stays, still.
- Done helper card: the tick draws itself once (`tick`, 0.4 s) when the card is drawn within 0.7 s of the helper's end. Drawn later, it is a still picture. A running card's bar ends in a still comet head in the crab's colour.
- With reduced motion the light, sparks, sweep and burst are not drawn at all (their own opacity is 0).
- Every loop (crab legs, sway, shimmer, thought dots, breathing glow) takes
  `animation-delay: -(elapsed % period)s`, so a redraw continues the cycle.
  The Done hop and confetti play only within 1.6 s of the turn's end; the
  mod redraws once at 1.7 s, and that picture is still.
  Reduced motion stops everything except the timer's digit columns.
- **Still pictures cost nothing.** The panel repaints any SVG whose text
  contains `animation:` at 30 frames a second, even when nothing moves. So
  art emits only the animation rules a picture uses: a still picture
  (idle, done after the hop, error, stopped, a wait past one minute, every
  helper card except a done one in its first 0.7 s) has no `animation:` at all.
  Text that reads like a CSS declaration ("animation: x" in an error
  message) gets an invisible word joiner (U+2060), so words alone never
  make a still picture count as moving. The panel's test, for reference:
  `/<animate|<set[\s/>]|animation(?:-[a-z-]{1,24})?\s*:(?!\s*none\b)/i`.
- Escape every text you place (`& < > " '`).

- Helper cards: a running helper with `waiting: true` (blocked on a permission prompt; register.tsx sets it from the helper's `classic.PermissionRequest` while the strip waits on it) draws still in Needs-you amber #E8A945: an amber "!" badge on the avatar, line 2 "Needs you · <waitingText or 'approve a step'>", line 3 the clock as plain text plus tokens and cost, an amber pill with an amber dotted rest. It never moves, even with `moving: true`. The helpers header counts these first ("1 needs you" / "2 need you"). Absent or false: byte-for-byte the same picture as before.

### Shared contract, round 2 (model.ts)

All fields are optional: with none, the old look stays.

| Field | Set by | Meaning | Read by |
|---|---|---|---|
| `StripModel.session` | register.tsx: the `$.session` id, the same as `LivePayload.session` | the strip's glass glow group carries `id="cra-s-<sid>"` (no style, no animation; the SVG stays byte-identical between renders) | sky.js (which session this panel shows) |
| `StripModel.contextPct` | `LiveState.contextPct` | 0–100 chat fill, or null | art.ts: "chat nearly full" at ≥ 85 % on Done/idle; the "chat % full" chip only with `chatChip: true` (off by default) |
| `StripModel.waitingSince` | `LiveState.waitingSince`, set when the phase becomes `waiting`, cleared when it leaves | ms since epoch when this wait began | art.ts: "waiting 0:42", then still "waiting since 14:02" after a minute |
| `StripModel.waitingSinceText` | `Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit'})` of `waitingSince` | the person's own clock format ("14:02", "2:02 PM") | art.ts, the terminal line |
| `StripModel.dozing` | `LiveState.dozing`, idle only | true 10 min after a turn ends | art.ts: the idle crab sleeps; awake ("listening") at "your turn" before that |
| `Helper.found` | `agent.report` (see "What a helper found") | ≤ 70 characters, or "Stopped early" | art.ts helper card ("Found: …"), the terminal pane. **Never posted** |
| `LivePayload.lastTurnMs` | buildPayload, phase `done` only | the same ms the strip draws as "took 2:14" | extension.js status bar "`$(check) Done · 2:14`" |

The **sid** rule, the same in art.ts, live-server.js and sky.js: the
session id with everything but letters, digits and dashes taken out, at
most 40 characters. `stripModel(s, counts, now, session?)` takes the
session id as its fourth argument.

## Part 2: the companion server (`vscode-extension/extension.js`)

The existing routes keep their jobs (`/status`, `/words`, `/pause`,
`/resume`, `/toggle`, `/back`, `/forward`, `/speak`, `/stop`,
`/selection`), behind the access rules below. Add:

```
POST /live      body: LivePayload (model.ts), ≤ 60 KB, JSON
  → 204. Bad JSON or v !== 1 → 400, state unchanged.
  Keeps `state` = the payload of the session that posted last
  (v1 limitation: several windows share the port; last writer wins).
  Must be Content-Type application/json.
  If payload.event: push {id, kind: event, at: Date.now(), session} into a
  ring buffer of 50; id rises from 1 for the extension's lifetime.
  Duplicate guard: ignore a post whose (session, seq) is ≤ the last seen.

GET /live?since=N
  → 200 { state: LivePayload|null, events: [{id,kind,at,session}] with id > N,
          lastId, config: { enabled, animations, dim, flash }, now }
  `state` is null when no post came in the last 30 min.

GET /live?since=N&session=S
  → the same reply for one session: S is a sid (the rule above); `state` is
  S's own last post (null when S never posted or went quiet for 30 min) and
  `events` are S's own. The server keeps each session's last post (at most
  64 sessions). Each panel asks for the session its strip names, so each
  sky follows its own chat. With no `session`, today's reply (last writer
  wins, every session's events).
```

**Every route refuses web pages** (403), OPTIONS too: an `Origin` of
http(s), file or null; a `Sec-Fetch-Mode` other than `cors`; or a `Host`
that is not `127.0.0.1`, `localhost` or `[::1]` on the server's own port
(this stops DNS rebinding). CORS (`Access-Control-Allow-Origin`, reflected,
with `Vary: Origin`) is answered only for `vscode-webview://` origins; there
is no `*` any more. A body over 60 KB gets 413 on every route (the rest is
read and dropped up to 1 MB, then the connection is cut). Callers: the
panel's `buttons.js` and `sky.js`, the mod, and local programs that send no
Origin (curl). So the inject scripts must call the server only with
`fetch()` in mode `cors` (the default): `navigator.sendBeacon`, an
`<img>`/`<audio>` src or mode `no-cors` are refused.

**Finding the voice.** `speak.py` comes from the `claudeReadAloud.script`
setting, else `find-plugin.js` reads `<CLAUDE_CONFIG_DIR or ~/.claude>/plugins`:
a `claude-read-aloud` marketplace with a local-folder (`directory`) source
first, then `installed_plugins.json` (`read-aloud@claude-read-aloud`, highest
version as numbers, then the latest update), then a short walk of
`plugins/` (not `marketplaces/`). Each candidate needs `scripts/speak.py`
and a `.claude-plugin/plugin.json` named `read-aloud`. Nothing found: "Install
the voice: claude plugin install read-aloud@claude-read-aloud". It never
writes there.

**Several windows, one port.** The first window holds `127.0.0.1:48777`. A
window that lost the port (or never got it) tries again every 10 s, so
when the holder closes another window takes over.
- A second window's right-click **Read aloud**: its panel posted the
  selection to the window that holds the port, so when this window has
  nothing cached and does not hold the port, it asks the holder with
  `GET /speak-selection` (no Origin, 3 s timeout). 204: the holder reads
  it. 410 or no answer: today's "Nothing to read" message.
- **After an update**: on `EADDRINUSE`, one `GET /live` to the holder (no
  Origin, once per activation). A 404 means an older build without `/live`
  holds the port: a quiet status-bar message for 30 s, "Read aloud: reload
  your other windows to finish the update" (no popup), and a line in the
  "Claude Read Aloud" output channel. A holder that answers `/live`: no hint.

**No Python.** Every Python run (`run`, `runCapture`, the patcher) listens
for `stdin` errors before writing, so a missing program cannot crash the
extension. Spawn `ENOENT`, or Windows' Microsoft Store stand-in that exits
9009, shows once per session: "Python was not found. Install Python 3.9 or
newer, or set 'Claude Read Aloud: Python' to its path." Callers stay quiet
about it after that.

Settings (package.json `contributes.configuration`, all with plain
descriptions): `claudeReadAloud.sky.enabled` (bool, default true),
`claudeReadAloud.sky.animations` (bool, true), `claudeReadAloud.sky.dim`
(number 0–80, default 0: percent to dim the sky),
`claudeReadAloud.notify.statusBar` (bool, true),
`claudeReadAloud.notify.flashTaskbar` (bool, true).

Extras driven by `/live` posts:
- Cues are kept per session (several Claude tabs/windows post to one server).
- Status bar item: `$(bell) Needs you` with the warning background while
  any fresh session's phase is `waiting` (its tooltip shows the post's
  `waitingText`, "OK to edit extension.js?", when there is one);
  `$(check) Done · 2:14` for 10 s after `done` (the time is the post's
  `lastTurnMs`, so it matches the strip); hidden otherwise (a Stop
  posts `idle` with no event, so it hides). Click focuses the Claude Code panel (find the right
  command id in Claude Code's own `package.json`).
- Taskbar flash (Windows only): when phase becomes `waiting` and
  `vscode.window.state.focused` is false, flash this window's taskbar
  button (FlashWindowEx through a short PowerShell `Add-Type`, the window
  found by walking up from `process.pid` to the first ancestor with a
  main window). Never steal focus. At most once per (session, waiting spell); one PowerShell flasher at a time.
- Read Aloud side panel: a "Background" section with three controls —
  Sky on/off, Animations on/off, Dim slider — bound to the settings.

On start-up the companion asks for a reload only when the patcher really changed Claude Code's files (size and change time of `webview/index.js` and `extension.js`, before and after). If the patch already matches, it shows nothing.

The other chats and the reader's settings (same access rules; a POST must be
`application/json`):

```
GET  /sessions          → 200 SessionsReply (model.ts), newest first. Title: the
                          post's, one line, ≤ 60 characters, else the folder
                          name. Pose: the post's, else from the phase.
POST /open {session}    → 204, opened with `claude-vscode.editor.open`.
                          404 not a chat heard from, 409 it belongs to another
                          folder's window, 400 bad id, 502 the command failed.
GET  /reading-options   → 200 { speed, length: full|short, auto, easyRead }
POST /reading-options   one or more of speed (0.5–2), length, easyRead
                        → 200 the new values; 400 and nothing saved; 409 length
                          while auto-read is off (it stays off); 503 no reader.
```

`easyRead` lives in the extension's globalState.

## Part 3: the patch (`vscode-extension/patch-composer-button.py`)

- The injected script moves out of the Python string into files:
  `vscode-extension/inject/buttons.js` (today's v5 script, byte-for-byte
  the same apart from being in its own file) and
  `vscode-extension/inject/sky.js` (new). The patcher builds
  `INJECTION = MARKER + buttons.js + "\n;" + sky.js`, each wrapped in its
  own IIFE with its own try/catch so one cannot break the other.
- Marker is `/* claude-read-aloud composer v7 <hash> */`, where `<hash>`
  is the first 12 hex characters of sha256(`buttons.js` + `sky.js`, raw
  bytes). `extension.js` computes the same hash from its own `inject/`
  folder and looks for `claude-read-aloud composer v7 <hash>`, so a change
  to either script re-applies the patch once (`ensurePatched()`), and an
  unchanged one never rewrites the panel. A file with another hash (or the
  old unhashed v6) is restored from `.cra-orig` and patched once: never two
  injections. If the inject files cannot be read, any v6 counts (quietly);
  `--status` then says "version not checked". The first-run offer counts
  any version, so someone who has the buttons is not asked again. The
  message after a re-apply: "Read-aloud panel extras updated. Reload to see
  them."
- Everything else stays: `.cra-orig` backups, `--revert`, `--status`,
  the CSP widening for `connect-src http://127.0.0.1:48777`, the
  FOREIGN-patch refusal.
- **Bytes only.** Both files are read and written as bytes: the webview is
  the original bytes, exactly, then `\n` only if it did not end in one,
  then `;` and the injection; `extension.js` gets only the CSP insertions and
  the plan script. Both are checked before anything is written. Line endings and
  bytes that are not UTF-8 are never touched; `--revert` writes the backups
  back byte for byte. A file an older (text-mode) patcher rewrote with
  CRLF is put back to the original plus our additions on the next apply
  (`extension.js` only when line endings are the one difference from its
  backup; otherwise it is left as it is).
- `--status` lists every copy found (editor, version, patched / older patch
  / not patched) and marks the one it changes with `*`. `--all` applies,
  reverts or reports on every copy; one copy failing does not stop the rest.
- **The find rule** (`vscode-extension/find-claude-code.js`, no `vscode`
  import), used by extension.js when the editor cannot say where Claude Code
  is, and by the uninstall clean-up: look under the home folder in
  `~/.cursor`, `~/.vscode`, `~/.vscode-insiders`, then the servers
  `~/.cursor-server`, `~/.vscode-server`; a copy is a folder
  `anthropic.claude-code-<version>[-<platform>]` holding `webview/index.js`,
  and not named in that folder's `extensions/.obsolete` (the editor marks a
  replaced copy there before it deletes it);
  take the first folder with a copy and in it the highest version, compared
  as numbers (2.1.345 beats 2.1.99); a server copy only when no editor has
  one. `CLAUDE_CODE_EXT_DIR`, when set and holding `webview/index.js`, wins.
  The patcher (`find_copies`, `choose`) keeps the same rule, so both always
  pick the same copy.
- **Uninstall cleans up** (`"vscode:uninstall": "node ./uninstall.js"`):
  plain Node, run by the editor after the extension is removed. For every
  copy of Claude Code that carries our marker, each patched file is copied
  back from its `.cra-orig` backup byte for byte, and the backup is deleted.
  Only a clean backup is used (no marker or CSP widening of ours), a copy
  with the other tool's patch is left alone, and it never throws.
- The panel's CSP already allows `style-src 'unsafe-inline'` and
  `img-src data:`. No new CSP change.
- **The plan tab** (webview `claudePlanPreview`) is a second page, a template
  literal inside `extension.js`, with its own policy. It gets two insertions:
  the same `connect-src`, and one `<script nonce="{{NONCE}}">` holding
  `buttons.js` (escaped for the template) under its own marker
  `/* claude-read-aloud plan v7 <hash> */`. `buttons.js` knows the page by
  its Add Comment box and adds one speaker plus the word highlight on
  `#content`. `node --check` must pass on the whole patched `extension.js`
  before anything is written; if it fails, neither file changes. No plan page
  found, or no node: only this part is skipped, and `--status` says so.
  `extension.js` is rebuilt from the original each time, so nothing stacks.

## Part 4: the sky (`vscode-extension/inject/sky.js`)

Runs inside the Claude Code webview. Dark themes only
(`body.vscode-dark`); light and high-contrast themes → do nothing. No sky
on the Sessions list: only in a conversation.

Layer: one `div#cra-sky` (`position: fixed; left:0; right:0; top:0;
bottom: 0`, the whole panel,
`pointer-events: none; z-index: 2147483000; mix-blend-mode: screen;
aria-hidden="true"`; `contain: strict`). Screen blending only lightens, so
text stays readable and the panel's own CSS is untouched. The message box
(the `fieldset` of the `form` that contains `[role="textbox"]`) and any
permission or question card are cut out of both layers with a `clip-path`, kept in step by a `ResizeObserver`: a box
that grows covers more sky and nothing is repainted. Moments and the floor
light live in `.cra-front`, which ends at the composer's top. No composer:
no cut-out.

Drift (`moveSky`): one clock (25 steps a second, 12 when idle) moves the oversized
layers (far stars, near stars, Milky Way with its dust, violet clouds, blue clouds) by `transform`
only. Stars flow left without end (the picture repeats): near ones 7 px a
second at pace 1, far ones 3; the clouds sway. Up to 9 bright stars glint in turn. The layers lean
up to 9 px towards the pointer. Pace: 1 in general, 3 while thinking or
working, 0 while waiting, typing, dictating or reading aloud (it glides to
rest, then no timer runs), 1 when the companion has not answered 10 times, under reduced motion and with animations off.

Data: poll `GET /live?since=lastId` every 1 s while `!document.hidden`
(each fetch gives up after 4 s; back off to 5 s after 10 failures; on
failure keep the last picture).
Read `config` from the same reply. `enabled:false` → remove the layer.

Stars by context (`contextPct`, 0–100; null → 10):
- A fixed seed (mulberry32, seed 0xC1A0DE) makes 320 stars once: x,y in
  0–1 of the layer, size class (1 px 70%, 1.5 px 24%, 2.2 px 6%),
  brightness 0.35–0.9. Show the first `N = 14 + round(pct * 2.6)` stars.
  Each keeps its place in its picture; when N grows the new ones fade in once (1.2 s).
- Draw stars as three SVG data-URI backgrounds, far, near and the band's dust (rebuilt only when N changes).
- ≥ 65%: a faint Milky Way band (diagonal, soft, opacity ramps 0 → .28 at
  100%). ≥ 80%: warm tint (amber radial wash, low opacity). ≥ 95%: red tint.
- `dim` setting scales the whole layer's opacity down.

Body language, driven by `state.phase`, `state.mood` and events.
**One thing moves per moment**: a sky moment waits 1.6 s, so the strip's
own Done hop plays alone first.
| Cue | When | Look |
|---|---|---|
| floor light — his turn | phase idle/done/waiting, or typing | soft warm glow along the composer's top edge, only as wide as the composer (at most 1.3x, inside the chat column, never over a docked pane), fading out above the edge; no glow if there is no composer |
| floor light — Claude's turn | thinking/working | the glow moves up to the strip (`img[alt^="Claude status:"]`, else 80 px above the composer) |
| thinking | thinking | no breathing: the strip's thought dots are the one cue |
| flow | working | a thin light streak every 20–30 s (deterministic schedule), in the band 40–160 px above the strip |
| needs you | waiting | a steady amber floor light (no breathing), everything else paused |
| shooting star | event `reply-done` | one meteor (Magic UI meteor recipe, MIT: `rotate(215deg) translateX(-500px)`, 1.2 s), only when the strip is not on screen (the strip's hop already said it) |
| small spark | event `task-done` | one short faint meteor |
| aurora | event `tasks-done` | a green-teal aurora wave across the top plus 3 meteors, 4 s, then gone |
| error | event `error` | sky dims to 60% for 600 ms with a single faint red wash |
| mood bad | `mood: 'bad'` | cooler (blue wash) and 15% dimmer until mood changes |
| helper constellations | `state.helpers` | one small constellation per helper (4–6 stars seeded by helper id), placed only where none of its stars lands on text, the header or a control (`elementsFromPoint`; hidden while text scrolls under it); running → slow pulse; done → its lines draw in (stroke-dashoffset) and it stays bright for the turn; failed/stopped → fades out. At most 6. |

Stop when touched: while the composer textbox has input events (or the
dictation/mic is active: `fieldset[data-recording="true"]` or the panel's
"Stop recording" button is there), pause
every running animation (`animation-play-state: paused`), drop pending
moments, and show only the "his turn" floor light. Resume 1.5 s after the
last keystroke.

Still while it reads aloud: while a read-aloud button shows
`data-state="playing"` (buttons.js keeps the one beside Send in step with any
reading), every animation is paused, pending moments are dropped, no new
streak or meteor starts, the picture is not redrawn and strip pictures do not
cross-fade. Paused or stopped reading: it moves on and catches up.

Meteors avoid text: a meteor is placed only where its path crosses no
text (checked as the constellations are). In a chat full of text the
diagonal paths all cross words, so:
1. first up to 6 seeded diagonal starts (the classic look);
2. then a **gutter meteor**: a short falling star (140 px, 0.9 s, nearly
   straight down, leaning in from its edge: 265° at x = 6 px, 275° at
   w − 8 px) in the left or right side gutter, scanning down (from a seeded
   row) for a clear run below the header. The `tasks-done` shower meteors
   use this fallback too;
3. with no clear path anywhere, for `reply-done` and `task-done` only, a
   **star bloom**: a sky star whose 12×12 box is clear (else any clear
   12×12 spot) swells once (0.6 → 1.4 → 1, 600 ms) and stays a little
   brighter until the next turn. One bloom at a time.
Reduced motion or animations off: no fallback either.

Which session: the strip's picture carries `id="cra-s-<sid>"`; the sky
reads it (decoding the picture only when its src changes) and polls
`/live?since=N&session=<sid>`, so each panel's sky follows its own
session. No strip on the page (a new chat whose strip is not up yet), or a
strip with no id (an older mod): no `session`, every session as before;
never an older sid. An older server that ignores `session` is checked in
the sky too: another session's state and events never play.

Reduced motion (`prefers-reduced-motion: reduce`) or `animations:false`:
no meteors, no breathing, no streaks; state colours/tints and stars only.

Safety: wrap everything in try/catch; on any thrown error remove
`#cra-sky` and stop polling. Never touch elements we did not create
except reading positions and the textbox's input events (passive
listeners). Animate only `transform` and `opacity`.

## Testing

- First `npm install` (it fetches jsdom, a dev dependency), then `npm test`.
- `claude plugin validate mods/live-feedback` and
  `claude plugin test mods/live-feedback` pass.
- `node mods/live-feedback/tools/preview.mjs` writes
  `docs/preview/index.html` and one PNG per state, `strip-<state>.png`,
  with 320 / 480 / 800 px stacked. The `-plain` states show the look when
  the mod sends no `nowText`, `waitingText` or `changedFiles`.
- `npm run test:live` (`vscode-extension/test/live-smoke.mjs`) writes its
  pictures to `vscode-extension/test/out/` (git ignores it);
  `--update-docs` writes the committed `docs/preview/live-*.png` instead;
  `--no-png` checks the server only.
  Chromium only (never Chrome or Edge), found by `tools/find-chromium.mjs`:
  `CHROME_PATH`, else Playwright's own Chromium
  (`npx playwright install chromium`). Look at the PNGs.
- jsdom tests: `node vscode-extension/test/buttons.test.js` (the 42
  read-aloud checks, must stay green) and
  `node vscode-extension/test/sky.test.js`.
- `npm run test:patcher` (`tools/py.mjs` finds python3, python or
  `py -3`, then runs `vscode-extension/test/test_patcher.py`): builds
  INJECTION from the inject files, checks marker v6, applies to a temp copy
  of a fake extension and reverts, byte for byte (LF, CRLF, no final
  newline, a byte that is not UTF-8, a file an older text-mode patcher
  rewrote); picks the right copy in a fake home (numbers, editors before
  servers, `.obsolete`), `--status` and `--all`.
- `node vscode-extension/test/server.test.js`: starts the server routes
  (without VS Code: factor the route handler so it can be required with a
  stubbed `vscode`), posts payloads, checks `/live` replies and events.
