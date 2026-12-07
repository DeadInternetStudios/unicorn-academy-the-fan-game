"""Says again what the listeners said about a clip, under the rule that tests it now.

A row of `report.json` records what the two listeners wrote when the clip was made, and whether that was enough
under the rule in force then. When the rule itself changes - `judge.number_words` learned to say the numbers over a
hundred that the milestones count up to - the stored words can say something the row's `status` does not. This
replays the stored `heard` and `heardSounds` of every row marked `review` through the same per-kind rule the
generator uses, and rewrites the status of a row that now reads `ok`.

It listens to nothing and needs no model, so it takes seconds instead of the half hour `verify.py` takes. It is not
a substitute for `verify.py`: this says whether the take that was kept was understood, and `verify.py` says whether
the file the game plays still is, after the level and the encoder.

    python tools/voice/rehear.py            # what would change, and nothing is written
    python tools/voice/rehear.py --write    # write the new statuses into the report

Only `review` rows are rewritten. A row the replay would turn from `ok` to `review` is printed and left alone: each
change of the rule so far has been wider, never narrower, so a row that flips that way means the report and the
rules disagree, which is for a person to look at rather than for this tool to settle.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from judge import Heard, accepted, grade, grade_line, letters_only, similarity  # noqa: E402
from judge import word_misses  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "assets/source/voice/report.json"

#: The kinds `generate_qwen.py` sends through `listen_word`. Everything else that is not a letter, a sound or a piece
#: of a sentence is said whole and is graded as a sentence, by `listen_sentence`.
WORDISH = ("word", "shout", "num")


class SameSound:
    """Two words that sound alike, as the model's own phonemes say, built only when a row needs one compared."""

    def __init__(self) -> None:
        self._fn = None

    def __call__(self, a: str, b: str) -> bool:
        if self._fn is None:
            from generate import same_sound
            from speak import Kokoro

            self._fn = same_sound(Kokoro())
        return self._fn(a, b)


def replay(clip_id: str, row: dict, same) -> tuple[bool, float, int | None]:
    """
    What the generator's rule says of a row's stored listening, as (understood, error, word misses). The misses are
    None for anything that is not said whole, since only a sentence is graded word by word.
    """
    kind, heard = row["kind"], Heard(row.get("heard", ""), row.get("heardSounds", ""))
    said, phonemes = row["said"], row.get("phonemes") or ""
    if kind == "letter":
        # A letter is judged against the form that was said, and the written-out form carries a tenth of a point.
        text = row.get("form") or said
        g = grade(heard, text, phonemes, accepted(clip_id))
        penalty = 0.1 if letters_only(text) != letters_only(f"{clip_id.split('.')[1]}.") else 0.0
        return g.understood, g.error + penalty, None
    if kind in WORDISH:
        ways = accepted(clip_id)
        if phonemes:
            g = grade(heard, said, phonemes, ways)
            return g.understood, g.error, None
        written = letters_only(heard.words)
        understood = written in ways if ways else similarity(written, letters_only(said)) >= 0.8
        return understood, 0.0 if understood else 1.0, None
    misses = word_misses(heard.words, said, same)
    if misses == 0:
        return True, 0.0, misses
    if phonemes:
        g = grade_line(heard, said, phonemes, same)
        return g.understood, g.error, misses
    return False, 1.0, misses


def status_of(understood: bool, row: dict) -> str:
    """`choose` keeps a clip only when a take was both understood and free of flaws, so a flaw makes it `review`."""
    return "ok" if understood and not row.get("flags") else "review"


def main() -> int:
    ap = argparse.ArgumentParser(description="Says again what the listeners said about the clips marked review.")
    ap.add_argument("--report", type=Path, default=REPORT, help="the report to read, and to write with --write")
    ap.add_argument("--write", action="store_true", help="write the new statuses; without it nothing is changed")
    args = ap.parse_args()

    report = json.loads(args.report.read_text())
    clips: dict = report["clips"]
    same = SameSound()
    changed, spoiled, left, skipped = [], [], 0, 0
    for clip_id, row in sorted(clips.items()):
        if row.get("kind") == "sound" or "sentence" in row:
            # A sound is judged by rules the take itself carries (how much of the consonant is voiced, where a vowel
            # sits), which the stored words alone do not hold; a piece of a sentence is heard in its question.
            skipped += 1
            continue
        understood, error, misses = replay(clip_id, row, same)
        status = status_of(understood, row)
        if status == row.get("status"):
            left += 1
        elif status == "ok":
            changed.append((clip_id, row, error, misses))
        else:
            spoiled.append((clip_id, row))
    for clip_id, row, error, misses in changed:
        print(f"  {clip_id:<24} review -> ok  heard {row.get('heard')!r}")
        if not args.write:
            continue
        row["status"] = "ok"
        row["error"] = round(error, 3)
        if misses is not None:
            row["wordsOk"] = misses == 0
            row["wordMisses"] = misses
    for clip_id, row in spoiled:
        print(f"  {clip_id:<24} ok -> review  heard {row.get('heard')!r}  (left alone: the report and the rules disagree)")
    print(f"{len(clips)} rows read: {left} unchanged, {len(changed)} review -> ok, {len(spoiled)} ok -> review, "
          f"{skipped} not answered by the stored words (sounds, and pieces of sentences)")
    if args.write and changed:
        tmp = args.report.with_suffix(".tmp.json")
        tmp.write_text(json.dumps(report, ensure_ascii=False, indent=1))
        tmp.replace(args.report)
        print(f"wrote {args.report}")
    elif args.write:
        print("nothing to write")
    else:
        print("nothing written; --write changes the report")
    return 0


if __name__ == "__main__":
    sys.exit(main())
