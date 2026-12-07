"""Tests of the one thing a generator cannot leave undone: no kind of clip may come back with no take to choose from.

The full run stopped at sound.ng with ValueError: min() iterable argument is empty, because the sound listener
never wrote the coda of a single carrier and _sound_codas threw every take away. These tests hold the two floors
that were added: a coda that cannot be timed keeps the end of its word, and a sound that kept nothing keeps the
whole take. Neither needs a model: the speaking, the listening and the report are stubbed out.
"""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate_qwen as gq

RATE = gq.SAMPLE_RATE


def tone(seconds: float, hz: float = 190.0, level: float = 0.3) -> np.ndarray:
    at = np.arange(int(seconds * RATE)) / RATE
    return (level * np.sin(2 * np.pi * hz * at)).astype(np.float32)


class Heard:
    """The sound listener, saying what a piece of audio was heard as."""

    def __init__(self, sounds: str) -> None:
        self.written = sounds

    def sounds(self, audio: np.ndarray) -> str:
        return self.written


class Quiet:
    """A maker whose listener times no coda at all, which is what stopped the run."""

    def __init__(self, sounds: str = "n") -> None:
        self.out = Path(tempfile.mkdtemp())
        self.scratch = self.out
        self.judge = Heard(sounds)
        self.report: dict = {}

    def clone(self, text: str, ref: str, seed: int, cap: int) -> np.ndarray:
        return tone(0.6)

    def tidy(self, audio: np.ndarray, phonemes: str | None) -> np.ndarray:
        return audio

    def phonemes(self, text: str) -> str:
        return "mˈun"

    def seed_of(self, clip_id: str, take: int) -> int:
        return 11 + 131 * take

    def phones_timed(self, audio: np.ndarray) -> list[tuple[str, float, float]]:
        return [("a", 0.0, 0.2)]

    def align(self, audio: np.ndarray, text: str) -> list[tuple[float, float]] | None:
        return None

    def entry(self, clip_id: str, line: dict, chosen, good: int, status: str, tried: int, phonemes: str,
              seconds: float) -> dict:
        return {"kind": gq.kind_of(clip_id), "status": status, "tried": tried, "seconds": seconds}

    def save(self, clip_id: str, audio: np.ndarray) -> float:
        return len(audio) / RATE


def bind(quiet: Quiet, name: str) -> None:
    """Gives the stand-in the real method, so the code under test is the code that ran."""
    setattr(quiet, name, gq.Maker.__dict__[name].__get__(quiet, Quiet))


class Codas(unittest.TestCase):
    def test_a_coda_the_listener_never_times_keeps_the_end_of_its_word(self):
        quiet = Quiet()
        bind(quiet, "_sound_verdict")
        verdicts = gq.Maker._sound_codas(quiet, "sound.ng", "ng")
        self.assertEqual(len(verdicts), gq.MAX_TAKES, "every take was thrown away and nothing was left to choose")
        for v in verdicts:
            self.assertGreater(len(v.audio), 0)
            self.assertTrue(any("the end of the word was kept" in f for f in v.flags), v.flags)


class Floor(unittest.TestCase):
    def test_a_sound_that_kept_no_take_is_still_made_and_is_for_review(self):
        quiet = Quiet(sounds="u")
        bind(quiet, "_sound_verdict")
        bind(quiet, "save")
        bind(quiet, "entry")
        remembered = []

        def remember() -> None:
            remembered.append(True)

        quiet._sound_phrases = lambda *what, **how: []
        with mock.patch.object(gq, "sf", mock.MagicMock()):
            gq.Maker.make_sound(quiet, {"id": "sound.oo", "text": "oo, as in moon"}, quiet.report, remember)
        self.assertIn("sound.oo", quiet.report)
        self.assertEqual(quiet.report["sound.oo"]["status"], "review")
        self.assertEqual(len(remembered), 1, "the report was not told about the clip that was made")


if __name__ == "__main__":
    unittest.main()
