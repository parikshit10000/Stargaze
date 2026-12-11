#!/usr/bin/env python3
"""python vscode-extension/test/test_patcher.py

Builds INJECTION from the inject files, checks the v6 marker (with the inject
files' hash) and the wrapping, applies the patch to a fake Claude Code
extension in a temp folder, re-applies, upgrades from v5, from a v6 without a
hash and from a v6 with another hash, reverts, and refuses a FOREIGN patch or
a missing inject file. Builds the .vsix too. Everything happens in a temp
copy: the real extension is never touched.
If inject/sky.js does not exist yet, the temp copy gets a placeholder.
"""
import importlib.util
import hashlib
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


ORIG_WV = "/* stock claude code webview */\nconsole.log('stock');\n"
ORIG_EJ = "var a=1;function csp(e){let h=`worker-src ${e.cspSource}`;return h}\n"


def fake_extension(root: pathlib.Path) -> pathlib.Path:
    ext = root / "anthropic.claude-code-9.9.9"
    (ext / "webview").mkdir(parents=True)
    (ext / "webview" / "index.js").write_text(ORIG_WV, encoding="utf-8")
    (ext / "extension.js").write_text(ORIG_EJ, encoding="utf-8")
    return ext


def run(copy: pathlib.Path, ext: pathlib.Path, *args):
    env = {**os.environ, "CLAUDE_CODE_EXT_DIR": str(ext), "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run([sys.executable, str(copy / "patch-composer-button.py"), *args],
                       capture_output=True, text=True, encoding="utf-8", env=env, timeout=120)
    return r.returncode, (r.stdout + r.stderr)


def read(p: pathlib.Path) -> str:
    return p.read_text(encoding="utf-8")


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
        ok(re.fullmatch(r"/\* claude-read-aloud composer v6 [0-9a-f]{12} \*/", mark) is not None,
           "patcher marker is v6 plus 12 hex characters: " + mark)
        raw = (copy / "inject" / "buttons.js").read_bytes() + (copy / "inject" / "sky.js").read_bytes()
        ok(h == hashlib.sha256(raw).hexdigest()[:12], "the hash is sha256(buttons.js + sky.js raw bytes)[:12]")
        ok(m.MARKER_ANY == "/* claude-read-aloud composer", "MARKER_ANY is unchanged")
        ext_js = read(HERE / "extension.js")
        ok("'claude-read-aloud composer v6'" in ext_js, "extension.js marker is v6")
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
        ok(inj.startswith(mark + "\n"), "INJECTION starts with the hashed v6 marker")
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
        code, out = run(copy, ext)
        ok(code == 0, "apply exits 0: " + out.strip().splitlines()[-1])
        ok(read(wv).startswith(ORIG_WV.rstrip()) and read(wv).endswith(inj) and read(wv).count(mark) == 1
           and read(wv).count(m.MARKER_ANY) == 1,
           "webview/index.js = original + \\n; + INJECTION")
        ok("connect-src http://127.0.0.1:48777" in read(ej), "CSP widened with connect-src")
        ok(read(wv.with_suffix(".js.cra-orig")) == ORIG_WV and read(ej.with_suffix(".js.cra-orig")) == ORIG_EJ,
           ".cra-orig backups hold the originals")
        code, out = run(copy, ext, "--status")
        ok(code == 0 and "button injected : yes" in out, "--status says applied")
        before = read(wv)
        code, out = run(copy, ext)
        ok(code == 0 and "already injected" in out and read(wv) == before, "re-apply is a no-op")

        # --- newer inject files (another hash): the old injection goes, one new one comes
        code, out = run(copy2, ext, "--status")
        ok(code == 1 and "older version" in out, "--status from newer inject files calls the patch older")
        code, out = run(copy2, ext)
        txt = read(wv)
        ok(code == 0 and "older button removed" in out and txt.count(mark2) == 1 and mark not in txt
           and txt.count(m.MARKER_ANY) == 1 and txt.count("(function () { try {\n") == 2
           and txt.startswith(ORIG_WV.rstrip() + "\n;" + mark2),
           "applying over an older-hash patch: exactly one marker and one injection")
        code, out = run(copy2, ext, "--status")
        ok(code == 0 and "button injected : yes" in out, "--status: the new hash is applied")
        code, out = run(copy2, ext, "--revert")
        ok(code == 0 and wv.read_bytes() == orig_wv_bytes and ej.read_bytes() == orig_ej_bytes,
           "--revert after the upgrade restores the original bytes")

        # --- a v6 patch from before the hash (what is installed today) counts as older
        run(copy, ext)
        wv.write_text(ORIG_WV.rstrip() + "\n;/* claude-read-aloud composer v6 */\n(function () { try {\nold();\n} catch (e) {} })();\n",
                      encoding="utf-8")
        code, out = run(copy, ext, "--status")
        ok(code == 1 and "older version" in out, "--status: a v6 without a hash is older")
        code, out = run(copy, ext)
        txt = read(wv)
        ok(code == 0 and "old();" not in txt and txt.count(m.MARKER_ANY) == 1 and txt.count(mark) == 1
           and txt.count("(function () { try {\n") == 2,
           "a v6 without a hash is replaced once from the backup")
        # Same hash text with an older hash, and a backup that is itself patched: refuse, change nothing.
        bak = wv.with_suffix(".js.cra-orig")
        good_bak = bak.read_bytes()
        bak.write_text(ORIG_WV + ";/* claude-read-aloud composer v5 */\n", encoding="utf-8")
        wv.write_text(ORIG_WV.rstrip() + "\n;/* claude-read-aloud composer v6 0123456789ab */\n", encoding="utf-8")
        ej.write_bytes(ORIG_EJ.encode("utf-8"))
        before_wv = wv.read_bytes()
        code, out = run(copy, ext)
        ok(code != 0 and "backup itself" in out and wv.read_bytes() == before_wv and ej.read_bytes() == ORIG_EJ.encode("utf-8"),
           "a backup that holds an injection: refused before the CSP is touched")
        bak.write_bytes(good_bak)
        ej.with_suffix(".js.cra-orig").write_bytes(orig_ej_bytes)
        ej.write_bytes(orig_ej_bytes)
        wv.write_bytes(good_bak)

        # --- upgrade from v5: the old block goes, the new one comes once
        wv.write_text(ORIG_WV.rstrip() + "\n;/* claude-read-aloud composer v5 */\n(function(){})();\n", encoding="utf-8")
        code, out = run(copy, ext, "--status")
        ok(code == 1 and "older version" in out, "--status spots the v5 injection")
        code, out = run(copy, ext)
        txt = read(wv)
        ok(code == 0 and "composer v5" not in txt and txt.count(mark) == 1 and "older button removed" in out,
           "v5 is replaced by v6 from the backup")

        # --- revert
        code, out = run(copy, ext, "--revert")
        ok(code == 0 and read(wv) == ORIG_WV and read(ej) == ORIG_EJ, "--revert restores both files exactly")

        # --- missing inject file: clear error, nothing touched
        (copy / "inject" / "sky.js").rename(copy / "inject" / "sky.js.away")
        code, out = run(copy, ext)
        ok(code != 0 and "inject file missing" in out and "sky.js" in out, "missing sky.js: clear error: " + out.strip()[-110:])
        ok(read(wv) == ORIG_WV and read(ej) == ORIG_EJ, "missing sky.js: both files untouched (CSP too)")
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
        wv.write_text(ORIG_WV + "/* claude-tts-button */\n", encoding="utf-8")
        foreign = read(wv)
        code, out = run(copy, ext)
        ok(code != 0 and "claude-tts-button" in out and read(wv) == foreign and read(ej) == ORIG_EJ,
           "refuses when a FOREIGN patch is present, changes nothing")
        code, out = run(copy, ext, "--status")
        ok(code == 2, "--status exits 2 on a FOREIGN patch")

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
                notice = z.read("extension/NOTICE.txt").decode("utf-8") if "extension/NOTICE.txt" in names else ""
            want = {"extension.vsixmanifest", "[Content_Types].xml", "extension/package.json",
                    "extension/extension.js", "extension/live-server.js", "extension/find-plugin.js",
                    "extension/patch-composer-button.py", "extension/inject/buttons.js",
                    "extension/inject/sky.js", "extension/icon.png", "extension/readme.md", "extension/LICENSE.txt",
                    "extension/NOTICE.txt"}
            ok(want <= names, "vsix has every shipped file: missing " + str(sorted(want - names)))
            ok(not any("/test/" in n or "/tools/" in n or "__pycache__" in n for n in names), "vsix leaves out test/, tools/, caches")
            ok('Id="claude-read-aloud-button" Version="0.4.0" Publisher="MichaelGifford"' in man,
               "manifest: same name and publisher, version 0.4.0")
            ok("Michael Gifford" in lic and "parikshit10000" in lic, "LICENSE.txt names both copyright holders")
            ok(notice == read(ROOT / "NOTICE") and "Magic UI" in notice, "NOTICE.txt is the repo's credits")
        ok(read(HERE / "LICENSE") == read(ROOT / "LICENSE"), "vscode-extension/LICENSE matches the root LICENSE")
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
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print(f"\n{failed} FAILED, {passed} passed" if failed else f"\nall {passed} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
