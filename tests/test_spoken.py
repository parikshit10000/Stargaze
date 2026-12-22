"""What a reply sounds like: file names and paths stay on screen, not in the ear.

    python tests/test_spoken.py
"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / "scripts"))
import speak  # noqa: E402


def said(md: str) -> str:
    return speak.spoken_form(md, 4000)


class SpokenFormTest(unittest.TestCase):
    def test_a_windows_path_and_its_pointer_word_go(self):
        self.assertEqual(
            said(r"Evidence from C:\Users\sam\AppData\Local\Temp\probe\run1.png shows the strip works."),
            "Evidence shows the strip works.")

    def test_file_and_line_in_code_marks_go(self):
        out = said("The cause is in `scripts/speak.py:1211` and nowhere else.")
        self.assertNotIn("speak", out)
        self.assertNotIn("1211", out)
        self.assertIn("nowhere else", out)

    def test_a_link_whose_words_are_a_path_goes(self):
        out = said("See [register.tsx:1709](mods/live-feedback/hooks/register.tsx#L1709) for the cause.")
        self.assertNotIn("register", out)
        self.assertIn("for the cause", out)

    def test_a_sentence_never_ends_on_nothing(self):
        self.assertEqual(said("The notes are in docs/moon-notes.md. Bye."), "The notes are in a file. Bye.")

    def test_a_list_of_files_leaves_no_stray_commas(self):
        self.assertEqual(said("Changed files: `extension.js`, `live-server.js`, `docs/WHY.md`."),
                         "Changed files.")
        self.assertEqual(said("Three bots (`mods/`, `scripts/speak.py`) finished."),
                         "Three bots finished.")

    def test_home_and_folder_paths_go(self):
        self.assertEqual(said("Open the vscode-extension/ folder and ~/.claude/settings.json then run npm test."),
                         "Open the folder and then run npm test.")

    def test_ordinary_words_stay(self):
        text = "Type /speak to start. It works and/or fails on 2.1.354, e.g. today."
        self.assertEqual(said(text), text)

    def test_a_link_with_words_keeps_the_words(self):
        self.assertEqual(said("Read [the guide](https://example.com/a/b.md) first."),
                         "Read the guide first.")

    def test_code_that_is_not_a_path_is_read_as_words(self):
        self.assertEqual(said("Set `auto_read` to short, then run `npm test`."),
                         "Set auto read to short, then run npm test.")

    def test_things_shaped_like_paths_stay(self):
        for text in ("The deadline is 22/12/2026, not 9/10.", "It costs $5/month/user.",
                     "Yes/no/maybe is fine.", "Mon/Wed/Fri at 9:30.", "TCP/IP works.",
                     "Use Next.js, Node.js and Vue.js for it.", "Build with .NET 9."):
            self.assertEqual(said(text), text)

    def test_paths_with_spaces_and_office_files_go(self):
        self.assertEqual(said(r"I saved it to `D:\My big project\notes.md` for you."),
                         "I saved it for you.")
        self.assertEqual(said(r"I saved it to D:\My big project\notes.md for you."),
                         "I saved it for you.")
        self.assertNotIn("xlsx", said("The sheet is `costs.xlsx`."))

    def test_a_bullet_that_starts_with_a_file_reads_clean(self):
        self.assertEqual(said("- `speak.py`: reads text aloud\n- **`panel.js`**: shows the panel"),
                         "reads text aloud shows the panel")

    def test_long_input_is_quick(self):
        import time
        start = time.time()
        said("a/b " * 5000 + "C:\\" + "x y " * 5000 + "a." * 5000)
        self.assertLess(time.time() - start, 2)


if __name__ == "__main__":
    unittest.main()
