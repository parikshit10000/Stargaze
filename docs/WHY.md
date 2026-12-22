# Why each thing is there

Every part of the screen and every move has a reason. This page lists them.
Parts that bend a rule, and why, are in [Where a rule bends, and why](#where-a-rule-bends-and-why). Nothing is [still open](#still-open).

The rules come from [the design notes](DESIGN.md#ground-rules-from-the-owner-do-not-break):
add, never replace; short plain words; one cue at a time; colour always
with a shape; still when finished; breathing 3-4 s; state changes
300-400 ms; the Done settle overshoots about 10%; spring curves, never
linear; reduced motion stops it all.
The owner's brief has two carriers: the sky is the mood, the crab is the body.

Code files:
- `art.ts` = `mods/live-feedback/hooks/art.ts`
- `sky.js` = `vscode-extension/inject/sky.js`
- `buttons.js` = `vscode-extension/inject/buttons.js`

Test files:
- `art.test.mjs` = `mods/live-feedback/tests/art.test.mjs`
- `live.test.tsx` = `mods/live-feedback/tests/live.test.tsx`
- `sky.test.js` = `vscode-extension/test/sky.test.js`
- `buttons.test.js` = `vscode-extension/test/buttons.test.js`

## The strip (art.ts, register.tsx)

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Strip card | Just above the box you type in | Your eyes are there already. You see the state without looking away. | Height and fade 300 ms on a state change (sky.js crossfade) | So a new state does not jump at you | live.test.tsx "the band stays hidden until something happens, on every surface" |
| Ready strip | Same place, one or two lines, 66 to 76 px | Says it is your turn. Keeps what the last turn did ("Last: 2:14 · Read 4 files · changed 2", "chat nearly full") until you come back. Hidden before the first turn of a new chat. A chat you come back to (reopened, /resume, /branch) shows it at once, so the strip never looks missing. | None | Nothing is pending, so still. Grey and low: the quietest form of the strip. | art.test.mjs "rest: words"; live.test.tsx "a resumed chat shows the quiet Ready strip right away", "a chat with no prompts yet keeps the band hidden" |
| Line 1 words ("Working", "Needs you", "Done", "Next check", "Round 6") | Right of the crab, on top | First thing you read. One or two short words for the state. | No motion of its own | Words should be easy to read, so they hold still | art.test.mjs "phases", "strip alt prefix" |
| Clock | Line 1, right of the words. While Claude waits for you: line 3. | Shows how long this has run, so a long turn does not feel broken. In a loop it counts down to the next check, then stops at 0:00. | Digits change once a second (a jump, not a slide). Stops when done, and after one minute of waiting for you. | A ticking clock says "still alive". It keeps going under reduced motion on purpose. | art.test.mjs "timer columns", "clock past one hour", "a waiting loop counts down and never cheers", "needs you: the question whole, how to answer, and a clock that goes still" |
| Crab | One fixed spot at the left, in every state, 1.5 times bigger than before | One look at its body answers "Do I need to do anything?". A fixed spot, so your eyes know where to go. Smaller in a narrow panel. | One motion per pose, and nothing else on the strip moves but the clock | The body is the message. Two moving things would fight for your eye. | art.test.mjs "the crab stands in one fixed spot", "no overlaps, every state and width" |
| Crab: thinks | Same spot | A claw on its chin and a light bulb in a soft cloud: Claude is thinking. You can wait. No raised claw and no "..." bubble: the owner read those as a rude sign. | The bulb glows, 2 s | An idea on its way | art.test.mjs "only the crab moves; rest is still" |
| Crab: reads a book | Same spot | Claude is reading files. You can wait. | The page fades, 3 s | Claude is busy, so the crab is too. Slow and small. | art.test.mjs "only the crab moves; rest is still" |
| Crab: hammers | Same spot | Claude is changing files. You can wait. | Hammer up and down, 0.8 s | Claude is busy, so the crab is too. Slow and small. | art.test.mjs "only the crab moves; rest is still" |
| Crab: types at a screen | Same spot | Claude is running a command. You can wait. The screen faces you, so you see typing, not the back of a laptop. | Hands in turn, 0.6 s | Claude is busy, so the crab is too. Slow and small. | art.test.mjs "only the crab moves; rest is still" |
| Crab: looks through a magnifying glass | Same spot | Claude is searching. You can wait. | The glass drifts, 3 s | Claude is busy, so the crab is too. Slow and small. | art.test.mjs "only the crab moves; rest is still" |
| Crab: waves, with a "!" | Same spot | Claude needs you. The only pose that waves, so it can mean only this. | The arm waves, 0.8 s, for the first minute | It calls you. After a minute it holds still: a long call is only a nag. | art.test.mjs "the wave belongs to \"needs you\" alone" |
| Crab: holds up a list, with a "!" | Same spot | A plan is ready and wants your yes or no. The yellow "!" is the one the waving crab has: it always means "you". It was a map before, and nobody could tell what the map meant. | None | The big list is enough | art.test.mjs "poseOf: the first rule that fits wins", "every pose is drawn, and no two look alike" |
| Crab: cheers | Same spot | Claude is done. Arms up and confetti: finished, seen with no words. | Two jumps, 1.6 s, then still | One "done!", then rest | art.test.mjs "only the crab moves; rest is still" |
| Crab: slumps under a rain cloud | Same spot | Something failed. When the whole turn failed it stays. When one step failed it shows for 2 s and Claude carries on. | None when the turn failed; a tear when one step failed | A failed turn is over, so still | art.test.mjs "poseOf: the first rule that fits wins", "every pose is drawn, and no two look alike" |
| Crab: sleeps by a clock | Same spot | A loop waits for its next round. Not done, so it never cheers here. You do not need to do anything. | None | It rests. Only the clock in line 1 ticks. | art.test.mjs "a waiting loop counts down and never cheers" |
| Crab: is dizzy | Same spot | The same step failed 3 times, or 3 loop rounds failed in a row. Have a look when you can. | Sways, 1.6 s, while Claude works. Still while a loop waits. | It is going in circles | art.test.mjs "only the crab moves; rest is still" |
| Crab: ready | Same spot | Your turn. Awake, both claws up. | None | Nothing is pending | art.test.mjs "poseOf: the first rule that fits wins", "every pose is drawn, and no two look alike" |
| Crab: asleep in a nightcap | Same spot | Your turn, and nothing has happened for 10 minutes.  | None | Nothing is pending | art.test.mjs "poseOf: the first rule that fits wins", "every pose is drawn, and no two look alike" |
| Crab: holds a pause sign | Same spot | You pressed Stop. Calm and grey, never red. Red is only for real failures. | None | Nothing is pending | art.test.mjs "poseOf: the first rule that fits wins", "every pose is drawn, and no two look alike" |
| What Claude does now | Line 2 | Plain words ("Running the tests"). "No news for 3 min" when it goes quiet, "Same step failed 3 times" when it repeats. We do not say it is stuck: we cannot know that. | Words change; a phrase stays at least 1.5 s | So you can read it before it changes | art.test.mjs "quiet and repeats: said plainly, never \"stuck\"", "a failed step shows while Claude works on, calmly" |
| Facts | Line 3 while working, line 2 when done | What Claude really did: "Read 4 files · changed 2 · 1 step failed". Zeros are left out. A failure has a small x and a warm colour. When it is narrow, the failure stays longest. | None | Facts, so still | art.test.mjs "facts in words, zeros left out" |
| Task bar | Under the words, only when Claude keeps a to-do list | One piece per task: full, outlined (now), faint (later). It is the only bar: with no list there is nothing real to measure. | None | It changes when a task is done | art.test.mjs "no bar without a task list" |
| Question | Line 2 when Claude needs you | The whole question, bold. In a narrow panel it takes two lines and the clock gives way. | None | You need to read it | art.test.mjs "needs you: the question whole, how to answer, and a clock that goes still" |
| Round marks | Line 2 or 3 in a loop | One mark per round, newest at the right: small dot = quiet, ring = checked, big dot = changed, x = failed. Then the count in words. A fixed-time loop cannot tell if anything was new, so it says "checked", never "quiet". | None | A record, so still | art.test.mjs "round marks differ by shape; a fixed loop never says \"quiet\"" |
| "Where was I?" | Line 2 on Ready, after 10 minutes away | You asked → what changed → what is next. | None | You need to read it | art.test.mjs "recap, usage and the other chats" |
| Other chats | Right end, one small crab each, at most 6, then "+3" | You see which chat needs you without opening it. A waving one comes first and has an amber frame. Names are left out before crabs when it is narrow. | None | The big crab is the one to look at | art.test.mjs "recap, usage and the other chats" |
| Chips (usage, helpers, chat full) | Right end of line 1 | Extra facts, out of the way. Usage shows only from 75%. | None | Facts, so still | art.test.mjs "chat chip with a pixel weather icon", "recap, usage and the other chats" |
| Colour of the edge | Around the card | A quiet second sign. The pose and the word always say the same, so colour is never alone. | None | Only the crab moves | art.test.mjs "phases" |
| Helpers button | Under the strip, when helpers exist | Opens the Helpers pane. The strip is a picture and cannot take clicks, and in a narrow panel the pane does not open by itself. | None | A button should not move | live.test.tsx "the Helpers pane opens by itself only where it docks beside the chat" |
| Make room button | Under the strip, at 85% full or more, never mid-turn | One click makes room in the chat (it runs /compact), right when it is needed. No typed command. | None | A button should not move | live.test.tsx "\"Make room\" shows when the chat is nearly full and Claude is not mid-turn", "\"Make room\" stays away when the session has no /compact" |
| Helper cards and badges | In the Helpers pane, one card each | Each helper gets its own row: what it does, what it found. Its small crab uses the same poses, in the helper's own colour: busy, cheers, slumps, waves, stopped. | Cards are still pictures. Only the card clock changes, once a second. | Several moving cards at once would be a lot | art.test.mjs "helper cards", "waiting helper card: Needs you, amber, still"; live.test.tsx "a running helper card's clock moves with no news from the helper" |
| Header ("3 helpers · 1 needs you") | Top of the Helpers pane | Count first, so you know if any needs you | None | A count, so still | art.test.mjs "helpers header", "helpers header says \"1 needs you\"" |
| Tick that draws itself | Badge on a done helper card | You see which helper just finished | Once, 0.4 s | A small "done", then still | art.test.mjs "done card: the tick draws itself once, right as the helper ends" |

## The sky (sky.js)

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Night depth and nebula | Whole chat panel, behind the stars. The box you type in stands in front of it, so the sky keeps its size when the box grows | Makes it feel like a real, deep night: near-black navy at the top, indigo lower down, faint violet and blue clouds. It carries no news. The grey is taken away from the panel (blend mode "difference"), so words lose only about 6% light. At 95% full, #ccc text on the brightest spot is still above 4.5 to 1. | Two cloud layers drift slowly apart and together. Painted once per panel size. | See [rule 10](#where-a-rule-bends-and-why) | sky.test.js "nebula: there, and low contrast (...)", "a fuller chat does not repaint the clouds", "composer grows -> no star or cloud moves (...)", "words on the brightest possible spot keep 4.5 to 1 contrast (...)" |
| Sky stars | Whole chat panel, behind text; 55% over the text column (40% in a panel under 700 px, where words fill the width) | More stars mean a fuller chat (14, plus 2.6 per % full). The sky shows the fill with no words. Three sizes, like a real sky; only the few bright ones have a soft halo. Tiny far stars grow with the fill too, so a wide panel is not empty. Dimmed over words so no star looks like a dot in a word. | Fade in 1.2 s ease-out, out 1.2 s ease-in. Flow left 7 px a second, 21 while Claude works; far stars slower. A few bright ones glint. | The pace says who is busy: quicker while Claude works, at rest when it is your moment. | sky.test.js (star count checks, "the sky drifts, ...") |
| Milky Way | A soft band across the sky, with dark dust lanes and fine star dust; steeper in a tall panel | Shows the chat is past 65% full | Fade 1.2 s; drifts with the stars | Its brightness holds: that is the news | sky.test.js "Milky Way: no loop, only a one-time fade (...)", "warm tint and Milky Way keep one brightness while nothing changes (...)" |
| Warm tint, red tint | Bottom of the panel | Warns softly that the chat is nearly full: warm from 80%, red from 95%. More stars and the Milky Way come with it, so it is not colour alone. | Fade 1.2 s | Still once there | sky.test.js "warm tint: no loop, only a one-time fade (...)", "warm tint and Milky Way keep one brightness while nothing changes (...)" |
| Floor light | On top edge of the box you type in (your turn), or on the strip (Claude's turn) | Points to where the action is: you or Claude | Slides 0.4 s, ease-out curve. No breathing. | The crab already moves. One cue at a time. | sky.test.js (floor checks) |
| Meteor (shooting star) | Diagonal, only where it crosses no text | "Reply done" when the strip is off screen | 1.2 s linear, once; waits 1.6 s after the event | The crab's cheer plays first, alone. No meteor if the strip is on screen. | sky.test.js "reply-done, strip not on screen: one shooting star, not before 1.6 s after the event" |
| Spark / fall / bloom | Clear spot, gutter, or one star | "Task done", small. Fallbacks keep it off text. | Spark 0.8 s, one speed. Fall 0.9 s, speeds up as it drops. Bloom 0.6 s, swells 0.6 → 1.4 → 1. Once each. | Small news, small move. Why the bloom swells 40%: see [Where a rule bends](#where-a-rule-bends-and-why), item 8. | sky.test.js "a clear sky: one m...", "no clear path at all: a star blooms instead" |
| Aurora | Across the top | Whole list done: the big moment | 4 s once, ease-in-out, plus 3 meteors | Biggest news, biggest move, once | sky.test.js "tasks-done: exactly 3 meteors a..." |
| Constellations | One small group per helper, off text | You can see helpers at work without opening the pane | Pulse 4 s, ease-in-out, while running. Lines draw in 1.8 s when done. Then still. | A running helper is pending, so it may breathe (3-4 s rule), but only while the strip is still: while Claude thinks or works the stars hold a steady glow (one cue at a time). Why the lines draw slowly: see [Where a rule bends](#where-a-rule-bends-and-why), item 9. | sky.test.js "helper pulse: one slow breath every 3-4 s, slow at both ends (...)", "the helper pulse is the only endless loop in the sky: cra-pulse", "helper stars hold still while the strip itself moves (working)", "strip still, helper still running: its stars breathe (the one thing moving)", (constellation checks) |
| Mood bad | Whole sky | Your words say it is going badly. The sky is the mood: cooler and 15% dimmer. The crab stays as it is: its body speaks only about the work. | Fade .4 s. Only in Ready, Thinking and Working. | Holds until the mood changes | sky.test.js "mood bad while working: cooler and 15% dimmer, with the crab's droop", "mood bad at Done: no cool wash (the crab has no droop there, so it would be colour alone)", "mood back: normal" |
| Crossfade | The strip picture | State changes fade, not jump | Opacity and height 300 ms | Matches the 300-400 ms rule | sky.test.js "crossfade: a new state makes one ghost" |
| Error wash | Whole sky | A failed turn shows in the whole sky for a moment, so you notice it even when not looking at the strip. The strip's "x" sign is the shape. | Dims to 60%, faint red, 600 ms once | The owner's brief sets 600 ms. Short, then back to normal. | sky.test.js (error checks) |

## Outside the panel

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Status bar item | VS Code / Cursor status bar, bottom | Seen from any file or tab | Colour changes (warning colour on Needs you) | Tells you when you are not looking at the chat | vscode-extension/test/server.test.js (status checks) |
| Taskbar flash | Windows taskbar button | Claude waits on you while you are in another app | A few flashes, tray only | Fewer than 3 a second; stops when you come back | vscode-extension/test/server.test.js (taskbar checks) |
| "Stargaze: reload to finish" | Status bar, only after Claude Code updated and the buttons were put back | The toast goes away and is easy to miss. This stays until you reload. One click, nothing to type. | None | A button should not move | server.test.js "a status bar item stays: ..." |
| "Next: N waiting" | End of the read-aloud status bar words, while reading | Another chat's reply is waiting its turn. You know it is coming, so it is no surprise. | None | A count, so still | server.test.js "status bar counts what waits" |
| Stop empties the line | Stop button, hotkey, panel | Stop means quiet. A waiting reply must not start a moment later. A click on another reply keeps the line. | None | | server.test.js "Stop empties the queue: nothing starts after it" |
| Read Aloud side panel | In Claude Code's left-bar views (main and sessions) | It sits with Claude, not in Explorer. Cursor refuses the right-hand "secondary" spot, so we no longer ask for it. | None | | server.test.js "views sit only in Claude Code activity bar containers" |
| Reason line in the side panel | Under "Provider" | When the settings cannot be read, it says why instead of showing only "…". | None | | server.test.js "the panel shows that reason as plain text..." |
| Read-aloud status item colour | Status bar, while loading, reading or paused | The editor's "active" colour, not amber. Amber is kept for "Claude needs you", so the two never look alike. No fill when idle. | Colour changes once | Says a reading is on without asking for your attention | server.test.js "reading is not amber: amber means Claude needs you" |
| "Draft" label at 13 px | On the Draft button beside Send | Same size as the chat box's own "Auto" label, so it looks like part of the panel | None | Words should hold still | buttons.test.js "Draft label is 13px" |
| Yellow follow-along mark | Only in the message being read | For a reading this chat did not start, the reply is found by its opening words. If none here holds them, nothing is marked: a mark on the wrong message misleads. | Moves word by word with the voice | Points at the live word | buttons.test.js "the words match the older reply...", "a reply from another chat: Pause shows, nothing is marked" |
| Read-aloud buttons | Next to each reply | Play is next to the words it reads | Spinner turns once per .9 s at one speed, while loading only. Under reduced motion it stops, and the follow-along scroll jumps instead of gliding. | Only moves while you wait for sound. One speed, so it does not look stalled. | buttons.test.js "reduced motion: the loading spinner stops (...)"; follow-along scroll: none yet |

## Where a rule bends, and why

A rule may bend when there is a real reason: the owner's own words or
picture, a ground rule, a real need, or a platform limit.
"It looks nice" or "it was already there" does not count.

1. **Cooler sky, same crab** (rule: colour always with a shape)
   - Does: when your words say it is going badly, the sky turns cooler. The crab does not change.
   - Why: every pose now means one thing about the work. A sad crab for your mood would look like a failure.
2. **Done turns grey after 20 s** (owner's brief: Done "settles green")
   - Does: a small, grey, still strip: "Ready · your turn", with the facts.
   - Why: it gives the chat back about 30 px, and the facts stay until you come back.
3. **The clock under reduced motion** (rule: reduced motion stops it all)
   - Does: the digits still change once a second.
   - Why: a digit change is a jump, not motion, and a stopped clock makes Claude look broken.
4. **One steady speed: meteor and spinner** (rule: spring curves, never linear)
   - Does: the meteor crosses at one speed; the read-aloud spinner turns at one speed, only while loading.
   - Why: easing would look like a stall. Source: the owner's rule, "the meteor is linear on purpose".
5. **Slow fades for the sky's fill** (rule: state changes 300-400 ms)
   - Does: new stars, the Milky Way and the warm tint fade in over 1.2 s.
   - Why: they are background, not a cue, so a slow fade does not pull your eye.
6. **Error wash, 600 ms** (rule: state changes 300-400 ms)
   - Does: the sky dims to 60% with a faint red wash, once.
   - Why: you see a failure even when not looking at the strip. Source: the owner's brief ("600 ms").
7. **Two buttons: Helpers and Make room** (owner's brief: no extra buttons)
   - Does: each shows only when needed: Helpers while helpers exist, Make room at 85% full.
   - Why: the strip is a picture and cannot take clicks. One click beats a typed command.
8. **The star bloom swells 40%** (rule: the Done settle overshoots about 10%)
   - Does: when there is no clear path for a shooting star, one star swells 0.6 → 1.4 → 1 in 0.6 s, once.
   - Why: the star's bright core is about 2 px. 10% of that is less than one pixel, so you would not see it.
9. **Constellation lines draw in over 1.8 s** (rule: state changes 300-400 ms)
   - Does: when a helper finishes, its lines join up slowly, once.
   - Why: the strip already says "1 helper done"; the sky only echoes it, in the background.
10. **The sky drifts all the time** (rules: one thing moves at a time; still when finished)
   - Does: stars flow 7 px a second, 21 while Claude works; clouds sway and a few stars glint. A first try at 1 to 2 px a second was too faint to tell moving from stopped.
   - Why: the owner asked for it on 22 Dec. It is slow enough not to pull your eye from words. It also carries news: quicker while Claude works, at rest when Claude needs you, when you type, and while a reply is read aloud.

## Still open

Nothing open. Every part above has a reason.

Taken out on 22 Dec, because they told you nothing: the full green bar, the step trail, the flags, the moving edge light, the comet and its sparks, the star burst, the stars in the bar, the breathing glow, the helpers' hats and the bars on their cards.
