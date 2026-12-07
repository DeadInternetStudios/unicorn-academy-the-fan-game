"""The emotive-speech server spoken to as a voice: one small local HTTP client, no SDK.

`docs/agents/README.md` in the emotive-speech checkout is the contract this follows: the server runs on this
machine only, one job at a time, and its memory guard decides whether the weights may load. This client never
forces the guard, never names another tier, and never downloads a checkpoint.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any

import numpy as np

SERVER = "http://127.0.0.1:8808"
PRESET = "storyteller"
QUALITY = "high"
SAMPLE_RATE = 24000
FRAME_S = 0.046  # one generation frame, per emotive-speech's config.yaml and engine

# Errors the server reports as "the machine cannot do this now" rather than "this request is wrong".
WAITING = ("resource_guard", "slot_busy", "queue_full", "busy", "timeout", "not_ready", "in_use", "client_closed")


class ServerError(Exception):
    """A refusal or failure, with the server's own code and, when it gave one, its advice."""

    def __init__(self, code: str, message: str, *, status: int | None = None, action: str | None = None):
        super().__init__(message)
        self.code, self.message, self.status, self.action = code, message, status, action

    @property
    def guard(self) -> bool:
        """True when the memory guard is what stood in the way: waiting is the only lawful answer."""
        return self.code == "resource_guard"

    @property
    def waiting(self) -> bool:
        return self.code in WAITING


@dataclass
class Take:
    """One take as the server made it, before any of the game's mastering."""

    audio: np.ndarray
    sample_rate: int
    seed: int
    seconds: float
    warnings: list[str] = field(default_factory=list)
    stall: bool = False


def _resample(audio: np.ndarray, rate: int, to: int = SAMPLE_RATE) -> np.ndarray:
    """The masters are 24 kHz mono, and the model's own rate is not guaranteed: resample rather than assume."""
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    if rate == to or audio.size == 0:
        return audio
    from math import gcd

    from scipy.signal import resample_poly

    step = gcd(int(rate), int(to))
    return resample_poly(audio, int(to) // step, int(rate) // step).astype(np.float32)


def frames_for(cap: int) -> int:
    """A token cap from the Qwen generator, as a frame cap here. Drama 3 stops at the cap, so it is never generous.

    The old generator passed `max_tokens` (roughly 0.055 s of speech per token) and relied on the take being cut
    short when it ran out; Drama 3 takes one frame per 46 ms, and a take that hits the cap ends mid-word.
    """
    seconds = max(2.0, cap * 0.055)
    return int(max(64, min(1024, round(seconds / FRAME_S))))


class Server:
    """The local speech server, called over HTTP so nothing here needs its package or its venv."""

    def __init__(self, base: str = SERVER, *, preset: str = PRESET, quality: str = QUALITY, timeout: float = 60.0) -> None:
        self.base = base.rstrip("/")
        self.preset = preset
        self.quality = quality
        self.timeout = timeout

    # -- plumbing ---------------------------------------------------------------
    def _call(self, method: str, path: str, body: dict[str, Any] | None = None, *, timeout: float | None = None) -> bytes:
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                err = json.loads(raw)["error"]
                raise ServerError(str(err.get("code", "internal")), str(err.get("message", raw[:200])),
                                  status=e.code, action=err.get("action")) from None
            except (ValueError, KeyError, TypeError):
                raise ServerError("internal", f"HTTP {e.code} from {path}", status=e.code) from None
        except urllib.error.URLError as e:
            raise ServerError("service_unavailable",
                              f"{self.base} did not answer ({e.reason}). Start it with 'cd emotive-speech && .venv/bin/python tts.py up'.",
                              ) from None

    def _json(self, method: str, path: str, body: dict[str, Any] | None = None, *, timeout: float | None = None) -> dict[str, Any]:
        return json.loads(self._call(method, path, body, timeout=timeout))

    # -- what the server offers -------------------------------------------------
    def presets(self) -> dict[str, Any]:
        return self._json("GET", "/v1/presets")

    def preset_info(self) -> dict[str, Any]:
        """The preset this client speaks with, as the server describes it (its instruction and its seed)."""
        for p in self.presets().get("presets", []):
            if p.get("id") == self.preset:
                return p
        raise ServerError("invalid_request", f"the server has no preset {self.preset!r}")

    def readiness(self) -> dict[str, Any]:
        """Whether the guard would let the weights load right now. Loads nothing; takes about five seconds."""
        return self._json("GET", f"/v1/readiness?quality={self.quality}", timeout=120.0)

    def wait_for_memory(self, *, budget_s: float = 600.0, every_s: float = 45.0, log=print) -> None:
        """Wait for the guard to allow a load, as its own action text says: re-check, never force.

        Raises the guard's refusal when the budget runs out, so a long run stops before it makes anything.
        """
        deadline = time.monotonic() + budget_s
        while True:
            ready = self.readiness()
            if ready.get("would_load"):
                for w in ready.get("warnings") or []:
                    log(f"  note: {w}")
                return
            why = "; ".join(ready.get("refusals") or ["the memory guard refused for a reason it did not name"])
            if time.monotonic() >= deadline:
                raise ServerError("resource_guard", why, action=f"retry_after_s={ready.get('retry_after_s')}")
            log(f"  waiting for memory: {why}")
            time.sleep(max(1.0, min(every_s, deadline - time.monotonic())))

    # -- speaking ---------------------------------------------------------------
    def speak(self, text: str, *, seed: int, instruction: str | None = None, max_frames: int | None = None,
              label: str | None = None, wait_s: float = 900.0, guard_s: float = 0.0, log=print) -> Take:
        """One take of `text`. Submits one job, waits for it, and reads the wav the server wrote.

        The readiness route says whether the weights may load, and the load checks again when the job starts, so the
        two can disagree for a few seconds. When the load is refused the take waits for the guard, as its advice says,
        for up to `guard_s` seconds before the refusal is raised. It is never retried past that, and never forced.
        """
        deadline = time.monotonic() + max(0.0, guard_s)
        while True:
            try:
                return self._speak_once(text, seed=seed, instruction=instruction, max_frames=max_frames, label=label,
                                        wait_s=wait_s)
            except ServerError as e:
                if not (e.guard and time.monotonic() < deadline):
                    raise
                log(f"  waiting for memory: {e.message.splitlines()[-1].strip() if e.message else e.code}")
                time.sleep(max(1.0, min(30.0, deadline - time.monotonic())))

    def _speak_once(self, text: str, *, seed: int, instruction: str | None, max_frames: int | None,
                    label: str | None, wait_s: float) -> Take:
        body: dict[str, Any] = {"input": text, "preset": self.preset, "quality": self.quality, "seed": int(seed)}
        if instruction:
            body["instruction"] = instruction
        if max_frames:
            body["max_frames"] = int(max_frames)
        if label:
            body["label"] = label
        job = self._json("POST", "/v1/jobs", body)
        job_id = job["id"]
        deadline = time.monotonic() + wait_s
        while job.get("status") not in ("done", "failed", "cancelled"):
            if time.monotonic() >= deadline:
                self._call("DELETE", f"/v1/jobs/{job_id}")
                raise ServerError("timeout", f"job {job_id} was still {job.get('status')} after {wait_s:.0f} s and was cancelled")
            left = max(0.0, deadline - time.monotonic())
            job = self._json("GET", f"/v1/jobs/{job_id}?wait={min(30.0, left)}", timeout=min(30.0, left) + 60.0)
        if job.get("status") == "failed":
            err = job.get("error") or {}
            raise ServerError(str(err.get("code", "internal")), str(err.get("message", "the job failed")))
        if job.get("status") == "cancelled":
            raise ServerError("timeout", f"job {job_id} was cancelled")
        return self._take(job, job_id)

    def _take(self, job: dict[str, Any], job_id: str) -> Take:
        req = urllib.request.Request(f"{self.base}/v1/jobs/{job_id}/audio")
        try:
            with urllib.request.urlopen(req, timeout=120.0) as r:
                raw = r.read()
                rate = int(r.headers.get("X-Sample-Rate") or 0)
        except urllib.error.HTTPError as e:
            raise ServerError("internal", f"HTTP {e.code} fetching the audio of {job_id}", status=e.code) from None
        except urllib.error.URLError as e:
            raise ServerError("service_unavailable", f"{self.base} stopped answering ({e.reason})") from None
        import io

        import soundfile as sf

        audio, wav_rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
        rate = rate or wav_rate
        mono = _resample(audio.mean(axis=1), rate)
        result = job.get("result") or {}
        return Take(audio=mono, sample_rate=SAMPLE_RATE, seed=int((result.get("seed") or job.get("seed") or 0)),
                    seconds=len(mono) / SAMPLE_RATE, warnings=list(result.get("warnings") or []),
                    stall=bool(result.get("stalled")))
