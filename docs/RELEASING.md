# Before you share it

A short list for the owner. Nothing here changes code.

1. **Point git at your fork.** Today `origin` points to Michael Gifford's
   repo (MichaelPGifford/claude-read-aloud). Rename it and add yours:
   ```
   git remote rename origin upstream
   git remote add origin https://github.com/parikshit10000/claude-read-aloud
   ```
2. **Pick the main branch.** Make `companion` the default branch on GitHub,
   or merge it into `main`. The install steps clone the default branch.
3. **Your email.** Each commit shows the email it was made with. Decide if
   that email may be public. If not, turn on GitHub's private email
   (Settings → Emails) and use the `noreply` address.
4. **Line endings, once.** After this round is merged, run
   `git add --renormalize .` and commit. Every file is then stored with LF,
   as `.gitattributes` asks.
5. **The extension ID.** The companion extension has the same ID as the
   original (`MichaelGifford.claude-read-aloud-button`). Turn off
   **Auto Update** for it in the Extensions view, so the original never
   replaces your copy. Renaming the ID is your call.
6. **macOS hotkeys.** Two of them clash with built-in keys:
   `cmd+alt+s` is Save All, and `cmd+alt+.` opens the model picker.
   Choose new keys for macOS.
7. **Plugin icons.** Each plugin needs a square icon (512 px or more, PNG)
   before it can go to the plugin marketplace.
8. **Run the tests** (`npm install`, then `npm test`). On GitHub, the test
   workflow runs them on Linux, Windows and macOS.
