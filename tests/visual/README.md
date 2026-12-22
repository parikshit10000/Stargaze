# Visual test

Pictures of the strip and the helper cards, checked for changes.

1. Check: `npm run test:visual`
2. Meant to change the look? Make new pictures: `npm run test:visual:update`
3. A failed check writes red-mark pictures to `tests/visual/diff/` (not kept in git).

What it draws:

- every gallery state in `mods/live-feedback/tools/preview.mjs` (STATES)
- helper cards: running, done with found, failed, stopped, waiting
- the helpers header
- the sheet of all crab poses

Strips at 320, 480, 800 and 1555 px, cards at 320, 480 and 800 px, in headless Chromium.
Animation is paused at one fixed moment, so the pictures are the same each run.
The clock keeps the time it was drawn at.

Tolerance:

- `VISUAL_PIXEL_TOL` (default 40): how much one colour may move before a pixel counts as changed.
- `VISUAL_MAX_RATIO` (default 0.001): how many changed pixels are allowed (0.1%).

The pictures in `baseline/` were made on Windows.
Fonts draw a little differently on Linux and macOS, so the check is not run in CI.
