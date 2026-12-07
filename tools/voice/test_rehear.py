"""Tests of rehear.py, the pass that says again what the listeners said under the rule that tests them now.

No model and no audio: a row is made of what the listeners wrote, which is all the pass reads.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import rehear


def alike(a: str, b: str) -> bool:
    """No two different words sound alike, for the tests that do not need the model to say so."""
    return False


def row(**fields) -> dict:
    """A report row with the fields every kind has, and whatever the test gives it."""
    made = {"kind": "word", "text": "", "said": "", "phonemes": "", "heard": "", "heardSounds": "", "error": 1.0, "flags": [], "status": "review"}
    made.update(fields)
    return made


class Replay(unittest.TestCase):
    def test_a_milestone_heard_with_its_digits_is_understood_now_that_numbers_over_a_hundred_are_spelled(self):
        # The word listener writes the digits back; judge.number_words now spells them, so the two sides agree.
        made = row(kind="milestone", text="That is 105 words!", said="That is one hundred five words!", heard="That is 105 words!", phonemes="ðˈæt ɪz wˈʌn hˈʌndɹəd fˈaɪv wˈɜːdz.")
        understood, error, misses = rehear.replay("milestone.105", made, alike)
        self.assertTrue(understood)
        self.assertEqual(misses, 0)
        self.assertEqual(error, 0.0)

    def test_a_word_the_listener_writes_as_another_is_not_understood(self):
        made = row(text="wool.", said="wool.", phonemes="wˈʊl.", heard="Woah.", heardSounds="w oʊ")
        understood, error, _ = rehear.replay("word.wool", made, alike)
        self.assertFalse(understood)
        self.assertGreater(error, 0.25)

    def test_a_word_the_listener_writes_as_its_twin_is_understood(self):
        made = row(text="bee.", said="bee.", phonemes="bˈiː.", heard="Be.", heardSounds="b iː")
        self.assertTrue(rehear.replay("word.bee", made, alike)[0])

    def test_a_row_with_no_phonemes_is_judged_by_its_words_alone(self):
        # The generator falls back to the words when the report holds no phonemes for a line.
        made = row(kind="open", text="Let us spell Wildstar.", said="Let us spell Wildstar.", heard="Let us spell Wildstar.")
        self.assertTrue(rehear.replay("open.wildstar", made, alike)[0])

    def test_a_sentence_needs_every_word_and_a_missing_one_can_still_be_understood(self):
        said = "A cat sat on the mat."
        made = row(kind="line", said=said, heard=said, phonemes="ɐ kˈæt sˈæt ˈɒn ðə mˈæt.")
        self.assertEqual(rehear.replay("line.a-cat-sat", made, alike)[2], 0)

    def test_a_letter_is_judged_against_the_form_that_was_said(self):
        made = row(kind="letter", text="A", said="A", phonemes="ˈA", heard="Ay.", heardSounds="eɪ")
        self.assertTrue(rehear.replay("letter.a", made, alike)[0])


class Status(unittest.TestCase):
    def test_a_clip_understood_and_free_of_flaws_is_ok(self):
        self.assertEqual(rehear.status_of(True, row()), "ok")

    def test_a_clip_with_a_flaw_stays_review_even_when_it_is_understood(self):
        # choose() keeps a clip only when a take was both understood and flawless.
        self.assertEqual(rehear.status_of(True, row(flags=["length 5.00s"])), "review")

    def test_a_clip_not_understood_is_review(self):
        self.assertEqual(rehear.status_of(False, row()), "review")


class Main(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.report = Path(self.temp.name) / "report.json"
        self.clips = {
            "milestone.105": row(kind="milestone", text="That is 105 words!", said="That is one hundred five words!", heard="That is 105 words!"),
            "milestone.205": row(kind="milestone", text="That is 205 words!", said="That is two hundred five words!", heard="That is two hundred five words!", flags=["length 5.00s"]),
            "sound.ng": row(kind="sound", said="ng", phonemes="ŋ", heard=""),
            "lead.34": {**row(kind="lead", said="plus"), "sentence": "What is two plus [three]?"},
        }
        self.report.write_text(json.dumps({"clips": self.clips}))

    def tearDown(self) -> None:
        self.temp.cleanup()

    def run_it(self, *extra: str) -> str:
        out = io.StringIO()
        argv = ["rehear.py", "--report", str(self.report), *extra]
        with contextlib.redirect_stdout(out), mock.patch.object(sys, "argv", argv):
            self.assertEqual(rehear.main(), 0)
        return out.getvalue()

    def test_the_pass_names_what_it_would_change_and_writes_nothing(self) -> None:
        before = self.report.read_text()
        said = self.run_it()
        self.assertIn("1 review -> ok", said)
        self.assertIn("milestone.105", said)
        self.assertIn("2 not answered by the stored words", said)
        self.assertEqual(self.report.read_text(), before)

    def test_write_sets_the_status_and_leaves_the_flawed_and_the_unread_alone(self) -> None:
        self.run_it("--write")
        clips = json.loads(self.report.read_text())["clips"]
        self.assertEqual(clips["milestone.105"]["status"], "ok")
        self.assertEqual(clips["milestone.105"]["wordMisses"], 0)
        self.assertEqual(clips["milestone.205"]["status"], "review")
        self.assertEqual(clips["sound.ng"]["status"], "review")
        self.assertEqual(clips["lead.34"]["status"], "review")
        self.assertEqual(clips["lead.34"]["sentence"], "What is two plus [three]?")


if __name__ == "__main__":
    unittest.main()
