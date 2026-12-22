"""A plan is heard: what the ExitPlanMode hook queues. No network, no audio.

    python tests/test_plan.py
"""
import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import speak  # noqa: E402

PLAN = """# Faster search

## Context
Search is slow. It scans every file. A third sentence nobody needs.

## Step 1: build the index
Edit `scripts/index.py`.

```sh
# not a heading
```

## Step 2: use it
Words that stay on screen.
"""


class PlanHookTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = pathlib.Path(tmp.name)
        self.cfg = dict(speak.DEFAULTS, auto_read=True)
        self.detached = []
        patches = {name: self.dir / name.lower()
                   for name in ("PIDFILE", "STATEFILE", "QUEUEFILE", "QUEUELOCK",
                                "DRAINFILE", "PLANSEENFILE")}
        patches.update(load_config=lambda: dict(self.cfg), detach=self.detached.append)
        for name, value in patches.items():
            p = mock.patch.object(speak, name, value)
            p.start()
            self.addCleanup(p.stop)

    def hook(self, tool_input, session="s1", raw=None):
        """Run the hook as Claude Code does; it must say nothing and exit 0."""
        event = raw if raw is not None else json.dumps(
            {"session_id": session, "cwd": "/w/my-app", "tool_name": "ExitPlanMode",
             "tool_input": tool_input})
        out = io.StringIO()
        with mock.patch.object(speak, "_stdin_text", lambda: event), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(speak.hook_plan_mode(), 0)
        self.assertEqual(out.getvalue(), "")

    def queued(self):
        return [i["text"] for i in speak.read_queue()]

    def test_the_main_points_are_queued_and_a_worker_starts(self):
        self.hook({"plan": PLAN})
        self.assertEqual(self.queued(), [
            "Faster search. Search is slow. It scans every file. "
            "Step 1: build the index. Step 2: use it."])
        self.assertEqual(self.detached, [["--drain"]])

    def test_the_file_is_read_when_the_call_carries_no_plan(self):
        path = self.dir / "plan.md"
        path.write_text(PLAN, encoding="utf-8")
        self.hook({"planFilePath": str(path)})
        self.assertIn("Faster search.", self.queued()[0])

    def test_auto_read_off_queues_nothing(self):
        self.cfg["auto_read"] = False
        self.hook({"plan": PLAN})
        self.assertEqual((self.queued(), self.detached), ([], []))

    def test_an_unchanged_plan_is_read_once_per_chat(self):
        self.hook({"plan": PLAN})
        self.hook({"plan": PLAN})
        self.assertEqual(len(self.queued()), 1)
        self.hook({"plan": PLAN}, session="s2")
        self.hook({"plan": PLAN + "\n## Step 3: test it\n"})
        self.assertEqual(len(self.queued()), 3)

    def test_a_long_plan_stays_about_half_a_minute(self):
        long = "# Big\n" + "".join(f"## Part number {i} of a very long plan\n" for i in range(60))
        self.hook({"plan": long})
        said = self.queued()[0]
        self.assertLess(len(said), 600)
        self.assertRegex(said, r"And \d+ more parts\.$")

    def test_a_plan_with_no_headings_reads_its_opening(self):
        self.hook({"plan": "First do this. Then that. Then the other. And more. And more."})
        self.assertEqual(self.queued(), ["First do this. Then that. Then the other."])

    def test_junk_and_a_missing_file_are_harmless(self):
        self.hook(None, raw="not json")
        self.hook({})
        self.hook({"planFilePath": str(self.dir / "gone.md")})
        self.assertEqual(self.queued(), [])

    def test_the_real_command_is_silent_and_succeeds(self):
        env = dict(os.environ, APPDATA=str(self.dir), XDG_CONFIG_HOME=str(self.dir))
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "speak.py"), "--hook-plan"],
                           input=b"{}", capture_output=True, env=env, timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, b""))

    def test_text_sent_by_a_button_is_read_past_the_auto_read_cap(self):
        env = dict(os.environ, APPDATA=str(self.dir), XDG_CONFIG_HOME=str(self.dir))
        text = "This is a sentence of a long plan. " * 500 + "The very end."
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "speak.py"), "--stdin", "--print"],
                           input=text.encode(), capture_output=True, env=env, timeout=30)
        self.assertTrue(r.stdout.decode().strip().endswith("The very end."), r.stderr)

    def test_the_plugin_hooks_the_plan_tool(self):
        hooks = json.loads((ROOT / "hooks" / "hooks.json").read_text())["hooks"]
        entry, ask = hooks["PreToolUse"]
        self.assertEqual(ask["matcher"], "AskUserQuestion")
        self.assertIn("--hook-fail", hooks["StopFailure"][0]["hooks"][0]["command"])
        self.assertEqual(hooks["SessionEnd"][0]["matcher"], "clear")
        for e in (ask, hooks["PermissionRequest"][0]):
            self.assertIn("speak.py\" --hook-ask", e["hooks"][0]["command"])
            self.assertTrue(e["hooks"][0]["command"].endswith("|| exit 0"))
        self.assertEqual(entry["matcher"], "ExitPlanMode")
        self.assertIn("speak.py\" --hook-plan", entry["hooks"][0]["command"])


if __name__ == "__main__":
    unittest.main()
