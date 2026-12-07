"""Make the game's clips with the emotive-speech voice (Drama 3, 4bit-hq, the storyteller preset).

This is generate_qwen.py with one thing changed: what speaks. Every recipe around that - how a word, a letter,
a group sound or a maths piece is asked for, what makes a take fit to keep, which of several takes wins, how the
masters are mastered, and how the reading sentences get their word times - is the code that README.md calls the
quality bar, and it is used here unchanged by subclassing Maker and replacing only clone().

The voice is a written one, not a clone: the server's storyteller preset (Mara) carries the instruction and the
seed the card names (11). Every clip's first take is drawn at that seed, so the game is one voice as far as one
seed can make it one voice; the takes after the first step the seed along, because a repeated seed repeats the
take. --seed-vary goes back to a seed per clip instead, which is how generate_qwen.py scattered its takes.

The card also names the pitch: 190 Hz, "inside the usual range for an adult woman's speech (about 165 to 255 Hz)".
A written voice drifts draw to draw, and a take far outside the range stops sounding like the same person. The
shipped set has two registers - its calm clips sit between 149 and 233 Hz and its shouts, cheers, pages and
milestones between 235 and 407 - so each delivery has a window of its own, and a take is judged against the one it
was asked for. A take outside it is only preferred against, unless --pitch-gate makes it a flaw to be retaken; when
no take inside can be found the recipe's own choice still stands, so nothing is left unmade.

'ref' here means the delivery rather than a reference wav: 'calm' is the preset as written, 'cheer' adds the
cheerful note the cheers, milestones, pages and shouts were cloned with before.

    python tools/voice/generate_drama.py                    # everything that is missing
    python tools/voice/generate_drama.py --only 'line.*'    # a slice
    python tools/voice/generate_drama.py --plan             # what it would make, and what it would cost
    python tools/voice/generate_drama.py --force            # every clip again

A stop keeps what it made: the report is written after every clip, and a clip already in the report with its
master on disk is skipped. When the server's memory guard refuses the weights, the run waits for it (as its own
advice says) and, if it never clears, stops with the refusal rather than forcing anything.
"""

from __future__ import annotations

import argparse
import atexit
import fnmatch
import json
import os
import sys
import tempfile
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np

import drama
import generate_qwen
from generate_qwen import MAX_TAKES, SALT, SAMPLE_RATE, Maker, Verdict, kind_of
from judge import PHONES, WHISPER

GENERATOR_TAG = "drama-1"
VOICE_TAG = "Drama3 4bit-hq storyteller (Mara)"
CHEER_INSTRUCTION = "a warm, cheerful woman telling a story by a campfire, pleased and excited"
SERVER_REPO = "fcmeyer/drama-3-MLX-4bit-HQ"
SERVER_REVISION = "fd137b475117e6d776e4db72aced62be82361743"
# The card measures the voice at 190 Hz and calls 165 to 255 Hz "the usual range for an adult woman". That is one
# register, and this voice speaks in two: the shouts, cheers, finished pages and milestones are the bright one. The
# percentages below are of the Qwen3 clips the game shipped, grouped the same way (5th and 95th of each group).
#
#   calm  (3133 clips)  149 .. 233 Hz, median 180
#   cheer (400 clips)   235 .. 407 Hz, median 306
#
# A single window is wrong for both groups, so each take is held to the window of the delivery it was asked for.
PITCH_HZ = {"calm": (150.0, 240.0), "cheer": (230.0, 410.0)}
GATE = False  # True makes the range a hard test of a take rather than a preference between takes


def is_running(pid: int) -> bool:
    """Whether a process of this machine has that number, without a shell and without a /proc that macOS has not got."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def take_folder(out: Path) -> None:
    """Hold the folder for this run, and refuse it to a second one.

    The report is a whole file replaced after every clip, so a run that starts beside the run that is still going
    reads a report written before that run's last clips went in and replaces it: those clips are gone from the
    record, word times and all, though their masters stay on disk. That happened once, to 528 sentences. The lock is
    the folder's; it holds the process that took it and it goes when that process does.
    """
    lock = out / ".making"
    if lock.exists():
        who = lock.read_text().strip()
        if who.split(" ")[0].isdigit() and is_running(int(who.split(" ")[0])):
            raise SystemExit(f"{out} is already being made by {who}. Wait for that run, or delete {lock} if it died.")
        print(f"taking over {out} from a run that is gone ({who})", flush=True)
    lock.write_text(f"{os.getpid()} since {time.strftime('%Y-%m-%d %H:%M:%S')}")
    atexit.register(lock.unlink, missing_ok=True)


# A clip longer than ten seconds fails the packer's check (tools/assets/check/speech.ts:75), and no recipe here judges
# how long a take is: 'line_bounds' allows twelve seconds for a sixteen-word sentence. This voice speaks about 0.41 s a
# word, so a long sentence packs past the limit unless the draw is a quick one, and one draw of a sixteen-word sentence
# took 10.4 s while another took 6.6 s. A take that would pack too long is therefore a flaw, and the retake loop asks
# again. The take is 'finish'ed before it is measured, so the number here is the one the packer would see.
PACK_LONGEST = 10.0
_recipe_inspect = generate_qwen.inspect  # the recipe's own judge of a take, kept so the range can sit beside it
_recipe_choose = generate_qwen.choose    # and its choice between takes


def delivery_of(kind: str) -> str:
    """Which of the voice's two registers a clip is spoken in."""
    return "cheer" if kind in generate_qwen.CHEER_KINDS else "calm"


def in_voice(hz: float, delivery: str = "calm") -> bool:
    low, high = PITCH_HZ[delivery]
    return not hz or low <= hz <= high


def packed_seconds(audio: np.ndarray, kind: str) -> float:
    """How long the clip made from this take would be: the master the packer sees, times the pace of its kind."""
    return round(len(generate_qwen.finish(audio)) / generate_qwen.SAMPLE_RATE * generate_qwen.pace_of(kind), 3)


def inspect(audio, kind, phonemes=None, bounds=None, voiced=0.2, check_voice=True) -> Verdict:
    """generate_qwen.inspect, with the voice's own pitch range as a flag when the range is a hard test.

    A written voice is a draw, and a draw can land on a different person: measured here, ten short words at one seed
    spread 78 Hz, and on their own seeds 114 Hz, against a shipped set whose calm clips sit between 149 and 233 Hz.
    When GATE is on a take outside the range counts as flawed, so the retake loop tries again; that is the thorough
    way and it costs takes. The default is the cheaper way, below: judge the take exactly as the recipe does, and let
    the range decide only between takes that are already equally fit.
    """
    verdict = _recipe_inspect(audio, kind, phonemes, bounds=bounds, voiced=voiced, check_voice=check_voice)
    delivery = delivery_of(kind)
    if GATE and not in_voice(verdict.pitch_hz, delivery):
        low, high = PITCH_HZ[delivery]
        verdict.flags.append(f"pitch {verdict.pitch_hz:.0f}Hz outside the {delivery} {low:.0f}-{high:.0f}Hz")
    packed = packed_seconds(audio, kind)
    if packed > PACK_LONGEST:
        verdict.extra["packed"] = packed
        verdict.flags.append(f"too long, {packed:.1f}s in the game")
    return verdict


def choose(verdicts: list[Verdict]) -> tuple[Verdict, int, str]:
    """generate_qwen.choose, then one tie-break: between takes the recipe rates equally fit, the one in the voice wins.

    The recipe weighs acoustics and how well a take was heard; it says nothing about whether the take still sounds
    like the same woman, which is what a game of 3534 clips needs. This only ever moves the choice to a take that
    the recipe also accepted - it never promotes a take the recipe rejected, and it costs no extra takes.
    """
    chosen, good, status = _recipe_choose(verdicts)
    delivery = "cheer" if chosen.ref == "cheer" else "calm"
    if not GATE and not in_voice(chosen.pitch_hz, delivery):
        pool = [v for v in verdicts if v is not chosen and v.understood and v.valid == chosen.valid
                and len(v.flags) <= len(chosen.flags) and in_voice(v.pitch_hz, delivery)
                and "too long" not in " ".join(v.flags)]
        if pool:
            chosen = min(pool, key=lambda v: v.error)
    return chosen, good, status


class DramaMaker(Maker):
    """generate_qwen.Maker that speaks through the emotive-speech server instead of loading Qwen itself."""

    def __init__(self, out: Path, scratch: Path, server: drama.Server) -> None:
        super().__init__(out, scratch)
        self.server = server
        self.clip = ""            # the clip being made, so the server's job list names it
        self.takes = 0            # how many takes the server has made, for the closing line
        self.seconds_made = 0.0   # and how much speech, to say what the run cost
        self.guard_s = 900.0      # how long one take waits for the guard to let the weights load
        self.seed_base = 11       # the seed the voice card names
        self.seed_vary = False    # a seed per clip (what generate_qwen.py did) instead of the card's one seed
        self.take_from = 0        # the take number the run starts at, so a retake draws seeds the last run did not

    def seed_of(self, clip_id: str, take: int) -> int:
        """The seed of a take: the card's own seed first, stepped along for the retakes.

        The preset names seed 11, and one seed is the closest this server has to "the same voice": a retake at the
        same seed repeats the take, so the takes after the first step along. --seed-vary keeps the old behaviour of
        scattering a seed per clip, which draws a wider spread of people.
        """
        take += self.take_from
        if not self.seed_vary:
            return (self.seed_base + 131 * take) % (2 ** 31)
        return (Maker.seed_of(clip_id, take) + self.seed_base - 11) % (2 ** 31)

    def instruction_for(self, ref: str) -> str:
        """The delivery note for a take. 'calm' is the preset as the server has it, so it needs no note of its own."""
        return CHEER_INSTRUCTION if ref == "cheer" else ""

    def clone(self, text: str, ref: str, seed: int, cap: int) -> np.ndarray | None:
        """One take of the text from the server. The only method that differs from generate_qwen.Maker."""
        take = self.server.speak(text, seed=seed % (2 ** 31), instruction=self.instruction_for(ref) or None,
                                 max_frames=drama.frames_for(cap), label=self.clip or None, guard_s=self.guard_s)
        self.takes += 1
        self.seconds_made += take.seconds
        if take.stall:
            print("  ! " + self.clip + ": the take stalled and the server cut it", flush=True)
        for warning in take.warnings:
            if "stall" in warning or "silent" in warning:
                print("  ! " + self.clip + ": " + warning, flush=True)
                break
        audio = np.asarray(take.audio, dtype=np.float32).reshape(-1)
        return audio if audio.size else None

    def entry(self, clip_id: str, line: dict, chosen: Verdict, good: int, status: str, tried: int,
              phonemes: str | None, seconds: float) -> dict:
        """The report row, with the take described as what actually made it."""
        row = super().entry(clip_id, line, chosen, good, status, tried, phonemes, seconds)
        row["take"] = {"seed": chosen.seed, "ref": chosen.ref, "model": SERVER_REPO,
                       "preset": self.server.preset, "quality": self.server.quality,
                       "instruction": self.instruction_for(chosen.ref) or None}
        return row


def make_report(server: drama.Server) -> dict:
    """The report's skeleton: what made the clips, and with what. The aligner and the two listeners are unchanged."""
    return {
        "clips": {},
        "generator": GENERATOR_TAG,
        "voice": VOICE_TAG,
        "sampleRate": SAMPLE_RATE,
        "models": {
            "speaker": {"repo": SERVER_REPO, "revision": SERVER_REVISION, "quality": server.quality,
                        "preset": server.preset,
                        "pitchHz": {k: list(v) for k, v in PITCH_HZ.items()}},
            "aligner": {"repo": generate_qwen.ALIGNER_REPO, "revision": generate_qwen.ALIGNER_REVISION},
            "words": {"repo": WHISPER[0], "revision": WHISPER[1]},
            "sounds": {"repo": PHONES[0], "revision": PHONES[1]},
        },
    }


def plan(lines: list[dict], clips: dict, out: Path, force: bool) -> tuple[list[dict], float]:
    """What is left to make and roughly how much speech it is: about 0.42 s a word plus the silence between."""
    todo = [e for e in lines if force or e["id"] not in clips or not (out / (e["id"] + ".wav")).exists()]
    seconds = sum(0.42 * len((e.get("say") or e["text"]).split()) + 0.55 for e in todo)
    return todo, seconds


def main() -> None:
    ap = argparse.ArgumentParser(description="Make the game's clips with the emotive-speech voice.")
    ap.add_argument("--only", default="", help="comma-separated id patterns, as in 'word.*,letter.r'")
    ap.add_argument("--force", action="store_true", help="make clips that are already made")
    ap.add_argument("--out", type=Path, default=generate_qwen.DEFAULT_OUT, help="where the masters and report go")
    ap.add_argument("--takes", type=int, default=MAX_TAKES, help="the most takes tried of a clip, six by default")
    ap.add_argument("--salt", type=int, default=SALT, help="the series of seeds the takes are made with, 0 by default")
    ap.add_argument("--seed", type=int, default=11, help="the voice card's seed, 11 by default")
    ap.add_argument("--take-from", type=int, default=0,
                    help="the take number the run starts at, so a retake draws seeds the last run did not, 0 by default")
    ap.add_argument("--seed-vary", action="store_true",
                    help="draw a seed per clip instead of the card's one seed, as generate_qwen.py did")
    ap.add_argument("--pitch-window", default="", metavar="CALM,CHEER",
                    help="the pitch range this voice lives in: calm,cheer, as in '150,240,230,410'. "
                         "The default is the range of the clips the game shipped, one for each delivery.")
    ap.add_argument("--pitch-gate", action="store_true",
                    help="treat a take outside the range as flawed and retake it, instead of only preferring takes "
                         "inside it (costs takes)")
    ap.add_argument("--preset", default=drama.PRESET, help="the server's voice preset, 'storyteller' by default")
    ap.add_argument("--quality", default=drama.QUALITY, help="the server's tier, 'high' by default")
    ap.add_argument("--server", default=drama.SERVER, help="where the server listens, " + drama.SERVER + " by default")
    ap.add_argument("--wait-for-memory", type=float, default=600.0,
                    help="seconds to wait for the memory guard before giving up, 600 by default (0 = do not wait)")
    ap.add_argument("--plan", action="store_true", help="say what would be made and stop")
    args = ap.parse_args()

    global PITCH_HZ, GATE
    generate_qwen.MAX_TAKES, generate_qwen.SALT = args.takes, args.salt
    if args.pitch_window:
        numbers = [float(v) for v in args.pitch_window.replace(":", ",").split(",")]
        if len(numbers) != 4:
            raise SystemExit("--pitch-window wants four numbers: calm low, calm high, cheer low, cheer high")
        PITCH_HZ = {"calm": tuple(sorted(numbers[0:2])), "cheer": tuple(sorted(numbers[2:4]))}
    GATE = args.pitch_gate
    generate_qwen.inspect = inspect  # the recipe's judge of a take, with the voice's range on it
    generate_qwen.choose = choose    # and its choice between takes, which then prefers the ones in the voice
    server = drama.Server(args.server, preset=args.preset, quality=args.quality)

    lines = json.loads(generate_qwen.LINES.read_text())
    patterns = [p.strip() for p in args.only.split(",") if p.strip()]
    wanted = [e for e in lines if not patterns or any(fnmatch.fnmatch(e["id"], p) for p in patterns)]

    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    report_path = out / "report.json"
    report = make_report(server)
    if report_path.exists():
        old = json.loads(report_path.read_text())
        if old.get("voice") == VOICE_TAG:
            report = old
    clips: dict = report.setdefault("clips", {})

    todo, seconds = plan(wanted, clips, out, args.force)
    print(f"{len(wanted)} wanted, {len(todo)} to make, {len(wanted) - len(todo)} already made "
          f"({seconds / 60:.0f} min of speech)", flush=True)
    if args.plan:
        by_kind: dict[str, int] = {}
        for e in todo:
            by_kind[kind_of(e["id"])] = by_kind.get(kind_of(e["id"]), 0) + 1
        print("  " + ", ".join(f"{k} {v}" for k, v in sorted(by_kind.items(), key=lambda kv: -kv[1])), flush=True)
        return

    info = server.preset_info()
    print(f"voice: {info['name']}, {info['role']} - {info['blurb']} (preset {info['id']}, seed {info['seed']})",
          flush=True)

    take_folder(out)

    def remember() -> None:
        tmp = report_path.with_suffix(".tmp.json")
        tmp.write_text(json.dumps(report, ensure_ascii=False, indent=1))
        tmp.replace(report_path)

    if not todo:
        # A run with nothing left to make still has work when a sentence was made before there was an aligner to time
        # it: the word times are filled here too, so running the generator again finishes a set instead of saying
        # 'nothing to make' over a report the reading course cannot use.
        with tempfile.TemporaryDirectory(prefix="ua-drama-") as td:
            maker = DramaMaker(out, Path(td), server)
            maker.fill_times(clips, remember)
        print("nothing to make", flush=True)
        return

    started = time.time()
    with tempfile.TemporaryDirectory(prefix="ua-drama-") as td:
        maker = DramaMaker(out, Path(td), server)
        maker.guard_s = max(0.0, args.wait_for_memory)
        maker.seed_base, maker.seed_vary = args.seed, args.seed_vary
        maker.take_from = args.take_from
        try:
            for n, line in enumerate(todo, 1):
                kind = kind_of(line["id"])
                maker.clip = line["id"]
                print(f"[{n}/{len(todo)}] {line['id']}", flush=True)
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
            # fill_times only touches reading sentences that have a master and no word times, so a partial run still
            # leaves every sentence it made ready for 'pnpm voice:times'.
            maker.fill_times(clips, remember)
        except drama.ServerError as e:
            remember()
            if e.guard:
                print("\nthe memory guard refused the weights: " + e.message + "\n" + (e.action or "") +
                      f"\n{len(clips)} clips are in the report and keep. Run again when the machine has room.",
                      flush=True)
                raise SystemExit(3) from None
            raise SystemExit(f"\nthe server refused: [{e.code}] {e.message}" +
                             (f"\n  {e.action}" if e.action else "")) from None

    review = [cid for cid, e in clips.items() if e.get("status") == "review"]
    print(f"done in {(time.time() - started) / 60:.1f} min; {maker.takes} takes, {maker.seconds_made / 60:.0f} min of "
          f"speech; {len(clips)} clips in the report; review: {review}", flush=True)


if __name__ == "__main__":
    main()
