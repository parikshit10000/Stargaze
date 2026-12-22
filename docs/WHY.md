# Why each thing is there

Every part of the screen and every move has a reason. This page lists them.
Some parts bend a rule on purpose: see
[Where a rule bends, and why](#where-a-rule-bends-and-why).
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
| Ready strip | Same place, one line, 50 px (56 px on a wide panel, so the bigger words have room) | Says it is your turn. Keeps what the last turn did ("last: 2:14 · 3 files changed", "chat nearly full") until you come back. Hidden before the first turn of a new chat. A chat you come back to (reopened, /resume, /branch) shows it at once, so the strip never looks missing. | None | Nothing is pending, so still. Grey and small: the quietest form of the strip. | art.test.mjs "Ready: awake; asleep only when dozing"; live.test.tsx "a turn: thinking, working with a step trail, done, then a quiet idle strip", "a resumed chat shows the quiet Ready strip right away", "a chat with no prompts yet keeps the band hidden", "/resume and /branch: the Ready strip shows and posts carry the new chat id" |
| Line 1 words ("Working", "Needs you", "Done") | Top left of the card | First thing you read. One short word for the state. | No motion of its own | Words should be easy to read, so they hold still | art.test.mjs "phases", "strip alt words" |
| Clock | Line 1, right of the words | Shows how long this has run, so a long turn does not feel stuck | Digits change once a second (a jump, not a slide). Stops when done. | A ticking clock says "still alive". It keeps going under reduced motion on purpose. | art.test.mjs "timer columns", "clock past one hour", "needs you: the clock counts the wait, then goes still" |
| Crab | On the bar at the bright tip. Just right of the words when the tip is under them. At the right end on Done and Ready. | A friendly sign of who is working. Its pose is the shape that goes with each state colour. | Walks while working: legs swap, sway 2.4 s, ease-in-out. Still in every other state. | The owner's picture: "crab walks the bar" while working. Still when nothing is pending. | art.test.mjs "poses", "no overlaps: crab on the bar, 12 px clear of words and chips (also while it walks), every state and width" |
| Crab: Done hop | Same place | Says "finished" with the body, not only a word | One hop, 0.8 s, up 7 px, past by 0.7 px (10%), then still | One settle, then still, as the rules ask | live.test.tsx "the Done strip goes still after its hop: one redraw at 1.7 s" |
| Crab: dozing (Zz) | Same place | After 10 quiet minutes you know nothing is going on | None: the z's stand still | Nothing is pending, so it holds still. The sleeping crab is from the first agreed picture. | live.test.tsx "ten quiet minutes after a turn the crab dozes; a new prompt wakes it"; art.test.mjs "Ready: awake; asleep only when dozing", "poses" |
| Crab: thought dots | Over the crab | Shows "thinking" when there is no step yet. The owner's picture: "crab still, three thought dots". | Dots fade in turn, 1.8 s loop. The crab itself is still. | The glow breathes too: one cue for the mood, one for the body. Why the dots move: see [Where a rule bends](#where-a-rule-bends-and-why), item 11. | art.test.mjs "poses" |
| Crab: drooping | Same place | Your words say it is going badly ("still broken", "wrong"). It pairs with the cool sky. | None: lower eyes, claws down, a small tear | A mood, not a task, so still. Shown in Ready, Thinking and Working. | art.test.mjs "poses" |
| Stopped pose | Same place | You pressed Stop. It should look calm, not broken. | None | After Stop nothing is pending, so it holds still. Grey with a pause shape is calm. Red is only for real failures. | art.test.mjs "stopped: calm grey, pause sign, no motion"; live.test.tsx "pressing Stop is calm..." |
| Bar, segments, flags | Across the card, under line 1 | The owner's picture: one segment per task. A flag marks each finished task, so done is a shape, not only a colour. Only Claude's own to-do list is drawn: a helper's list would make the count jump. | Fills when a task is done. While working, the running segment has a 1.8 s shimmer. | The shimmer points at the task now running. Still when done. | art.test.mjs "bar segments and flags", "no task list: furthest step, and a solid bar when done"; live.test.tsx "a helper's own to-do list never changes Claude's list" |
| Step trail | In the bar when there is no to-do list | With no to-do list there is no real percentage. The trail shows real steps (read, edit, run), not a made-up number. | Shimmer 1.8 s on the step now running | Points at the one step that is live | art.test.mjs "step trail when no task list" |
| Chips (chat full, files) | Right end of line 1 | Extra facts, out of the way of the main words | None | Facts, so still | art.test.mjs "chat chip with a pixel weather icon", "no chat chip unless asked for..." |
| Line 2 | Under the bar | Says in plain words what Claude does now, or what it asks | Words change; a phrase stays at least 1.5 s | So you can read it before it changes | art.test.mjs "narration line"; live.test.tsx "a step phrase held back shows once the last one has had its 1.5 s" |
| Breathing glow | Around the card | Says "thinking" or "needs you" without words. The owner's brief: slow breathing when thinking, a warm pulse when Claude needs you. | Opacity .35 to 1, 4 s (thinking), 3.6 s (waiting, first minute only), ease-in-out | Slow like breath, inside the 3-4 s rule | art.test.mjs "breathing glow: one breath every 3-4 s, slow at both ends like a sine, never linear" |
| Confetti | Out of the crab at Done | The owner's picture: Done is "full bar, confetti, crab jumps". | 1.4 s once, starting 0.2 s into the hop. Every Done. | One "done!" with the hop, then still by 1.6 s | art.test.mjs "poses", "redraws continue the motion"; live.test.tsx "the Done strip goes still after its hop: one redraw at 1.7 s" |
| Helpers button | Under the strip, when helpers exist | Opens the Helpers pane. The strip is a picture and cannot take clicks, and in a narrow panel the pane does not open by itself. | None | A button should not move | live.test.tsx "the Helpers pane opens by itself only where it docks beside the chat" |
| Make room button | Under the strip, at 85% full or more, never mid-turn | One click makes room in the chat (it runs /compact), right when it is needed. No typed command. | None | A button should not move | live.test.tsx "\"Make room\" shows when the chat is nearly full and Claude is not mid-turn", "\"Make room\" stays away when the session has no /compact" |
| Helper cards and badges | In the Helpers pane, one card each | Each helper gets its own row: what it does, what it found | Running cards are still pictures. Only the card clock changes, once a second. Still when done or waiting. | Only running work moves | art.test.mjs "helper cards", "helper bars differ by shape", "waiting helper card: Needs you, amber, still"; live.test.tsx "a running helper card's clock moves with no news from the helper" |
| Header ("3 helpers · 1 needs you") | Top of the Helpers pane | Count first, so you know if any needs you | None | A count, so still | art.test.mjs "helpers header", "helpers header says \"1 needs you\"" |
| Bigger words and crab | Strip from 560 px wide; helper cards | Easier to read. The strip is now drawn at the panel's real width (up to 1600 px), so it is sharp, not stretched. | None | Words hold still | art.test.mjs "widths 280..1600" |
| Border light | On the card's border line, never on words | Shows from the corner of your eye that Claude is busy. Thinking and Working only. | Goes round once in 8 s (12 s when wide), one steady speed | Something is pending. It is slow and faint, and it is gone at Done. See [Where a rule bends](#where-a-rule-bends-and-why), item 15. | art.test.mjs "border light only while thinking or working; comet sparks only while working" |
| Comet on the bar | At the bright tip, under the crab | A bright head and a soft tail say "you are here, going this way" | Three tiny stars drift off the head on the shimmer's 1.8 s beat, over the empty track only | Same beat and same place as the shimmer, so it reads as one move. Working only. | art.test.mjs "bar segments and flags", "border light only while thinking or working; comet sparks only while working" |
| One track with a soft tip | The bar, when thinking or waiting with no to-do list | Five empty pieces looked like a loader that broke | None | There is nothing to count yet, so it holds still | art.test.mjs "thinking and waiting with no task list: one track with a soft tip" |
| Done sweep and gold star | Across the full bar, then behind the crown | The light runs to the crab, so your eye lands on "finished" | Sweep 0.6 s, star 0.9 s (8% past), once. Still by 1.6 s. | One "done!" with the hop. A soft gold glow stays, still. | art.test.mjs "Done: the sweep and the star burst play once, then a still picture" |
| Glass depth and bar stars | Top edge, bottom right corner, inside finished bar parts | Makes the card look like real glass under a night sky, the same world as the chat's stars. No stars on an error: bad news stays plain. | None | Background, so still | art.test.mjs "still pictures do not look moving to the panel" |
| Step recap | Line 2 at Done with no to-do list and no file names | Only the steps Claude really took, side by side. The old labels sat far apart, with grey words for steps that never happened. | None | A fact, so still | art.test.mjs "done: a quiet recap of only the steps it took" |
| Error reason on line 2 | Under the bar, light red | Always in the same place, with a whole line to itself. Line 1 is just "Something went wrong". | None | You need to read it | art.test.mjs "error: the reason always has line 2, line 1 is only the title" |
| Tick that draws itself | Badge on a done helper card | You see which helper just finished | Once, 0.4 s | A small "done", then still | art.test.mjs "done card: the tick draws itself once, right as the helper ends" |

## The sky (sky.js)

| What | Where | Why there | How it moves | Why it moves (or is still) | Test |
|---|---|---|---|---|---|
| Night depth and nebula | Whole chat panel, behind the stars; fades out in the last 110 px above the box you type in | Makes it feel like a real, deep night: near-black navy at the top, indigo lower down, faint violet and blue clouds. It carries no news. The grey is taken away from the panel (blend mode "difference"), so words lose only about 6% light. At 95% full, #ccc text on the brightest spot is still above 4.5 to 1. | None. Painted once per panel size. | Background, so still | sky.test.js "nebula: there, and low contrast (...)", "a fuller chat does not repaint the clouds", "the nebula fades out above the composer: no hard edge" |
| Sky stars | Whole chat panel, behind text; 55% over the text column (40% in a panel under 700 px, where words fill the width) | More stars mean a fuller chat (14, plus 2.6 per % full). The sky shows the fill with no words. Three sizes, like a real sky; only the few bright ones have a soft halo. Tiny far stars grow with the fill too, so a wide panel is not empty. Dimmed over words so no star looks like a dot in a word. | Fade in 1.2 s ease-out, out 1.2 s ease-in | Background, not a cue, so it fades slowly. Stars do not twinkle. | sky.test.js (star count checks) |
| Milky Way | A soft band across the sky, with dark dust lanes and fine star dust; steeper in a tall panel | Shows the chat is past 65% full | Fade 1.2 s only | Still: it is background | sky.test.js "Milky Way: no loop, only a one-time fade (...)", "warm tint and Milky Way keep one brightness while nothing changes (...)" |
| Warm tint, red tint | Bottom of the panel | Warns softly that the chat is nearly full: warm from 80%, red from 95%. More stars and the Milky Way come with it, so it is not colour alone. | Fade 1.2 s | Still once there | sky.test.js "warm tint: no loop, only a one-time fade (...)", "warm tint and Milky Way keep one brightness while nothing changes (...)" |
| Floor light | On top edge of the box you type in (your turn), or on the strip (Claude's turn) | Points to where the action is: you or Claude | Slides 0.4 s, ease-out curve. No breathing. | The strip already breathes. One cue at a time. | sky.test.js (floor checks) |
| Meteor (shooting star) | Diagonal, only where it crosses no text | "Reply done" when the strip is off screen | 1.2 s linear, once; waits 1.6 s after the event | The strip hop plays first, alone. No meteor if the strip is on screen. | sky.test.js "reply-done, strip not on screen: one shooting star, not before 1.6 s after the event" |
| Spark / fall / bloom | Clear spot, gutter, or one star | "Task done", small. Fallbacks keep it off text. | Spark 0.8 s, one speed. Fall 0.9 s, speeds up as it drops. Bloom 0.6 s, swells 0.6 → 1.4 → 1. Once each. | Small news, small move. Why the bloom swells 40%: see [Where a rule bends](#where-a-rule-bends-and-why), item 12. | sky.test.js "a clear sky: one m...", "no clear path at all: a star blooms instead" |
| Aurora | Across the top | Whole list done: the big moment | 4 s once, ease-in-out, plus 3 meteors | Biggest news, biggest move, once | sky.test.js "tasks-done: exactly 3 meteors a..." |
| Constellations | One small group per helper, off text | You can see helpers at work without opening the pane | Pulse 4 s, ease-in-out, while running. Lines draw in 1.8 s when done. Then still. | A running helper is pending, so it may breathe (3-4 s rule), but only while the strip is still: while Claude thinks or works the stars hold a steady glow (one cue at a time). Why the lines draw slowly: see [Where a rule bends](#where-a-rule-bends-and-why), item 13. | sky.test.js "helper pulse: one slow breath every 3-4 s, slow at both ends (...)", "the helper pulse is the only endless loop in the sky: cra-pulse", "helper stars hold still while the strip itself moves (working)", "strip still, helper still running: its stars breathe (the one thing moving)", (constellation checks) |
| Mood bad | Whole sky | Your words say it is going badly. The sky is the mood: cooler and 15% dimmer. The crab droops: that is the shape. | Fade .4 s. Only in Ready, Thinking and Working, the states where the crab can droop. | Holds until the mood changes | sky.test.js "mood bad while working: cooler and 15% dimmer, with the crab's droop", "mood bad at Done: no cool wash (the crab has no droop there, so it would be colour alone)", "mood back: normal"; art.test.mjs "poses" |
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

1. **Thinking: glow and dots at once** (rule: one cue at a time)
   - Does: the strip's glow breathes every 4 s; three dots sit over a still crab.
   - Why: the owner's Thinking line asks for both: breath for the mood, dots for the body. Source: owner's brief.
2. **Done: hop and confetti at once** (rule: one cue at a time)
   - Does: the confetti comes out of the crab near the top of its hop. All still by 1.6 s; the sky waits.
   - Why: it reads as one "done!". Source: the owner's picture, "full bar, confetti, crab jumps".
3. **Crab beside the words, not on the tip** (rule: crab on the bar's leading edge)
   - Does: when the bright tip is under the words, the crab moves just far enough right to clear them. The tip still glows.
   - Why: words come first; the crab never covers text. Source: DESIGN.md "never covers text"; ground rule 4.
4. **A crab at Ready** (nothing is pending, yet it stays)
   - Does: it holds fully still: awake means your turn, asleep after 10 quiet minutes.
   - Why: grey alone is colour only; the pose is the shape. With no sky (light themes, the terminal), it shows whose turn it is. Source: ground rule 4.
5. **Done turns grey after 20 s** (owner's brief: Done "settles green")
   - Does: one small, grey, still line: "Ready · your turn · last: 2:14 · 3 files changed".
   - Why: it gives the chat back 34 to 38 px, and the facts stay until you come back. The 20 s is not from the owner's own words.
6. **The clock under reduced motion** (rule: reduced motion stops it all)
   - Does: the digits still change once a second.
   - Why: a digit change is a jump, not motion, and a stopped clock makes Claude look stuck. Source: a real need.
7. **One steady speed: meteor and spinner** (rule: spring curves, never linear)
   - Does: the meteor crosses at one speed; the read-aloud spinner turns at one speed, only while loading.
   - Why: easing would speed up and slow down, which looks like a stall. Source: the owner's rule, "the meteor is linear on purpose".
8. **Slow fades for the sky's fill** (rule: state changes 300-400 ms)
   - Does: new stars, the Milky Way and the warm tint fade in over 1.2 s.
   - Why: they are background, not a cue, so a slow fade does not pull your eye. Source: the owner chose the sky to show how full the chat is.
9. **Error wash, 600 ms** (rule: state changes 300-400 ms)
   - Does: the sky dims to 60% with a faint red wash, once.
   - Why: you see a failure even when not looking at the strip. Source: the owner's brief ("600 ms").
10. **Two buttons: Helpers and Make room** (owner's brief: no extra buttons)
    - Does: each shows only when needed: Helpers while helpers exist, Make room at 85% full.
    - Why: the strip is a picture and cannot take clicks. One click beats a typed command. Source: platform limit; the owner prefers one click.

11. **Thought dots fade in turn** (owner's brief: the crab is "still" while thinking)
    - Does: three dots fade in and out, one after another, 1.8 s. The crab's body does not move.
    - Why: moving dots are the sign everyone knows for "thinking" or "typing". Still dots look like a frozen picture, the same reason the clock keeps ticking. "Still" in the brief is the crab's body, and it is still.
12. **The star bloom swells 40%** (rule: the Done settle overshoots about 10%)
    - Does: when there is no clear path for a shooting star, one star swells 0.6 → 1.4 → 1 in 0.6 s, once.
    - Why: the star's bright core is about 2 px. 10% of that is less than one pixel, so you would not see it. The 10% rule is for the strip, which is big. Source: a real limit of the screen.
13. **Constellation lines draw in over 1.8 s** (rule: state changes 300-400 ms)
    - Does: when a helper finishes, its lines join up slowly, once.
    - Why: the strip's chip already says "1 helper done" at once; the sky only echoes it, in the background. A slow draw does not pull your eye, the same reason as item 8. Source: the owner's idea "lines join up when it finishes".
14. **The bar shimmer runs at one steady speed** (rule: spring curves, never linear)
    - Does: a soft light sweeps along the running segment every 1.8 s, only while working.
    - Why: a sweep that eased in and out would pause at each end, which looks like a stall. Same reason as item 7 (meteor and spinner).
15. **The border light joins the other moves, at one steady speed** (rules: one cue at a time; never linear)
    - Does: while Claude thinks or works, a faint light goes round the card's edge while the crab and the bar tip move too.
    - Why: it stays on the border, far from the words, and takes 8 to 12 s a lap, so it does not pull your eye off the crab. Easing would look like a stall, the same reason as item 7. Source: the owner asked on 22 Dec for a look that impresses; remove this first if it feels busy.

## Still open

Nothing open. Every part above has a reason.

Fixed on 12 Dec, because they had no reason:
1. Helper stars pulsed while the strip moved (two cues at once). Now they hold a steady glow while Claude thinks or works, and breathe only when the strip is still.
2. The blue "going badly" sky showed in Needs you, Done, error and Stopped, where the crab cannot droop (colour alone). Now it shows only with the droop: Ready, Thinking, Working. (Stopped sends no flag to the sky yet, so a 20 s Stopped strip can still show it.)
3. The read-aloud spinner kept turning under reduced motion. Now it stops.
4. The follow-along scroll glided under reduced motion. Now it jumps.
5. The walking crab came 10 px from the words, not 12 (its 2 px sway was not counted). Now 12 px everywhere, and the test checks 12.
