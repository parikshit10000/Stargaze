"""Auto-reads from two chats take turns. No network, no audio.

    python tests/test_queue.py
"""
import datetime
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


REAL_CONFIG = speak.load_config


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
        env = mock.patch.dict(os.environ, CLAUDE_CODE_ENTRYPOINT="cli")
        env.start()
        self.addCleanup(env.stop)
        patches.update(
            DRAIN_POLL=0.01, DRAIN_SETTLE=0.05,
            load_config=lambda: dict(self.cfg),
            detach=self.detached.append,
            play_queued=lambda text, item: self.played.append(text) or 0)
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

        def play(text, item):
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

    WOKEN = {"type": "user", "wakeupSource": "loop_wakeup", "turnOrigin": "scheduled",
             "message": {"content": "/loop check the build"}}                # as Claude Code 2.1.354 saves a wake

    def test_a_loop_that_wakes_itself_is_not_the_person(self):
        self.assertEqual(self.loop_turn(self.WOKEN, *self.wakeup(noop=True)), [])
        self.assertEqual(speak.typed_at(self.line(**self.WOKEN)), 0)

    def test_a_pid_given_to_a_later_program_is_not_ours(self):
        child = self.reading()
        self.assertTrue(speak.reader_busy())
        old = time.time() - 86400
        os.utime(speak.PIDFILE, (old, old))                # written before that program began
        if speak.IS_WIN:
            self.assertFalse(speak.reader_busy())
            speak.stop()
            self.assertIsNone(child.poll())                # and it is left alone
            self.assertFalse(speak.PIDFILE.exists())

    def test_the_open_call_is_found_by_its_tool(self):
        def use(i, name): return {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": i, "name": name}]}}
        def result(i): return {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": i}]}}
        path = self.dir / "calls.jsonl"
        path.write_text("\n".join(map(json.dumps, [use("a", "Bash"), use("b", "Bash"), use("c", "Read"), result("b")])), encoding="utf-8")
        self.assertEqual(speak.open_call(str(path), "Bash"), "a")
        self.assertEqual(speak.open_call(str(path), "Edit"), "?")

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
                               lambda text, item: self.played.append(text) or codes.pop(0)):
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

    def test_a_full_queue_lets_go_of_its_oldest(self):
        for n in range(6):
            self.hook(f"s{n}", f"Reply {n}.")
        self.assertEqual(self.texts(), [f"Reply {n}." for n in range(1, 6)])

    def test_old_items_are_dropped(self):
        now = time.time()
        speak.write_queue([
            {"text": "Old.", "session_id": "a", "label": "a", "ts": now - 16 * 60},
            {"text": "New.", "session_id": "a", "label": "a", "ts": now}])
        speak.drain()
        self.assertEqual(self.played, ["New."])

    def auto_reading(self, session, state="playing", ts=None, **extra):
        child = self.reading()
        speak.STATEFILE.write_text(json.dumps({
            "state": state, "pid": child.pid, "session": session,
            "ts": time.time() - 60 if ts is None else ts, **extra}))
        return child

    def asked_turn(self, session, ago, kind="human"):
        when = datetime.datetime.fromtimestamp(time.time() - ago, datetime.timezone.utc)
        path = self.dir / f"{session}-turn.jsonl"
        path.write_text(json.dumps({"type": "user", "origin": {"kind": kind},
                                    "timestamp": when.isoformat().replace("+00:00", "Z"),
                                    "message": {"content": "next question"}}) + "\n", encoding="utf-8")
        return str(path)

    def prompt_hook(self, session, prompt="And now?", **extra):
        event = {"session_id": session, "prompt": prompt, **extra}
        stdin = io.TextIOWrapper(io.BytesIO(json.dumps(event).encode()), encoding="cp1252")
        with mock.patch.object(sys, "stdin", stdin), \
                mock.patch.object(sys, "stdout", io.StringIO()) as out:
            self.assertEqual(speak.hook_prompt_mode(), 0)
        self.assertEqual(out.getvalue(), "")

    def command(self):
        return speak.CMDFILE.read_text() if speak.CMDFILE.exists() else None

    def test_the_answer_to_a_new_message_is_not_read_behind_the_old_one(self):
        speak.write_queue([
            {"text": "Old, mine.", "session_id": "me", "label": "me", "ts": time.time() - 60},
            {"text": "Other chat.", "session_id": "you", "label": "you", "ts": time.time() - 60}])
        child = self.auto_reading("me")
        self.hook("me", "The answer.", transcript_path=self.asked_turn("me", 30),
                  last_assistant_message="The answer.")
        child.wait(5)                                   # the old one ends
        self.assertEqual(self.texts(), ["Other chat.", "The answer."])

    def test_two_replies_to_one_message_are_both_read(self):
        child = self.auto_reading("me")
        turn = self.asked_turn("me", 90)
        for text in ("Part one.", "Part two."):
            self.hook("me", text, transcript_path=turn, last_assistant_message=text)
        self.assertIsNone(child.poll())
        self.assertEqual(self.texts(), ["Part one.", "Part two."])

    def test_a_loop_round_does_not_push_out_the_one_before(self):
        child = self.auto_reading("me")
        self.hook("me", "Round 2.", last_assistant_message="Round 2.",
                  transcript_path=self.asked_turn("me", 30, kind="scheduled-trigger"))
        self.assertIsNone(child.poll())

    def test_a_reading_the_person_started_is_left_alone(self):
        child = self.reading()
        speak.STATEFILE.write_text(json.dumps({"state": "paused", "pid": child.pid}))
        self.hook("me", "New.", transcript_path=self.asked_turn("me", 30),
                  last_assistant_message="New.")
        self.prompt_hook("me")
        self.assertIsNone(child.poll())
        self.assertIsNone(self.command())

    def test_a_new_message_drops_what_that_chat_had_waiting(self):
        self.hook("me", "Old.")
        self.hook("you", "Keep.", folder="beta")
        speak.write_queue([{**i, "ts": i["ts"] - 30} for i in speak.read_queue()])
        child = self.auto_reading("me", "paused", auto=True)
        self.prompt_hook("me", source="user")
        child.wait(5)
        self.assertEqual(self.texts(), ["Keep."])

    def test_a_new_message_ends_the_old_reply(self):
        child = self.auto_reading("me")
        self.prompt_hook("me")
        child.wait(5)

    def line(self, ago=0.0, **entry):
        when = datetime.datetime.fromtimestamp(time.time() - ago, datetime.timezone.utc)
        return json.dumps({"timestamp": when.isoformat().replace("+00:00", "Z"), **entry}) + "\n"

    def test_what_counts_as_the_person_writing(self):
        human, notice = {"kind": "human"}, {"kind": "task-notification"}
        yes = [
            {"type": "user", "origin": human, "message": {"content": "Next"}},
            {"type": "queue-operation", "operation": "enqueue", "content": "Sent while it works"},
            {"type": "attachment", "attachment": {"type": "queued_command", "origin": human, "prompt": "x"}}]
        no = [
            {"type": "user", "origin": notice, "message": {"content": "<task-notification>"}},
            {"type": "user", "message": {"content": [{"type": "tool_result", "content": "ok"}]}},
            {"type": "user", "isMeta": True, "message": {"content": "Caveat"}},
            {"type": "user", "isCompactSummary": True, "message": {"content": "Summary"}},
            {"type": "user", "isSidechain": True, "origin": human, "message": {"content": "helper"}},
            {"type": "queue-operation", "operation": "enqueue", "content": "<task-notification>"},
            {"type": "queue-operation", "operation": "enqueue"},
            {"type": "queue-operation", "operation": "remove", "content": "Next"},
            {"type": "attachment", "attachment": {"type": "queued_command", "origin": notice, "prompt": "x"}},
            {"type": "assistant", "message": {"content": "the \"user\" said"}}]
        for e in yes:
            self.assertGreater(speak.typed_at(self.line(**e)), 0, e)
        for e in no:
            self.assertEqual(speak.typed_at(self.line(**e)), 0, e)
        for junk in ("", "{", '"user" "timestamp"', '["user","timestamp"]'):
            self.assertEqual(speak.typed_at(junk), 0)

    def test_a_reading_ends_by_itself_when_its_chat_moves_on(self):
        # No hook has a part in this: a chat older than the hooks has none.
        path = self.dir / "chat.jsonl"
        path.write_text(self.line(60, type="user", message={"content": "First"}), encoding="utf-8")
        ended = threading.Event()

        def end():
            ended.set()
            raise SystemExit
        item = {"path": str(path), "ts": time.time() - 30}
        with mock.patch.object(speak, "_on_term", end), mock.patch.object(speak, "FOLLOW_POLL", 0.01):
            threading.Thread(target=speak.follow_chat, args=(item,), daemon=True).start()
            with path.open("a", encoding="utf-8") as f:
                f.write(self.line(type="assistant", message={"content": "Working"}))
            self.assertFalse(ended.wait(0.3))
            with path.open("a", encoding="utf-8") as f:
                f.write(self.line(type="queue-operation", operation="enqueue", content="New"))
            self.assertTrue(ended.wait(3))

    def test_a_message_sent_before_the_reply_was_heard_leaves_it(self):
        path = self.dir / "chat.jsonl"
        for after, old in ((0.5, False), (5, True)):
            path.write_text(self.line(30 - after, type="user", message={"content": "Queued"}), encoding="utf-8")
            self.assertEqual(speak.moved_on({"path": str(path), "ts": time.time() - 30}), old)

    def test_old_news_is_never_started(self):
        path = self.asked_turn("me", 5)
        speak.write_queue([
            {"text": "Old.", "session_id": "me", "label": "me", "ts": time.time() - 30, "path": path},
            {"text": "New.", "session_id": "me", "label": "me", "ts": time.time(), "path": path}])
        speak.drain()
        self.assertEqual(self.played, ["New."])

    def test_a_question_ends_with_its_own_answer_only(self):
        path = self.dir / "chat.jsonl"
        result = lambda call: self.line(5, type="user", message={
            "content": [{"type": "tool_result", "tool_use_id": call}]})
        item = {"path": str(path), "ts": time.time() - 30, "ask": "toolu_1"}
        path.write_text(result("toolu_2"), encoding="utf-8")
        self.assertFalse(speak.moved_on(item))
        path.write_text(result("toolu_1") + result("toolu_2"), encoding="utf-8")
        self.assertTrue(speak.moved_on(item))

    def switch(self, *argv):
        with mock.patch.object(sys, "argv", ["speak.py", *argv]), \
                mock.patch.object(speak, "save_config", lambda c: self.cfg.update(c) or [
                    self.cfg.pop(k) for k in list(self.cfg) if k not in c]), \
                mock.patch.object(sys, "stdout", io.StringIO()):
            self.assertEqual(speak.main(), 0)

    def test_one_chat_is_switched_off_and_the_others_read_on(self):
        self.hook("me", "Mine.")
        self.hook("you", "Yours.")
        child = self.auto_reading("me")
        self.switch("--auto", "off", "--chat", "me")
        child.wait(5)                                   # quiet at once
        self.assertEqual(self.texts(), ["Yours."])
        self.hook("me", "More of mine.")
        self.ask_hook("Edit", {}, session="me")
        self.hook("you", "More.")
        self.assertEqual(self.texts(), ["Yours.", "More."])
        self.switch("--auto", "last", "--chat", "me")
        self.hook("me", "Back.")
        self.assertEqual(self.texts()[-1], "Back.")
        self.assertEqual(self.cfg["chats"], {})         # as all the others again

    def test_off_for_all_is_quiet_at_once(self):
        child = self.auto_reading("me")
        self.switch("--auto", "off")
        child.wait(5)

    def test_an_error_is_said(self):
        for error, word in (("rate_limit", "usage limit"), ("unknown", "check the chat")):
            stdin = io.TextIOWrapper(io.BytesIO(json.dumps({"session_id": error, "error": error}).encode()))
            with mock.patch.object(sys, "stdin", stdin):
                self.assertEqual(speak.hook_fail_mode(), 0)
            self.assertIn(word, self.texts()[-1])

    def test_a_script_running_claude_is_not_read(self):
        with mock.patch.dict(os.environ, CLAUDE_CODE_ENTRYPOINT="sdk-cli"):
            self.hook("me", "For a program.")
            self.ask_hook("Edit", {})
        self.assertEqual(self.texts(), [])

    def test_settings_being_saved_are_waited_for(self):
        path = self.dir / "config.json"
        path.write_text('{"auto_', encoding="utf-8")
        with mock.patch.object(speak, "config_path", lambda: path):
            threading.Timer(0.03, lambda: speak.save_config({"auto_read": "short"})).start()
            self.assertEqual(REAL_CONFIG()["auto_read"], "short")

    @unittest.skipUnless(os.name == "nt", "the spare voice is Windows' own")
    def test_a_failing_voice_service_is_never_silence(self):
        calls = []

        def down(_text, out):
            calls.append(out)
            raise OSError("429")
        with mock.patch.object(speak.time, "sleep"), mock.patch.object(sys, "stderr", io.StringIO()):
            synth = speak.never_silent(down, self.cfg)
            for n in (1, 2):
                out = self.dir / f"{n}.wav"
                synth("It’s still heard, every word of it.", out)
                self.assertGreater(speak.wav_seconds(out), 1)
        self.assertEqual(len(calls), 2)                 # tried twice, then not again

    def test_one_chat_reads_while_the_others_do_not(self):
        self.cfg["auto_read"] = "short"
        self.switch("--auto", "off")
        self.switch("--auto", "last", "--chat", "me")
        self.assertEqual([speak.reads_chat(self.cfg, c) for c in ("me", "you", None)], ["short", False, False])
        self.switch("--length", "full")
        self.assertEqual([speak.reads_chat(self.cfg, c) for c in ("me", "you")], [True, False])
        self.switch("--auto", "off")                    # for every chat
        self.assertFalse(speak.reads_chat(self.cfg, "me"))

    def ask_hook(self, tool, given, event="PermissionRequest", session="me", path=""):
        e = {"session_id": session, "cwd": "C:\\work\\alpha", "tool_name": tool, "tool_input": given,
             "hook_event_name": event, "transcript_path": path}
        stdin = io.TextIOWrapper(io.BytesIO(json.dumps(e).encode()), encoding="cp1252")
        with mock.patch.object(sys, "stdin", stdin), \
                mock.patch.object(sys, "stdout", io.StringIO()) as out:
            self.assertEqual(speak.hook_ask_mode(), 0)
        self.assertEqual(out.getvalue(), "")        # never a decision

    QUESTION = {"questions": [{"question": "Which colour?", "options": [{"label": "Red"}, {"label": "Blue"}]}]}

    def test_a_question_is_read_once_with_its_answers(self):
        self.ask_hook("AskUserQuestion", self.QUESTION, "PreToolUse")
        self.ask_hook("AskUserQuestion", self.QUESTION)
        self.assertEqual(self.texts(), ["Claude asks: Which colour? You can pick: Red; Blue."])

    def test_a_permission_says_what_for_and_never_the_command(self):
        self.ask_hook("Bash", {"command": "rm -rf build", "description": "Delete the build output"})
        self.ask_hook("Edit", {"file_path": "C:\\x\\secret.py"})
        self.ask_hook("ExitPlanMode", {"plan": "# x"})
        self.assertEqual(sorted(self.texts()), [
            "Claude needs your OK to change a file.",
            "Claude needs your OK to run a command: Delete the build output."])

    def test_a_question_goes_before_the_replies_that_wait(self):
        for n in range(5):
            self.hook(f"s{n}", f"Reply {n}.")
        self.ask_hook("Edit", {})
        self.assertEqual(self.texts()[0], "Claude needs your OK to change a file.")
        self.assertEqual(self.texts()[1:], [f"Reply {n}." for n in range(1, 5)])

    def test_a_question_answered_meanwhile_is_not_read(self):
        for ago, played in ((0, []), (60, ["Claude needs your OK to change a file."])):
            self.played.clear()
            path = self.asked_turn("me", ago)       # an entry before or after the question
            speak.write_queue([{"text": "Claude needs your OK to change a file.", "session_id": "me",
                                "label": "me", "ts": time.time() - 30, "path": path, "ask": "?"}])
            speak.drain()
            self.assertEqual(self.played, played)

    def test_always_read_off_keeps_questions_quiet_too(self):
        self.cfg["auto_read"] = False
        self.ask_hook("AskUserQuestion", self.QUESTION, "PreToolUse")
        self.assertEqual(self.texts(), [])

    def test_loops_and_notices_are_not_the_person(self):
        self.hook("me", "Waiting.")
        self.prompt_hook("me", source="loop_wakeup")
        self.prompt_hook("me", source="system")
        self.prompt_hook("me", "<task-notification>done")
        self.assertEqual(self.texts(), ["Waiting."])

    def test_a_reading_dictation_paused_carries_on(self):
        child = self.auto_reading("you", "paused", auto=True)
        self.prompt_hook("me")
        self.assertIsNone(child.poll())
        self.assertEqual(self.command(), "carry-on")

    def test_the_player_carries_on_only_when_the_talking_is_over(self):
        class Watch:
            busy = False
            fire = False

            def __init__(self, _enabled): pass
            def start(self): pass
            def unduck(self): pass

            def take(self):
                fired, Watch.fire = Watch.fire, False
                return fired

        class Player:
            left = 1

            def load(self, _path): return 60_000
            def play(self, _pos): pass
            def halt(self): pass
            def close(self): pass
            def pos(self): return 1000
            def playing(self): return Player.left > 0

        def state():
            try:
                return json.loads(speak.STATEFILE.read_text())
            except (OSError, ValueError):
                return {}

        def is_now(name, auto):
            wait_for(lambda: state().get("state") == name and state().get("auto") is auto)

        with mock.patch.object(speak, "_DictationWatch", Watch), \
                mock.patch.object(speak, "_Mci", Player), \
                mock.patch.object(speak, "wav_seconds", lambda _p: 60), \
                mock.patch.object(speak, "part_path", lambda i, ext="wav": self.dir / f"p{i}.{ext}"):
            t = threading.Thread(target=speak._play_chunked_win, daemon=True,
                                 args=(["Hello."], self.cfg, lambda _text, _out: None))
            t.start()
            is_now("playing", False)
            Watch.busy = Watch.fire = True              # they start to talk
            is_now("paused", True)
            speak.CMDFILE.write_text("carry-on")
            time.sleep(0.3)
            is_now("paused", True)                      # still talking: wait
            Watch.busy = False
            is_now("playing", False)
            speak.CMDFILE.write_text("pause")           # by hand
            is_now("paused", False)
            speak.CMDFILE.write_text("carry-on")
            time.sleep(0.3)
            is_now("paused", False)                     # that stays theirs
            Player.left = 0
            speak.CMDFILE.write_text("resume")
            t.join(5)
            self.assertFalse(t.is_alive())

    def test_a_reading_paused_by_hand_stays_paused(self):
        self.auto_reading("you", "paused", auto=False)
        self.hook("me", "New.")
        self.prompt_hook("me")
        self.assertIsNone(self.command())

    def test_always_read_goes_off_and_comes_back_as_it_was(self):
        saved = {}
        for start, back in (("short", "short"), (True, True)):
            self.cfg["auto_read"] = start
            for word in ("off", "last"):
                with mock.patch.object(sys, "argv", ["speak.py", "--auto", word]), \
                        mock.patch.object(speak, "save_config", saved.update), \
                        mock.patch.object(sys, "stdout", io.StringIO()):
                    saved.clear()
                    self.assertEqual(speak.main(), 0)
                self.cfg = dict(saved)
                self.assertEqual(self.cfg["auto_read"], False if word == "off" else back)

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
