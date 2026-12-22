#!/usr/bin/env python3
"""OPTIONAL, EXPERIMENTAL: put a Read-aloud button inside Claude Code's chat
input, beside the mic — and capture right-click selections for "Read aloud".

This EDITS TWO FILES of the installed Claude Code VS Code extension. Originals
are backed up beside each file (*.cra-orig) and `--revert` restores them
exactly. Every Claude Code update replaces both files and removes the button;
the companion extension re-applies this automatically when its
`claudeReadAloud.composerButton` setting is on. A third, independent insertion
gives the plan tab (the page inside extension.js) a speaker and word highlight.

    patch-composer-button.py            apply
    patch-composer-button.py --status   check (lists every copy found)
    patch-composer-button.py --revert   restore originals
    add --all to apply or revert every copy found, not just the chosen one

Bytes only: both files are read and written as bytes. The patch ADDS bytes
(the CSP directive, the appended script) and changes nothing else: no line
endings are rewritten and no character is re-encoded, so `--revert` and the
backups give back the exact original bytes.

Which copy (when CLAUDE_CODE_EXT_DIR is not set): every
anthropic.claude-code-<version> folder in the editors' extension folders,
skipping names listed in that folder's .obsolete (VS Code marks a replaced
copy there before deleting it). The folders are looked at in this order:
~/.cursor, ~/.vscode, ~/.vscode-insiders (editors), then ~/.cursor-server,
~/.vscode-server (remote servers). The first folder that has a copy wins, and
in it the highest version, compared as numbers (2.1.345 beats 2.1.99). A
server copy is used only when no editor has one. This is the same rule as
find-claude-code.js in the companion extension.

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

  3. extension.js, the plan tab's page (a template literal): the same one
     connect-src in its own policy, and buttons.js again in one nonce'd script.
     The result must pass `node --check` before anything is written. No plan
     page to be found (or no node to check with): this part alone is skipped.

The marker at the top of the injection carries a short hash of the two inject
files: `/* claude-read-aloud composer v7 <12 hex> */`. A file holding another
hash (or none) is an older patch: it is restored from its backup and patched
again, so new buttons or sky code reach the panel, and there is only ever one
injection in the file.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import sys
import time
from typing import NamedTuple

PORT = 48777
SERVER = f"http://127.0.0.1:{PORT}"
SERVER_B = SERVER.encode("ascii")
# Everything matched in Claude Code's files is bytes: the files are never
# decoded, so nothing in them can be changed by a round trip through text.
# The marker is MARKER_V7 + the inject files' hash + " */" (see marker()).
MARKER_V7 = b"/* claude-read-aloud composer v7"
# Any version of our own injection. The version and hash in the marker are what
# tell an upgrade that the button in the file is the OLD one and has to go:
# appending a second would leave two buttons, each with its own idea of what
# is playing.
MARKER_ANY = b"/* claude-read-aloud composer"
FOREIGN = b"/* claude-tts-button"       # a different local patch of the same files
BACKUP_SUFFIX = ".cra-orig"

CSP_FIND = b"h=`worker-src ${e.cspSource}`"
# The one thing added to extension.js, just before the template's closing `.
CSP_ADD = b"; connect-src " + SERVER_B
CSP_REPLACE = CSP_FIND[:-1] + CSP_ADD + b"`"
# Any worker-src template, if the variable was renamed.
CSP_FALLBACK = re.compile(rb"`worker-src \$\{[A-Za-z_$][\w$]*\.cspSource\}`")
# The chat panel's policy already widened. The plan page's policy holds the
# same words, so "is SERVER in the file" would not tell the two apart.
CHAT_ADDED = re.compile(rb"(\.cspSource\})" + re.escape(CSP_ADD) + rb"(?=`)")

# The plan tab: its page is a template literal inside extension.js.
PLAN_CSP = b"script-src 'nonce-{{NONCE}}'; img-src data:;"
PLAN_CSP_NEW = (b"script-src 'nonce-{{NONCE}}'; connect-src " + SERVER_B
                + b"; img-src data:;")
PLAN_END = re.compile(rb"</body>\r?\n</html>\r?\n?`")
PLAN_MARKER = b"/* claude-read-aloud plan"
PLAN_MARKER_VERSION = PLAN_MARKER + b" v7"
PLAN_BLOCK = re.compile(rb'<script nonce="\{\{NONCE\}\}">\n' + re.escape(PLAN_MARKER)
                        + rb" v\d+ [0-9a-f]{12} \*/\n.*?</script>\n", re.S)
# Text the host looks for when it rewrites the page, or that would end our
# script early: none of it may be inside what we add.
PLAN_FORBIDDEN = ("<script", "</script", "<!--", "<body>", "</body>", "</head>",
                  "{{NONCE}}", 'role="search">', ">Add Comment<")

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


def _inject_bytes(inject_dir: pathlib.Path) -> list[tuple[str, bytes]]:
    out = []
    for name in INJECT_FILES:
        f = inject_dir / name
        if not f.is_file():
            raise InjectError(f"inject file missing: {f} - the companion extension "
                              "is incomplete; reinstall it. Nothing was changed.")
        out.append((name, f.read_bytes()))
    return out


def inject_hash(inject_dir: pathlib.Path = INJECT_DIR) -> str:
    """sha256 of buttons.js then sky.js (raw bytes), first 12 hex characters.

    extension.js computes the same from its own inject/ folder to tell whether
    the panel already carries this version."""
    h = hashlib.sha256()
    for _, raw in _inject_bytes(inject_dir):
        h.update(raw)
    return h.hexdigest()[:12]


def marker(h: str) -> str:
    return MARKER_V7.decode("ascii") + f" {h} */"


def build_injection(inject_dir: pathlib.Path = INJECT_DIR) -> str:
    """marker + buttons.js + "\\n;" + sky.js, each wrapped on its own."""
    files = _inject_bytes(inject_dir)
    h = hashlib.sha256()
    parts = []
    for name, raw in files:
        h.update(raw)
        # Newlines as text mode reads them (\r\n -> \n), the way it always was;
        # the hash above is over the raw bytes.
        code = raw.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
        code = code.replace("__SERVER__", SERVER)
        parts.append(_wrap(name, code))
    injection = marker(h.hexdigest()[:12]) + "\n" + "\n;".join(parts)
    _syntax_check(injection)
    return injection


def _node() -> str | None:
    return os.environ.get("CRA_NODE") or shutil.which("node")


def _syntax_check(code: str | bytes, what: str = "inject scripts") -> None:
    # A syntax error in appended code would break ALL of the panel's script,
    # not just ours. try/catch cannot catch that, so check before writing.
    # Uses node when it is on PATH; without node the check is skipped.
    node = _node()
    if not node:
        return
    import subprocess
    import tempfile
    fd, tmp = tempfile.mkstemp(suffix=".js", prefix="cra-inject-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(code.encode("utf-8") if isinstance(code, str) else code)
        try:
            r = subprocess.run([node, "--check", tmp], capture_output=True,
                               text=True, errors="replace", timeout=60)
        except (OSError, subprocess.SubprocessError):
            return
        if r.returncode != 0 and "SyntaxError" in (r.stderr or ""):
            first = [ln for ln in r.stderr.splitlines() if "SyntaxError" in ln][:1]
            raise InjectError(what + " do not parse ("
                              + (first[0].strip() if first else "SyntaxError")
                              + "). Nothing was changed.")
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


def plan_marker(h: str) -> bytes:
    return PLAN_MARKER_VERSION + f" {h} */".encode("ascii")


def plan_script(inject_dir: pathlib.Path = INJECT_DIR) -> bytes:
    """The <script> added to the plan page: buttons.js, escaped so that the
    template literal it sits in gives back exactly that code."""
    raw = dict(_inject_bytes(inject_dir))["buttons.js"]
    code = raw.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    code = _wrap("buttons.js", code.replace("__SERVER__", SERVER))
    bad = [t for t in PLAN_FORBIDDEN if t.lower() in code.lower()]
    if bad:
        raise InjectError(f"buttons.js holds {bad[0]!r}, which the plan page cannot carry")
    code = code.replace("\\", "\\\\").replace("`", "\\`").replace("${", "\\${")
    return (b'<script nonce="{{NONCE}}">\n' + plan_marker(inject_hash(inject_dir))
            + b"\n" + code.encode("utf-8") + b"</script>\n")


def add_plan(ej: bytes) -> tuple:
    """(extension.js with the plan page patched, "") or (ej as it was, why not)."""
    if ej.count(PLAN_CSP) != 1:
        return ej, "the plan page's policy line was not found"
    at = ej.find(PLAN_CSP)
    end = PLAN_END.search(ej, at)
    if not end or re.search(rb"(?<!\\)`", ej[at:end.start()]):
        return ej, "the end of the plan page was not found"
    if not _node():
        return ej, "node was not found, so the result cannot be checked"
    script = plan_script()
    new = (ej[:at] + PLAN_CSP_NEW + ej[at + len(PLAN_CSP):end.start()]
           + script + ej[end.start():])
    _syntax_check(new, "extension.js with the plan page added would")
    return new, ""


def chat_widened(ej: bytes) -> bool:
    return CHAT_ADDED.search(ej) is not None


def strip_ours(ej: bytes) -> bytes:
    """extension.js without any of our insertions: what the original must be."""
    ej = PLAN_BLOCK.sub(b"", ej).replace(PLAN_CSP_NEW, PLAN_CSP)
    return CHAT_ADDED.sub(rb"\1", ej)


# (folder under home, the editor's name). Desktop editors come first: a
# remote server's copy is only used when no desktop editor has one.
DESKTOP_BASES = ((".cursor", "Cursor"), (".vscode", "VS Code"),
                 (".vscode-insiders", "VS Code Insiders"))
SERVER_BASES = ((".cursor-server", "Cursor Server"),
                (".vscode-server", "VS Code Server"))
_NAME = re.compile(r"^anthropic\.claude-code-(\d+(?:\.\d+)*)(?:-.*)?$")


class Copy(NamedTuple):
    path: pathlib.Path
    editor: str
    version: tuple
    desktop: bool
    rank: int            # the base's place in the lists above (lower = first)


def _version_text(v: tuple) -> str:
    return ".".join(str(n) for n in v) or "?"


def _obsolete(base: pathlib.Path) -> set:
    """Folder names VS Code has marked for deletion (extensions/.obsolete)."""
    try:
        data = json.loads((base / ".obsolete").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {k for k, v in data.items() if v} if isinstance(data, dict) else set()


def find_copies(home: pathlib.Path | None = None) -> list:
    """Every installed Claude Code copy, in no particular order."""
    home = home or pathlib.Path.home()
    out = []
    for rank, (rel, editor) in enumerate(DESKTOP_BASES + SERVER_BASES):
        base = home / rel / "extensions"
        try:
            entries = list(base.iterdir())
        except OSError:
            continue
        gone = _obsolete(base)
        for d in entries:
            m = _NAME.match(d.name)
            if not m or d.name in gone or not (d / "webview" / "index.js").is_file():
                continue
            version = tuple(int(n) for n in m.group(1).split("."))
            out.append(Copy(d, editor, version, rank < len(DESKTOP_BASES), rank))
    return out


def choose(copies: list) -> Copy:
    """The first folder in the order above that has a copy (so an editor
    before a server), and in it the highest version, as numbers."""
    return max(copies, key=lambda c: (-c.rank, c.version))


def _override() -> pathlib.Path | None:
    override = os.environ.get("CLAUDE_CODE_EXT_DIR")
    if not override:
        return None
    p = pathlib.Path(override)
    if (p / "webview" / "index.js").exists():
        return p
    sys.exit(f"CLAUDE_CODE_EXT_DIR does not look like the extension: {p}")


def find_extension() -> pathlib.Path:
    override = _override()
    if override:
        return override
    copies = find_copies()
    if not copies:
        sys.exit("No Claude Code VS Code extension found. Is it installed?")
    return choose(copies).path


def write_whole(p: pathlib.Path, data: bytes) -> None:
    """Put `data` in `p` in one step: a temp file beside it, then a rename.

    Every open window patches after an update, and a process can die half way:
    a reader must see the old file or the new one, never part of one."""
    tmp = p.with_name(f"{p.name}.{os.getpid()}.cra-tmp")
    try:
        tmp.write_bytes(data)
        try:
            shutil.copymode(p, tmp)
        except OSError:
            pass
        for _ in range(20):                    # Windows: the target may be open this instant
            try:
                os.replace(tmp, p)
                return
            except PermissionError:
                time.sleep(0.05)
        os.replace(tmp, p)
    finally:
        tmp.unlink(missing_ok=True)


def backup(p: pathlib.Path, original: bytes) -> None:
    b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
    if not b.exists():
        # The bytes apply() already read: reading again could catch another
        # window's patch and save that as the "original".
        write_whole(b, original)
        try:
            shutil.copystat(p, b)
        except OSError:
            pass


def _injected(wv: bytes) -> tuple:
    """(our current patch is in, the inject files could be read)."""
    try:
        return marker(inject_hash()).encode("ascii") in wv, True
    except InjectError:
        # Without the inject files there is no hash to compare: any v6 counts.
        return MARKER_V7 + b" " in wv, False


def _short_state(ext: pathlib.Path) -> str:
    try:
        wv = (ext / "webview" / "index.js").read_bytes()
        ej = (ext / "extension.js").read_bytes()
    except OSError:
        return "cannot read"
    if FOREIGN in wv or FOREIGN in ej:
        return "another patch (claude-tts-button)"
    current, _ = _injected(wv)
    if current and chat_widened(ej):
        return "patched"
    return "older patch" if MARKER_ANY in wv else "not patched"


def list_copies(copies: list, chosen: Copy) -> None:
    print("Claude Code copies found:")
    for c in sorted(copies, key=lambda c: (not c.desktop, c.rank, tuple(-n for n in c.version))):
        mark = "*" if c.path == chosen.path else " "
        print(f"  {mark} {c.editor:<24} {_version_text(c.version):<10} {_short_state(c.path):<12} {c.path}")
    print("  (* = the copy this tool changes; --all changes every copy)")


def status(ext: pathlib.Path) -> int:
    wv = (ext / "webview/index.js").read_bytes()
    ej = (ext / "extension.js").read_bytes()
    print(f"extension : {ext}")
    current, known = _injected(wv)
    injected = ("yes" if current and known
                else "yes (version not checked: inject files missing)" if current
                else "an older version — re-apply" if MARKER_ANY in wv else "NO")
    print(f"  button injected : {injected}")
    print(f"  csp widened     : {'yes' if chat_widened(ej) else 'NO'}")
    print(f"  plan tab        : {_plan_state(ej)}")
    if FOREIGN in wv or FOREIGN in ej:
        print("  WARNING: a different patch of these files is present "
              "(claude-tts-button). Revert it with its own tool before applying this one.")
        return 2
    return 0 if (current and chat_widened(ej)) else 1


def _plan_state(ej: bytes) -> str:
    if PLAN_MARKER in ej:
        try:
            current = plan_marker(inject_hash()) in ej
        except InjectError:
            current = True
        return "speaker added" if current else "an older version — re-apply"
    if ej.count(PLAN_CSP) != 1:
        return "NO (no plan page this tool knows; the chat buttons are not affected)"
    return "NO — re-apply"


def _must(cond: bool, what: str) -> None:
    # Not `assert`: python -O would skip it. Refuse before anything is written.
    if not cond:
        sys.exit(f"  refused : {what} - nothing was written. Please file an issue.")


def widen_csp(ej: bytes) -> tuple:
    """(new extension.js bytes, how) or (None, None) when no anchor is found.

    The ONLY change is CSP_ADD, inserted before the template's closing `."""
    i = ej.find(CSP_FIND)
    how = "connect-src added"
    if i >= 0:
        anchor = CSP_FIND
    else:
        m = CSP_FALLBACK.search(ej)
        if not m:
            return None, None
        i, anchor, how = m.start(), m.group(0), "via fallback anchor"
    at = i + len(anchor) - 1            # just before the closing backtick
    new = ej[:at] + CSP_ADD + ej[at:]
    _must(len(new) - len(ej) == len(CSP_ADD) and new.startswith(ej[:at])
          and new.endswith(ej[at:]) and new[at:at + len(CSP_ADD)] == CSP_ADD,
          "the extension.js change would be more than the one CSP insertion")
    return new, how


def apply(ext: pathlib.Path) -> None:
    wv_path, ej_path = ext / "webview/index.js", ext / "extension.js"
    wv = wv_path.read_bytes()
    ej = ej_path.read_bytes()

    if FOREIGN in wv or FOREIGN in ej:
        sys.exit("A different patch of these files is present (claude-tts-button). "
                 "Revert it with its own tool first — two injections would fight.")

    # Build (and check) what goes in BEFORE touching anything: a missing or
    # broken inject file must leave both files exactly as they were.
    try:
        injection = build_injection().encode("utf-8")
    except InjectError as e:
        sys.exit(f"  webview : {e}")
    mark = injection.split(b"\n", 1)[0]

    # Decide the webview's new bytes first too: every way this can refuse
    # must refuse before the CSP is touched (never half a patch).
    b = wv_path.with_suffix(wv_path.suffix + BACKUP_SUFFIX)
    new_wv = None
    older = False
    if mark not in wv:
        base = wv
        if MARKER_ANY in wv:
            # An older version, or the same version with other inject files.
            # Start from the pristine file rather than cutting the old block
            # out of 5MB of minified code by hand.
            if not b.exists():
                sys.exit("  webview : an older button is injected but its backup is "
                         "gone — reinstall Claude Code, then run this again.")
            base = b.read_bytes()
            if MARKER_ANY in base:
                sys.exit("  webview : the backup itself holds an injection — reinstall "
                         "Claude Code, then run this again. Nothing was changed.")
            older = True
        # Add only: the stock bytes stay exactly as they are, then one "\n"
        # if the file did not end with one, then ";" and the injection.
        head = base if base.endswith(b"\n") else base + b"\n"
        new_wv = head + b";" + injection
        _must(new_wv.startswith(base) and new_wv.startswith(base.rstrip())
              and len(new_wv) == len(head) + 1 + len(injection),
              "the webview change would not be an append")

    # extension.js is worked out from the original every time, so there is only
    # ever one of each insertion. Original = this file when it has none of ours,
    # else the backup, and only if backup plus our insertions is all that differs.
    lf = lambda data: data.replace(b"\r\n", b"\n")
    base_ej = ej
    if chat_widened(ej) or PLAN_MARKER in ej:
        ej_b = ej_path.with_suffix(ej_path.suffix + BACKUP_SUFFIX)
        base_ej = ej_b.read_bytes() if ej_b.exists() else None
        if base_ej is not None and (
                chat_widened(base_ej) or PLAN_MARKER in base_ej or MARKER_ANY in base_ej
                or FOREIGN in base_ej or lf(strip_ours(ej)) != lf(base_ej)):
            base_ej = None

    new_ej, how, plan = ej, None, ""
    if base_ej is None:
        if not chat_widened(ej):
            sys.exit("  csp     : no clean backup to rebuild from — reinstall Claude "
                     "Code, then run this again. Nothing was changed.")
        if PLAN_MARKER not in ej:
            plan = "no clean backup of extension.js, so it was left as it is"
    else:
        new_ej, how = widen_csp(base_ej)
        if new_ej is None:
            sys.exit("  csp     : anchor not found — Claude Code's CSP layout changed. "
                     "Not applying half a patch; please file an issue.")
        try:
            new_ej, plan = add_plan(new_ej)
        except InjectError as e:
            sys.exit(f"  plan tab: {e}")
        if chat_widened(ej) and lf(new_ej) != lf(ej):
            how = None                          # the chat line was there already
        elif chat_widened(ej) and new_ej != ej:
            how = "rebuilt from the original: only the CSP insertion"

    if new_ej != ej:
        backup(ej_path, ej)
        write_whole(ej_path, new_ej)
    print(f"  csp     : widened ({how})" if how and new_ej != ej
          else "  csp     : already widened")
    print(f"  plan tab: skipped, {plan}" if plan
          else "  plan tab: speaker added" if PLAN_MARKER in new_ej and new_ej != ej
          else "  plan tab: already added")

    if new_wv is None:
        print("  webview : already injected")
    else:
        if older:
            print("  webview : older button removed")
        backup(wv_path, wv)
        write_whole(wv_path, new_wv)
        print("  webview : buttons and sky injected")


def revert(ext: pathlib.Path) -> None:
    for rel in ("webview/index.js", "extension.js"):
        p = ext / rel
        b = p.with_suffix(p.suffix + BACKUP_SUFFIX)
        if b.exists():
            write_whole(p, b.read_bytes())      # the exact original bytes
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
    ap.add_argument("--all", action="store_true",
                    help="apply or revert every Claude Code copy found, not just the chosen one")
    args = ap.parse_args()

    override = _override()
    if override:
        targets = [override]
    else:
        copies = find_copies()
        if not copies:
            sys.exit("No Claude Code VS Code extension found. Is it installed?")
        chosen = choose(copies)
        targets = [c.path for c in copies] if args.all else [chosen.path]
        if args.status:
            list_copies(copies, chosen)

    if args.status:
        sys.exit(max(status(t) for t in targets))

    failed = 0
    for ext in targets:
        try:
            if args.revert:
                print(f"reverting {ext.name}" + (f" ({ext.parent.parent.name})" if args.all else ""))
                revert(ext)
            else:
                print(f"patching {ext.name}" + (f" ({ext.parent.parent.name})" if args.all else ""))
                apply(ext)
        except SystemExit as e:
            if len(targets) == 1:
                raise
            # --all: one copy refusing must not stop the others.
            if e.code not in (None, 0):
                print(e.code if isinstance(e.code, str) else f"  failed (exit {e.code})")
                failed += 1
    if failed:
        sys.exit(f"{failed} of {len(targets)} copies were not changed (see above).")
    if args.revert:
        print("Done. Reload VS Code.")
    else:
        print("\nDone. Reload VS Code: Ctrl+Shift+P → Developer: Reload Window")


if __name__ == "__main__":
    main()
