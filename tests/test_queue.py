"""Auto-reads from two chats take turns. No network, no audio.

    python tests/test_queue.py
"""
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import speak  # noqa: E402


def wait_for(check, seconds=5.0):
    end = time.time() + seconds
    while not check():
        if time.time() > end:
            raise AssertionError("timed out")
        time.sleep(0.01)


class QueueTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = pathlib.Path(tmp.name)
        self.cfg = dict(speak.DEFAULTS, auto_read=True)
        self.played = []
        self.detached = []
        self.children = []
        patches = {
            name: self.dir / name.lower()
            for name in ("PIDFILE", "STATEFILE", "CMDFILE", "QUEUEFILE",
                         "QUEUELOCK", "DRAINFILE", "LASTCHATFILE")
        }
        patches.update(
            DRAIN_POLL=0.01, DRAIN_SETTLE=0.05,
            load_config=lambda: dict(self.cfg),
            detach=self.detached.append,
            play_queued=lambda text: self.played.append(text) or 0)
        for name, value in patches.items():
            p = mock.patch.object(speak, name, value)
            p.start()
            self.addCleanup(p.stop)

    def tearDown(self):
        for child in self.children:
            child.kill()
            child.wait()

    def reading(self):
        """Another process holding the pidfile, as a click or a hook run would."""
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                                 **speak.quiet_win())
        self.children.append(child)
        speak.PIDFILE.write_text(str(child.pid))
        return child

    def transcript(self, name, text):
        path = self.dir / f"{name}.jsonl"
        path.write_text(json.dumps({"type": "assistant", "message": {
            "content": [{"type": "text", "text": text}]}}) + "\n", encoding="utf-8")
        return path

    def hook(self, session, text, folder="alpha", **extra):
        event = {"session_id": session, "cwd": f"C:\\work\\{folder}",
                 "transcript_path": str(self.transcript(session, text)), **extra}
        stdin = io.TextIOWrapper(io.BytesIO(json.dumps(event, ensure_ascii=False).encode()),
                                 encoding="cp1252")
        with mock.patch.object(sys, "stdin", stdin):
            self.assertEqual(speak.hook_mode(), 0)

    def texts(self):
        return [i["text"] for i in speak.read_queue()]

    def start_drain(self):
        t = threading.Thread(target=speak.drain, daemon=True)
        t.start()
        return t

    def test_two_overlapping_replies_play_in_order(self):
        release = threading.Event()

        def play(text):
            self.played.append(text)
            release.wait(5)
            return 0

        with mock.patch.object(speak, "play_queued", play):
            self.hook("one", "First reply.")
            worker = self.start_drain()
            wait_for(lambda: self.played)
            self.hook("two", "Second reply.", folder="beta")
            self.assertEqual(self.played, ["First reply."])
            release.set()
            worker.join(5)
        self.assertEqual(self.played, ["First reply.", "From beta. Second reply."])
        self.assertEqual(self.detached[0], ["--drain"])
        self.assertFalse(speak.DRAINFILE.exists())

    def test_text_is_captured_at_hook_time(self):
        self.hook("one", "What was said then.")
        self.transcript("one", "Something newer.")
        speak.drain()
        self.assertEqual(self.played, ["What was said then."])

    def test_event_message_wins_and_is_read_as_utf8(self):
        self.hook("one", "Stale.", last_assistant_message="Caf\u00e9 is open.")
        self.assertEqual(self.texts(), ["Caf\u00e9 is open."])

    def test_short_mode_queues_the_first_lines_only(self):
        self.cfg.update(auto_read="short", auto_sentences=1)
        self.hook("one", "Opening line. And much more.")
        self.assertEqual(self.texts(), ["Opening line."])

    def test_auto_read_off_queues_nothing(self):
        self.cfg["auto_read"] = False
        self.hook("one", "Quiet.")
        self.assertEqual((self.texts(), self.detached), ([], []))

    def loop_turn(self, *entries):
        """A turn's transcript, played through the Stop hook."""
        path = self.dir / "turn.jsonl"
        path.write_text("".join(json.dumps(e) + "\n" for e in entries), encoding="utf-8")
        self.hook("loop", "unused", transcript_path=str(path),
                  last_assistant_message="Round over.")
        return self.texts()

    @staticmethod
    def prompt(kind):
        return {"type": "user", "origin": {"kind": kind}, "message": {"content": "check it"}}

    @staticmethod
    def wakeup(**given):
        return [{"type": "assistant", "message": {"content": [
                    {"type": "tool_use", "name": "ScheduleWakeup", "input": given}]}},
                {"type": "user", "message": {"content": [{"type": "tool_result", "content": "ok"}]}},
                {"type": "assistant", "message": {"content": [{"type": "text", "text": "Round over."}]}}]

    def test_a_quiet_loop_round_is_not_read(self):
        fired = {"type": "user", "isMeta": True, "message": {"content": "check it"}}   # as saved chats hold it
        for prompt in (self.prompt("scheduled-trigger"), fired):
            self.assertEqual(self.loop_turn(prompt, *self.wakeup(noop=True)), [])
        self.assertEqual(self.detached, [])

    def test_a_typed_question_is_answered_aloud_even_in_a_quiet_loop(self):
        self.assertEqual(self.loop_turn(self.prompt("human"), *self.wakeup(noop=True)), ["Round over."])

    def test_a_loop_round_with_news_is_read(self):
        self.assertEqual(self.loop_turn(self.prompt("scheduled-trigger"), *self.wakeup(noop=False)),
                         ["Round over."])

    def test_a_reply_after_a_quiet_round_is_read(self):
        answer = {"type": "assistant", "message": {"content": [{"type": "text", "text": "Round over."}]}}
        self.assertEqual(self.loop_turn(self.prompt("scheduled-trigger"), *self.wakeup(noop=True),
                                        self.prompt("human"), answer), ["Round over."])

    def test_a_quiet_round_in_doubt_is_read(self):
        self.assertEqual(self.loop_turn(*self.wakeup(noop=True)), ["Round over."])  # no prompt in reach
        speak.QUEUEFILE.unlink()
        self.assertEqual(self.loop_turn(self.prompt("human"), *self.wakeup(noop="true")), ["Round over."])
        speak.QUEUEFILE.unlink()
        self.assertEqual(self.loop_turn(self.prompt("human"), *self.wakeup(stop=True, noop=True)),
                         ["Round over."])                                          # the loop's last word

    def test_queue_waits_for_a_reading_in_progress(self):
        manual = self.reading()
        self.hook("one", "Waiting.")
        worker = self.start_drain()
        time.sleep(0.2)
        self.assertEqual(self.played, [])
        manual.kill()
        manual.wait()
        worker.join(5)
        self.assertEqual(self.played, ["Waiting."])

    def test_manual_claim_cuts_in_and_keeps_the_queue(self):
        first = self.reading()
        self.hook("one", "Later.")
        with mock.patch.object(speak.signal, "signal"):
            speak.claim()                               # the click
        first.wait(5)
        self.assertEqual(speak.PIDFILE.read_text(), str(os.getpid()))
        self.assertEqual(self.texts(), ["Later."])
        manual = self.reading()                         # the click, still talking
        worker = self.start_drain()
        time.sleep(0.2)
        self.assertEqual(self.played, [])
        manual.kill()
        manual.wait()
        worker.join(5)
        self.assertEqual(self.played, ["Later."])

    def test_a_click_that_beats_the_queued_child_puts_the_item_back(self):
        codes = [speak.EXIT_BUSY, 0]
        self.hook("one", "Keep me.")
        with mock.patch.object(speak, "play_queued",
                               lambda text: self.played.append(text) or codes.pop(0)):
            speak.drain()
        self.assertEqual(self.played, ["Keep me.", "Keep me."])

    def test_user_stop_clears_the_queue_and_the_worker(self):
        current = self.reading()
        worker = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                                  start_new_session=not speak.IS_WIN, **speak.quiet_win())
        self.children.append(worker)
        speak.DRAINFILE.write_text(str(worker.pid))
        self.hook("one", "Never heard.")
        with mock.patch.object(sys, "argv", ["speak.py", "--stop"]):
            self.assertEqual(speak.main(), 0)
        current.wait(5)
        worker.wait(5)
        self.assertEqual(self.texts(), [])
        self.assertFalse(speak.DRAINFILE.exists())
        self.assertFalse(speak.PIDFILE.exists())

    def test_stale_pids_do_not_block(self):
        dead = self.reading()
        dead.kill()
        dead.wait()
        speak.DRAINFILE.write_text(str(dead.pid))
        self.assertFalse(speak.reader_busy())
        self.hook("one", "Straight through.")
        self.assertEqual(self.detached, [["--drain"]])
        speak.drain()
        self.assertEqual(self.played, ["Straight through."])

    def test_a_live_worker_is_not_doubled(self):
        worker = self.reading()
        speak.DRAINFILE.write_text(str(worker.pid))
        self.hook("one", "Theirs.")
        self.assertEqual(self.detached, [])
        self.assertEqual(speak.drain(), 0)
        self.assertEqual(self.texts(), ["Theirs."])

    def test_sixth_item_is_dropped(self):
        for n in range(6):
            self.hook(f"s{n}", f"Reply {n}.")
        self.assertEqual(self.texts(), [f"Reply {n}." for n in range(5)])

    def test_old_items_are_dropped(self):
        now = time.time()
        speak.write_queue([
            {"text": "Old.", "session_id": "a", "label": "a", "ts": now - 16 * 60},
            {"text": "New.", "session_id": "a", "label": "a", "ts": now}])
        speak.drain()
        self.assertEqual(self.played, ["New."])

    def test_prefix_only_when_the_chat_changes(self):
        for session, text in (("a", "One."), ("a", "Two."), ("b", "Three."),
                              ("b", "Four."), ("a", "Five.")):
            self.hook(session, text, folder=f"{session}-repo")
        speak.drain()
        self.assertEqual(self.played, [
            "One.", "Two.", "From b repo. Three.", "Four.", "From a repo. Five."])

    def test_two_hooks_at_once_lose_nothing(self):
        threads = [threading.Thread(target=speak.enqueue, args=(f"t{n}", "s", "l"))
                   for n in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(10)
        self.assertEqual(sorted(self.texts()), [f"t{n}" for n in range(5)])

    def test_state_and_status_say_how_many_wait(self):
        self.hook("one", "A.")
        self.hook("two", "B.")
        speak.set_state("playing")
        self.assertEqual(json.loads(speak.STATEFILE.read_text())["queue_waiting"], 2)
        with mock.patch.object(sys, "stdout", io.StringIO()) as out:
            speak.show_status(self.cfg)
        self.assertIn("queue     : 2 waiting", out.getvalue())

    def test_queue_files_survive_the_scratch_sweep(self):
        for name in ("claude-read-aloud-queue.json", "claude-read-aloud.drain.pid",
                     "claude-read-aloud.lastchat", "claude-read-aloud.queue.lock"):
            self.assertFalse(pathlib.PurePath(name).match(speak.PART_GLOB), name)

    def test_label_is_the_chat_title_so_two_chats_in_one_folder_differ(self):
        d = pathlib.Path(tempfile.mkdtemp())
        a, b = d / "a.jsonl", d / "b.jsonl"
        a.write_text('{"type":"ai-title","aiTitle":"Old name"}\n'
                     + "x" * 100 + '\n{"type":"ai-title","aiTitle":"stargaze-strip-test"}\n',
                     encoding="utf-8")
        b.write_text('{"type":"ai-title","aiTitle":"Fix login"}\n'
                     '{"type":"custom-title","customTitle":"My \\"own\\" name"}\n', encoding="utf-8")
        self.assertEqual(speak.chat_label(r"D:\Same folder", "s1", str(a)), "stargaze strip test")
        self.assertEqual(speak.chat_label(r"D:\Same folder", "s2", str(b)), 'My "own" name')
        self.assertEqual(speak.chat_label(r"D:\Same folder", "s3", str(d / "none.jsonl")), "Same folder")


if __name__ == "__main__":
    unittest.main()
