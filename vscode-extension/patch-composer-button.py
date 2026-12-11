#!/usr/bin/env python3
"""OPTIONAL, EXPERIMENTAL: put a Read-aloud button inside Claude Code's chat
input, beside the mic — and capture right-click selections for "Read aloud".

This EDITS TWO FILES of the installed Claude Code VS Code extension. Originals
are backed up beside each file (*.cra-orig) and `--revert` restores them
exactly. Every Claude Code update replaces both files and removes the button;
the companion extension re-applies this automatically when its
`claudeReadAloud.composerButton` setting is on.

    patch-composer-button.py            apply
    patch-composer-button.py --status   check
    patch-composer-button.py --revert   restore originals

Why two edits (a webview is sandboxed):
  1. webview/index.js  — appended script inserts the button next to the mic and
     posts right-click selections to the companion extension's local server;
     a second appended script draws the "sky" (a calm layer behind the chat
     that follows Claude's state). Both live in inject/ (buttons.js, sky.js)
     and each is wrapped in its own try/catch: one failing cannot stop the
     other, and neither can stop the panel.
     Appended, never spliced: an upstream reshuffle can stop it matching, but
     it cannot corrupt 4.8MB of minified code.
  2. extension.js      — the Content-Security-Policy gains one directive,
     `connect-src http://127.0.0.1:48777`. Without it the button renders but
     every click is refused: the CSP is `default-src 'none'` with no
     connect-src at all. This is a real (if small) widening of that sandbox —
     one local port — and is the entire reason this ships opt-in.

The mic is found at runtime by aria-label ("Voice dictation"), messages by
data-testid="assistant-message" — never by CSS-module class names, which are
hashes that change every rebuild.
"""
import argparse
import os
import pathlib
import re
import shutil
import sys

PORT = 48777
SERVER = f"http://127.0.0.1:{PORT}"
MARKER = "/* claude-read-aloud composer v6 */"
# Any version of our own injection. The version in MARKER is what tells an
# upgrade that the button in the file is the OLD one and has to go: appending a
# second would leave two buttons, each with its own idea of what is playing.
MARKER_ANY = "/* claude-read-aloud composer"
FOREIGN = "/* claude-tts-button"        # a different local patch of the same files
BACKUP_SUFFIX = ".cra-orig"

CSP_FIND = "h=`worker-src ${e.cspSource}`"
CSP_REPLACE = "h=`worker-src ${e.cspSource}; connect-src " + SERVER + "`"

INJECT_DIR = pathlib.Path(__file__).resolve().parent / "inject"
# The scripts appended to the panel, in this order. Each lives in its own file
# (inject/) and is wrapped in its own function with its own try/catch, so a
# failure in one leaves the other, and the panel itself, untouched.
INJECT_FILES = ("buttons.js", "sky.js")


class InjectError(Exception):
    """An inject file is missing or would not parse: nothing gets written."""


def _wrap(name: str, code: str) -> str:
    # The newline before the closing brace matters: a file ending in a
    # // comment would otherwise swallow it.
    return ("(function () { try {\n" + code.rstrip() + "\n} catch (e) { try { "
            "console.warn('[claude-read-aloud] " + name + " stopped:', e); } catch (_) {} } })();\n")


def build_injection(inject_dir: pathlib.Path = INJECT_DIR) -> str:
    """MARKER + buttons.js + "\\n;" + sky.js, each wrapped on its own."""
    parts = []
    for name in INJECT_FILES:
        f = inject_dir / name
        if not f.is_file():
            raise InjectError(f"inject file missing: {f} - the companion extension "
                              "is incomplete; reinstall it. Nothing was changed.")
        code = f.read_text(encoding="utf-8").replace("__SERVER__", SERVER)
        parts.append(_wrap(name, code))
    injection = MARKER + "\n" + "\n;".join(parts)
    _syntax_check(injection)
    return injection


def _syntax_check(code: str) -> None:
    # A syntax error in appended code would break ALL of the panel's script,
    # not just ours. try/catch cannot catch that, so check before writing.
    # Uses node when it is on PATH; without node the check is skipped.
    node = os.environ.get("CRA_NODE") or shutil.which("node")
    if not node:
        return
    import subprocess
    import tempfile
    fd, tmp = tempfile.mkstemp(suffix=".js", prefix="cra-inject-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(code)
        try:
            r = subprocess.run([node, "--check", tmp], capture_output=True,
                               text=True, timeout=30)
        except (OSError, subprocess.SubprocessError):
            return
        if r.returncode != 0 and "SyntaxError" in (r.stderr or ""):
            first = [ln for ln in r.stderr.splitlines() if "SyntaxError" in ln][:1]
            raise InjectError("inject scripts do not parse ("
                              + (first[0].strip() if first else "SyntaxError")
                              + "). Nothing was changed.")
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


def find_extension() -> pathlib.Path:
    override = os.environ.get("CLAUDE_CODE_EXT_DIR")
    if override:
        p = pathlib.Path(override)
        if (p / "webview" / "index.js").exists():
            return p
        sys.exit(f"CLAUDE_CODE_EXT_DIR does not look like the extension: {p}")
    home = pathlib.Path.home()
    candidates: list[pathlib.Path] = []
    for base in (home / ".cursor" / "extensions",
                 home / ".vscode" / "extensions",
                 home / ".vscode-insiders" / "extensions",
                 home / ".vscode-server" / "extensions"):
        candidates += sorted(base.glob("anthropic.claude-code-*"))
    candidates = [c for c in candidates if (c / "webview" / "index.js").exists()]
    if not candidates:
        sys.exit("No Claude Code VS Code extension found. Is it installed?")
    return candidates[-1]          # highest version wins


def backup(p: pathlib.Path) -> None:
    b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
    if not b.exists():
        shutil.copy2(p, b)


def status(ext: pathlib.Path) -> int:
    wv = (ext / "webview/index.js").read_text(encoding="utf-8", errors="replace")
    ej = (ext / "extension.js").read_text(encoding="utf-8", errors="replace")
    print(f"extension : {ext}")
    injected = ("yes" if MARKER in wv
                else "an older version — re-apply" if MARKER_ANY in wv else "NO")
    print(f"  button injected : {injected}")
    print(f"  csp widened     : {'yes' if SERVER in ej else 'NO'}")
    if FOREIGN in wv or FOREIGN in ej:
        print("  WARNING: a different patch of these files is present "
              "(claude-tts-button). Revert it with its own tool before applying this one.")
        return 2
    return 0 if (MARKER in wv and SERVER in ej) else 1


def apply(ext: pathlib.Path) -> None:
    wv_path, ej_path = ext / "webview/index.js", ext / "extension.js"
    wv = wv_path.read_text(encoding="utf-8", errors="replace")
    ej = ej_path.read_text(encoding="utf-8", errors="replace")

    if FOREIGN in wv or FOREIGN in ej:
        sys.exit("A different patch of these files is present (claude-tts-button). "
                 "Revert it with its own tool first — two injections would fight.")

    # Build (and check) what goes in BEFORE touching anything: a missing or
    # broken inject file must leave both files exactly as they were.
    injection = ""
    if MARKER not in wv:
        try:
            injection = build_injection()
        except InjectError as e:
            sys.exit(f"  webview : {e}")

    if SERVER in ej:
        print("  csp     : already widened")
    elif CSP_FIND in ej:
        backup(ej_path)
        ej_path.write_text(ej.replace(CSP_FIND, CSP_REPLACE, 1), encoding="utf-8")
        print("  csp     : widened (connect-src added)")
    else:
        # Fall back to any worker-src template if the variable was renamed.
        m = re.search(r"`worker-src \$\{[A-Za-z_$][\w$]*\.cspSource\}`", ej)
        if not m:
            sys.exit("  csp     : anchor not found — Claude Code's CSP layout changed. "
                     "Not applying half a patch; please file an issue.")
        backup(ej_path)
        new = m.group(0)[:-1] + "; connect-src " + SERVER + "`"
        ej_path.write_text(ej.replace(m.group(0), new, 1), encoding="utf-8")
        print(f"  csp     : widened via fallback anchor")

    if MARKER in wv:
        print("  webview : already injected")
    else:
        b = wv_path.with_suffix(wv_path.suffix + BACKUP_SUFFIX)
        if MARKER_ANY in wv:
            # Start from the pristine file rather than cutting the old block
            # out of 5MB of minified code by hand.
            if not b.exists():
                sys.exit("  webview : an older button is injected but its backup is "
                         "gone — reinstall Claude Code, then run this again.")
            wv = b.read_text(encoding="utf-8", errors="replace")
            print("  webview : older button removed")
        backup(wv_path)
        wv_path.write_text(wv.rstrip() + "\n;" + injection, encoding="utf-8")
        print("  webview : buttons and sky injected")


def revert(ext: pathlib.Path) -> None:
    for rel in ("webview/index.js", "extension.js"):
        p = ext / rel
        b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
        if b.exists():
            shutil.copy2(b, p)
            print(f"  restored {rel}")
        else:
            print(f"  no backup for {rel} (nothing to revert)")


def main() -> None:
    # A console on a legacy code page (cp1252) cannot print "→"; never let a
    # message crash the patcher after the files were already written.
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--revert", action="store_true")
    ap.add_argument("--status", action="store_true")
    args = ap.parse_args()

    ext = find_extension()
    if args.status:
        sys.exit(status(ext))
    if args.revert:
        print(f"reverting {ext.name}")
        revert(ext)
        print("Done. Reload VS Code.")
    else:
        print(f"patching {ext.name}")
        apply(ext)
        print("\nDone. Reload VS Code: Ctrl+Shift+P → Developer: Reload Window")


if __name__ == "__main__":
    main()
