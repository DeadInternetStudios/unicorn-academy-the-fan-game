"""Put a finished set of masters in place of the ones the game ships.

`generate_drama.py --out assets/source/voice-next` writes a whole new set beside the old
one so the game keeps building while the run is going. This checks that the new set is
complete and in the shape the packer wants, then swaps it in and re-makes what is derived
from it: the word times of the reading course, and the packed mp3s.

    /tmp/ua-voice/.venv/bin/python tools/voice/adopt.py --dry    # say what would happen
    /tmp/ua-voice/.venv/bin/python tools/voice/adopt.py          # do it

Nothing is deleted until every check has passed.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LINES = ROOT / "tools/voice/lines.json"
LIVE = ROOT / "assets/source/voice"
DEFAULT_NEXT = ROOT / "assets/source/voice-next"
SAMPLE_RATE = 24000


def clips() -> list[dict]:
    return json.loads(LINES.read_text())


def look_at(path: Path) -> tuple[int, int, str]:
    """(channels, rate, subtype) of a wav, read from its header rather than its audio."""
    import soundfile as sf

    info = sf.info(str(path))
    return info.channels, info.samplerate, info.subtype


def check(next_dir: Path, wanted: list[dict] | None = None) -> list[str]:
    wanted = clips() if wanted is None else wanted
    problems: list[str] = []
    report_path = next_dir / "report.json"
    if not report_path.exists():
        return [f"{report_path} is missing: the run has not written its report"]
    report = json.loads(report_path.read_text())
    rows = report.get("clips", {})
    for entry in wanted:
        clip_id = entry["id"]
        master = next_dir / f"{clip_id}.wav"
        if not master.exists():
            problems.append(f"{clip_id}: no master")
            continue
        if clip_id not in rows:
            problems.append(f"{clip_id}: no report row")
            continue
        channels, rate, subtype = look_at(master)
        if (channels, rate, subtype) != (1, SAMPLE_RATE, "PCM_16"):
            problems.append(
                f"{clip_id}: {channels} channel(s), {rate} Hz, {subtype}; wanted 1, {SAMPLE_RATE} Hz, PCM_16"
            )
    lines = [e for e in wanted if e["id"].startswith("line.")]
    for entry in lines:
        if not rows.get(entry["id"], {}).get("words"):
            problems.append(f"{entry['id']}: no word times (the reading course needs them)")
    return problems


def swap(next_dir: Path, live: Path) -> None:
    """Move the new masters over the old ones, keeping the old directory until it is empty."""
    kept = []
    for old in sorted(live.glob("*.wav")):
        new = next_dir / old.name
        if new.exists():
            old.unlink()
        else:
            kept.append(old.name)
    for new in sorted(next_dir.glob("*.wav")):
        shutil.move(str(new), str(live / new.name))
    for extra in ("report.json",):
        shutil.move(str(next_dir / extra), str(live / extra))
    (live / "build.json").unlink(missing_ok=True)
    stale = next_dir / "report.tmp.json"
    stale.unlink(missing_ok=True)
    if kept:
        print(f"  {len(kept)} old masters had no new take and were left in place: {kept[:3]}")


def run(*command: str) -> None:
    print("  $", " ".join(command))
    done = subprocess.run(command, cwd=ROOT, text=True)
    if done.returncode != 0:
        raise SystemExit(f"{command[0]} exited {done.returncode}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--next", type=Path, default=DEFAULT_NEXT, help="the set to put in place")
    parser.add_argument("--live", type=Path, default=LIVE, help="the set the game builds from")
    parser.add_argument("--dry", action="store_true", help="check and report, change nothing")
    parser.add_argument("--skip-pack", action="store_true", help="stop after the word times")
    args = parser.parse_args()

    next_dir, live = args.next.resolve(), args.live.resolve()
    if not next_dir.is_dir():
        raise SystemExit(f"{next_dir} is not a directory")
    print(f"checking {next_dir}")
    problems = check(next_dir)
    if problems:
        print(f"{len(problems)} problems, nothing changed:")
        for line in problems[:40]:
            print("  -", line)
        if len(problems) > 40:
            print(f"  ... and {len(problems) - 40} more")
        return 1
    masters = len(list(next_dir.glob("*.wav")))
    print(f"  {masters} masters, all mono {SAMPLE_RATE} Hz, all reported, every sentence timed")
    if args.dry:
        print("dry run: nothing changed")
        return 0

    print(f"swapping {next_dir} into {live}")
    swap(next_dir, live)
    print("word times of the reading course")
    run("pnpm", "voice:times")
    if args.skip_pack:
        print("stopped before packing; run pnpm assets:build speech when ready")
        return 0
    print("packing the speech the game loads")
    run("pnpm", "assets:build", "speech")
    print("done: the new voice is in assets/source/voice, the mp3s and line-times.json follow it")
    return 0


if __name__ == "__main__":
    sys.exit(main())
