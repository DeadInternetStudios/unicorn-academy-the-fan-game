"""Dry run: drive the real recipes with a stand-in for the speech server, so everything but the voice is proven.

The stand-in hands back a master that is already on disk. It answers by text when it can (so a carrier word a
group sound is cut from is a real take of that word) and by clip name otherwise. If the generator, the judges, the
mastering, the report and the word times all still work when fed these takes, then the only unproven part of a
real run is the server itself.

    python tools/voice/dry_run_drama.py                 # a slice of every kind
    python tools/voice/dry_run_drama.py --only 'num.*'  # a slice by id pattern
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import re
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate_drama
import generate_qwen
from drama import SAMPLE_RATE, Take

GAP = 0.14  # the silence a stitched sentence puts between its words

SAMPLES = ["line.a-cat-sat", "line.a-big-pig-sat-in-a-hat", "letter.a", "letter.w", "word.cat", "word.ship",
           "shout.bird", "sound.sh", "sound.a", "sound.x", "sound.ing", "maths.pick", "num.3", "cheer.yes",
           "open.bird", "can.frog", "read.start", "page.meadow", "milestone.10", "lead.0", "last.7", "star"]


class NoMaster(Exception):
    """A word the masters on disk cannot say, so this clip cannot be stood in for."""


class Replay:
    """A server that answers every take with a master the game already has."""

    preset, quality = "storyteller", "high"

    def __init__(self, masters: Path, lines: list[dict]) -> None:
        self.masters = masters
        self.asked = 0
        self.by_text: dict[str, Path] = {}
        self.by_clip: dict[str, tuple[Path, str]] = {}
        self.by_word: dict[str, Path] = {}
        for e in lines:
            path = masters / (e["id"] + ".wav")
            if not path.exists():
                continue
            said = (e.get("say") or e["text"]).strip().lower()
            self.by_clip[e["id"]] = (path, said)
            if said and said not in self.by_text:
                self.by_text[said] = path
            for written in {said, e["text"].strip().lower()}:
                word = re.sub(r"[^a-z0-9']", "", written)
                if written and " " not in written and word:
                    self.by_word.setdefault(word, path)

    def preset_info(self) -> dict:
        return {"id": "storyteller", "name": "Mara", "role": "the storyteller", "blurb": "warm", "seed": 11}

    def wait_for_memory(self, **_) -> None:
        return None

    def speak(self, text: str, *, seed: int, instruction: str | None = None, max_frames: int | None = None,
              label: str | None = None, wait_s: float = 0, guard_s: float = 0) -> Take:
        self.asked += 1
        audio = self._one(text, label)
        return Take(audio=audio, sample_rate=SAMPLE_RATE, seed=seed, seconds=len(audio) / SAMPLE_RATE)

    def _read(self, path: Path) -> np.ndarray:
        audio, rate = sf.read(path, dtype="float32", always_2d=True)
        if rate != SAMPLE_RATE:
            raise SystemExit(f"{path} is {rate} Hz, not {SAMPLE_RATE}")
        return audio.mean(axis=1)

    def _one(self, text: str, label: str | None) -> np.ndarray:
        """A whole master when the clip already says exactly this; otherwise the sentence laid out word by word."""
        said = text.strip().lower()
        if said in self.by_text:
            return self._read(self.by_text[said])
        if label and label in self.by_clip and self.by_clip[label][1] == said:
            return self._read(self.by_clip[label][0])
        words = [re.sub(r"[^a-z0-9']", "", w) for w in said.split()]
        parts = [self.by_word.get(w) for w in words]
        missing = [w for w, p in zip(words, parts) if p is None]
        if missing:
            raise NoMaster(f"no master for {missing[0]!r} in {text!r}")
        gap = np.zeros(int(GAP * SAMPLE_RATE), dtype=np.float32)
        pieces: list[np.ndarray] = []
        for path in parts:
            if pieces:
                pieces.append(gap)
            pieces.append(self._read(path))
        return np.concatenate(pieces)


def main() -> None:
    ap = argparse.ArgumentParser(description="Make a slice of the clips from the masters already on disk.")
    ap.add_argument("--only", default="", help="comma-separated id patterns; by default a slice of every kind")
    ap.add_argument("--out", type=Path, default=None, help="where to keep the result; a temp dir by default")
    args = ap.parse_args()

    lines = json.loads(generate_qwen.LINES.read_text())
    wanted = ([e["id"] for e in lines if any(fnmatch.fnmatch(e["id"], p.strip()) for p in args.only.split(","))]
              if args.only else SAMPLES)

    out = args.out or Path(tempfile.mkdtemp(prefix="ua-dry-"))
    out.mkdir(parents=True, exist_ok=True)
    server = Replay(generate_qwen.DEFAULT_OUT, lines)
    report = generate_drama.make_report(server)
    clips = report["clips"]

    def remember() -> None:
        tmp = out / "report.tmp.json"
        tmp.write_text(json.dumps(report, ensure_ascii=False, indent=1))
        tmp.replace(out / "report.json")

    by_id = {e["id"]: e for e in lines}
    skipped: list[str] = []
    with tempfile.TemporaryDirectory() as scratch:
        maker = generate_drama.DramaMaker(out, Path(scratch), server)
        for clip_id in wanted:
            line = by_id[clip_id]
            maker.clip = clip_id
            kind = generate_qwen.kind_of(clip_id)
            print(f"{clip_id}", flush=True)
            try:
                if "frame" in line:
                    maker.make_frame(line, clips, remember)
                elif kind == "letter":
                    maker.make_letter(line, clips, remember)
                elif kind == "sound":
                    maker.make_sound(line, clips, remember)
                elif kind in ("word", "shout", "num"):
                    maker.make_word(line, clips, remember)
                else:
                    maker.make_sentence(line, clips, remember)
            except NoMaster as e:
                # A stand-in can only say what the game already has; the real server says anything.
                skipped.append(clip_id)
                print(f"  skipped: {e}", flush=True)
        maker.fill_times(clips, remember)

    print(f"\nmade {len(clips)} clips from {server.asked} takes, in {out}")
    if skipped:
        print(f"  {len(skipped)} could not be stood in for: {skipped}")
    for clip_id in wanted:
        if clip_id in skipped:
            continue
        e = clips[clip_id]
        print(f"  {clip_id:<26} {e['status']:<6} {e['seconds']:5.2f}s seed {e['take']['seed']:<6} "
              f"{e['phonemes']!r} words={e.get('words')}")
    print(json.dumps(clips[wanted[0]], ensure_ascii=False, indent=1)[:900])


if __name__ == "__main__":
    main()
