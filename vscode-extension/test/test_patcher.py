#!/usr/bin/env python3
"""python vscode-extension/test/test_patcher.py

Builds INJECTION from the inject files, checks the v7 marker (with the inject
files' hash) and the wrapping, applies the patch to a fake Claude Code
extension in a temp folder, re-applies, upgrades from v5, from a v6 without a
hash and from a v6 with another hash, reverts, and refuses a FOREIGN patch or
a missing inject file. The fake files are bytes (LF, plus a byte that is not
UTF-8): the patch must only ADD bytes, and revert must give the exact bytes
back. Picks the right copy from a fake home (.cursor, .vscode,
.vscode-server, .obsolete) and patches every copy with --all. Builds the
.vsix too. Everything happens in a temp
copy: the real extension is never touched.
If inject/sky.js does not exist yet, the temp copy gets a placeholder.
"""
import importlib.util
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

HERE = pathlib.Path(__file__).resolve().parent.parent      # vscode-extension/
ROOT = HERE.parent
PATCHER = HERE / "patch-composer-button.py"
NODE = shutil.which("node")

passed = failed = 0


def ok(cond, msg):
    global passed, failed
    print(("PASS " if cond else "FAIL ") + msg)
    if cond:
        passed += 1
    else:
        failed += 1


def load(path: pathlib.Path):
    spec = importlib.util.spec_from_file_location("cra_patcher_" + str(abs(hash(path))), path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# Claude Code's files as bytes: LF only, plus one byte that is not valid
# UTF-8 in each. The patcher must keep every one of them exactly.
ORIG_WV = b"/* stock claude code webview \xff */\nconsole.log('stock');\n"
ORIG_EJ = b"var a=1;/* \xfe */function csp(e){let h=`worker-src ${e.cspSource}`;return h}\n"
CSP_ADDED = b"; connect-src http://127.0.0.1:48777"


def fake_extension(root: pathlib.Path, name: str = "anthropic.claude-code-9.9.9",
                   wv: bytes = ORIG_WV, ej: bytes = ORIG_EJ) -> pathlib.Path:
    ext = root / name
    (ext / "webview").mkdir(parents=True)
    (ext / "webview" / "index.js").write_bytes(wv)
    (ext / "extension.js").write_bytes(ej)
    return ext


def run_home(copy: pathlib.Path, home: pathlib.Path, *args):
    """Run the patcher with a fake home and no CLAUDE_CODE_EXT_DIR."""
    env = {k: v for k, v in os.environ.items() if k != "CLAUDE_CODE_EXT_DIR"}
    env.update(HOME=str(home), USERPROFILE=str(home), PYTHONIOENCODING="utf-8")
    r = subprocess.run([sys.executable, str(copy / "patch-composer-button.py"), *args],
                       capture_output=True, text=True, encoding="utf-8", env=env, timeout=120)
    return r.returncode, (r.stdout + r.stderr)


def lf(b: bytes) -> bytes:
    return b.replace(b"\r\n", b"\n")


def run(copy: pathlib.Path, ext: pathlib.Path, *args):
    env = {**os.environ, "CLAUDE_CODE_EXT_DIR": str(ext), "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run([sys.executable, str(copy / "patch-composer-button.py"), *args],
                       capture_output=True, text=True, encoding="utf-8", env=env, timeout=120)
    return r.returncode, (r.stdout + r.stderr)


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


# The plan page as Claude Code carries it: a template literal in extension.js.
PLAN_TPL = (b"var page=`<!DOCTYPE html>\n<html>\n<head>\n<meta content=\"default-src 'none'; "
            b"script-src 'nonce-{{NONCE}}'; img-src data:;\">\n</head>\n<body>\n<div id=\"content\"></div>\n"
            b"<script nonce=\"{{NONCE}}\">var own=1;</script>\n</body>\n</html>\n`;\n")
PLAN_EJ = ORIG_EJ + PLAN_TPL


def page_of(ext: pathlib.Path) -> str:
    """The plan page as the patched extension.js would hand it to the tab."""
    code = ("const s=require('fs').readFileSync(process.argv[1],'utf8');"
            "const i=s.indexOf('var page=');"
            "process.stdout.write(eval(s.slice(i)+';page'))")
    r = subprocess.run([NODE, "-e", code, str(ext / "extension.js")], capture_output=True, timeout=60)
    return r.stdout.decode("utf-8")


def parses(p: pathlib.Path) -> bool:
    return subprocess.run([NODE, "--check", str(p)], capture_output=True, timeout=60).returncode == 0


def plan_tab(tmp: pathlib.Path, copy: pathlib.Path, m) -> None:
    if not NODE:
        print("(node not found: plan tab checks skipped)")
        return
    root = tmp / "plan"
    ext = fake_extension(root, ej=PLAN_EJ)
    ej, wv = ext / "extension.js", ext / "webview" / "index.js"
    code, out = run(copy, ext)
    patched = ej.read_bytes()
    ok(code == 0 and "plan tab: speaker added" in out, "plan tab: patched: " + out.strip())
    ok(parses(ej), "plan tab: the patched extension.js parses")
    page = page_of(ext)
    want = read(copy / "inject" / "buttons.js").replace("__SERVER__", m.SERVER).rstrip()
    ok(want in page, "plan tab: the page's script is buttons.js, character for character")
    ok("script-src 'nonce-{{NONCE}}'; connect-src http://127.0.0.1:48777; img-src data:;" in page,
       "plan tab: the page may reach the local server, and only that is added to its policy")
    ok(page.count('<script nonce="{{NONCE}}">') == 2 and "var own=1;" in page,
       "plan tab: one nonce'd script added, the page's own kept")

    code, out = run(copy, ext)
    ok(code == 0 and ej.read_bytes() == patched and "plan tab: already added" in out,
       "plan tab: a second run changes nothing")
    code, out = run(copy, ext, "--status")
    ok(code == 0 and "plan tab        : speaker added" in out, "plan tab: --status says so")
    code, out = run(copy, ext, "--revert")
    ok(ej.read_bytes() == PLAN_EJ and wv.read_bytes() == ORIG_WV, "plan tab: --revert gives the originals byte for byte")

    # A copy the previous patcher left: chat patched with the v6 marker, plan page untouched.
    i = PLAN_EJ.index(b"`;return h}")
    v6_ej = PLAN_EJ[:i] + CSP_ADDED + PLAN_EJ[i:]
    ej.write_bytes(v6_ej)
    wv.write_bytes(ORIG_WV + b";/* claude-read-aloud composer v6 0123456789ab */\n")
    (ext / "extension.js.cra-orig").write_bytes(PLAN_EJ)
    (ext / "webview" / "index.js.cra-orig").write_bytes(ORIG_WV)
    code, out = run(copy, ext)
    ok(code == 0 and ej.read_bytes() == patched and wv.read_bytes().count(m.MARKER_ANY) == 1,
       "plan tab: a v6 copy is re-patched from its originals: " + out.strip())

    # An older plan script (another hash) is swapped, not stacked.
    old = patched.replace(m.plan_marker(m.inject_hash(copy / "inject")), m.plan_marker("0123456789ab"))
    ej.write_bytes(old)
    code, out = run(copy, ext, "--status")
    ok("plan tab        : an older version" in out, "plan tab: --status spots an older script")
    code, out = run(copy, ext)
    ok(ej.read_bytes() == patched and ej.read_bytes().count(m.PLAN_MARKER) == 1,
       "plan tab: the older script is replaced, never doubled")

    # No plan page to be found: the chat patch still works.
    bare = fake_extension(root / "bare")
    code, out = run(copy, bare)
    ok(code == 0 and "plan tab: skipped" in out and CSP_ADDED in (bare / "extension.js").read_bytes()
       and m.MARKER_ANY in (bare / "webview" / "index.js").read_bytes(),
       "no plan page: the chat buttons are still patched in")
    code, out = run(copy, bare, "--status")
    ok(code == 0 and "plan tab        : NO" in out, "no plan page: --status says NO and still exits 0")

    # A result node cannot parse: nothing at all is written.
    broken = fake_extension(root / "broken", ej=PLAN_EJ + b"function (\n")
    code, out = run(copy, broken)
    ok(code != 0 and (broken / "extension.js").read_bytes() == PLAN_EJ + b"function (\n"
       and (broken / "webview" / "index.js").read_bytes() == ORIG_WV
       and not list(broken.rglob("*.cra-orig")),
       "fails node --check: refused, both files untouched, no backups: " + out.strip())


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="cra-patcher-"))
    try:
        # --- a temp copy of the companion: patcher + inject files
        copy = tmp / "companion"
        (copy / "inject").mkdir(parents=True)
        shutil.copy2(PATCHER, copy / "patch-composer-button.py")
        shutil.copy2(HERE / "inject" / "buttons.js", copy / "inject" / "buttons.js")
        real_sky = HERE / "inject" / "sky.js"
        if real_sky.exists():
            shutil.copy2(real_sky, copy / "inject" / "sky.js")
            print("(using the real inject/sky.js)")
        else:
            (copy / "inject" / "sky.js").write_text(
                "(function () { var SERVER = '__SERVER__'; window.__craSkyPlaceholder = SERVER; })();\n",
                encoding="utf-8")
            print("(inject/sky.js not written yet: using a placeholder in the temp copy)")

        m = load(copy / "patch-composer-button.py")
        h = m.inject_hash(copy / "inject")
        mark = m.marker(h)
        ok(re.fullmatch(r"/\* claude-read-aloud composer v7 [0-9a-f]{12} \*/", mark) is not None,
           "patcher marker is v7 plus 12 hex characters: " + mark)
        raw = (copy / "inject" / "buttons.js").read_bytes() + (copy / "inject" / "sky.js").read_bytes()
        ok(h == hashlib.sha256(raw).hexdigest()[:12], "the hash is sha256(buttons.js + sky.js raw bytes)[:12]")
        ok(m.MARKER_ANY == b"/* claude-read-aloud composer", "MARKER_ANY is unchanged (as bytes)")
        ext_js = read(HERE / "extension.js")
        ok("'claude-read-aloud composer v7'" in ext_js, "extension.js marker is v7")
        ok(not hasattr(m, "INJECTION"), "INJECTION is built on demand, not at import (revert works without inject files)")

        # One changed byte in sky.js gives another marker.
        copy2 = tmp / "companion2"
        shutil.copytree(copy, copy2)
        sky_raw = bytearray((copy2 / "inject" / "sky.js").read_bytes())
        i = sky_raw.index(b" ")
        sky_raw[i:i + 1] = b"\t"
        (copy2 / "inject" / "sky.js").write_bytes(bytes(sky_raw))
        mark2 = m.marker(m.inject_hash(copy2 / "inject"))
        ok(mark2 != mark and len(mark2) == len(mark), "one changed byte in sky.js changes the marker: " + mark2)
        ok(m.build_injection(copy2 / "inject").startswith(mark2 + "\n"), "build_injection uses the same hash as inject_hash")

        inj = m.build_injection(copy / "inject")
        buttons = read(copy / "inject" / "buttons.js").replace("__SERVER__", m.SERVER)
        sky = read(copy / "inject" / "sky.js").replace("__SERVER__", m.SERVER)
        ok(inj.startswith(mark + "\n"), "INJECTION starts with the hashed v7 marker")
        ok(buttons.rstrip() in inj and sky.rstrip() in inj, "INJECTION holds buttons.js and sky.js")
        ok(inj.index(buttons.rstrip()) < inj.index(sky.rstrip()), "buttons.js comes before sky.js")
        ok("__SERVER__" not in inj and inj.count("http://127.0.0.1:48777") >= 1, "__SERVER__ replaced with the local server")
        ok(inj.count("(function () { try {\n") == 2 and inj.count("} catch (e) { try { console.warn('[claude-read-aloud]") == 2,
           "each part wrapped in its own function with its own try/catch")
        ok("})();\n\n;(function () { try {" in inj, 'parts joined by "\\n;"')

        # buttons.js is today's v5 script, byte for byte (apart from living in its own file)
        src = read(PATCHER)
        ok('r"""' not in src and "var SERVER = '__SERVER__';" not in src, "the script no longer lives inside the patcher")
        if NODE:
            r = subprocess.run([NODE, "--check", "-"], input=inj, capture_output=True, text=True, timeout=60)
            ok(r.returncode == 0, "INJECTION parses as JavaScript (node --check)")

            # one part failing cannot stop the other
            iso = tmp / "iso"
            iso.mkdir()
            (iso / "buttons.js").write_text("throw new Error('buttons boom');\n", encoding="utf-8")
            (iso / "sky.js").write_text("globalThis.skyRan = true; // ends in a comment", encoding="utf-8")
            code = m.build_injection(iso)
            probe = ("const vm=require('vm');const c={console:{warn(){c.warned=(c.warned||0)+1}}};vm.createContext(c);"
                     "vm.runInContext(require('fs').readFileSync(0,'utf8'),c);"
                     "process.stdout.write(String(c.skyRan)+','+c.warned)")
            r = subprocess.run([NODE, "-e", probe], input=code, capture_output=True, text=True, timeout=60)
            ok(r.returncode == 0 and r.stdout == "true,1",
               "a throwing buttons.js does not stop sky.js (and a trailing // comment is safe): " + (r.stdout or r.stderr[-200:]))

            (iso / "sky.js").write_text("function (", encoding="utf-8")
            try:
                m.build_injection(iso)
                ok(False, "a sky.js that does not parse is refused")
            except m.InjectError as e:
                ok("do not parse" in str(e), "a sky.js that does not parse is refused: " + str(e)[:90])
        else:
            print("(node not on PATH: syntax checks skipped)")

        # --- apply to a fake Claude Code
        ext = fake_extension(tmp / "exts")
        wv, ej = ext / "webview" / "index.js", ext / "extension.js"
        orig_wv_bytes, orig_ej_bytes = wv.read_bytes(), ej.read_bytes()
        injb, markb = inj.encode("utf-8"), mark.encode("ascii")
        code, out = run(copy, ext)
        ok(code == 0, "apply exits 0: " + out.strip().splitlines()[-1])
        new_wv, new_ej = wv.read_bytes(), ej.read_bytes()
        ok(new_wv.startswith(ORIG_WV) and new_wv == ORIG_WV + b";" + injb and new_wv.count(markb) == 1
           and new_wv.count(m.MARKER_ANY) == 1,
           "webview/index.js = the original bytes, exactly, + ; + INJECTION")
        ok(b"\r" not in new_wv and b"\r" not in new_ej, "no \\r is added to either file")
        ok(b"\xff" in new_wv and b"\xfe" in new_ej and b"\xef\xbf\xbd" not in new_wv + new_ej,
           "a byte that is not UTF-8 is kept, not turned into U+FFFD")
        i = ORIG_EJ.index(b"`;return")
        ok(len(new_ej) - len(ORIG_EJ) == len(CSP_ADDED) and new_ej == ORIG_EJ[:i] + CSP_ADDED + ORIG_EJ[i:],
           "extension.js: exactly one CSP insertion, nothing else changed")
        ok(wv.with_suffix(".js.cra-orig").read_bytes() == ORIG_WV
           and ej.with_suffix(".js.cra-orig").read_bytes() == ORIG_EJ,
           ".cra-orig backups hold the original bytes")
        code, out = run(copy, ext, "--status")
        ok(code == 0 and "button injected : yes" in out, "--status says applied")
        before = wv.read_bytes()
        code, out = run(copy, ext)
        ok(code == 0 and "already injected" in out and wv.read_bytes() == before, "re-apply is a no-op")
        code, out = run(copy, ext, "--revert")
        ok(code == 0 and wv.read_bytes() == ORIG_WV and ej.read_bytes() == ORIG_EJ,
           "--revert restores the exact original bytes")
        run(copy, ext)

        # --- newer inject files (another hash): the old injection goes, one new one comes
        code, out = run(copy2, ext, "--status")
        ok(code == 1 and "older version" in out, "--status from newer inject files calls the patch older")
        code, out = run(copy2, ext)
        txt = wv.read_bytes()
        mark2b = mark2.encode("ascii")
        ok(code == 0 and "older button removed" in out and txt.count(mark2b) == 1 and markb not in txt
           and txt.count(m.MARKER_ANY) == 1 and txt.count(b"(function () { try {\n") == 2
           and txt.startswith(ORIG_WV.rstrip() + b"\n;" + mark2b) and txt.startswith(ORIG_WV),
           "applying over an older-hash patch: exactly one marker and one injection")
        code, out = run(copy2, ext, "--status")
        ok(code == 0 and "button injected : yes" in out, "--status: the new hash is applied")
        code, out = run(copy2, ext, "--revert")
        ok(code == 0 and wv.read_bytes() == orig_wv_bytes and ej.read_bytes() == orig_ej_bytes,
           "--revert after the upgrade restores the original bytes")

        # --- a v6 patch from before the hash (what is installed today) counts as older
        run(copy, ext)
        wv.write_bytes(ORIG_WV.rstrip() + b"\n;/* claude-read-aloud composer v6 */\n(function () { try {\nstale_v6();\n} catch (e) {} })();\n")
        code, out = run(copy, ext, "--status")
        ok(code == 1 and "older version" in out, "--status: a v6 without a hash is older")
        code, out = run(copy, ext)
        txt = wv.read_bytes()
        ok(code == 0 and b"stale_v6();" not in txt and txt.count(m.MARKER_ANY) == 1 and txt.count(markb) == 1
           and txt.count(b"(function () { try {\n") == 2,
           "a v6 without a hash is replaced once from the backup")
        # Same hash text with an older hash, and a backup that is itself patched: refuse, change nothing.
        bak = wv.with_suffix(".js.cra-orig")
        good_bak = bak.read_bytes()
        bak.write_bytes(ORIG_WV + b";/* claude-read-aloud composer v5 */\n")
        wv.write_bytes(ORIG_WV.rstrip() + b"\n;/* claude-read-aloud composer v7 0123456789ab */\n")
        ej.write_bytes(ORIG_EJ)
        before_wv = wv.read_bytes()
        code, out = run(copy, ext)
        ok(code != 0 and "backup itself" in out and wv.read_bytes() == before_wv and ej.read_bytes() == ORIG_EJ,
           "a backup that holds an injection: refused before the CSP is touched")
        bak.write_bytes(good_bak)
        ej.with_suffix(".js.cra-orig").write_bytes(orig_ej_bytes)
        ej.write_bytes(orig_ej_bytes)
        wv.write_bytes(good_bak)

        # --- what an older (text-mode) patcher left on Windows: both files
        # rewritten with CRLF, an older hash in the webview, clean backups.
        # Applying again puts back the exact original bytes plus our additions.
        run(copy, ext, "--revert")
        run(copy, ext)
        crlf = lambda b: b.replace(b"\n", b"\r\n")
        wv.write_bytes(crlf(ORIG_WV.rstrip() + b"\n;/* claude-read-aloud composer v7 0123456789ab */\n(function(){})();\n"))
        ej.write_bytes(crlf(ej.read_bytes()))
        code, out = run(copy, ext)
        i = ORIG_EJ.index(b"`;return")
        ok(code == 0 and wv.read_bytes() == ORIG_WV + b";" + injb and ej.read_bytes() == ORIG_EJ[:i] + CSP_ADDED + ORIG_EJ[i:]
           and "rebuilt from the original" in out,
           "a text-mode patch (CRLF everywhere) is replaced by the original bytes + our additions: "
           + next((x.strip() for x in out.splitlines() if "csp" in x), ""))
        code, out = run(copy, ext)
        ok(code == 0 and "csp     : already widened" in out and "already injected" in out, "and then applying again changes nothing")
        # A widened extension.js that differs from the backup in more than
        # line endings is never "rebuilt": it is left exactly as it is.
        other = ej.read_bytes() + b"// not the backup's build\n"
        ej.write_bytes(other)
        wv.write_bytes(ORIG_WV.rstrip() + b"\n;/* claude-read-aloud composer v7 0123456789ab */\n(function(){})();\n")
        code, out = run(copy, ext)
        ok(code == 0 and ej.read_bytes() == other and "csp     : already widened" in out,
           "an extension.js that differs from its backup in more than line endings is left alone")
        ej.write_bytes(ORIG_EJ[:i] + CSP_ADDED + ORIG_EJ[i:])

        # --- upgrade from v5: the old block goes, the new one comes once
        wv.write_bytes(ORIG_WV.rstrip() + b"\n;/* claude-read-aloud composer v5 */\n(function(){})();\n")
        code, out = run(copy, ext, "--status")
        ok(code == 1 and "older version" in out, "--status spots the v5 injection")
        code, out = run(copy, ext)
        txt = wv.read_bytes()
        ok(code == 0 and b"composer v5" not in txt and txt.count(markb) == 1 and "older button removed" in out,
           "v5 is replaced by v6 from the backup")

        # --- revert
        code, out = run(copy, ext, "--revert")
        ok(code == 0 and wv.read_bytes() == ORIG_WV and ej.read_bytes() == ORIG_EJ, "--revert restores both files exactly")

        # --- missing inject file: clear error, nothing touched
        (copy / "inject" / "sky.js").rename(copy / "inject" / "sky.js.away")
        code, out = run(copy, ext)
        ok(code != 0 and "inject file missing" in out and "sky.js" in out, "missing sky.js: clear error: " + out.strip()[-110:])
        ok(wv.read_bytes() == ORIG_WV and ej.read_bytes() == ORIG_EJ, "missing sky.js: both files untouched (CSP too)")
        code, out = run(copy, ext, "--status")
        ok(code == 1, "--status still works without inject files")
        run(copy2, ext)
        code, out = run(copy, ext, "--status")
        ok(code == 0 and "version not checked" in out, "--status without inject files accepts any v6 (quietly): " + out.strip().splitlines()[1])
        run(copy, ext, "--revert")
        code, out = run(copy, ext, "--revert")
        ok(code == 0, "--revert still works without inject files")
        (copy / "inject" / "sky.js.away").rename(copy / "inject" / "sky.js")

        # --- FOREIGN patch present: refuse
        wv.write_bytes(ORIG_WV + b"/* claude-tts-button */\n")
        foreign = wv.read_bytes()
        code, out = run(copy, ext)
        ok(code != 0 and "claude-tts-button" in out and wv.read_bytes() == foreign and ej.read_bytes() == ORIG_EJ,
           "refuses when a FOREIGN patch is present, changes nothing")
        code, out = run(copy, ext, "--status")
        ok(code == 2, "--status exits 2 on a FOREIGN patch")
        wv.write_bytes(ORIG_WV)

        # --- odd originals: CRLF, no final newline, a renamed CSP variable
        for label, owv, oej, at in (
            ("CRLF file", b"a();\r\nb();\r\n", b"x=`worker-src ${e.cspSource}`;\r\n", b"`;\r\n"),
            ("no final newline", b"a();//# sourceMappingURL=index.js.map", ORIG_EJ, b"`;return"),
            ("renamed CSP variable", ORIG_WV, b"let q=`worker-src ${t.cspSource}`;\n", b"`;\n"),
        ):
            odd = fake_extension(tmp / ("odd-" + label.replace(" ", "-")), wv=owv, ej=oej)
            code, out = run(copy, odd)
            nwv, nej = (odd / "webview" / "index.js").read_bytes(), (odd / "extension.js").read_bytes()
            k = oej.index(at)
            ok(code == 0 and nwv.startswith(owv) and nwv.endswith(injb) and len(nwv) - len(owv) <= len(injb) + 2
               and nwv.count(b"\r") == owv.count(b"\r") and nej == oej[:k] + CSP_ADDED + oej[k:],
               label + ": original bytes kept as a prefix, one CSP insertion: " + out.strip().splitlines()[-1])
            code, out = run(copy, odd, "--revert")
            ok(code == 0 and (odd / "webview" / "index.js").read_bytes() == owv
               and (odd / "extension.js").read_bytes() == oej, label + ": --revert gives the exact bytes back")

        # --- which copy: a fake home with four copies
        home = tmp / "home"
        exts = {}
        for rel, ver in ((".cursor", "2.1.99"), (".cursor", "2.1.345"), (".vscode", "2.1.310"),
                         (".vscode-server", "2.1.167")):
            exts[(rel, ver)] = fake_extension(home / rel / "extensions", "anthropic.claude-code-" + ver + "-win32-x64")
        copies = m.find_copies(home)
        ok(len(copies) == 4 and m.choose(copies).path == exts[(".cursor", "2.1.345")],
           "picks .cursor 2.1.345 (numbers, not text: 345 > 99; .cursor before .vscode and the server)")
        code, out = run_home(copy, home, "--status")
        listed = [ln for ln in out.splitlines() if "anthropic.claude-code-" in ln and ("*" in ln[:4] or ln.startswith("    "))]
        chosen = [ln for ln in out.splitlines() if ln.lstrip().startswith("* ")]
        ok(len(listed) == 4 and all(v in out for v in ("2.1.99", "2.1.345", "2.1.310", "2.1.167"))
           and len(chosen) == 1 and "2.1.345" in chosen[0] and "Cursor" in chosen[0]
           and "VS Code Server" in out and "not patched" in out,
           "--status lists all four copies and marks the chosen one")
        code, out = run_home(copy, home)
        ok(code == 0 and "2.1.345" in out
           and (exts[(".cursor", "2.1.345")] / "webview" / "index.js").read_bytes().count(m.MARKER_ANY) == 1
           and (exts[(".vscode", "2.1.310")] / "webview" / "index.js").read_bytes() == ORIG_WV,
           "apply without --all changes only the chosen copy")
        code, out = run_home(copy, home, "--all")
        ok(code == 0 and all((e / "webview" / "index.js").read_bytes().count(m.MARKER_ANY) == 1
                             and CSP_ADDED in (e / "extension.js").read_bytes() for e in exts.values()),
           "--all patches every copy, once each")
        code, out = run_home(copy, home, "--status", "--all")
        ok(code == 0 and out.count("button injected : yes") == 4, "--status --all: every copy is patched")
        code, out = run_home(copy, home, "--revert", "--all")
        ok(code == 0 and all((e / "webview" / "index.js").read_bytes() == ORIG_WV
                             and (e / "extension.js").read_bytes() == ORIG_EJ for e in exts.values()),
           "--revert --all restores every copy's exact bytes")
        # .obsolete: VS Code marks a replaced copy there before deleting it.
        (home / ".cursor" / "extensions" / ".obsolete").write_text(
            '{"anthropic.claude-code-2.1.345-win32-x64": true}', encoding="utf-8")
        copies = m.find_copies(home)
        ok(len(copies) == 3 and m.choose(copies).path == exts[(".cursor", "2.1.99")],
           "a name in .obsolete is skipped (then .cursor 2.1.99: the first folder with a copy wins)")
        # Same rule as the companion's find-claude-code.js (folder order, then version).
        ok([r for r, _ in m.DESKTOP_BASES + m.SERVER_BASES]
           == [".cursor", ".vscode", ".vscode-insiders", ".cursor-server", ".vscode-server"],
           "folders are looked at in the same order as find-claude-code.js")
        only_server = tmp / "home2"
        srv = fake_extension(only_server / ".vscode-server" / "extensions", "anthropic.claude-code-2.1.167")
        (only_server / ".vscode-server" / "extensions" / "not-claude").mkdir()
        copies = m.find_copies(only_server)
        ok(len(copies) == 1 and m.choose(copies).path == srv, "with only .vscode-server, picks it")
        code, out = run_home(copy, tmp / "empty-home", "--status")
        ok(code != 0 and "No Claude Code" in out, "no copy at all: a plain message")

        plan_tab(tmp, copy, m)

        # --- the .vsix builder ships the inject files and leaves tests out
        pkg_copy = tmp / "pkg"
        shutil.copytree(HERE, pkg_copy, ignore=shutil.ignore_patterns("dist", "__pycache__", "*.vsix"))
        shutil.copy2(ROOT / "NOTICE", tmp / "NOTICE")        # the repo root's credits, beside the folder
        if not (pkg_copy / "inject" / "sky.js").exists():
            shutil.copy2(copy / "inject" / "sky.js", pkg_copy / "inject" / "sky.js")
        out_vsix = tmp / "out" / "claude-read-aloud-button.vsix"
        r = subprocess.run([sys.executable, str(HERE / "tools" / "build_vsix.py"), "--src", str(pkg_copy),
                            "--out", str(out_vsix)], capture_output=True, text=True, timeout=120)
        ok(r.returncode == 0 and out_vsix.exists(), "build_vsix.py builds a .vsix")
        if out_vsix.exists():
            with zipfile.ZipFile(out_vsix) as z:
                names = set(z.namelist())
                man = z.read("extension.vsixmanifest").decode("utf-8")
                lic = z.read("extension/LICENSE.txt").decode("utf-8") if "extension/LICENSE.txt" in names else ""
                notice = z.read("extension/NOTICE.txt") if "extension/NOTICE.txt" in names else b""
            want = {"extension.vsixmanifest", "[Content_Types].xml", "extension/package.json",
                    "extension/extension.js", "extension/live-server.js", "extension/find-plugin.js",
                    "extension/find-claude-code.js", "extension/uninstall.js",
                    "extension/patch-composer-button.py", "extension/inject/buttons.js",
                    "extension/inject/sky.js", "extension/icon.png", "extension/readme.md", "extension/LICENSE.txt",
                    "extension/NOTICE.txt"}
            ok(want <= names, "vsix has every shipped file: missing " + str(sorted(want - names)))
            ok(not any("/test/" in n or "/tools/" in n or "__pycache__" in n for n in names), "vsix leaves out test/, tools/, caches")
            ver = json.loads(read(HERE / "package.json"))["version"]
            ok(f'Id="claude-read-aloud-button" Version="{ver}" Publisher="MichaelGifford"' in man,
               f"manifest: same name and publisher, version {ver} (from package.json)")
            ok("Michael Gifford" in lic and "parikshit10000" in lic, "LICENSE.txt names both copyright holders")
            # As bytes, with \r\n read as \n on both sides: a checkout may
            # give either line ending, and that is not a difference.
            ok(lf(notice) == lf((ROOT / "NOTICE").read_bytes()) and b"Magic UI" in notice,
               "NOTICE.txt is the repo's credits")
        ok(lf((HERE / "LICENSE").read_bytes()) == lf((ROOT / "LICENSE").read_bytes()),
           "vscode-extension/LICENSE matches the root LICENSE")
        lonely = tmp / "alone" / "pkg3"
        shutil.copytree(pkg_copy, lonely)
        r = subprocess.run([sys.executable, str(HERE / "tools" / "build_vsix.py"), "--src", str(lonely),
                            "--out", str(tmp / "out3.vsix")], capture_output=True, text=True, timeout=120)
        ok(r.returncode != 0 and "NOTICE" in (r.stdout + r.stderr), "build_vsix.py refuses without the credits (NOTICE)")
        no_sky = tmp / "pkg2"
        shutil.copytree(pkg_copy, no_sky)
        (no_sky / "inject" / "sky.js").unlink()
        r = subprocess.run([sys.executable, str(HERE / "tools" / "build_vsix.py"), "--src", str(no_sky),
                            "--out", str(tmp / "out2.vsix")], capture_output=True, text=True, timeout=120)
        ok(r.returncode != 0 and "sky.js" in (r.stdout + r.stderr), "build_vsix.py refuses without inject/sky.js")
        # A write that dies half way (disk full, the editor killed, or a second
        # window patching at the same moment) must never leave half a file.
        torn = fake_extension(tmp / "torn")
        real_write = pathlib.Path.write_bytes

        def half(self, data):
            if self.name.startswith("index.js") and "cra-orig" not in self.name:
                real_write(self, data[:len(data) // 2])
                raise OSError("disk full")
            return real_write(self, data)

        pathlib.Path.write_bytes = half
        try:
            load(PATCHER).apply(torn)
            died = False
        except OSError:
            died = True
        finally:
            pathlib.Path.write_bytes = real_write
        ok(died and (torn / "webview" / "index.js").read_bytes() == ORIG_WV,
           "a write that dies half way leaves Claude Code's webview file whole")
        ok(not list((torn / "webview").glob("*.cra-tmp")), "and no temp file behind")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n{failed} FAILED, {passed} passed" if failed else f"\nall {passed} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
