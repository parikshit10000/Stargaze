#!/usr/bin/env python3
"""Read Claude's replies aloud. Python 3.9+, standard library only.

  speak.py                      speak the last reply (newest transcript)
  speak.py --project PATH       …scoped to one workspace's sessions
  speak.py --transcript FILE    …from one specific session transcript
  speak.py --text "…"           speak the given text
  speak.py --stdin              speak the text arriving on stdin
  speak.py --stop               stop playback and forget what is waiting
  speak.py --detach             re-launch detached, return immediately
  speak.py --hook               Stop-hook mode: exit fast unless auto_read is on
  speak.py --hook-plan          PreToolUse(ExitPlanMode): speak a plan's main points
  speak.py --status             show current configuration
  speak.py --auto on|off        toggle read-every-reply
  speak.py --print              show what would be spoken, speak nothing

Design notes, learned the hard way before this was a plugin:

* CHUNKED, RAMPED PLAYBACK. Cloud TTS has per-request input limits, and
  synthesis time scales with input length — nothing plays until the first
  chunk exists, so the first chunk's size IS the time-to-first-sound
  (measured: 3.3s at 260 chars vs 10.7s at 1800, same voice). Chunks ramp
  ~260 → ~1000 → 1800 at sentence boundaries; chunk i+1 synthesises while
  chunk i plays, so later chunks cost no waiting and there are no gaps.
* THE ORCHESTRATOR IS THE PROCESS YOU STOP. This process stays alive for the
  whole playback, records its pid, and SIGTERM takes down the current player
  with it. Starting a new reading stops the old one first.
* SPEECHIFY'S WAV NEEDS ITS HEADER FIXED. It arrives with the RIFF/data sizes
  set to 0xFFFFFFFF (a streaming placeholder); some players then play the
  header bytes as audio — it sounds like a burst of static.
* AUTO-READS WAIT THEIR TURN. Two chats can finish while one is being read.
  The hook captures each reply's text at once into a queue file, and one
  "drain" worker plays them in order, each in a child process: a click may
  kill the reading without killing the queue. A click cuts in; only a
  deliberate --stop empties the queue.
* HOOK MODE MUST BE HARMLESS. It reads the exact transcript path from stdin
  (never guesses), spawns itself detached, and exits 0 no matter what —
  a TTS failure must never break Claude's own flow.
"""
from __future__ import annotations

import argparse
import contextlib
import datetime
import hashlib
import json
import math
import os
import pathlib
import re
import shlex
import signal
import struct
import subprocess
import sys
import tempfile
import time
import threading
import unicodedata
import urllib.request
import wave

# --------------------------------------------------------------------------- paths

HOME = pathlib.Path.home()
PROJECTS = HOME / ".claude" / "projects"
PIDFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.pid"
# What the current reading is doing, for buttons that show it: "loading" from
# the moment a run starts (fetching a voice is silent, and looks like nothing
# happened), "playing" once the first sound is on its way to the speakers.
STATEFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.state"
# Scratch audio is named per process. Two readings overlap for a moment by
# design — the one being stopped is still winding down while its replacement
# synthesises — and one shared pair of filenames means the dying player reads
# a file the new one is rewriting. That is heard as garble, not as a handover.
PARTS = [pathlib.Path(tempfile.gettempdir()) / f"claude-read-aloud-{os.getpid()}-{i}.wav"
         for i in (0, 1)]
PART_GLOB = "claude-read-aloud-*-*.*"      # audio and word timings, any reading
# How buttons talk to a reading that is already running: one word in a file
# (pause, resume, toggle, back, forward). Signals cannot do this on Windows.
CMDFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.cmd"
# Auto-reads waiting their turn: a JSON list of
# {"text", "session_id", "label", "ts"}, oldest first. Names here must not match
# PART_GLOB, or the scratch-audio sweep would delete them.
QUEUEFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud-queue.json"
QUEUELOCK = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.queue.lock"
DRAINFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.drain.pid"
LASTCHATFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.lastchat"
# Which plan each chat was last read, so an unchanged one is not read again.
PLANSEENFILE = pathlib.Path(tempfile.gettempdir()) / "claude-read-aloud.plans.json"
PLAN_BUDGET = 550           # characters of main points: about half a minute aloud
CHATS_MAX = 300             # chats whose own on/off is remembered
TURN_TAIL = 4 * 1024 * 1024  # bytes read back to find the prompt a turn answers
STDIN_MAX = 40000           # a button press asked for all of it: a whole plan fits
QUEUE_MAX = 5
QUEUE_MAX_AGE = 15 * 60
DRAIN_POLL = 0.5
DRAIN_SETTLE = 1.5          # free this long before the next item: a click stops, then starts
EXIT_BUSY = 4               # a queued child found another reading in the way

IS_MAC = sys.platform == "darwin"
IS_WIN = os.name == "nt"


def config_path() -> pathlib.Path:
    if IS_WIN:
        base = pathlib.Path(os.environ.get("APPDATA", HOME))
    else:
        base = pathlib.Path(os.environ.get("XDG_CONFIG_HOME", HOME / ".config"))
    return base / "claude-read-aloud" / "config.json"


def data_dir() -> pathlib.Path:
    if IS_WIN:
        base = pathlib.Path(os.environ.get("LOCALAPPDATA", HOME))
    else:
        base = pathlib.Path(os.environ.get("XDG_DATA_HOME", HOME / ".local" / "share"))
    return base / "claude-read-aloud"


DEFAULTS = {
    "provider": "system",   # system | speechify | elevenlabs | openai | command
    "voice": "",            # provider-specific voice name/id; "" = default
    "speed": 1.0,
    "auto_read": False,     # Stop hook: False = never, "short" = first lines, True = whole reply
    "auto_sentences": 3,    # how many sentences "short" auto-read speaks
    "pause_on_dictation": True,   # pause when a microphone comes on (Windows)
    "audio_latency": 0.15,  # seconds from player to ear; follow-along waits this long
    "max_chars": 12000,     # hard cap; ~14 minutes of speech
    "chunk_chars": 1800,    # per-request size, under every provider's limit
    "first_chars": 120,     # first part is tiny: its size is the wait (120: 2.8 s, 260: 5.4 s)
    "model": "",            # openai: default tts-1; openrouter: default fish-audio/s3-pro:free
    "pcm_rate": 44100,      # openrouter: sample rate of the raw PCM it returns
    "command": "",          # custom engine: template with {text} and/or {out}
    "api_keys": {},         # optional; env vars take precedence
}


def load_config() -> dict:
    cfg = dict(DEFAULTS)
    for _ in range(5):                           # another chat may be saving it
        try:
            cfg.update(json.loads(config_path().read_text(encoding="utf-8")))
            break
        except FileNotFoundError:
            break
        except (OSError, ValueError):
            time.sleep(0.02)
    return cfg


def reads_chat(cfg: dict, chat: str | None):
    """How this chat's replies are read by themselves: False, True or "short".
    A chat switched on or off by itself keeps that; the others go by auto_read."""
    own = (cfg.get("chats") or {}).get(chat or "")
    if own is None:
        return cfg.get("auto_read") or False
    if not own:
        return False
    return cfg.get("auto_read") or ("short" if cfg.get("auto_was") == "short" else True)


def set_chat(cfg: dict, chat: str, on: bool) -> None:
    chats = dict(cfg.get("chats") or {})
    chats.pop(chat, None)
    if on != bool(cfg.get("auto_read")):
        chats[chat] = on
    cfg["chats"] = dict(list(chats.items())[-CHATS_MAX:])


def save_config(cfg: dict) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f"{p.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    for _ in range(20):                          # a reader may have it open this instant
        try:
            os.replace(tmp, p)
            return
        except OSError:
            time.sleep(0.01)
    os.replace(tmp, p)


def api_key(cfg: dict, provider: str) -> str:
    key = os.environ.get(f"{provider.upper()}_API_KEY") \
        or cfg.get("api_keys", {}).get(provider, "")
    if not key:
        sys.exit(f"{provider} needs an API key: set {provider.upper()}_API_KEY "
                 f"or api_keys.{provider} in {config_path()}")
    return key

# ----------------------------------------------------------------- transcript → text


def newest_transcript(project: str | None = None) -> pathlib.Path | None:
    """Newest session transcript, scoped to one project when a path is given.

    Claude Code encodes a project path into its directory name by replacing
    every non-alphanumeric character with '-'. Unscoped "newest across all
    projects" reads whichever session wrote last — the wrong one whenever two
    sessions are running, which is why scoping exists.
    """
    files: list[pathlib.Path] = []
    if project:
        enc = "-" + re.sub(r"[^A-Za-z0-9]", "-", project.strip("/\\"))
        files = list((PROJECTS / enc).glob("*.jsonl"))
    if not files:
        files = list(PROJECTS.glob("*/*.jsonl"))
    return max(files, key=lambda p: p.stat().st_mtime) if files else None


def last_reply(path: pathlib.Path) -> str:
    """The final assistant text block in a session transcript."""
    text = ""
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return ""
    for line in lines:
        if not line.strip():
            continue
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        if e.get("type") != "assistant":
            continue
        blocks = e.get("message", {}).get("content", [])
        if not isinstance(blocks, list):
            continue
        joined = "".join(b.get("text", "") for b in blocks
                         if isinstance(b, dict) and b.get("type") == "text")
        if joined.strip():
            text = joined
    return text


# A file or folder named in a reply: worth seeing, never worth hearing.
# "scripts/speak.py:1211", "C:\Users\x\a.json", "~/.claude/x", "register.tsx",
# "docs/WHY.md". A dotted word needs a known file ending, so "e.g." and
# "2.1.354" stay; a path needs a slash between two names.
_EXT = (r"(?:py|pyw|js|mjs|cjs|jsx|ts|tsx|json|jsonl|md|mdx|txt|log|ya?ml|toml|ini|cfg|"
        r"html?|css|scss|sh|ps1|bat|cmd|exe|dll|vsix|png|jpe?g|gif|svg|webp|pdf|csv|"
        r"lock|env|sql|go|rs|java|kt|rb|php|c|h|cpp|hpp|cs|swift|wav|mp3|zip|d\.ts|"
        r"docx?|xlsx?|pptx?|mp4|mov|webm|mkv|m4a|ogg|ico|avif|ttf|woff2?|ipynb|xml|"
        r"gz|tar|7z|vue|svelte|bak|tmp)")
_PATHLIKE = re.compile(
    r"(?<![\w@])(?:"
    # C:\… or C:/…, through folder names with spaces ("My Documents\")
    r"[A-Za-z]:[\\/](?:[^\s\\/,;()]+(?: [^\s\\/,;()]+){0,3}[\\/])*[^\s,;)\]]*"
    r"|~[\\/][\w.@+-]{1,120}(?:[\\/][\w.@+-]{1,120})*[\\/]?"            # ~/x, ~/x/y
    r"|[\\/][\w.@+-]{1,120}(?:[\\/][\w.@+-]{1,120})+[\\/]?"             # /c/x (not /speak)
    r"|[\w.@+-]{1,120}(?:[\\/][\w.@+-]{1,120}){2,}[\\/]?"               # a/b/c (not and/or)
    r"|[\w.@+-]{1,120}[\\/][\w.@+-]{0,120}\." + _EXT + r"\b"            # docs/WHY.md
    r"|[\w.@+-]{1,120}[\\/](?![\w.@+-])"                         # vscode-extension/
    r"|[\w@+-][\w.@+-]{0,120}\." + _EXT + r"\b"                  # name.ext
    r")(?::\d+(?:[-:]\d+)?)?(?:#L\d+(?:-L?\d+)?)?")         # :line, :line-line, #L12


# Folders that make "src/components/Button" a path; "yes/no/maybe" is not one.
_ROOTS = {"src", "docs", "test", "tests", "scripts", "lib", "app", "apps", "dist", "build",
          "public", "node_modules", "packages", "hooks", "mods", "tools", "assets", "components"}


def _is_file(s: str) -> bool:
    """Does text shaped like a path really name one? Dates (22/12/2026), prices
    ($5/month/user), word lists and product names (Node.js) do not."""
    if re.fullmatch(r"(?:[A-Z]\w*|p5)\.js", s):
        return False
    if re.match(r"[A-Za-z]:[\\/]|~?[\\/]", s) or re.search(r"\." + _EXT + r"\b", s):
        return True
    if re.fullmatch(r"[\w.@+-]+[\\/]", s):
        return True
    parts = [x for x in re.split(r"[\\/]", s) if x]
    return parts[0].lower() in _ROOTS or any(
        re.search(r"[A-Za-z]", x) and re.search(r"[._-]", x.rstrip("."))
        for x in parts)


def _is_pathlike(s: str) -> bool:
    s = s.strip()
    if re.match(r"[A-Za-z]:[\\/]|~[\\/]", s) and not re.search(r"\s-", s):
        return True                              # a whole span, spaces and all
    return bool(_PATHLIKE.fullmatch(s)) and _is_file(s)


def drop_paths(s: str) -> str:
    """Take file names and paths out of prose, then tidy the hole they leave."""
    s = _PATHLIKE.sub(lambda m: "\x00" if _is_file(m.group(0)) else m.group(0), s)
    # "The notes are in X." would end on nothing: say "in a file" there.
    s = re.sub(r"\b(is|are|was|were|lives?|sits?)\s+(in|at|inside|under)\s+\x00",
               r"\1 \2 a file", s, flags=re.I)
    # "evidence from X shows" / "is in X." / "the X folder": the little word
    # pointing at the path goes with it.
    s = re.sub(r"\b(?:in|at|from|to|see|under|inside|into|on|of|by|via|with)\s+\x00",
               "\x00", s, flags=re.I)
    s = re.sub(r"\(\s*(?:\x00[\s,;]*)+\)", " ", s)       # "(X, Y)"
    s = re.sub(r"\x00(?:\s*(?:,|and|or)\s*\x00)+", "\x00", s)   # "X, Y and Z"
    s = s.replace("\x00", " ")
    s = re.sub(r"\[\s*\]", " ", s)
    s = re.sub(r"(?:\s*,\s*){2,}", ", ", s)              # "a, , b"
    for _ in range(3):                                    # "files: , ." -> "files."
        s = re.sub(r"[ \t]+([.,;:!?)])(?=\s|$)", r"\1", s)
        s = re.sub(r"[,;:][ \t]*([.,;:!?])", r"\1", s)
        s = re.sub(r"\([ \t]*\)", "", s)
    # "`speak.py`: reads text" -> "reads text"
    return re.sub(r"^([ \t]*(?:\d+\.)?)[ \t]*[:\u2013\u2014-][ \t]+", r"\1 ", s, flags=re.M)


TABLE_ROWS = 8              # a longer table is for the eyes
_ITEM = r"[ \t]*(?:#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t])"
_HEX = (r"(?<![\w./\\-])(?:wf_)?(?=[0-9a-f-]*\d)(?=[0-9a-f-]*[a-f])"       # not inside a file name
        r"[0-9a-f]{7,40}(?:-[0-9a-f]{3,12})*(?![\w/\\-]|\.\w)")


def table_words(m: re.Match) -> str:
    """A small table, row by row: "Name: this, that." A big one is only named."""
    def cells(row: str) -> list[str]:
        said = [c.strip() for c in row.strip().strip("|").split("|")]
        return ["yes" if re.fullmatch(r"[✓✔✅]\ufe0f?", c) else "no" if re.fullmatch(r"[✗✘❌]\ufe0f?", c)
                else c for c in said]

    rows = [cells(r) for r in m.group(0).strip().splitlines()
            if not re.fullmatch(r"[\s|:-]+", r)]
    if len(rows) > TABLE_ROWS + 1:
        return f"\n\nA table with {len(rows) - 1} rows is on screen.\n\n"
    out = []
    for row in rows:
        row = [c.rstrip(" .;") for c in row if c]
        if row:
            out.append(row[0] + (": " + ", ".join(row[1:]) if row[1:] else "") + ".")
    return "\n\n" + "\n".join(out) + "\n\n"


def end_lines(s: str) -> str:
    """A heading or list item with no full stop would run into the next line."""
    lines = s.splitlines()
    for i, line in enumerate(lines):
        after = lines[i + 1] if i + 1 < len(lines) else ""
        bare = line.rstrip().rstrip("*_`\"')]")
        if (bare and (bare[-1].isalnum() or bare[-1] in "%\u201d\u2019")
                and (not after.strip() or re.match(r"[ \t]*#{1,6}[ \t]", line) or re.match(_ITEM, after))):
            lines[i] = line.rstrip() + "."
    return "\n".join(lines)


def spoken_form(md: str, max_chars: int) -> str:
    """Markdown reads terribly aloud — strip everything that is not prose."""
    s = re.sub(r"```.*?```", " (code omitted) ", md, flags=re.S)
    s = re.sub(r"(?:^[ \t]*\|.*\|[ \t]*(?:\n|\Z)){2,}", table_words, s, flags=re.M)
    s = end_lines(s) if "\n" in s.strip() else s
    # Inline code: a file or path goes; anything else is read as words.
    s = re.sub(r"`([^`]*)`", lambda m: "\x00" if _is_pathlike(m.group(1)) else m.group(1), s)
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", s)
    # A link: keep its words, drop the URL; a link whose words ARE a path goes.
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)",
               lambda m: "\x00" if _is_pathlike(m.group(1)) else m.group(1), s)
    s = re.sub(r"https?://[^\s)]+", " link ", s)
    s = re.sub(r"^\s*\|.*\|\s*$", " ", s, flags=re.M)   # tables
    s = re.sub(r"^[ \t]*(?:>[ \t]+)+", "", s, flags=re.M)  # a quoted line's mark is no "more than"
    s = re.sub(r"^[ \t]*[-*+]\s+", "", s, flags=re.M)   # bullets
    s = re.sub(r"^#{1,6}\s*", "", s, flags=re.M)        # headings
    s = re.sub(r"^\[[ xX]\]\s+", "", s, flags=re.M)      # a list's tick boxes
    s = re.sub(r"\bC#(?!\w)", "C sharp", s)
    s = re.sub(r"(?<=[\w)])[ ]?(>=|<=)[ ]?(?=[\w-])",
               lambda m: " at least " if m.group(1) == ">=" else " at most ", s)
    s = re.sub(r"(?<![\w<>=-])([<>])[ ]?(?=\d)",
               lambda m: "more than " if m.group(1) == ">" else "less than ", s)
    s = re.sub(r"(?<=\w) > (?=[A-Za-z])", ", ", s)        # "Settings > Apps"
    s = re.sub(r"[*#<>]+", "", s)                        # marks, before the holes are tidied
    s = re.sub(r"[ \t]*(?:→|⇒|➜|=>)[ \t]*", ", ", s)     # "Settings → Display"
    s = re.sub(r"(?<=\d)[ \t]?×[ \t]?(?=\d)", " by ", s)
    s = re.sub(r"(?<![\w/])[~≈][ \t]?(?=\d)", "about ", s)
    s = "".join(c for c in s if c in "°©®™" or unicodedata.category(c) not in ("So", "Cs")
                and c not in "\ufe0f\u200d")               # emoji and ticks
    s = re.sub(_HEX, "\x00", s)                          # commit and run ids
    s = drop_paths(s)
    s = re.sub(r"(?<=[^\W_])_(?=[^\W_])", " ", s)    # auto_read -> auto read
    s = re.sub(r"[*_>#`]+", "", s)
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"(?:(?<=\s)|^)[.,;:](?= |$)", "", s)      # left alone by what went
    s = re.sub(r" {2,}", " ", s).strip()
    if len(s) > max_chars:
        cut = s[:max_chars]
        end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        s = (cut[:end + 1] if end > max_chars // 2 else cut) \
            + " … I'll stop there — the rest is on screen."
    return s

def first_lines(s: str, sentences: int) -> str:
    """The opening of a reply: enough to know what it says, short enough to
    hear every time. The rest stays on screen, one click away."""
    parts = re.split(r"(?<=[.!?]) +", s)
    out = ""
    for part in parts[:max(1, sentences)]:
        if out and len(out) + len(part) > 450:
            break
        out = f"{out} {part}".strip()
    return out


def plan_points(md: str) -> str:
    """A plan's main points: title, the opening of its Context, then the step
    headings (else section headings), as many as fit in PLAN_BUDGET."""
    body = re.sub(r"^[ \t]*```.*?(?:^[ \t]*```[ \t]*$|\Z)", "", md, flags=re.S | re.M)
    heads = [(len(m[1]), m[2].strip(), m.start(), m.end())
             for m in re.finditer(r"^(#{1,6})[ \t]+(.+?)[ \t]*$", body, flags=re.M)]

    def said(text: str) -> str:
        s = spoken_form(text, PLAN_BUDGET).rstrip(" .:;")
        return s if not s or s[-1] in "!?" else s + "."

    def under(i: int) -> str:
        end = heads[i + 1][2] if i + 1 < len(heads) else len(body)
        return body[heads[i][3]:end]

    title = next((i for i, h in enumerate(heads) if h[0] == 1), None)
    context = next((i for i, h in enumerate(heads)
                    if h[1].rstrip(":").lower() == "context"), title)
    points = []
    if title is not None:
        points.append(said(heads[title][1]))
    if context is not None:
        opening = first_lines(spoken_form(under(context), len(body) + 1), 2)
        points.append(said(opening))
    rest = [h for i, h in enumerate(heads) if i not in (title, context)]
    named = [h for h in rest if re.match(r"(?:step|phase)\s*\d", h[1], flags=re.I)]
    if len(named) < 2:
        named = [h for h in rest if h[0] == 2]
    if len(named) < 2:
        named = [h for h in rest if h[0] in (2, 3)]
    out = " ".join(x for x in points if x)
    for n, h in enumerate(named):
        line = said(h[1])
        if n and len(out) + len(line) > PLAN_BUDGET:
            left = len(named) - n
            out += f" And {left} more part{'s' if left > 1 else ''}."
            break
        out = f"{out} {line}".strip()
    return out or first_lines(spoken_form(body, len(body) + 1), 3)

# ------------------------------------------------------------------------ chunking


def chunk_text(s: str, first: int, full: int) -> list[str]:
    """Split at sentence ends. The first part is short: you wait while it is made.
    Each next one is at most twice as long as the one before, so it is ready
    before that has been said (a voice service makes sound about 2.6 times as
    fast as it plays, and needs half a second to begin)."""
    parts: list[str] = []
    cur, limit = "", min(first, full)

    def close(part: str) -> None:
        nonlocal cur, limit
        parts.append(part)
        cur, limit = "", min(max(first, 2 * len(part)), full)

    for sent in re.split(r"(?<=[.!?;:]) +", s):
        while len(sent) > limit:                # a sentence longer than the part may be
            room = limit - len(cur) - 1 if cur else limit
            if cur and room < 40:                       # no room left in this one
                close(cur)
                continue
            cut = sent.rfind(" ", 0, room + 1)  # between words, never inside one
            head, sent = (sent[:cut], sent[cut + 1:]) if cut > 0 else (sent[:room], sent[room:])
            close(f"{cur} {head}".strip())
        if cur and len(cur) + len(sent) + 1 > limit:
            close(cur)
        cur = f"{cur} {sent}".strip()
    if cur:
        parts.append(cur)
    return parts

# ------------------------------------------------------------------- audio plumbing


def fix_riff_sizes(b: bytes) -> bytes:
    """Repair streaming WAV headers whose size fields are 0xFFFFFFFF.

    Speechify (and some streaming encoders) emit RIFF/data chunk sizes as the
    placeholder 0xFFFFFFFF; players that trust the header then misread the
    file — heard as a burst of static. Sizes are recomputed from actual length.
    """
    if len(b) < 44 or b[:4] != b"RIFF" or b[8:12] != b"WAVE":
        return b
    out = bytearray(b)
    struct.pack_into("<I", out, 4, len(out) - 8)
    off = 12
    while off + 8 <= len(out):
        cid = bytes(out[off:off + 4])
        size = struct.unpack_from("<I", out, off + 4)[0]
        actual_rest = len(out) - off - 8
        if cid == b"data":
            if size == 0xFFFFFFFF or size > actual_rest:
                struct.pack_into("<I", out, off + 4, actual_rest)
            break
        if size == 0xFFFFFFFF or size > actual_rest:
            break
        off += 8 + size + (size & 1)
    return bytes(out)


def wrap_pcm(pcm: bytes, out: pathlib.Path, rate: int = 22050) -> None:
    """Wrap raw 16-bit mono PCM in a WAV container (ElevenLabs pcm_* output)."""
    with wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)


def _which(*names: str) -> str | None:
    from shutil import which
    for n in names:
        if which(n):
            return n
    return None


# Windows gives every console app it spawns a console window of its own, so
# each detached run, each powershell player and the kokoro runner would flash a
# black box on screen. CREATE_NO_WINDOW suppresses it — and is *ignored* when
# combined with DETACHED_PROCESS, so it must replace that flag, not join it.
CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200


def quiet_win() -> dict:
    """Popen kwargs that keep Windows from flashing a console window."""
    return {"creationflags": CREATE_NO_WINDOW} if IS_WIN else {}


def player_cmd(wav: pathlib.Path) -> list[str]:
    if IS_MAC:
        return ["afplay", str(wav)]
    if IS_WIN:
        path = str(wav).replace("'", "''")
        return ["powershell", "-NoProfile", "-Command",
                f"(New-Object Media.SoundPlayer '{path}').PlaySync()"]
    p = _which("aplay", "paplay", "ffplay")
    if not p:
        sys.exit("no audio player found (need aplay, paplay, or ffplay)")
    if p == "ffplay":
        return ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", str(wav)]
    return [p, "-q", str(wav)] if p == "aplay" else [p, str(wav)]

class _WinAudio:
    """The little of Windows Core Audio this plugin needs, standard library only.

    Windows keeps a volume per program and exposes who is using each
    microphone. Both are COM interfaces; with no third-party package allowed,
    the calls go through raw vtables. Use from ONE thread: the constructor
    initialises COM for the thread it runs on.
    """

    def __init__(self) -> None:
        import ctypes
        self.c = ctypes
        self.ole32 = ctypes.OleDLL("ole32")

        class GUID(ctypes.Structure):
            _fields_ = [("a", ctypes.c_ulong), ("b", ctypes.c_ushort),
                        ("c", ctypes.c_ushort), ("d", ctypes.c_ubyte * 8)]
        self._GUID = GUID
        self.ole32.CoInitializeEx(None, 0)
        self.devices = ctypes.c_void_p()                 # IMMDeviceEnumerator
        self.ole32.CoCreateInstance(
            ctypes.byref(self._guid("{BCDE0395-E52F-467C-8E3D-C4579291692E}")), None, 23,
            ctypes.byref(self._guid("{A95664D2-9614-4F35-A746-DE8DB63617E6}")),
            ctypes.byref(self.devices))
        self.iid_manager = self._guid("{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}")  # IAudioSessionManager2
        self.iid_control = self._guid("{BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}")  # IAudioSessionControl2
        self.iid_volume = self._guid("{87CE5498-68D6-44E5-9215-6DA47EF883D8}")   # ISimpleAudioVolume

    def _guid(self, text: str):
        g = self._GUID()
        self.ole32.CLSIDFromString(self.c.c_wchar_p(text), self.c.byref(g))
        return g

    def _call(self, obj, index: int, *args):
        """Call COM method number `index` in obj's vtable; raises OSError on failure."""
        c = self.c
        types = [c.c_float if isinstance(a, c.c_float)
                 else c.c_int if isinstance(a, int)
                 else c.c_void_p for a in args]
        vtbl = c.cast(obj, c.POINTER(c.POINTER(c.c_void_p))).contents
        return c.WINFUNCTYPE(c.HRESULT, c.c_void_p, *types)(vtbl[index])(obj, *args)

    def _drop(self, *objs) -> None:
        for o in objs:
            if o:
                try:
                    self._call(o, 2)                     # IUnknown::Release
                except OSError:
                    pass

    def _sessions(self, dev):
        """Yield (pid, state, session) for each audio session on a device.

        The caller must not keep `session` past the next step of the loop.
        """
        c, ref = self.c, self.c.byref
        manager, sessions = c.c_void_p(), c.c_void_p()
        try:
            self._call(dev, 3, ref(self.iid_manager), 23, None, ref(manager))    # Activate
            self._call(manager, 5, ref(sessions))                                # GetSessionEnumerator
            count = c.c_int()
            self._call(sessions, 3, ref(count))                                  # GetCount
            for i in range(count.value):
                session, control = c.c_void_p(), c.c_void_p()
                try:
                    self._call(sessions, 4, i, ref(session))                     # GetSession
                    self._call(session, 0, ref(self.iid_control), ref(control))  # QueryInterface
                    pid, state = c.c_ulong(), c.c_int()
                    self._call(control, 14, ref(pid))                            # GetProcessId
                    self._call(control, 3, ref(state))                           # GetState
                    yield pid.value, state.value, session
                except OSError:
                    continue
                finally:
                    self._drop(control, session)
        finally:
            self._drop(sessions, manager)

    def _own(self, pid: int, act):
        """Run act(volume) on pid's playback session; returns its result or None."""
        c, ref = self.c, self.c.byref
        for role in (0, 1):                              # console, multimedia
            dev = c.c_void_p()
            try:
                self._call(self.devices, 4, 0, role, ref(dev))   # GetDefaultAudioEndpoint(render)
                for owner, _state, session in self._sessions(dev):
                    if owner != pid:
                        continue
                    volume = c.c_void_p()
                    self._call(session, 0, ref(self.iid_volume), ref(volume))
                    try:
                        return act(volume)
                    finally:
                        self._drop(volume)
            except OSError:
                continue
            finally:
                self._drop(dev)
        return None

    def volume_of(self, pid: int):
        """pid's playback volume 0..1 (0 when muted), or None if it is not playing."""
        c = self.c

        def read(volume):
            level, muted = c.c_float(), c.c_int()
            self._call(volume, 4, c.byref(level))        # GetMasterVolume
            self._call(volume, 6, c.byref(muted))        # GetMute
            return 0.0 if muted.value else float(level.value)
        return self._own(pid, read)

    def restore_volume(self, pid: int) -> None:
        c = self.c

        def fix(volume):
            self._call(volume, 3, c.c_float(1.0), None)  # SetMasterVolume
            self._call(volume, 5, 0, None)               # SetMute(False)
            return True
        self._own(pid, fix)

    def active_capture_pids(self) -> set:
        """Programs recording from any microphone right now."""
        c, ref = self.c, self.c.byref
        found: set = set()
        mics = c.c_void_p()
        try:
            self._call(self.devices, 3, 1, 1, ref(mics))         # EnumAudioEndpoints(capture, active)
            count = c.c_int()
            self._call(mics, 3, ref(count))                      # GetCount
            for i in range(count.value):
                dev = c.c_void_p()
                try:
                    self._call(mics, 4, i, ref(dev))             # Item
                    for pid, state, _session in self._sessions(dev):
                        if state == 1 and pid:                   # AudioSessionStateActive
                            found.add(pid)
                except OSError:
                    continue
                finally:
                    self._drop(dev)
        except OSError:
            pass
        finally:
            self._drop(mics)
        return found


def _restore_player_volume_win(pid: int) -> None:
    """Un-silence a player process if Windows remembers it at zero volume.

    Windows keeps a volume per app, and keeps it after the app exits. Tools
    that silence other audio for a moment (dictation apps do, while you talk)
    set that volume to 0 and put it back afterwards — but a player that ends,
    or is stopped, while silenced leaves 0 as the remembered value. Every
    later player then starts silent: the reading "plays" for its full length
    and nobody hears a word. A level the listener chose (anything above zero)
    is left alone. Failure here must never cost the reading.
    """
    try:
        audio = _WinAudio()
        deadline = time.time() + 6                # the session exists once sound starts
        while time.time() < deadline:
            level = audio.volume_of(pid)
            if level is not None:
                if level < 0.01:
                    audio.restore_volume(pid)
                return
            time.sleep(0.15)
    except Exception:                             # noqa: BLE001 — deliberate
        pass



def set_state(state: str | None, **extra) -> None:
    """Publish what this reading is doing (see STATEFILE); None clears it.

    JSON: {"state": "loading" | "playing" | "paused", "pid": ...} plus, from the
    Windows player, where it is: chunk, chunks, pos (seconds into the chunk)
    and t0, the clock time at which second 0 of the chunk was (or would have
    been) heard. A follower works out the current word from t0 alone.
    """
    try:
        if state is None:
            STATEFILE.unlink(missing_ok=True)
            return
        tmp = STATEFILE.with_suffix(".state.tmp")
        tmp.write_text(json.dumps({"state": state, "pid": os.getpid(),
                                   "queue_waiting": len(read_queue()),
                                   "head": _HEAD, **_FROM, **extra}))
        for _ in range(5):                       # a reader may have it open this instant
            try:
                os.replace(tmp, STATEFILE)
                return
            except OSError:
                time.sleep(0.01)
    except OSError:
        pass                                     # a label, never worth a failure


def _spawn_player(cmd: list[str]) -> subprocess.Popen:
    """Start a player process; on Windows, make sure it is not starting silent."""
    set_state("playing")
    p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         **quiet_win())
    if IS_WIN:
        threading.Thread(target=_restore_player_volume_win, args=(p.pid,),
                         daemon=True).start()
    return p

# ---------------------------------------------------------------------- providers


def spare_voice(text: str, out: pathlib.Path, cfg: dict) -> None:
    """Windows' own voice, into a file: no network, no key, no limit."""
    rate = max(-10, min(10, int((float(cfg["speed"] or 1.0) - 1.0) * 10)))
    subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "[Console]::InputEncoding=[Text.Encoding]::UTF8;"
         "Add-Type -AssemblyName System.Speech;"
         "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
         f"$s.Rate={rate};$s.SetOutputToWaveFile('{str(out).replace(chr(39), chr(39) * 2)}');"
         "$s.Speak([Console]::In.ReadToEnd());$s.Dispose()"],
        input=text.encode("utf-8"), capture_output=True, check=True, timeout=60, **quiet_win())


def never_silent(synth, cfg: dict):
    """A voice service can be down, slow or at its limit. Try twice, then let
    the spare voice say this part and the rest: plain is better than nothing."""
    failed = threading.Event()

    def speak_it(text: str, out: pathlib.Path):
        for again in (True, False):
            if failed.is_set():
                break
            try:
                timed = synth(text, out)
                if wav_seconds(out) < len(text) / 100:       # far too short to be all of it
                    raise RuntimeError("the voice service sent no sound")
                return timed
            except Exception as e:               # noqa: BLE001 — any fault, same answer
                print(f"read-aloud: {e}", file=sys.stderr)
                if again:
                    time.sleep(1)
        failed.set()
        spare_voice(text, out, cfg)
        return None
    return speak_it


def http_json(url: str, payload: dict, headers: dict) -> bytes:
    req = urllib.request.Request(
        url, data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", **headers})
    # A long part takes longer to make. Two minutes of silence is no answer, though.
    with urllib.request.urlopen(req, timeout=20 + len(req.data) / 40) as r:
        return r.read()


def make_synth(cfg: dict):
    """Return synth(text, out_path) writing a playable WAV, or None when the
    provider speaks directly (system voices, self-playing custom commands)."""
    provider = cfg["provider"]

    if provider == "speechify":
        import base64
        key = api_key(cfg, "speechify")

        def synth(text: str, out: pathlib.Path) -> None:
            raw = http_json(
                "https://api.sws.speechify.com/v1/audio/speech",
                {"input": text, "voice_id": cfg["voice"] or "oliver",
                 "audio_format": "wav"},
                {"Authorization": f"Bearer {key}"})
            audio = base64.b64decode(json.loads(raw)["audio_data"])
            out.write_bytes(fix_riff_sizes(audio))
        return synth

    if provider == "elevenlabs":
        key = api_key(cfg, "elevenlabs")
        voice = cfg["voice"] or "21m00Tcm4TlvDq8ikWAM"      # Rachel (premade)

        def synth(text: str, out: pathlib.Path) -> None:
            pcm = http_json(
                f"https://api.elevenlabs.io/v1/text-to-speech/{voice}"
                "?output_format=pcm_22050",
                {"text": text},
                {"xi-api-key": key})
            wrap_pcm(pcm, out)
        return synth

    if provider == "openai":
        key = api_key(cfg, "openai")

        def synth(text: str, out: pathlib.Path) -> None:
            audio = http_json(
                "https://api.openai.com/v1/audio/speech",
                {"model": cfg["model"] or "tts-1",
                 "voice": cfg["voice"] or "alloy",
                 "input": text, "response_format": "wav",
                 "speed": cfg["speed"] or 1.0},
                {"Authorization": f"Bearer {key}"})
            out.write_bytes(fix_riff_sizes(audio))
        return synth

    if provider == "openrouter":
        # OpenAI-compatible /audio/speech; Fish Audio and others behind one key.
        # Fish returns mp3 or raw 16-bit mono PCM only (no wav), so take PCM and
        # wrap it. Fish voices are reference ids from fish.audio; "" = default.
        key = api_key(cfg, "openrouter")

        import base64
        import urllib.error
        url = "https://openrouter.ai/api/v1/audio/speech"
        headers = {"Authorization": f"Bearer {key}", "X-Title": "claude-read-aloud"}
        timed = {"ok": True}                     # until a model says it has none

        def rate_of(media_type: str) -> int:
            m = re.search(r"rate=(\d+)", media_type or "")
            return int(m.group(1)) if m else int(cfg.get("pcm_rate") or 44100)

        def synth(text: str, out: pathlib.Path):
            """Write a WAV; return [[word, start, end], ...] when the model times its words."""
            payload = {"model": cfg["model"] or "fish-audio/s3-pro:free",
                       "input": text, "response_format": "pcm",
                       "speed": float(cfg["speed"] or 1.0)}
            if cfg["voice"]:
                payload["voice"] = cfg["voice"]
            if timed["ok"]:
                try:
                    body = json.loads(http_json(
                        url, {**payload, "timestamp_granularities": ["word"]}, headers))
                    wrap_pcm(base64.b64decode(body["audio"]), out, rate_of(body.get("media_type")))
                    return [[w["text"], float(w["start"]), float(w["end"])]
                            for w in body.get("words") or []] or None
                except urllib.error.HTTPError as e:
                    # 400/404: this model or voice has no word timings, ever.
                    # 413/502: this one clip was too long for a timed reply.
                    if e.code not in (400, 404, 413, 502):
                        raise
                    if e.code in (400, 404):
                        timed["ok"] = False
                except (KeyError, ValueError):
                    timed["ok"] = False          # not the JSON shape we were promised
            wrap_pcm(http_json(url, payload, headers), out, int(cfg.get("pcm_rate") or 44100))
            return None
        return synth

    if provider == "kokoro":
        vp, model, voices_bin, runner = kokoro_paths()
        if not (vp.exists() and model.exists() and voices_bin.exists() and runner.exists()):
            sys.exit("kokoro is not set up — run /read-aloud:voice-setup "
                     "(or: speak.py --setup kokoro)")

        def synth(text: str, out: pathlib.Path) -> None:
            # One long-lived runner keeps the 300MB model loaded across chunks;
            # spawning per chunk would reload it every time.
            global _kokoro_runner
            if _kokoro_runner is None or _kokoro_runner.poll() is not None:
                _kokoro_runner = subprocess.Popen(
                    [str(vp), str(runner), str(model), str(voices_bin)],
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                    **quiet_win())
            v = cfg["voice"] or "am_michael"
            req = {"text": text, "voice": v, "lang": kokoro_lang(v),
                   "speed": float(cfg["speed"] or 1.0), "out": str(out)}
            _kokoro_runner.stdin.write(json.dumps(req) + "\n")
            _kokoro_runner.stdin.flush()
            line = _kokoro_runner.stdout.readline()
            if not line.startswith("ok"):
                raise RuntimeError(f"kokoro runner: {line.strip() or 'died'}")
        return synth

    if provider == "command":
        template = cfg["command"]
        if not template:
            sys.exit(f'provider "command" needs a command template in {config_path()}')
        if "{out}" not in template:
            return None                          # self-playing command

        def synth(text: str, out: pathlib.Path) -> None:
            cmd = [a.replace("{text}", text).replace("{out}", str(out))
                   for a in shlex.split(template)]
            subprocess.run(cmd, capture_output=True, check=True)
        return synth

    return None                                  # system voices speak directly


def speak_direct(text: str, cfg: dict) -> None:
    """System TTS (and self-playing custom commands): no files, near-zero latency."""
    speed = float(cfg["speed"] or 1.0)
    if cfg["provider"] == "command":
        cmd = [a.replace("{text}", text) for a in shlex.split(cfg["command"])]
    elif IS_MAC:
        cmd = ["say"]
        if cfg["voice"]:
            cmd += ["-v", cfg["voice"]]
        if abs(speed - 1.0) > 0.01:
            cmd += ["-r", str(int(190 * speed))]
        cmd.append(text)
    elif IS_WIN:
        esc = text.replace("'", "''")
        rate = max(-10, min(10, int((speed - 1.0) * 10)))
        sel = (f"$s.SelectVoice('{cfg['voice']}');" if cfg["voice"] else "")
        cmd = ["powershell", "-NoProfile", "-Command",
               "Add-Type -AssemblyName System.Speech;"
               "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;"
               f"{sel}$s.Rate = {rate};$s.Speak('{esc}')"]
    else:
        if not _which("spd-say"):
            sys.exit("no system voice found — install speech-dispatcher, "
                     "or pick a cloud provider (see --status)")
        cmd = ["spd-say", "-w"]
        if cfg["voice"]:
            cmd += ["-y", cfg["voice"]]
        if abs(speed - 1.0) > 0.01:
            cmd += ["-r", str(max(-100, min(100, int((speed - 1.0) * 100))))]
        cmd.append(text)

    global _player
    claim()
    _player = _spawn_player(cmd)
    _player.wait()
    release()

# ------------------------------------------------------------------ kokoro (local)

_kokoro_runner: subprocess.Popen | None = None

KOKORO_URLS = {
    "kokoro-v1.0.onnx":
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
        "model-files-v1.0/kokoro-v1.0.onnx",
    "voices-v1.0.bin":
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/"
        "model-files-v1.0/voices-v1.0.bin",
}

# Written to disk at setup; runs inside the plugin's own venv where
# kokoro-onnx and soundfile exist. The plugin itself stays stdlib-only.
KOKORO_RUNNER = '''import json, sys
from kokoro_onnx import Kokoro
import soundfile as sf
k = Kokoro(sys.argv[1], sys.argv[2])
for line in sys.stdin:
    try:
        q = json.loads(line)
        # Default keeps an older on-disk runner working with a newer speak.py.
        s, r = k.create(q["text"], voice=q["voice"], speed=q["speed"],
                        lang=q.get("lang", "en-us"))
        sf.write(q["out"], s, r)
        print("ok", flush=True)
    except Exception as e:
        print("err " + str(e).replace(chr(10), " "), flush=True)
'''


def kokoro_paths() -> tuple[pathlib.Path, pathlib.Path, pathlib.Path, pathlib.Path]:
    d = data_dir()
    vp = d / "venv" / ("Scripts/python.exe" if IS_WIN else "bin/python")
    return vp, d / "kokoro" / "kokoro-v1.0.onnx", d / "kokoro" / "voices-v1.0.bin", \
        d / "kokoro_runner.py"


def setup_kokoro() -> int:
    """One-time install of the free local neural voice (~340MB, no account)."""
    d = data_dir()
    d.mkdir(parents=True, exist_ok=True)
    vp, model, voices_bin, runner = kokoro_paths()

    if not vp.exists():
        print("creating a private virtualenv…", flush=True)
        subprocess.run([sys.executable, "-m", "venv", str(d / "venv")], check=True)
    print("installing kokoro-onnx (a few minutes on first run)…", flush=True)
    subprocess.run([str(vp), "-m", "pip", "install", "--quiet", "--upgrade",
                    "kokoro-onnx", "soundfile"], check=True)

    (d / "kokoro").mkdir(exist_ok=True)
    for name, min_mb in (("kokoro-v1.0.onnx", 200), ("voices-v1.0.bin", 10)):
        dest = d / "kokoro" / name
        if dest.exists() and dest.stat().st_size > min_mb * 1_000_000:
            print(f"{name}: already present", flush=True)
            continue
        print(f"downloading {name}…", flush=True)
        tmp = dest.with_suffix(".part")
        with urllib.request.urlopen(KOKORO_URLS[name], timeout=60) as r, \
                open(tmp, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            got = 0
            while True:
                buf = r.read(1 << 20)
                if not buf:
                    break
                f.write(buf)
                got += len(buf)
                if total and got % (50 << 20) < (1 << 20):
                    print(f"  {got >> 20} / {total >> 20} MB", flush=True)
        tmp.rename(dest)
        print(f"  {name}: {dest.stat().st_size >> 20} MB", flush=True)

    runner.write_text(KOKORO_RUNNER, encoding="utf-8")

    cfg = load_config()
    if cfg["provider"] == "system":
        cfg["provider"] = "kokoro"
        if str(cfg["voice"]) not in KOKORO_VOICES:
            cfg["voice"] = "am_michael"
        save_config(cfg)
        print("\nKokoro installed — provider set to kokoro (voice am_michael).")
    else:
        # Someone who deliberately configured a cloud voice keeps it.
        print(f"\nKokoro installed. Provider left as {cfg['provider']} — switch by "
              f"setting \"provider\": \"kokoro\" in {config_path()}")
    print("54 voices (am_michael, am_puck, af_heart, bf_emma, …) — set \"voice\" in the config.")
    return 0

# ----------------------------------------------------------------------- playback


_player: subprocess.Popen | None = None


def stop() -> None:
    """Stop whoever holds the reading. Never this process — see claim()."""
    if not PIDFILE.exists():
        return
    try:
        pid = int(PIDFILE.read_text().strip())
    except (OSError, ValueError):
        PIDFILE.unlink(missing_ok=True)
        return
    if pid == os.getpid():
        return
    if IS_WIN and not _reading_in(PIDFILE):      # it died without tidying up
        _drop_parts(pid)
        PIDFILE.unlink(missing_ok=True)
        return
    try:
        if IS_WIN:
            _kill_tree_win(pid)
        else:
            os.kill(pid, signal.SIGTERM)
    except OSError:
        pass                                     # already gone, or not ours
    PIDFILE.unlink(missing_ok=True)
    CMDFILE.unlink(missing_ok=True)
    set_state(None)


def _kill_tree_win(pid: int) -> None:
    """Stop a reading on Windows: the reader AND the player it spawned.

    os.kill here is TerminateProcess on that one process. The reader's SIGTERM
    handler never runs, so the PowerShell player it started is orphaned and
    keeps talking to the end of its chunk — up to two minutes after "stop".
    taskkill /T takes the whole tree while the parent is still there to walk.
    """
    # A stale pidfile can name a pid Windows has since handed to something
    # else. Only ever take down a Python process — never a stranger's tree.
    seen = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
                          capture_output=True, text=True, **quiet_win()).stdout
    if not seen.strip().lower().startswith('"py'):
        return
    subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                   capture_output=True, **quiet_win())
    # The killed reader could not tidy up after itself; do it for it.
    _drop_parts(pid)


def _drop_parts(pid: int) -> None:
    """Delete one reading's scratch audio and word timings."""
    try:
        for part in pathlib.Path(tempfile.gettempdir()).glob(f"claude-read-aloud-{pid}-*.*"):
            try:
                part.unlink(missing_ok=True)
            except OSError:
                pass                             # still open in a player on its way out
    except OSError:
        pass


def claim() -> None:
    """Become the one reader: stop the current reading, then take the pidfile.

    Claimed when a run STARTS, not when its audio does. A reading spends its
    first seconds loading a model or waiting on an API, and a second click
    landing in that window used to find an empty pidfile, stop nothing, and
    leave two voices talking over each other.
    """
    stop()
    PIDFILE.write_text(str(os.getpid()))
    if _player is None:                          # a second claim mid-run changes nothing
        set_state("loading")
    signal.signal(signal.SIGTERM, _on_term)
    _sweep_parts()


def release() -> None:
    """Hand back the pidfile if it is still ours, and take our audio with us."""
    try:
        if PIDFILE.read_text().strip() == str(os.getpid()):
            PIDFILE.unlink(missing_ok=True)
            set_state(None)
    except (OSError, ValueError):
        pass
    CMDFILE.unlink(missing_ok=True)
    _drop_parts(os.getpid())


def _on_term(_sig=None, _frm=None):
    if _player and _player.poll() is None:
        _player.terminate()
    if _kokoro_runner and _kokoro_runner.poll() is None:
        _kokoro_runner.terminate()
    release()
    os._exit(0)


def _sweep_parts() -> None:
    """Bin scratch audio a crashed reading left behind — an hour is long past."""
    cutoff = time.time() - 3600
    try:
        for part in pathlib.Path(tempfile.gettempdir()).glob(PART_GLOB):
            if part.stat().st_mtime < cutoff:
                part.unlink(missing_ok=True)
    except OSError:
        pass


def play_chunked(text: str, cfg: dict, synth) -> None:
    """Gapless chunked playback: synthesise chunk i+1 while chunk i plays."""
    global _player
    claim()                                      # never overlap two readings

    full = int(cfg["chunk_chars"])
    if cfg["provider"] == "openrouter":
        # Timed audio comes back as one JSON body capped at 10 MiB of sound,
        # which is about 110 seconds here. 1200 characters stays well inside.
        full = min(full, 1200)
    chunks = chunk_text(text, int(cfg["first_chars"]), full)
    if IS_WIN:
        _play_chunked_win(chunks, cfg, synth)
        release()
        return
    synth(chunks[0], PARTS[0])
    for i in range(len(chunks)):
        cur = PARTS[i % 2]
        _player = _spawn_player(player_cmd(cur))
        prefetch = None
        if i + 1 < len(chunks):
            prefetch = threading.Thread(
                target=synth, args=(chunks[i + 1], PARTS[(i + 1) % 2]), daemon=True)
            prefetch.start()
        _player.wait()
        if prefetch:
            prefetch.join()
    release()

# ------------------------------------------------- Windows: a player with a transport
#
# The per-chunk PowerShell player can only start and die. Pause, skip and
# "which word is being spoken right now" all need a player that can be asked
# things, so on Windows the reader plays the audio itself, through winmm's MCI.
# One process, one audio session for the whole reading.

SKIP_MS = 10_000            # one press of back / forward
MIC_WAIT = 90               # seconds an automatic reading waits for a microphone in use
PAUSE_LIMIT = 15 * 60       # a reading left paused this long has been forgotten


def part_path(i: int, ext: str = "wav") -> pathlib.Path:
    return pathlib.Path(tempfile.gettempdir()) / f"claude-read-aloud-{os.getpid()}-{i}.{ext}"


def send_command(word: str) -> bool:
    """Ask the running reading to pause / resume / toggle / back / forward."""
    if not PIDFILE.exists():
        return False
    CMDFILE.write_text(word)
    return True


def take_command() -> str:
    try:
        word = CMDFILE.read_text().strip()
        CMDFILE.unlink(missing_ok=True)
        return word
    except OSError:
        return ""


def estimate_words(text: str, seconds: float) -> list:
    """Word timings when the voice gives none: share the clip out by length.

    Longer words take longer to say and punctuation is a pause. Rough, but it
    keeps a highlight within a word or two of the voice, which is what a
    reader following along needs.
    """
    tokens = text.split()
    if not tokens or seconds <= 0:
        return []
    weights = [len(t) + (7 if t[-1] in ".!?" else 3 if t[-1] in ",;:" else 1) for t in tokens]
    scale = seconds / sum(weights)
    out, at = [], 0.0
    for tok, w in zip(tokens, weights):
        pause = (6 if tok[-1] in ".!?" else 2 if tok[-1] in ",;:" else 0) * scale
        out.append([tok, round(at, 3), round(at + w * scale - pause, 3)])
        at += w * scale
    return out


def wav_seconds(path: pathlib.Path) -> float:
    with wave.open(str(path)) as w:
        return w.getnframes() / float(w.getframerate() or 1)


class _Mci:
    """winmm's MCI wave player: play, pause, seek, and report position."""

    def __init__(self) -> None:
        import ctypes
        self._buf = ctypes.create_unicode_buffer(256)
        self._send = ctypes.windll.winmm.mciSendStringW
        self._open = False

    def cmd(self, text: str) -> str:
        err = self._send(text, self._buf, 255, None)
        if err:
            raise OSError(f"audio player refused '{text.split()[0]}' (mci error {err})")
        return self._buf.value

    def load(self, path: pathlib.Path) -> int:
        """Open a WAV; returns its length in milliseconds."""
        self.close()
        self.cmd(f'open "{path}" type waveaudio alias cra')
        self._open = True
        self.cmd("set cra time format milliseconds")
        return int(self.cmd("status cra length"))

    def play(self, from_ms: int) -> None:
        self.cmd(f"play cra from {max(0, int(from_ms))}")

    def halt(self) -> None:
        self.cmd("stop cra")

    def pos(self) -> int:
        return int(self.cmd("status cra position"))

    def playing(self) -> bool:
        return self.cmd("status cra mode") == "playing"

    def close(self) -> None:
        if self._open:
            try:
                self.cmd("close cra")
            except OSError:
                pass
            self._open = False


class _DictationWatch(threading.Thread):
    """Notices when the listener starts talking to a dictation app.

    Two signs, either is enough. A microphone that was idle is now in use by
    another program; or our own volume has just been pulled to zero, which is
    what dictation apps do to everything else while they listen. The reading
    pauses rather than talking over the person, or into silence.

    The same thread mends a volume left at zero by an earlier reading that was
    cut off while silenced: Windows remembers a volume per program, so without
    this every later reading would "play" in total silence.
    """

    def __init__(self, enabled: bool) -> None:
        super().__init__(daemon=True)
        self.enabled = enabled
        self._fired = threading.Event()
        self._unduck = threading.Event()
        self.busy = False                        # the listener is dictating right now
        self.mic_on = False                      # any microphone in use, also from before
        self.looked = threading.Event()

    def take(self) -> bool:
        """True once per event: dictation has just started."""
        if self._fired.is_set():
            self._fired.clear()
            return True
        return False

    def unduck(self) -> None:
        """The listener asked for sound again: make sure there is some."""
        self._unduck.set()

    def run(self) -> None:
        try:
            audio = _WinAudio()
            me = os.getpid()
            known = audio.active_capture_pids()      # mics already busy are not news
            usual = set(known)
            self.mic_on = bool(known - {me})
            self.looked.set()
            seen_own = False
            while True:
                time.sleep(0.25)
                level = audio.volume_of(me)
                if level is not None:
                    silent = level < 0.01
                    if not seen_own:
                        seen_own = True
                        if silent:                   # left over from a reading cut off mid-dictation
                            audio.restore_volume(me)
                    elif self._unduck.is_set():
                        self._unduck.clear()
                        if silent:
                            audio.restore_volume(me)
                    elif silent and self.enabled:
                        self._fired.set()
                active = audio.active_capture_pids()
                if self.enabled and (active - known - {me}):
                    self._fired.set()
                usual &= active
                self.busy = bool(active - usual - {me})
                self.mic_on = bool(active - {me})
                known = active
        except Exception:                        # noqa: BLE001 — a watcher must never cost the reading
            pass


def _play_chunked_win(chunks: list, cfg: dict, synth) -> None:
    n = len(chunks)
    ready = [threading.Event() for _ in chunks]
    errors: list = [None] * n
    at = {"i": 0}
    gate = threading.Condition()

    def fetch() -> None:
        # Stay one chunk ahead of the voice and no further: a reading stopped
        # after ten seconds should not have paid for ten minutes of speech.
        for j in range(n):
            with gate:
                while j > at["i"] + 1:
                    gate.wait(0.5)
            try:
                timed = synth(chunks[j], part_path(j))
                words = timed or estimate_words(chunks[j], wav_seconds(part_path(j)))
                part_path(j, "json").write_text(
                    json.dumps({"chunk": j, "exact": bool(timed), "words": words}),
                    encoding="utf-8")
            except Exception as e:               # noqa: BLE001 — reported by the player loop
                errors[j] = e
            ready[j].set()

    threading.Thread(target=fetch, daemon=True).start()
    watch = _DictationWatch(bool(cfg.get("pause_on_dictation", True)))
    watch.start()
    mci = _Mci()
    # Sound leaves the speakers a little after the player reports it: buffers,
    # and for Bluetooth a radio link. The highlight is told to wait that long.
    lag = float(cfg.get("audio_latency", 0.15))
    seq = 0
    i, start, paused = 0, 0, False
    ducked = carry_on = False                    # paused by dictation; asked to go on after it

    def publish(state: str, pos_ms: int) -> None:
        nonlocal seq
        seq += 1
        set_state(state, auto=state == "paused" and ducked, chunk=i, chunks=n, seq=seq, pos=round(pos_ms / 1000, 3),
                  t0=round(time.time() - pos_ms / 1000 + lag, 3))

    try:
        if _FROM and watch.enabled:              # nobody pressed a button for this one
            publish("loading", 0)
            watch.looked.wait(2)
            until = time.time() + MIC_WAIT       # some programs never let go of it
            while watch.mic_on and time.time() < until:
                time.sleep(0.1)
        while 0 <= i < n:
            with gate:
                at["i"] = i
                gate.notify_all()
            if not ready[i].is_set():
                publish("loading", 0)
                while not ready[i].wait(0.1):
                    take_command()               # nothing to pause yet; drop it
            if errors[i] is not None:
                raise errors[i]
            length = mci.load(part_path(i))
            if start < 0:                        # "back" out of the next chunk: count from the end
                start = length + start
            pos = max(0, min(start, length - 50))
            if paused:
                paused_at = time.time()
                publish("paused", pos)
            else:
                mci.play(pos)
                publish("playing", pos)
            began, told, nxt = time.time(), time.time(), None

            while nxt is None:
                time.sleep(0.04)
                word = take_command()
                heard = watch.take() and not paused
                if heard:
                    word = "pause"
                if word == "carry-on":
                    carry_on = paused and ducked
                if carry_on and not watch.busy:
                    word = "resume"
                if not paused:
                    pos = mci.pos()
                if word in ("pause", "toggle") and not paused:
                    mci.halt()
                    paused, paused_at, ducked = True, time.time(), heard
                    publish("paused", pos)
                elif word in ("resume", "toggle") and paused:
                    watch.unduck()
                    mci.play(pos)
                    paused, began = False, time.time()
                    ducked = carry_on = False
                    publish("playing", pos)
                elif word in ("back", "forward"):
                    target = pos + (SKIP_MS if word == "forward" else -SKIP_MS)
                    if target < 0 and i > 0:
                        nxt = (i - 1, target)            # negative: from the end of that chunk
                    elif target >= length - 50:
                        nxt = (i + 1, 0)
                    else:
                        pos = max(0, target)
                        if not paused:
                            mci.play(pos)
                            began = time.time()
                        publish("paused" if paused else "playing", pos)
                elif not paused and not mci.playing() and time.time() - began > 0.3:
                    nxt = (i + 1, 0)                     # this chunk has played out
                elif paused and time.time() - paused_at > PAUSE_LIMIT:
                    return
                elif not paused and time.time() - told > 1.0:
                    told = time.time()
                    publish("playing", pos)              # keeps followers from drifting
            mci.close()
            i, start = nxt
    finally:
        mci.close()

# ------------------------------------------------------- the queue for auto-reads


@contextlib.contextmanager
def queue_lock():
    """One writer at a time: two chats' hooks can fire in the same instant."""
    deadline = time.time() + 8
    while True:
        try:
            os.close(os.open(QUEUELOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            break
        except OSError:                          # held (Windows may say "denied")
            if time.time() > deadline:
                raise
            try:
                if time.time() - QUEUELOCK.stat().st_mtime > 5:
                    QUEUELOCK.unlink()           # its holder died
            except OSError:
                pass
            time.sleep(0.02)
    try:
        yield
    finally:
        QUEUELOCK.unlink(missing_ok=True)


def read_queue() -> list:
    """What is waiting, oldest first, without what is too old to be news."""
    for _ in range(5):                           # may be mid-replace on Windows
        try:
            items = json.loads(QUEUEFILE.read_text(encoding="utf-8"))
            cutoff = time.time() - QUEUE_MAX_AGE
            return [i for i in items if i["ts"] >= cutoff and i["text"]]
        except FileNotFoundError:
            break
        except OSError:
            time.sleep(0.01)
        except (ValueError, TypeError, KeyError):
            break
    return []


def write_queue(items: list) -> None:
    """Replace the queue file in one step. Call with queue_lock() held."""
    tmp = QUEUEFILE.with_name(f"{QUEUEFILE.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(items), encoding="utf-8")
    for _ in range(20):                          # a reader may have it open this instant
        try:
            os.replace(tmp, QUEUEFILE)
            return
        except OSError:
            time.sleep(0.01)
    os.replace(tmp, QUEUEFILE)


def enqueue(text: str, session_id: str, label: str, asked: float = 0,
            path: str = "", ask: str = "") -> None:
    """Add a reply to the queue. The newest is never the one left out: a full
    queue lets go of its oldest, and what this chat said before `asked` (the
    person's last message there) goes too. `path` is the chat's transcript, by
    which the reading itself notices that the person has moved on. `ask` marks
    a question that holds Claude up (the id of its tool call, or "?"): it goes
    first, and ends once answered."""
    with queue_lock():
        items = [i for i in read_queue()
                 if i.get("session_id") != session_id or i["ts"] >= asked]
        item = {"text": text, "session_id": session_id, "label": label,
                "ts": time.time(), "path": path}
        if ask:
            items = [{**item, "ask": ask}] + items[-(QUEUE_MAX - 1):]
        else:
            items = (items + [item])[-QUEUE_MAX:]
        write_queue(items)


def reading_now() -> dict:
    """The state of the reading in progress, {} when there is none."""
    try:
        st = json.loads(STATEFILE.read_text(encoding="utf-8"))
        return st if isinstance(st, dict) and reader_busy() else {}
    except (OSError, ValueError):
        return {}


def make_way(session_id: str, asked: float) -> None:
    """Clear old news out of the way of what comes next.

    An automatic reading of something this chat said before `asked` ends. Any
    other reading that dictation paused carries on. One the person started is
    theirs, and so is another chat's that they paused by hand.
    """
    st = reading_now()
    if st.get("session") == session_id and st.get("ts", 0) < asked:
        stop()
    elif st.get("state") == "paused" and st.get("auto"):
        send_command("carry-on")


TITLE_RE = re.compile(r'"(customTitle|aiTitle)"\s*:\s*"((?:[^"\\]|\\.){1,120})"')


def chat_title(path: str) -> str:
    """The chat's tab title (its name, else Claude's), from the transcript tail.

    Transcripts run to tens of MB; the title line is rewritten as the chat
    goes on, so the last 2 MB hold the current one. A name the user gave wins.
    """
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 2_000_000))
            tail = f.read().decode("utf-8", errors="replace")
    except (OSError, TypeError):
        return ""
    found = {k: v for k, v in TITLE_RE.findall(tail)}   # last of each kind wins
    raw = found.get("customTitle") or found.get("aiTitle") or ""
    try:
        raw = json.loads(f'"{raw}"')
    except ValueError:
        pass
    # Spoken too, so no file names; no dots either: the panel finds where
    # "From <chat>." ends by its first dot.
    return re.sub(r"[-_.\s]+", " ", drop_paths(raw)).strip(" :,")[:40].strip()


def chat_label(cwd: str, session_id: str, path: str = "") -> str:
    """A few words that name a chat aloud: its tab title, else its folder,
    else its session id. Two chats in one folder need the title to differ."""
    title = chat_title(path) if path else ""
    if title:
        return title
    folder = re.split(r"[/\\]", (cwd or "").rstrip("/\\"))[-1]
    folder = re.sub(r"[-_.\s]+", " ", folder).strip(" :.")[:30].strip()
    return folder or (f"chat {session_id[:4]}" if session_id else "another chat")


def _pid_in(path: pathlib.Path) -> int:
    try:
        return int(path.read_text().strip())
    except (OSError, ValueError):
        return 0


def _reading_in(path: pathlib.Path) -> int:
    """The live reading this pid file names, else 0. After a power cut the file
    stays, and its number may go to a program started later: not ours."""
    pid = _pid_in(path)
    try:
        return pid if pid and _alive(pid, path.stat().st_mtime) else 0
    except OSError:
        return 0


def _alive(pid: int, by: float = math.inf) -> bool:
    """Is this pid a running process of ours, started before `by`? Never os.kill(pid, 0) on Windows:
    there, signal 0 is CTRL_C_EVENT."""
    if pid <= 0:
        return False
    if not IS_WIN:
        try:
            os.kill(pid, 0)
            return True
        except PermissionError:
            return True
        except OSError:
            return False
    import ctypes
    from ctypes import wintypes
    k = ctypes.WinDLL("kernel32")
    k.OpenProcess.restype = wintypes.HANDLE
    k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    k.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    k.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    k.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = k.OpenProcess(0x1000, False, pid)       # QUERY_LIMITED_INFORMATION
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        if not k.GetExitCodeProcess(handle, ctypes.byref(code)) or code.value != 259:
            return False                             # 259: STILL_ACTIVE
        born, *rest = (wintypes.FILETIME() for _ in range(4))
        if k.GetProcessTimes(handle, ctypes.byref(born), *map(ctypes.byref, rest)):
            started = ((born.dwHighDateTime << 32) + born.dwLowDateTime) / 1e7 - 11644473600
            if started > by + 2:
                return False
        name, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
        if not k.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(size)):
            return True
        # A stale pid may since belong to a stranger (see _kill_tree_win).
        return os.path.basename(name.value).lower().startswith("py")
    finally:
        k.CloseHandle(handle)


def reader_busy() -> bool:
    """Is some other process reading right now? A dead pid does not count."""
    return _reading_in(PIDFILE) not in (0, os.getpid())


def drain_alive() -> bool:
    return _reading_in(DRAINFILE) not in (0, os.getpid())


def play_queued(text: str, item: dict) -> int:
    """Read one queued item in a child process and wait for it to end."""
    env = {**os.environ, "CRA_ITEM": json.dumps(
        {k: item.get(k, "") for k in ("session_id", "ts", "path", "ask")})}
    p = subprocess.Popen(
        [sys.executable, os.path.abspath(__file__), "--queued"], env=env,
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, **quiet_win())
    p.communicate(text.encode("utf-8"))
    _drop_parts(p.pid)                           # one that ended itself had its audio still open
    return p.returncode


def moved_on(item: dict) -> bool:
    """Is this old news: has the person written in its chat since, or answered?"""
    if not item.get("path"):
        return False
    path = pathlib.Path(item["path"])
    if item.get("ask"):
        return answered(path, item["ts"], item["ask"])
    return last_asked(path) > item["ts"] + QUEUED_BEFORE


def follow_chat(item: dict) -> None:
    """End this reading when its chat moves on. The transcript says so in every
    chat, also one that opened before the hooks did."""
    seen = -1
    while True:
        try:
            size = os.path.getsize(item["path"])
        except OSError:
            size = seen
        if size != seen:
            seen = size
            if moved_on(item):
                _on_term()
        time.sleep(FOLLOW_POLL)


def drain() -> int:
    """Play the queue, one item after whatever is being read, then exit."""
    with queue_lock():
        if drain_alive():
            return 0
        DRAINFILE.write_text(str(os.getpid()))
        if QUEUEFILE.exists():
            write_queue(read_queue())
    waited = False
    while True:
        free_since = None
        while True:
            if reader_busy():
                waited, free_since = True, None
            elif not waited:
                break
            else:
                free_since = free_since or time.monotonic()
                if time.monotonic() - free_since >= DRAIN_SETTLE:
                    break
            time.sleep(DRAIN_POLL)
        with queue_lock():
            items = read_queue()
            if not items:
                # Given up under the lock, so a hook adding right now either
                # gets its item seen above or finds no drain and starts one.
                DRAINFILE.unlink(missing_ok=True)
                return 0
            item = items.pop(0)
            write_queue(items)
        if moved_on(item):
            continue
        chat = item.get("session_id") or item.get("label", "")
        try:
            last = LASTCHATFILE.read_text(encoding="utf-8")
        except OSError:
            last = ""
        text = item["text"]
        if last and last != chat:
            text = f"From {item.get('label') or 'another chat'}. {text}"
        waited = True
        if play_queued(text, item) == EXIT_BUSY:       # a click got there first
            with queue_lock():
                write_queue([item] + read_queue())
        else:
            LASTCHATFILE.write_text(chat, encoding="utf-8")


def clear_queue() -> None:
    try:
        with queue_lock():
            QUEUEFILE.unlink(missing_ok=True)
    except OSError:
        pass


def user_stop() -> None:
    """A deliberate stop: silence now, and nothing waiting comes after.

    claim() uses stop() alone, so that a click cuts in and the queue survives.
    """
    clear_queue()
    stop()
    pid = _reading_in(DRAINFILE)
    if pid not in (0, os.getpid()):
        # The tree, not just the worker: its child may not have claimed yet.
        try:
            if IS_WIN:
                _kill_tree_win(pid)
            else:
                try:
                    os.killpg(pid, signal.SIGTERM)   # detach() made it a group leader
                except ProcessLookupError:
                    os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    DRAINFILE.unlink(missing_ok=True)
    # A chat that finished during the stop saw the old worker and started none.
    if read_queue():
        detach(["--drain"])


# --------------------------------------------------------------------------- modes


def detach(argv: list[str]) -> None:
    """Re-launch this script detached so the caller returns immediately."""
    kwargs: dict = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
                    "stdin": subprocess.DEVNULL}
    if IS_WIN:
        kwargs["creationflags"] = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    subprocess.Popen([sys.executable, os.path.abspath(__file__), *argv], **kwargs)


def _stdin_text() -> str:
    """stdin as UTF-8, whatever code page Windows would have guessed."""
    buf = getattr(sys.stdin, "buffer", None)
    return buf.read().decode("utf-8", errors="replace") if buf else sys.stdin.read()


def _typed(entry: dict) -> bool:
    """Did the person write this prompt, rather than a loop or a notice?"""
    kind = (entry.get("origin") or {}).get("kind")
    return kind == "human" or (kind is None and entry.get("isMeta") is not True and not _woken(entry))


def _woken(entry: dict) -> bool:
    """Did a loop or a schedule send this prompt? Such an entry looks typed otherwise."""
    return entry.get("turnOrigin") == "scheduled" or bool(entry.get("wakeupSource"))


def typed_at(line: str) -> float:
    """When the person sent the message this transcript line holds; 0 if none.

    A message sent while Claude works is there at once as a queue entry, and
    later as an attachment or a prompt.
    """
    if '"timestamp"' not in line or not any(
            k in line for k in ('"user"', '"enqueue"', '"queued_command"')):
        return 0
    try:
        e = json.loads(line)
        if not isinstance(e, dict) or e.get("isSidechain"):
            return 0
        kind, said = e.get("type"), None
        if kind == "queue-operation" and e.get("operation") == "enqueue":
            said = e.get("content") or "<"           # some editors leave the words out
            if said.lstrip().startswith(("<", "/loop")):
                return 0
        elif kind == "attachment":
            a = e.get("attachment") or {}
            if a.get("type") != "queued_command" or (a.get("origin") or {}).get("kind") != "human":
                return 0
        elif kind == "user" and _typed(e) and not e.get("turnCompanion") and not e.get("isCompactSummary"):
            said = (e.get("message") or {}).get("content")
            if isinstance(said, list):
                if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in said):
                    return 0
            elif str(said).startswith(("<bash-", "<local-command")):
                return 0
        else:
            return 0
        return datetime.datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00")).timestamp()
    except (ValueError, KeyError, AttributeError, TypeError):
        return 0


def tail_lines(path: pathlib.Path) -> list[str]:
    with path.open("rb") as f:
        size = f.seek(0, os.SEEK_END)
        f.seek(max(0, size - TURN_TAIL))
        return f.read().decode("utf-8", errors="replace").splitlines()


def last_asked(path: pathlib.Path) -> float:
    """When the person last wrote in this chat; 0 when that is not in reach."""
    try:
        return next((t for t in map(typed_at, reversed(tail_lines(path))) if t), 0)
    except OSError:
        return 0


QUEUED_BEFORE = 2           # a message this soon after a reply was sent before it was heard
FOLLOW_POLL = 0.4
ASK_FRESH = 3               # seconds in which a question cannot be old news


def answered(path: pathlib.Path, ts: float, call: str = "") -> bool:
    """Is this question settled? By the result of its tool call when that call
    is known, else by any user entry written since it was asked."""
    if time.time() - ts < ASK_FRESH:
        return False
    try:
        for line in reversed(tail_lines(path)):
            if '"user"' not in line or '"timestamp"' not in line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(e, dict) or e.get("type") != "user" or e.get("isSidechain"):
                continue
            when = datetime.datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00"))
            if when.timestamp() <= ts:
                return False
            if call in ("", "?") or f'"{call}"' in line or typed_at(line):
                return True
    except Exception:                             # noqa: BLE001 — deliberate
        pass
    return False


def ask_words(event: dict) -> str:
    """What to say when Claude stops for the person. Never a raw command."""
    tool, given = str(event.get("tool_name") or ""), event.get("tool_input")
    given = given if isinstance(given, dict) else {}
    if tool == "AskUserQuestion":
        said = []
        for q in given.get("questions") or []:
            if not isinstance(q, dict) or not q.get("question"):
                continue
            labels = [str(o["label"]).rstrip(".") for o in q.get("options") or []
                      if isinstance(o, dict) and o.get("label")]
            said.append(str(q["question"]) + (f" You can pick: {'; '.join(labels)}." if labels else ""))
        return spoken_form("Claude asks: " + " Next question: ".join(said), 1200) if said else ""
    if event.get("hook_event_name") != "PermissionRequest" or tool == "ExitPlanMode":
        return ""                                    # a plan has its own reading
    what = ("run a command" if tool in ("Bash", "PowerShell")
            else "change a file" if tool in ("Edit", "Write", "MultiEdit", "NotebookEdit")
            else "read a file" if tool in ("Read", "Glob", "Grep")
            else "open a web page" if tool == "WebFetch"
            else "search the web" if tool == "WebSearch" else "use a tool")
    why = spoken_form(str(given.get("description") or ""), 160) if what == "run a command" else ""
    return f"Claude needs your OK to {what}{': ' + why if why else ''}".rstrip(".") + "."


def open_call(path: str, tool: str) -> str:
    """The id of this tool's newest call with no result yet; "?" when not found.
    Without it, another step's result would pass for the answer."""
    done = set()
    try:
        for line in reversed(tail_lines(pathlib.Path(path))):
            if '"tool_' not in line:
                continue
            try:
                blocks = (json.loads(line).get("message") or {}).get("content")
            except (json.JSONDecodeError, AttributeError):
                continue
            for b in reversed(blocks if isinstance(blocks, list) else []):
                if b.get("type") == "tool_result":
                    done.add(b.get("tool_use_id"))
                elif b.get("type") == "tool_use" and b.get("name") == tool and b.get("id") not in done:
                    return b["id"]
    except Exception:                             # noqa: BLE001 — deliberate
        pass
    return "?"


def hook_ask_mode() -> int:
    """PreToolUse (AskUserQuestion) and PermissionRequest entry. It only
    observes: anything on stdout could be read as the person's decision."""
    try:
        event = json.loads(_stdin_text() or "{}")
        # A question can come through both events: the first one speaks.
        if (event.get("tool_name") == "AskUserQuestion"
                and event.get("hook_event_name") == "PermissionRequest"):
            return 0
        text = ("" if by_script() or not reads_chat(load_config(), event.get("session_id"))
                else ask_words(event))
        if not text:
            return 0
        path = event.get("transcript_path", "")
        session = str(event.get("session_id") or path)
        asked = last_asked(pathlib.Path(path)) if path else 0
        enqueue(text, session, chat_label(event.get("cwd", ""), session, path), asked, path,
                ask=event.get("tool_use_id") or open_call(path, event.get("tool_name", "")))
        make_way(session, asked)
        if not drain_alive():
            detach(["--drain"])
    except Exception as e:                        # noqa: BLE001 — deliberate
        print(f"read-aloud ask hook: {e}", file=sys.stderr)
    return 0


def by_script() -> bool:
    """A program running Claude (`claude -p`, the SDK): nobody is in that chat."""
    return os.environ.get("CLAUDE_CODE_ENTRYPOINT", "").startswith("sdk")


def hook_fail_mode() -> int:
    """StopFailure entry: the turn ended on an error, so no reply will come."""
    try:
        event = json.loads(_stdin_text() or "{}")
        if by_script() or not reads_chat(load_config(), event.get("session_id")):
            return 0
        text = {"rate_limit": "Claude stopped: you have reached your usage limit.",
                "overloaded": "Claude stopped: the service is too busy. Try again in a minute.",
                "billing_error": "Claude stopped: there is a billing problem.",
                "authentication_failed": "Claude stopped: you need to sign in again.",
                }.get(str(event.get("error")), "Claude stopped with an error. Please check the chat.")
        path = event.get("transcript_path", "")
        session = str(event.get("session_id") or path)
        asked = last_asked(pathlib.Path(path)) if path else 0
        enqueue(text, session, chat_label(event.get("cwd", ""), session, path), asked, path)
        make_way(session, asked)
        if not drain_alive():
            detach(["--drain"])
    except Exception as e:                        # noqa: BLE001 — deliberate
        print(f"read-aloud error hook: {e}", file=sys.stderr)
    return 0


def quiet_round(path: pathlib.Path) -> bool:
    """True when this turn's own ScheduleWakeup says noop: a loop round that
    found nothing new. The turn is what follows the last prompt; one the person
    typed is always answered aloud. Any doubt is False: better a needless reading than a lost one."""
    try:
        with path.open("rb") as f:
            size = f.seek(0, os.SEEK_END)
            f.seek(max(0, size - TURN_TAIL))
            lines = f.read().decode("utf-8", errors="replace").splitlines()
        noop = None
        for line in reversed(lines):
            if '"user"' not in line and '"ScheduleWakeup"' not in line:
                continue
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue                         # a line cut by the tail, or half written
            if not isinstance(e, dict) or e.get("isSidechain"):
                continue
            content = (e.get("message") or {}).get("content")
            blocks = [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []
            if e.get("type") == "user":
                if any(b.get("type") == "tool_result" for b in blocks) or e.get("turnCompanion"):
                    continue
                kind = (e.get("origin") or {}).get("kind")
                fired = kind == "scheduled-trigger" or _woken(e) or (e.get("isMeta") is True and kind != "human")
                return fired and noop is True    # the prompt this turn answers
            if e.get("type") == "assistant" and noop is None:
                for b in reversed(blocks):
                    if b.get("type") == "tool_use" and b.get("name") == "ScheduleWakeup":
                        given = b.get("input") or {}
                        noop = given.get("noop") is True and not given.get("stop")
                        break
    except Exception:                             # noqa: BLE001 — deliberate
        return False
    return False                                 # the prompt is not in reach: not sure


def hook_mode() -> int:
    """Stop-hook entry: exit fast and NEVER fail — Claude's flow comes first."""
    try:
        event = json.loads(_stdin_text() or "{}")
        cfg = load_config()
        mode = reads_chat(cfg, event.get("session_id"))
        if not mode or by_script():
            return 0
        # Captured now: a reading that waits its turn must not pick up whatever
        # this chat has said by then.
        raw = event.get("last_assistant_message") or ""
        path = event.get("transcript_path", "")
        if path and quiet_round(pathlib.Path(path)):
            return 0                             # a loop round with nothing new
        if not raw and path and pathlib.Path(path).exists():
            raw = last_reply(pathlib.Path(path))
        text = spoken_form(raw, int(cfg["max_chars"]))
        if mode == "short":
            text = first_lines(text, int(cfg.get("auto_sentences", 3)))
        if not text:
            return 0
        session = str(event.get("session_id") or path)
        asked = last_asked(pathlib.Path(path)) if path else 0
        enqueue(text, session, chat_label(event.get("cwd", ""), session, path), asked, path)
        make_way(session, asked)
        if not drain_alive():                    # a spare one bows out by itself
            detach(["--drain"])
    except Exception as e:                        # noqa: BLE001 — deliberate
        print(f"read-aloud hook: {e}", file=sys.stderr)
    return 0


def hook_prompt_mode() -> int:
    """UserPromptSubmit entry: the person has moved on, so what this chat still
    had waiting is old news. Nothing on stdout: that would join the prompt."""
    try:
        event = json.loads(_stdin_text() or "{}")
        session = str(event.get("session_id") or event.get("transcript_path", ""))
        prompt = str(event.get("prompt") or "").lstrip()
        # Not a loop waking up or a notice. An older Claude Code names no source.
        if event.get("source", "user") != "user" or prompt.startswith(("<", "/loop")) or not session:
            return 0
        asked = time.time() - QUEUED_BEFORE
        if QUEUEFILE.exists():
            with queue_lock():
                write_queue([i for i in read_queue() if i.get("session_id") != session or i["ts"] >= asked])
        make_way(session, asked)
    except Exception as e:                        # noqa: BLE001 — deliberate
        print(f"read-aloud prompt hook: {e}", file=sys.stderr)
    return 0


def _plans_seen() -> dict:
    try:
        seen = json.loads(PLANSEENFILE.read_text(encoding="utf-8"))
        return seen if isinstance(seen, dict) else {}
    except (OSError, ValueError):
        return {}


def hook_plan_mode() -> int:
    """PreToolUse entry for ExitPlanMode. It only observes: nothing on stdout
    (that would be read as a decision about the tool) and always exit 0."""
    try:
        event = json.loads(_stdin_text() or "{}")
        if by_script() or not reads_chat(load_config(), event.get("session_id")):
            return 0
        given = event.get("tool_input") or {}
        md = given.get("plan") or ""
        if not md and given.get("planFilePath"):
            md = pathlib.Path(given["planFilePath"]).read_text(encoding="utf-8", errors="replace")
        text = plan_points(md)
        if not text:
            return 0
        path = event.get("transcript_path", "")
        session = str(event.get("session_id") or path)
        digest = hashlib.sha256(md.encode("utf-8", errors="replace")).hexdigest()
        if _plans_seen().get(session) == digest:
            return 0
        asked = last_asked(pathlib.Path(path)) if path else 0
        enqueue(text, session, chat_label(event.get("cwd", ""), session, path), asked, path,
                ask=event.get("tool_use_id") or "?")      # approved or refused: no more of it
        make_way(session, asked)
        with queue_lock():
            seen = _plans_seen()
            seen.pop(session, None)
            seen[session] = digest
            PLANSEENFILE.write_text(json.dumps(dict(list(seen.items())[-50:])), encoding="utf-8")
        if not drain_alive():
            detach(["--drain"])
    except Exception as e:                        # noqa: BLE001 — deliberate
        print(f"read-aloud plan hook: {e}", file=sys.stderr)
    return 0


# Kokoro's voice roster is fixed per model release, and the model cannot be
# asked for it cheaply — listing must not load 300MB. English voices first.
KOKORO_VOICES = [
    "am_michael", "am_puck", "af_heart", "af_bella", "af_nova", "af_sarah",
    "af_sky", "af_alloy", "af_aoede", "af_jessica", "af_kore", "af_nicole",
    "af_river", "am_adam", "am_echo", "am_eric", "am_fenrir",
    "am_liam", "am_onyx", "am_santa",
    "bf_emma", "bf_alice", "bf_isabella", "bf_lily",
    "bm_george", "bm_daniel", "bm_fable", "bm_lewis",
    # The model ships 54 voices in 9 languages; the bundled voices bin already
    # contains all of them, so none of these cost an extra download.
    "ef_dora", "em_alex", "em_santa",
    "ff_siwis",
    "if_sara", "im_nicola",
    "pf_dora", "pm_alex", "pm_santa",
    "hf_alpha", "hf_beta", "hm_omega", "hm_psi",
    "jf_alpha", "jf_gongitsune", "jf_nezumi", "jf_tebukuro", "jm_kumo",
    "zf_xiaobei", "zf_xiaoni", "zf_xiaoxiao", "zf_xiaoyi",
    "zm_yunjian", "zm_yunxi", "zm_yunxia", "zm_yunyang",
]

# A voice's first letter encodes its language, and phonemization must follow the
# voice: a Spanish voice fed English phonemes reads Spanish with an English
# accent. Each code below was verified against a voice of that language.
#
# Every entry carries a display label, American English included: three voices
# share the name "santa" and two each share "dora"/"alex"/"alpha" across
# languages, so an unlabelled default would read as ambiguous, not merely terse.
KOKORO_LANGS = {
    "a": ("en-us", "American"),  "b": ("en-gb", "British"),
    "e": ("es", "Spanish"),      "f": ("fr-fr", "French"),
    "h": ("hi", "Hindi"),        "i": ("it", "Italian"),
    "j": ("ja", "Japanese"),     "p": ("pt-br", "Brazilian Portuguese"),
    "z": ("cmn", "Mandarin"),
}


def kokoro_lang(voice: str) -> str:
    """espeak language code for a Kokoro voice id, by its prefix letter."""
    return KOKORO_LANGS.get((voice or "a")[:1], ("en-us", ""))[0]


def kokoro_label(voice: str) -> str:
    """Display name for a Kokoro voice id: bare name plus its language."""
    lang = KOKORO_LANGS.get(voice[0], ("", ""))[1]
    return voice.split("_", 1)[1] + (f" ({lang})" if lang else "")


OPENAI_VOICES = ["alloy", "ash", "coral", "echo", "fable", "nova", "onyx",
                 "sage", "shimmer"]


def list_voices(cfg: dict) -> int:
    """Print {provider, voices:[{id,label}]} as JSON for pickers to consume."""
    provider = cfg["provider"]
    voices: list[dict] = []

    if provider == "kokoro":
        voices = [{"id": v, "label": kokoro_label(v)} for v in KOKORO_VOICES]
    elif provider == "openai":
        voices = [{"id": v, "label": v} for v in OPENAI_VOICES]
    elif provider == "speechify":
        key = api_key(cfg, "speechify")
        cursor, pages = "", 0
        while pages < 12:
            pages += 1
            url = ("https://api.sws.speechify.com/v1/voices?limit=100"
                   + (f"&cursor={cursor}" if cursor else ""))
            req = urllib.request.Request(url, headers={"Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                page = json.loads(r.read())
            for v in page.get("voices", []):
                if str(v.get("locale", "")).startswith("en"):
                    voices.append({"id": v["id"],
                                   "label": f"{v.get('display_name', v['id'])} "
                                            f"({v.get('locale', '')}, {v.get('gender', '?')})"})
            cursor = page.get("next_cursor") or ""
            if not page.get("has_more") or not cursor:
                break
    elif provider == "elevenlabs":
        key = api_key(cfg, "elevenlabs")
        req = urllib.request.Request("https://api.elevenlabs.io/v1/voices",
                                     headers={"xi-api-key": key})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.loads(r.read())
        voices = [{"id": v["voice_id"], "label": v.get("name", v["voice_id"])}
                  for v in data.get("voices", [])]
    elif provider == "system":
        if IS_MAC:
            out = subprocess.run(["say", "-v", "?"], capture_output=True,
                                 text=True).stdout
            for line in out.splitlines():
                m = re.match(r"^(.*?)\s{2,}([a-z]{2}_\w+)", line)
                if m:
                    voices.append({"id": m.group(1).strip(),
                                   "label": f"{m.group(1).strip()} ({m.group(2)})"})
        elif IS_WIN:
            out = subprocess.run(
                ["powershell", "-NoProfile", "-Command",
                 "Add-Type -AssemblyName System.Speech;"
                 "(New-Object System.Speech.Synthesis.SpeechSynthesizer)"
                 ".GetInstalledVoices()|ForEach-Object{$_.VoiceInfo.Name}"],
                capture_output=True, text=True).stdout
            voices = [{"id": n.strip(), "label": n.strip()}
                      for n in out.splitlines() if n.strip()]
        else:
            out = subprocess.run(["spd-say", "-L"], capture_output=True,
                                 text=True).stdout
            for line in out.splitlines()[1:]:
                # Rows are "NAME LANGUAGE VARIANT" but NAME can contain spaces
                # ("English (Great Britain)+Adam en-gb Adam"), so split from
                # the right. spd-say lists every variant in every language —
                # ~15,000 rows; English only, or the picker is unusable.
                parts = line.rsplit(None, 2)
                if len(parts) == 3 and parts[1].lower().startswith("en"):
                    voices.append({"id": parts[0].strip(),
                                   "label": parts[0].strip()})
    else:
        print(f"provider {provider} has no listable voices", file=sys.stderr)
        return 1

    print(json.dumps({"provider": provider, "voices": voices}, indent=1))
    return 0


def show_status(cfg: dict) -> None:
    keys = {p: ("env" if os.environ.get(f"{p.upper()}_API_KEY")
                else "config" if cfg.get("api_keys", {}).get(p) else "—")
            for p in ("speechify", "elevenlabs", "openai", "openrouter")}
    print(f"config    : {config_path()}")
    print(f"provider  : {cfg['provider']}"
          + (f"  (voice: {cfg['voice']})" if cfg["voice"] else "  (default voice)"))
    print(f"speed     : {cfg['speed']}")
    auto = cfg["auto_read"]
    print("auto_read : " + ("short — the first lines of every reply are spoken" if auto == "short"
                            else "on — every reply is spoken" if auto else "off"))
    print(f"dictation : {'pause the reading when a microphone comes on' if cfg.get('pause_on_dictation', True) else 'keep reading'}")
    print(f"api keys  : " + "  ".join(f"{p}:{s}" for p, s in keys.items()))
    print(f"queue     : {len(read_queue())} waiting")


def main() -> int:
    for out in (sys.stdout, sys.stderr):         # an old console has no arrow sign: show "?", do not crash
        if hasattr(out, "reconfigure"):
            out.reconfigure(errors="replace")
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stop", action="store_true")
    ap.add_argument("--text")
    ap.add_argument("--stdin", action="store_true")
    ap.add_argument("--transcript")
    ap.add_argument("--project")
    ap.add_argument("--detach", action="store_true")
    ap.add_argument("--hook", action="store_true")
    ap.add_argument("--hook-plan", action="store_true", dest="hook_plan")
    ap.add_argument("--hook-fail", action="store_true", dest="hook_fail")
    ap.add_argument("--hook-ask", action="store_true", dest="hook_ask")
    ap.add_argument("--hook-prompt", action="store_true", dest="hook_prompt")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--drain", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--queued", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--setup", choices=["kokoro"],
                    help="one-time install of the free local neural voice")
    ap.add_argument("--voice",
                    help="use this voice for this run only (audition)")
    ap.add_argument("--list-voices", action="store_true", dest="list_voices",
                    help="print the current provider's voices as JSON")
    ap.add_argument("--set-voice", dest="set_voice",
                    help="save this voice to the config")
    ap.add_argument("--set-provider", dest="set_provider",
                    choices=["system", "kokoro", "speechify", "elevenlabs",
                             "openai", "openrouter", "command"])
    ap.add_argument("--set-speed", dest="set_speed", type=float)
    ap.add_argument("--get-config", action="store_true", dest="get_config",
                    help="print effective config as JSON (for UI panels)")
    ap.add_argument("--chat", metavar="ID", help="with --auto: for this chat only")
    ap.add_argument("--length", choices=["full", "short"],
                    help="read whole replies or their first lines, on or off as it was")
    ap.add_argument("--auto", choices=["on", "off", "short", "last"],
                    help="read every reply: whole (on), first lines (short), never (off), "
                         "or on again the way it last was (last)")
    ap.add_argument("--first-lines", action="store_true", dest="first_lines",
                    help="speak only the opening sentences")
    ap.add_argument("--set-dictation", dest="set_dictation", choices=["pause", "ignore"],
                    help="what a reading does when a microphone comes on")
    for word in ("pause", "resume", "toggle", "back", "forward"):
        ap.add_argument(f"--{word}", action="store_true",
                        help=f"{word} the reading in progress")
    ap.add_argument("--print", action="store_true", dest="print_only")
    args = ap.parse_args()

    if args.hook:
        return hook_mode()
    if args.hook_plan:
        return hook_plan_mode()
    if args.hook_fail:
        return hook_fail_mode()
    if args.hook_ask:
        return hook_ask_mode()
    if args.hook_prompt:
        return hook_prompt_mode()
    if args.stop:
        user_stop()
        return 0
    if args.drain:
        return drain()
    for word in ("pause", "resume", "toggle", "back", "forward"):
        if getattr(args, word):
            if not send_command(word):
                print("nothing is being read", file=sys.stderr)
                return 1
            return 0

    if args.setup:
        return setup_kokoro()

    cfg = load_config()
    if args.queued:                                  # one item, for drain()
        item = json.loads(os.environ.get("CRA_ITEM") or "{}")
        _FROM.update(session=item.get("session_id", ""), ts=float(item.get("ts") or 0))
        if reader_busy():
            return EXIT_BUSY
        text = _stdin_text()
        if item.get("path"):
            threading.Thread(target=follow_chat, args=(item,), daemon=True).start()
        return read_out(text, cfg)
    if args.get_config:
        vp, model, vb, runner = kokoro_paths()
        print(json.dumps({
            "provider": cfg["provider"], "voice": cfg["voice"],
            "speed": cfg["speed"], "auto_read": bool(cfg["auto_read"]),
            "auto_was": cfg.get("auto_was", ""),
            "chats": cfg.get("chats") or {},
            "auto_mode": ("short" if cfg["auto_read"] == "short"
                          else "on" if cfg["auto_read"] else "off"),
            "pause_on_dictation": bool(cfg.get("pause_on_dictation", True)),
            "kokoro_ready": all(p.exists() for p in (vp, model, vb, runner)),
            "keys": {p: bool(os.environ.get(f"{p.upper()}_API_KEY")
                             or cfg.get("api_keys", {}).get(p))
                     for p in ("speechify", "elevenlabs", "openai", "openrouter")},
        }))
        return 0
    if args.set_provider:
        if args.set_provider != cfg["provider"]:
            # A voice id belongs to ONE provider — keeping the old one hands
            # e.g. Kokoro a Speechify id and every reading errors. Reset to
            # empty; each provider has a good built-in default.
            cfg["voice"] = ""
        cfg["provider"] = args.set_provider
        save_config(cfg)
        print(f"provider set to {args.set_provider} (voice: default)")
        return 0
    if args.set_speed is not None:
        cfg["speed"] = max(0.5, min(2.0, args.set_speed))
        save_config(cfg)
        print(f"speed set to {cfg['speed']}")
        return 0
    if args.list_voices:
        return list_voices(cfg)
    if args.set_voice:
        cfg["voice"] = args.set_voice
        save_config(cfg)
        print(f"voice set to {args.set_voice} ({cfg['provider']})")
        return 0
    if args.voice:
        cfg["voice"] = args.voice          # this run only; nothing saved
    if args.status:
        show_status(cfg)
        return 0
    if args.length:                                  # how much, not whether
        cfg["auto_read" if cfg["auto_read"] else "auto_was"] = (
            "short" if args.length == "short" else True if cfg["auto_read"] else "on")
        save_config(cfg)
        print(f"reads {'the first lines' if args.length == 'short' else 'the whole reply'}")
        return 0
    if args.auto and args.chat:
        on = args.auto != "off"
        set_chat(cfg, args.chat, on)
        save_config(cfg)
        if not on:                                   # quiet now: what waits, and what is being read
            with queue_lock():
                write_queue([i for i in read_queue() if i.get("session_id") != args.chat])
            if reading_now().get("session") == args.chat:
                stop()
        print(f"auto-read {'on' if on else 'off'} for this chat")
        return 0
    if args.auto:
        cfg.pop("chats", None)                       # for every chat
        if args.auto == "last":
            args.auto = "short" if "short" in (cfg["auto_read"], cfg.get("auto_was")) else "on"
        elif args.auto == "off" and cfg["auto_read"]:
            cfg["auto_was"] = "short" if cfg["auto_read"] == "short" else "on"
        if args.auto != "off":
            cfg.pop("auto_was", None)
        cfg["auto_read"] = "short" if args.auto == "short" else args.auto == "on"
        save_config(cfg)
        if not cfg["auto_read"]:
            clear_queue()                        # off means off for what waits, too
            if reading_now().get("session"):     # and for what is being read by itself
                stop()
        print("auto-read " + ("short — the first lines of every reply will be spoken"
                              if args.auto == "short"
                              else "on — every reply will be spoken" if cfg["auto_read"] else "off"))
        return 0
    if args.set_dictation:
        cfg["pause_on_dictation"] = args.set_dictation == "pause"
        save_config(cfg)
        print(f"when a microphone comes on: {args.set_dictation}")
        return 0

    if args.detach:
        argv = [a for a in sys.argv[1:] if a != "--detach"]
        detach(argv)
        print("reading aloud…")
        # First impressions: the stock Linux voice is espeak, and it is rough.
        # Tell the user the good free voice is one command away — once there.
        if (not IS_MAC and not IS_WIN and cfg["provider"] == "system"
                and not kokoro_paths()[1].exists()):
            print("note: this is the basic Linux system voice — run "
                  "/read-aloud:voice-setup once for a much better free "
                  "neural voice (~340MB, local, no account).")
        return 0

    if args.stdin:
        raw = sys.stdin.read()
    elif args.text:
        raw = args.text
    else:
        t = (pathlib.Path(args.transcript) if args.transcript
             else newest_transcript(args.project))
        if not t or not t.exists():
            print("no transcript found", file=sys.stderr)
            return 1
        raw = last_reply(t)

    limit = int(cfg["max_chars"])
    text = spoken_form(raw, max(limit, STDIN_MAX) if args.stdin else limit)
    if args.first_lines:
        text = first_lines(text, int(cfg.get("auto_sentences", 3)))
    if not text:
        print("nothing to speak", file=sys.stderr)
        return 1
    if args.print_only:
        print(text)
        return 0

    return read_out(text, cfg)


# The opening words of what this process reads, published with its state so a
# panel can find WHICH message is being read and highlight that one, not just
# the newest reply in whatever chat happens to be on screen.
_HEAD = ""

# Which chat's reply this is and when it was said; empty for a reading the
# person started.
_FROM: dict = {}


def read_out(text: str, cfg: dict) -> int:
    """Speak prepared text now, cutting off whatever else is being read."""
    global _HEAD
    _HEAD = text[:300]
    # Claimed before the engine is built, not after: loading a 300MB model or
    # waiting on a cloud voice is exactly the window a second click lands in.
    claim()
    try:
        try:
            synth = make_synth(cfg)
        except SystemExit:                       # no key, or not set up
            if not (_FROM and IS_WIN):
                raise                            # a button shows the reason
            synth = lambda part, out: spare_voice(part, out, cfg)
        if synth is None:
            speak_direct(text, cfg)
        elif IS_WIN:
            play_chunked(text, cfg, never_silent(synth, cfg))
        else:
            play_chunked(text, cfg, synth)
    except Exception as e:                        # noqa: BLE001
        # One plain line, not a traceback: it is shown to the listener as-is.
        release()
        print(f"read-aloud: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
