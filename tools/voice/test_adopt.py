"""Tests for adopt.py, the step that puts a finished set of masters in place.

No model and no game build: a temporary pair of folders stands in for
assets/source/voice and assets/source/voice-next, with two silent masters in them.
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
import soundfile as sf

import adopt

WANTED = [{"id": "letter.a"}, {"id": "word.cat"}, {"id": "line.a-cat-sat"}]


def write_master(path: Path, seconds: float = 0.2, channels: int = 1, rate: int = 24000) -> None:
    audio = np.zeros((int(seconds * rate), channels), dtype=np.float32)
    sf.write(str(path), audio, rate, subtype="PCM_16")


def make_set(root: Path, *, skip: str | None = None, words: bool = True) -> Path:
    """A folder shaped like a finished run, with one clip left out and one badly formed."""
    root.mkdir(parents=True, exist_ok=True)
    clips = {}
    for entry in WANTED:
        clip_id = entry["id"]
        if clip_id != skip:
            write_master(root / f"{clip_id}.wav")
        row = {"kind": clip_id.split(".")[0]}
        if words and clip_id.startswith("line."):
            row["words"] = [[0.0, 0.1], [0.1, 0.2]]
        clips[clip_id] = row
    (root / "report.json").write_text(json.dumps({"clips": clips, "generator": "drama-1"}))
    return root


class Checks(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_a_finished_set_has_no_problems(self) -> None:
        next_dir = make_set(self.root / "next")
        self.assertEqual(adopt.check(next_dir, WANTED), [])

    def test_a_missing_master_is_named(self) -> None:
        next_dir = make_set(self.root / "next", skip="word.cat")
        problems = adopt.check(next_dir, WANTED)
        self.assertTrue(any("word.cat" in p and "no master" in p for p in problems), problems)

    def test_a_missing_report_is_its_own_message(self) -> None:
        next_dir = make_set(self.root / "next")
        (next_dir / "report.json").unlink()
        problems = adopt.check(next_dir, WANTED)
        self.assertEqual(len(problems), 1)
        self.assertIn("has not written its report", problems[0])

    def test_a_sentence_without_word_times_is_refused(self) -> None:
        next_dir = make_set(self.root / "next", words=False)
        problems = adopt.check(next_dir, WANTED)
        self.assertTrue(any("line.a-cat-sat" in p and "word times" in p for p in problems), problems)

    def test_a_master_in_the_wrong_shape_is_refused(self) -> None:
        next_dir = make_set(self.root / "next")
        write_master(next_dir / "word.cat.wav", channels=2)
        problems = adopt.check(next_dir, WANTED)
        self.assertTrue(any("word.cat" in p and "2 channel" in p for p in problems), problems)

    def test_a_master_at_the_wrong_rate_is_refused(self) -> None:
        next_dir = make_set(self.root / "next")
        write_master(next_dir / "letter.a.wav", rate=44100)
        problems = adopt.check(next_dir, WANTED)
        self.assertTrue(any("letter.a" in p and "44100 Hz" in p for p in problems), problems)


class Swapping(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.live = self.root / "live"
        self.next = self.root / "next"
        self.live.mkdir()
        make_set(self.next)
        (self.live / "build.json").write_text("{}")

    def tearDown(self) -> None:
        self.temp.cleanup()

    def test_the_new_masters_replace_the_old_ones(self) -> None:
        write_master(self.live / "letter.a.wav")
        (self.live / "letter.a.wav").write_bytes(b"old take")
        adopt.swap(self.next, self.live)
        self.assertEqual((self.live / "letter.a.wav").read_bytes()[:4], b"RIFF")
        self.assertTrue((self.live / "word.cat.wav").exists())
        self.assertEqual((self.live / "report.json").exists(), True)

    def test_the_build_cache_is_thrown_away_so_the_packer_packs_again(self) -> None:
        adopt.swap(self.next, self.live)
        self.assertFalse((self.live / "build.json").exists())

    def test_a_master_with_no_new_take_is_left_alone(self) -> None:
        write_master(self.live / "word.old.wav")
        adopt.swap(self.next, self.live)
        self.assertTrue((self.live / "word.old.wav").exists())

    def test_the_next_folder_is_left_empty(self) -> None:
        adopt.swap(self.next, self.live)
        self.assertEqual(sorted(p.name for p in self.next.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
