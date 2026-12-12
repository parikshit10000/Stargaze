# Why each thing is there

Every part of the screen and every move has a reason. This page lists them.
If a part has no good reason, it is in "Found while writing" at the end.

The rules come from [the design notes](DESIGN.md#ground-rules-from-the-owner-do-not-break):
add, never replace; short plain words; one cue at a time; colour always
with a shape; still when finished; breathing 3-4 s; state changes
300-400 ms; the Done settle overshoots about 10%; reduced motion stops it all.

Test files:
- `art.test.mjs` = `mods/live-feedback/tests/art.test.mjs`
- `live.test.tsx` = `mods/live-feedback/tests/live.test.tsx`
- `sky.test.js` = `vscode-extension/test/sky.test.js`
- `buttons.test.js` = `vscode-extension/test/buttons.test.js`

## The strip (art.ts, register.tsx)

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Strip card | Just above the box you type in | Your eyes are there already. You see the state without looking away. | Height and fade 300 ms on a state change (sky.js crossfade) | So a new state does not jump at you | live.test.tsx "the band stays hidden until something happens, on every surface" |
| Line 1 words ("Working", "Needs you", "Done") | Top left of the card | First thing you read. One short word for the state. | No motion of its own | Words should be easy to read, so they hold still | art.test.mjs "phases", "strip alt words" |
| Clock | Line 1, right of the words | Shows how long this has run, so a long turn does not feel stuck | Digits change once a second (a jump, not a slide). Stops when done. | A ticking clock says "still alive". It keeps going under reduced motion on purpose. | art.test.mjs "timer columns", "clock past one hour", "needs you: the clock counts the wait, then goes still" |
| Crab | Stands on the bar, right side | A friendly sign of who is working. Its pose says the state at a glance. | Legs swap, sway 2.4 s, bob 3.6 s, ease-in-out | Moves only while Claude works or thinks | art.test.mjs "poses", "no overlaps: crab on the bar, 8 px clear of words and chips, every state and width" |
| Crab: Done hop | Same place | Says "finished" with the body, not only a word | One hop, 0.8 s, up 7 px, past by 0.7 px (10%), then still | One settle, then still, as the rules ask | live.test.tsx "the Done strip goes still after its hop: one redraw at 1.7 s" |
| Crab: dozing (Zz) | Same place | After 10 quiet minutes you know nothing is going on | Zz float, 4 s | A slow, soft sign that it is asleep | live.test.tsx "ten quiet minutes after a turn the crab dozes; a new prompt wakes it"; art.test.mjs "Ready: awake; asleep only when dozing" |
| Crab: thought dots | Over the crab | Shows "thinking" when there is no step yet | Dots fade in turn, 1.8 s loop | Thinking has no other sign. The dots are the one cue. | art.test.mjs "poses" |
| Stopped pose | Same place | You pressed Stop. It should look calm, not broken. | None | Grey with a pause sign. Still. | art.test.mjs "stopped: calm grey, pause sign, no motion"; live.test.tsx "pressing Stop is calm..." |
| Bar, segments, flags | Across the card, under line 1 | Shows how much of the to-do list is done | Fills when a task is done (no loop) | A change you can see only when work moves on | art.test.mjs "bar segments and flags", "no task list: furthest step, and a solid bar when done" |
| Step trail | In the bar when there is no to-do list | Shows read, edit, run steps so far | Shimmer 1.8 s on the step now running | Points at the one step that is live | art.test.mjs "step trail when no task list" |
| Chips (chat full, files) | Right end of line 1 | Extra facts, out of the way of the main words | None | Facts, so still | art.test.mjs "chat chip with a pixel weather icon", "no chat chip unless asked for..." |
| Line 2 | Under the bar | Says in plain words what Claude does now, or what it asks | Words change; a phrase stays at least 1.5 s | So you can read it before it changes | art.test.mjs "narration line"; live.test.tsx "a step phrase held back shows once the last one has had its 1.5 s" |
| Breathing glow | Around the card | Says "waiting on you" or "thinking" without words | Opacity .35 to 1, 4 s (thinking), 3.6 s (waiting), ease-in-out | Slow like breath, inside the 3-4 s rule | none yet (no test checks the period) |
| Confetti | Over the card at Done | The whole to-do list is done: one big moment | 1.4 s once, then gone | A reward, once only | live.test.tsx "tasks from TodoWrite fill the bar; the whole list done is one big moment" |
| Helpers button | On the strip, when helpers run | Opens the Helpers pane. Only shows when there is something to see. | None | A button should not move | live.test.tsx "the Helpers pane opens by itself only where it docks beside the chat" |
| Helper cards and badges | In the Helpers pane, one card each | Each helper gets its own row: what it does, what it found | Card clock ticks; bar shimmer while running; still when done or waiting | Only running work moves | art.test.mjs "helper cards", "helper bars differ by shape", "waiting helper card: Needs you, amber, still"; live.test.tsx "a running helper card's clock moves with no news from the helper" |
| Header ("3 helpers · 1 needs you") | Top of the Helpers pane | Count first, so you know if any needs you | None | A count, so still | art.test.mjs "helpers header", "helpers header says \"1 needs you\"" |

## The sky (sky.js)

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Sky stars | Whole chat panel, behind text; 40% over the text column | A calm, nice place to work. Dimmed over words so no star looks like a dot in a word. | Fade in 1.2 s ease-out, out 1.2 s ease-in | Fades are gentle. Stars do not twinkle. | sky.test.js (star count checks) |
| Milky Way | A soft band across the sky | Part of the calm look | Fade 1.2 s only | Still: it is background | none yet |
| Warm tint | Bottom of the panel | Says "your turn" softly | Fade 1.2 s | Still once there | none yet |
| Floor light | On top edge of the box you type in (your turn), or on the strip (Claude's turn) | Points to where the action is: you or Claude | Slides 0.4 s, ease-out curve. No breathing. | The strip already breathes. One cue at a time. | sky.test.js (floor checks) |
| Meteor (shooting star) | Diagonal, only where it crosses no text | "Reply done" when the strip is off screen | 1.2 s linear, once; waits 1.6 s after the event | The strip hop plays first, alone. No meteor if the strip is on screen. | sky.test.js "reply-done, strip not on screen: one shooting star, not before 1.6 s after the event" |
| Spark / fall / bloom | Clear spot, gutter, or one star | "Task done", small. Fallbacks keep it off text. | 0.8 s / 0.9 s / 0.6 s, once | Small news, small move | sky.test.js "a clear sky: one m...", "no clear path at all: a star blooms instead" |
| Aurora | Across the top | Whole list done: the big moment | 4 s once, ease-in-out, plus 3 meteors | Biggest news, biggest move, once | sky.test.js "tasks-done: exactly 3 meteors a..." |
| Constellations | One small group per helper, off text | You can see helpers at work without opening the pane | Lines draw 1.8 s; pulse 4 s loop while running (breathing rule: 3-4 s); still when done | Shows a helper is alive | sky.test.js (constellation checks) |
| Crossfade | The strip picture | State changes fade, not jump | Opacity and height 300 ms | Matches the 300-400 ms rule | sky.test.js "crossfade: a new state makes one ghost" |
| Error wash | Whole sky | Something failed | Dims to 60%, faint red, 600 ms once | Short, then back to normal | sky.test.js (error checks) |

## Outside the panel

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Status bar item | VS Code / Cursor status bar, bottom | Seen from any file or tab | Colour changes (warning colour on Needs you) | Tells you when you are not looking at the chat | vscode-extension/test/server.test.js (status checks) |
| Taskbar flash | Windows taskbar button | Claude waits on you while you are in another app | A few flashes, tray only | Fewer than 3 a second; stops when you come back | vscode-extension/test/server.test.js (taskbar checks) |
| Read-aloud buttons | Next to each reply | Play is next to the words it reads | Spinner .9 s while loading only | Only moves while you wait for sound | buttons.test.js |

## Found while writing

These do not follow the rules, or have no clear reason yet. Code was not changed.

1. **Constellation pulse was 5 s.** Fixed: now 4 s, inside the 3-4 s breathing rule. Still open: it moves while the strip moves, so two cues at once.
2. **Thinking has three loops.** Thought dots (1.8 s), crab bob (3.6 s) and breathing glow (4 s) can all run at once. The rules say one cue at a time.
3. **Mood "bad" wash is colour only.** The cool blue wash has no shape with it. The rule says colour always comes with a shape.
4. **Warm tint and Milky Way have no test.** Nothing checks they stay still.
5. **No test checks the breathing period.** A change to 2 s would pass.
6. **8 px or 12 px?** The overlap test name says 8 px. The changelog says 12 px. One of them is out of date.
7. **Read-aloud spinner.** Check that it stops under reduced motion. It was not checked here.
8. **Confetti and the Done hop overlap.** Both start at Done (1.4 s and 0.8 s). That is two moves at once in the strip.
