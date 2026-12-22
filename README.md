# Claude Read Aloud + Live Feedback

**Hear Claude's replies. See what Claude is doing.**

<img src="docs/preview/live-working.png" alt="Claude Code panel. Status strip above the message box: Working, 2:14, task 4 of 7, writing tests. A pixel crab with a thought cloud. Faint stars behind the chat." width="300"> <img src="docs/preview/live-done.png" alt="The same panel when done: Done, 2:14, what was read and changed. The crab cheers." width="300">

- **Read aloud.** Claude's replies are read to you. The words light up as they are read.
- **Live feedback.** A small crab above the message box shows what Claude is doing. One look answers "Do I need to do anything?"
- **Plans, loops and other chats.** Plans are read aloud. Loops show the next check. A row of small crabs shows your other open chats.
- **Calm by design.** One cue at a time. Nothing flashes. Nothing you have is removed or moved.

Made for people who find long text hard to read: dyslexia, ADHD, low vision,
or tired eyes. Based on
[claude-read-aloud](https://github.com/MichaelPGifford/claude-read-aloud) by
Michael Gifford (MIT).

## Install

You need Node.js 18 or newer, Python 3.9 or newer, Claude Code, and the
`cursor` or `code` command on your PATH.

Get the folder (step 1 below), then run one command in it:

- **Windows:** `.\install.ps1`
- **macOS / Linux:** `./install.sh`

It builds and installs the editor extension, adds the in-chat buttons, and
installs the 3 plugins. Then reload the editor window and type `/reload-plugins`.

- `--dry-run` shows each command and runs none.
- `--editor cursor` or `--editor code` picks the editor (default: Cursor, else VS Code).
- `--no-patch` skips the in-chat buttons.
- `--uninstall` removes it all again.

If Windows blocks the script, run
`powershell -ExecutionPolicy Bypass -File .\install.ps1` instead,
or `npm run setup` on any system.

### By hand

You need Python 3.9 or newer, and Claude Code.

1. Get the folder:
   ```
   git clone https://github.com/parikshit10000/Stargaze
   cd Stargaze
   ```
2. Add the marketplace:
   ```
   claude plugin marketplace add parikshit10000/Stargaze
   ```
3. Install the 3 plugins:
   ```
   claude plugin install read-aloud@claude-read-aloud
   claude plugin install live-feedback@claude-read-aloud
   claude plugin install read-aloud-controls@claude-read-aloud
   ```
4. Build the extension file. On Windows type `python`, elsewhere `python3`:
   ```
   python3 vscode-extension/tools/build_vsix.py
   ```
   It makes `vscode-extension/dist/claude-read-aloud-button.vsix`.
5. In VS Code or Cursor, open the **Extensions view → … → Install from VSIX**,
   and pick that file.
6. Reload the window.
7. It asks to add the in-chat buttons and the sky. Click **yes**.

Start a new Claude Code session to see the strip.

## What works where

| | Terminal | VS Code | Cursor | Notes |
| --- | --- | --- | --- | --- |
| Read aloud | yes | yes | yes | |
| Pause, back, forward | yes | yes | yes | Windows only |
| Words light up | no | yes | yes | needs the in-chat buttons |
| Status strip | yes | yes | yes | |
| Helper cards | yes | yes | yes | open by themselves only where they dock beside the chat; else the **Helpers** button or `/helpers` |
| Make room button | no | yes | yes | shows when the chat is 85% full; it runs `/compact` |
| Terminal buttons | yes | no | no | the panel has its own speaker buttons |
| Speaker in the plan tab, read from here, Aa options | no | yes | yes | needs the in-chat buttons |
| Sky | no | yes | yes | dark themes only |
| Needs you in the status bar | no | yes | yes | |
| Taskbar blink | no | yes | yes | Windows only |

Not tested: Remote SSH, WSL, Dev Containers, Codespaces.

## Turn off

1. **Read aloud:** `claude plugin disable read-aloud@claude-read-aloud`
2. **Strip and helper cards:** `claude plugin disable live-feedback@claude-read-aloud`
3. **Terminal buttons:** press **×** on the row. Type `/readaloud` to bring it back.
4. **Sky:** the **Background** switch in the Read Aloud panel.
5. **In-chat buttons and sky:** run **Claude Read Aloud: Remove in-chat button**, then reload.

Use `enable` in place of `disable` to turn a plugin back on.
More switches are in [the guide](docs/GUIDE.md#turn-a-part-off).

## Remove it all

1. Run **Claude Read Aloud: Remove in-chat button** from the Command Palette.
   This puts Claude Code's panel back right away.
2. Uninstall **Claude Read Aloud** in the Extensions view. If you skipped
   step 1, the panel is put back after the editor restarts.
3. Remove the plugins:
   ```
   claude plugin uninstall read-aloud@claude-read-aloud
   claude plugin uninstall live-feedback@claude-read-aloud
   claude plugin uninstall read-aloud-controls@claude-read-aloud
   claude plugin marketplace remove claude-read-aloud
   ```
4. If you like, delete the voice settings folder:
   `~/.config/claude-read-aloud` (on Windows, `%APPDATA%\claude-read-aloud`).

## Privacy

- Everything runs on your computer. The parts talk only on `127.0.0.1:48777`.
- Web pages in your browser cannot use that local server.
- The strip makes no model calls. Its mood is simple word matching on your computer.
- The system and Kokoro voices stay on your computer. A cloud voice (like OpenRouter) gets the text it reads, with your own key.

## More

- [The guide](docs/GUIDE.md): every feature, voices, settings, tests, troubleshooting.
- [Design notes](docs/DESIGN.md): how it is built, and the rules it keeps.
- [Why each thing is there](docs/WHY.md): the reason for every part and every move.
- [Changes](CHANGELOG.md): what is new.
- [Credits](NOTICE) and [license](LICENSE): MIT.
