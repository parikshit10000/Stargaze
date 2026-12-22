# Changes

Newest first. One section per part.

## A round of fixes (2026-12-22)

**Voice**
- It starts sooner: the first part is shorter, about 3 seconds to make where it took 5. Each next part is at most twice as long, so it is ready in time. A long sentence is split between words, not inside one.
- A loop that wakes itself is no longer taken for you typing, so it does not cut off a reply being read.
- A plan stops being read once you have answered it.
- After a power cut, a left-over note no longer makes it look as if something is being read.
- "<5" is said as "less than 5", ">=" as "at least", "A > B" as "A, B", "C#" as "C sharp".

**Strip**
- Closing Claude's question shows a calm "Stopped", not a cheer and "1 step failed". Saying No is a choice, not a failure.
- "Needs you" clears within a second after that; it used to stay for about 11 seconds.
- While a question is open the strip is low and as wide as the chat, so its words stay big.
- Two helpers that ask at once are both shown, one after the other, and the strip names the step that really asks.
- Time limits: "around 1 hour" and "half an hour" are understood. A limit ends with its job, and a question that mentions minutes sets none.
- A job you type between two loop rounds is not shown as a round.

**Buttons**
- A reply with a table near its start gets the yellow mark too.
- The speaker on the reply being read shows Pause, whoever started the reading.
- "Always read aloud" pressed in a new chat stays with that chat.
- A long chat no longer does heavy work each second while another chat is read.

**Sky**
- Permission and question cards stand in front of the sky, like the message box.
- Stars no longer jump when the panel changes width, or when the sky is made again.
- The Milky Way keeps its star dust. The stars slow down when the companion goes away.
- The idle sky moves in half as many steps.

## The sky drifts (2026-12-22)

- **The sky no longer squeezes** when the message box grows. It fills the whole panel at one size and the box stands in front of it.
- **Slow motion:** stars flow steadily to the left while dust and clouds drift at other speeds, so the sky has depth. A few bright stars glint now and then, and the sky leans a little towards the pointer.
- **It says something too:** three times faster while Claude works, at rest when Claude needs you, when you type and while a reply is read aloud. Off with reduced motion or the Animations switch.

## How much longer (2026-12-22)

- **Time left on the strip**, after the clock. A time limit you gave ("you have 20 minutes") is counted down. A to-do list goes by its own pace. Otherwise "likely under 10 min more", learned from your past jobs; it needs 20 of them first.
- **Why "likely under" and not one number:** tried on 872 past jobs, a single guess was off by 3.5 times, whatever it was based on. "Likely under" held 79% of the time.
- **Old replies are never read on.** The voice now watches the chat itself: send a message and it drops what that chat said before, within half a second. This works in every open chat, also one from before an update.
- **Never silent when the voice service fails.** It tries twice, then Windows' own voice reads the rest.
- **Tables are read**, row by row, up to 8 rows; a longer one is named. Headings and list items no longer run together. Commit ids, emoji and arrows are not spelled out.
- **It waits while a microphone is on** (at most 90 seconds) instead of starting over you.
- **You hear when Claude stops with an error**, such as a usage limit. `/clear` ends the old chat's reading, and "off for all chats" is quiet at once. Claude run by a script is not read.
- **"Always read aloud" is per chat.** The switch beside "Aa" and the terminal button turn one chat on or off. The item in the bottom bar is for all chats.
- **Questions and permissions are read aloud** when "Always read aloud" is on. They go before waiting replies. A command is never read out, only what it is for.

## The voice keeps up with you (2026-12-22)

- **Newest first to matter:** a full queue used to throw away the newest reply and keep old ones. It now lets go of the oldest. Nothing older than 15 minutes is read.
- **When you send a message**, what that chat still had waiting is dropped. When the answer comes, it replaces an older automatic reading from the same chat.
- **Dictation:** a reading paused by dictation carries on once you have sent a message or a new reply arrives, and the microphone is free. One you paused by hand stays paused.
- **Always read aloud, on or off:** a switch beside "Aa", an item in the status bar, and a button in the terminal row. It comes back the way it was, whole or short.

## The crab tells you what is happening (2026-12-22)

- **Crab:** bigger, in one fixed spot, with one pose per meaning. Waving always means "needs you"; a list held up means a plan is ready. A yellow "!" always means "you". The table is in docs/WHY.md.
- **Strip:** real facts, such as "Read 4 files · changed 2 · 1 step failed". "No news for 3 min" when it goes quiet, "Same step failed 3 times" when it goes in circles. The bar shows only for a real task list. The comet, edge light, starburst and full green bar are gone.
- **Loops:** "Next check 2:30", "Round 6", and one mark per round. The voice skips rounds where nothing changed. Three failed rounds in a row show a warning. Loops are only watched: nothing here stops or changes one.
- **Plans:** the main points are read when a plan is ready. "Read the plan" on the strip, and a speaker with the yellow highlight in the plan tab, read all of it.
- **Other chats:** a row of small crabs shows what each open chat does. "Open: <title>" appears for one that needs you. After 10 quiet minutes the strip says what you asked, what changed and what is next.
- **Easier reading:** a speaker beside any paragraph reads from there. The "Aa" button holds speed, short or full, easy read, and focus (the rest of the reply dims). The sky holds still while something is read.
- **Usage limit:** shown only from 75%, with the reset time.

## Night sky, comet strip, and chats that take turns (2026-12-22)

- Auto-read replies from several chats now wait for each other instead of cutting in. A reply from another chat starts with "From <chat title>." Pressing play still cuts in; Stop, or turning auto-read off, also clears what waits (up to 5).
- File names and paths are no longer read aloud. Dates, prices and names like Node.js still are.
- The yellow word highlight marks only the message really being read. If it is in another chat, nothing is marked.
- The sky is a real night sky: navy depth, faint nebula, three star sizes, and a finer Milky Way as the chat fills.
- The strip is drawn at the panel's true width, so text stays sharp and one size. The bar tip is a small comet, a light goes round the edge while Claude is busy, and Done gets one sweep and a starburst, then holds still. Helper cards match.
- A reopened chat shows the Ready strip at once.
- When Claude Code updates while the editor is open, the panel changes are put back at once and the status bar offers a one-click reload.
- Fixed: half-written patches, helpers' to-do lists moving Claude's bar, the terminal row going dead after /clear or /resume, and two test suites that skipped themselves or failed on newer jsdom.

## Live screen fixes (2026-12-12)

- Terminal Helpers pane: a stopped helper is grey, not red, as on its card. Red is only for a real failure (seen live: 8 finished workflow helpers all showed red "stopped").

- Every part and move now has a written reason (docs/WHY.md, "Where a rule bends, and why"). The five with no reason were fixed: helper stars hold still while the strip moves; the blue "going badly" sky shows only with the crab's droop; under reduced motion the read-aloud spinner stops and the follow-along scroll jumps; the walking crab keeps 12 px from words too.

- Visual regression test: `npm run test:visual` draws 225 pictures (every strip, card and header state at 320, 480 and 800 px) and fails with a plain list if any moved or changed colour. `npm run test:visual:update` saves new ones after a change you meant.
- Helper constellations breathe on a 4 s loop (was 5 s), inside the 3-4 s rule.
- [docs/WHY.md](docs/WHY.md) now says where a rule bends and why, and lists 9 [still open](docs/WHY.md#still-open) points with a fix each. New tests check the breathing, the helper pulse, the still Milky Way and warm tint, and the spinner. The crab keeps 12 px from words, but 10 px while it walks.

- New page [docs/WHY.md](docs/WHY.md): why each part and each move is there, and what breaks the rules.
- When a helper asks for permission after Claude is done, the strip says "Needs you · A helper asks: OK to search files?" and the status bar flashes. Once you answer, it goes back to Done with the same time.
- When a helper finishes and Claude goes on by itself, the strip no longer starts over: the clock, files and "took" time run from your typed prompt, and line 2 says "Reading what the helper found".
- Also when you answer a helper's prompt minutes later: that helper's work no longer counts as a new turn, and the last time is kept, so the follow-up still shows the whole time (seen live: "last: 0:02" for a 10-minute request).
- The crab stands on top of the bar and keeps 12 px clear of words and chips at every width. A new test fails on any overlap (280 to 1000 px).
- A change of state (Thinking, Working, Needs you, Done, Ready) fades over 300 ms instead of jumping, and the height eases. Off with reduced motion or the Animations switch.
- "1 helper done" shows only for this turn's helpers, not on a later prompt that used none.
- The helper's own card says so too: "Needs you · OK to search files?" in calm amber, still, with a "!" badge. The Helpers header says "1 needs you". Gallery: cards-waiting.
- The glow by the message box is only as wide as the box and fades softly. It no longer draws a hard line across the window.
- No "Read-aloud panel extras updated" toast when nothing was changed: the companion asks for a reload only when the patch really wrote Claude Code's files.
- One-command install: `.\install.ps1` (Windows) or `./install.sh` (macOS/Linux), or `npm run setup`. Options: --dry-run, --editor cursor|code|auto, --no-patch, --uninstall.

## Round 2 in short (2026-12-12)

- "Needs you" shows the whole question. After a minute it goes still and says since when.
- When the chat is nearly full, the note says so and a "Make room" button comes. A "Chat 46% full" chip is an option, off by default: the sky already shows the fill.
- Helper cards say what each helper found. Running cards hold still.
- At "your turn" the crab is awake. It dozes off after 10 quiet minutes.
- Each chat's sky follows its own chat. Shooting stars now find room in a chat full of text.
- The in-chat patch only adds bytes, and it undoes itself when you uninstall the extension.
- Ready to share: a short README with pictures first and a "What works where" table.

## Project (round 2)

- 2026-12-12: README rewritten: pictures first, short steps, a "What works where" table.
- 2026-12-12: The long guide moved to docs/GUIDE.md.
- 2026-12-12: docs/RELEASING.md: the owner's checklist before sharing.
- 2026-12-12: Same line endings (LF) in every checkout, on every machine.
- 2026-12-12: The npm scripts find Python by themselves: python3, python, or py -3.
- 2026-12-12: A test workflow for GitHub: Linux, Windows and macOS, and it builds the .vsix.

## Read aloud 0.5.1

- 2026-12-12: Links point to this fork. The licence (MIT) is stated.
- 2026-12-12: The description names the free Fish Audio voice through OpenRouter.

## Live feedback 0.3.0

- 2026-12-12: "Needs you" on a narrow strip: line 1 says how to answer ("Needs you · Yes or No?"), line 2 holds the whole question in bold.
- 2026-12-12: A wait has its own clock ("waiting 0:45"). After a minute the picture goes still and says "waiting since 2:02 PM".
- 2026-12-12: Permission questions in plain words: "OK to read extension.js?", "OK to search files?", "OK to send out a helper?", "OK to use the speak skill?", else "OK to go ahead?". Never a tool's name.
- 2026-12-12: A step that failed while Claude works on says what happened ("That command didn't work", "Couldn't change a.ts"), in calm grey with a small amber arrow. Red is only for a turn that ended badly.
- 2026-12-12: From 85% full, the note after Done ends with "chat nearly full". A "Chat 46% full" chip with a pixel weather icon (sun, sun and cloud, cloud, rain) is an option (`chatChip`), off by default, because the sky already shows the fill.
- 2026-12-12: A "Make room" button (it runs /compact) when the chat is 85% full and Claude is not mid-turn. VS Code and the desktop app only.
- 2026-12-12: At "Ready · your turn" the crab is awake, in a still picture. It dozes off after 10 quiet minutes.
- 2026-12-12: Helper cards say what each helper found ("Found: the bug in live-server.js"), or "Stopped early".
- 2026-12-12: Running helper cards are still pictures: the crab stands, the bar is a short pill and dots, the clock is plain text. The moving card stays in the gallery as an alternative.
- 2026-12-12: The in-picture clock reads right past one hour (1:01:40).
- 2026-12-12: With no to-do list, the crab never walks back on the bar, and Done is one solid bar with no empty piece.
- 2026-12-12: The Helpers pane opens by itself only where it docks beside the chat. Elsewhere use the "Helpers · 2 working" button or /helpers.
- 2026-12-12: A step phrase that comes too soon shows a moment later, instead of being dropped.
- 2026-12-12: A prompt typed while Claude works gets its own fresh timer, file count and step trail when it runs.
- 2026-12-12: After the companion was away (a reload, a window change), the latest picture is sent again about 10 s later, for at most about a minute.
- 2026-12-12: The strip carries its chat's id, so each panel's sky follows its own chat. Done posts carry the turn's time for the status bar.
- 2026-12-12: No more posts every 2 s while a helper runs with nothing new.
- 2026-12-12: A width of 0 columns ("not measured yet") no longer draws a too-narrow strip.
- 2026-12-12: Terminal: the idle line reads "› Ready · your turn · last: 0:12 · 1 file changed" ("z" when dozing). A wait adds "· since <time>" after a minute. Helper rows add what each helper found.

## Companion 0.5.0

- 2026-12-12: Each panel's sky follows its own chat (the server keeps each chat's own state).
- 2026-12-12: Sky: when every diagonal path crosses text, a short falling star drops down a side gutter. With no room at all, one star swells once and stays a little brighter until the next turn.
- 2026-12-12: Uninstalling the extension takes the in-chat patch out of Claude Code (after the editor restarts).
- 2026-12-12: The patcher only adds. It no longer rewrites line endings or odd characters in Claude Code's files, and undo gives back the exact bytes. A copy an older patcher rewrote is put back to the original bytes plus our additions.
- 2026-12-12: The patcher and the extension pick the same Claude Code copy: Cursor, then VS Code, then remote servers. Versions are compared as numbers. Copies marked for deletion are skipped.
- 2026-12-12: `--status` lists every Claude Code copy and marks the one it changes. `--all` patches or restores every copy.
- 2026-12-12: Right-click "Read aloud" works in a second window too.
- 2026-12-12: No Python on the computer: one plain message, no crash.
- 2026-12-12: The status bar's "Done · 2:14" always matches the strip.
- 2026-12-12: After an update, a quiet hint if an older window still holds the server: "reload your other windows".
- 2026-12-12: Links point to this fork. The extension page is short and plain. Old unused code removed.

## Read-aloud controls 0.2.1

- 2026-12-12: Finds the reader on macOS and Linux (TMPDIR, then /tmp), as Python does.

## Round 1 in short (2026-12-12)

- The strip says what Claude is doing and what "Needs you" is asking.
- Stop is calm and grey. After Done, a quiet note says what changed.
- Finished pictures hold still, so the panel stops redrawing them.
- The sky plays one cue at a time and keeps its light off the words.
- Web pages can no longer use the local server.

## Read aloud 0.5.0

- 2026-12-12: New version number, so copies already installed pick up the new reader.
- 2026-12-12: Works on Windows with its own player: pause, play, back and forward.
- 2026-12-12: New voices through OpenRouter, including Fish Audio.
- 2026-12-12: Words light up as they are read.
- 2026-12-12: Reading pauses while you dictate.

## Live feedback 0.2.0

- 2026-12-12: The strip says what Claude is doing, in plain words: "Reading extension.js".
- 2026-12-12: "Needs you" says what it asks, "OK to edit extension.js?", and where to answer.
- 2026-12-12: A command is never shown as typed. Only its short description, or "Running a command".
- 2026-12-12: Pressing Stop is calm: a grey "Stopped · as you asked", not a red error.
- 2026-12-12: After Done, a quiet note stays: how long it took and which files changed.
- 2026-12-12: The Done crab hops once, then the picture goes still.
- 2026-12-12: Pictures with nothing moving carry no motion code, so they cost nothing to show.
- 2026-12-12: The mood turns "bad" only for real frustration ("it still doesn't work"), not for "again" or "undo".
- 2026-12-12: A helper that never reports back is closed, not "running" forever.
- 2026-12-12: Runs with no window (scripts, background jobs) no longer send anything to the panel.
- 2026-12-12: First version: status strip, task bar, pixel crab, Helpers pane.

## Companion 0.4.0

- 2026-12-12: The status bar tooltip says what "Needs you" is asking.
- 2026-12-12: Web pages can no longer use the local server. Only the panel and local programs can.
- 2026-12-12: With several windows open, a window that lost the server tries again every 10 s.
- 2026-12-12: New buttons or sky code reach the panel once, then it asks you to reload.
- 2026-12-12: Finds the voice on any computer, from Claude Code's own plugin list.
- 2026-12-12: The taskbar blink knows that a folder like "app-v2" is not "app".
- 2026-12-12: Builds on Python 3.9, and ships the credits (NOTICE).
- 2026-12-12: Sky: one thing moves at a time. Its moments wait until the strip's hop is over.
- 2026-12-12: Sky: a shooting star only when the strip is out of view, and only through clear sky.
- 2026-12-12: Sky: all tasks done is a soft aurora with up to 3 meteors (was 10).
- 2026-12-12: Sky: a softer light under the strip, steady while Claude waits; no breathing.
- 2026-12-12: Sky: none on the Sessions list.
- 2026-12-12: First version: buttons, status bar, taskbar flash, star sky.

## Read-aloud controls 0.2.0

- 2026-12-12: Moved into this project. Read-aloud buttons in the terminal band.
