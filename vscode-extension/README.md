# Claude Read Aloud

Hear Claude Code's replies. See at a glance what Claude is doing.
For VS Code and Cursor.

## What it adds

- **Speaker buttons** in the Claude Code chat, beside the mic. Read a reply,
  your draft, or text you highlight. The words light up as they are read.
- **A star sky** behind the chat (dark themes). More stars as the chat fills.
- **Needs you** in the status bar when Claude waits for you. The taskbar
  button blinks once if the window is in the back (Windows).
- **A Read Aloud panel** in Claude Code's sidebar: voice, speed, auto-read,
  and the sky switches.
- **Hotkeys**: Ctrl+Alt+S read, Ctrl+Alt+X stop, Ctrl+Alt+P pause,
  Ctrl+Alt+, back 10 s, Ctrl+Alt+. forward 10 s.

## Install (from the fork)

1. Get the folder: `git clone https://github.com/parikshit10000/claude-read-aloud`
2. In that folder, build the extension: `python3 vscode-extension/tools/build_vsix.py`
   (`python` on Windows). It makes `vscode-extension/dist/claude-read-aloud-button.vsix`.
3. In VS Code or Cursor: **Extensions view → … → Install from VSIX**, and pick that file.
4. Reload the window. When it offers the in-chat buttons, click yes.
5. For the voice, add the Claude Code plugin:
   `claude plugin marketplace add parikshit10000/claude-read-aloud`, then
   `claude plugin install read-aloud@claude-read-aloud`.

You need Python 3.9 or newer.

## The panel patch

VS Code has no way to add a button inside another extension's panel. So,
only if you say yes, this extension changes two files of Claude Code on your
computer:

- `webview/index.js`: a script is added at the end (the buttons and the sky).
  Nothing in the panel is removed, moved or restyled.
- `extension.js`: one rule is added so the panel may talk to
  `127.0.0.1:48777`, this extension's local server.

The original files are kept beside them as `*.cra-orig`.

**Undo it:**

- Run **Claude Read Aloud: Remove in-chat button** from the Command Palette,
  then reload. This undoes it right away.
- Uninstall this extension. The patch is undone after the editor restarts.
- By hand: in the Claude Code extension folder, copy
  `webview/index.js.cra-orig` over `webview/index.js`, and
  `extension.js.cra-orig` over `extension.js`. Or reinstall Claude Code.

A Claude Code update removes the patch. This extension puts it back and asks
you to reload.

## Privacy

Nothing leaves your computer, unless you pick a cloud voice (then the text
being read goes to that voice service, with your own key). The local server
answers only the Claude Code panel and programs on this machine, never web
pages.

Credits: see NOTICE (Michael Gifford, MIT).
