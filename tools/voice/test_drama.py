"""Tests of the client that speaks to the emotive-speech server, and of the one difference in the generator.

They need neither the server nor a model: the server is a stand-in that answers the few routes the client uses and
remembers what it was asked.
"""

import io
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import soundfile as sf

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import drama
import generate_drama
import generate_qwen


def wav_bytes(seconds: float = 0.1, rate: int = 24000) -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, np.zeros(int(seconds * rate), dtype="float32"), rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


class Handler(BaseHTTPRequestHandler):
    """A server that answers readiness, one job and its audio, and remembers what it was asked."""

    asked: list = []
    would_load = False
    refusal = "only 1.0 GB of memory is free or reclaimable, less than the 26.1 GB of weights"

    def log_message(self, *args) -> None:
        pass

    def _body(self) -> dict:
        return json.loads(self.rfile.read(int(self.headers["Content-Length"])))

    def _json(self, code: int, body: dict) -> None:
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path.startswith("/v1/readiness"):
            self._json(200, {"model": "4bit-hq", "would_load": self.would_load,
                             "refusals": [] if self.would_load else [self.refusal], "warnings": []})
        elif self.path.startswith("/v1/presets"):
            self._json(200, {"presets": [{"id": "storyteller", "name": "Mara", "seed": 11,
                                          "instruction": "a warm, unhurried woman telling a story by a campfire"}]})
        elif "/audio" in self.path:
            raw = wav_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("X-Sample-Rate", "24000")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        elif self.path.startswith("/v1/jobs/"):
            self._json(200, {"id": "job-1", "status": "done",
                             "result": {"seed": 11, "warnings": [], "stalled": False}})
        else:
            self._json(404, {"error": {"code": "not_found", "message": "no such route"}})

    def do_POST(self) -> None:
        body = self._body()
        self.asked.append(body)
        if body.get("seed", 0) < 0:
            self._json(503, {"error": {"code": "resource_guard", "message": "no room", "action": "retry_after_s=600"}})
            return
        self._json(202, {"id": "job-1", "status": "queued"})


class Served(unittest.TestCase):
    """The client against a server that is not really there."""

    def setUp(self) -> None:
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        Handler.asked, Handler.would_load = [], False
        self.server = drama.Server(f"http://127.0.0.1:{self.httpd.server_port}")

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()

    def test_the_preset_is_the_one_the_game_asks_for(self):
        self.assertEqual(self.server.preset_info()["seed"], 11)
        self.assertEqual(self.server.preset, "storyteller")
        self.assertEqual(self.server.quality, "high")

    def test_a_refused_load_is_a_guard_error_naming_what_stands_in_the_way(self):
        with self.assertRaises(drama.ServerError) as caught:
            self.server.wait_for_memory(budget_s=0)
        self.assertTrue(caught.exception.guard)
        self.assertIn("reclaimable", caught.exception.message)
        self.assertEqual(Handler.asked, [], "nothing may be submitted while the guard refuses")

    def test_a_take_comes_back_at_the_masters_rate_and_with_the_tier_asked_for(self):
        take = self.server.speak("A cat sat.", seed=11, max_frames=100)
        self.assertEqual(take.sample_rate, 24000)
        self.assertAlmostEqual(take.seconds, 0.1, places=3)
        self.assertEqual(Handler.asked[0]["quality"], "high")
        self.assertEqual(Handler.asked[0]["preset"], "storyteller")

    def test_the_frame_cap_never_exceeds_what_the_server_allows(self):
        self.assertLessEqual(drama.frames_for(900), 1024)
        self.assertGreaterEqual(drama.frames_for(0), 64)
        self.assertLess(drama.frames_for(160), drama.frames_for(900))


class Recipe(unittest.TestCase):
    """The generator keeps the recipes it was given and replaces only what speaks."""

    def test_the_only_methods_replaced_are_the_speaker_the_seed_and_the_report_row(self):
        self.assertTrue(issubclass(generate_drama.DramaMaker, generate_qwen.Maker))
        replaced = {name for name, value in vars(generate_drama.DramaMaker).items() if callable(value)}
        self.assertLessEqual(replaced, {"__init__", "clone", "entry", "instruction_for", "seed_of"})

    def tone(self, hz: float, level: float = 0.3) -> "np.ndarray":
        import numpy as np

        rate, seconds = 24000, 0.5
        t = np.arange(int(seconds * rate)) / rate
        return (level * np.sin(2 * np.pi * hz * t)).astype(np.float32)

    def test_the_pitch_range_is_a_hard_test_only_when_asked_for(self):
        """By default a stray take keeps the recipe's flags; --pitch-gate makes the range one of them."""
        for low, high in generate_drama.PITCH_HZ.values():
            self.assertLess(low, high)
        was = generate_drama.GATE
        try:
            generate_drama.GATE = True
            gated = generate_drama.inspect(self.tone(290.0), "word", check_voice=False)
            self.assertTrue(any(f.startswith("pitch ") and "outside" in f for f in gated.flags))
            inside = generate_drama.inspect(self.tone(190.0), "word", check_voice=False)
            self.assertFalse(any("outside" in f for f in inside.flags))
            generate_drama.GATE = False
            soft = generate_drama.inspect(self.tone(290.0), "word", check_voice=False)
            self.assertFalse(any("outside" in f for f in soft.flags))
        finally:
            generate_drama.GATE = was

    def test_a_shout_may_be_brighter_than_a_word_and_is_still_in_the_voice(self):
        """The voice speaks in two registers, and a window for each, so a shout is not judged as a word."""
        calm_low, calm_high = generate_drama.PITCH_HZ["calm"]
        cheer_low, cheer_high = generate_drama.PITCH_HZ["cheer"]
        self.assertLess(calm_high, cheer_high)
        self.assertFalse(generate_drama.in_voice(300.0, "calm"))
        self.assertTrue(generate_drama.in_voice(300.0, "cheer"))
        self.assertTrue(generate_drama.in_voice(200.0, "calm"))
        self.assertFalse(generate_drama.in_voice(200.0, "cheer"))
        self.assertEqual(generate_drama.delivery_of("shout"), "cheer")
        self.assertEqual(generate_drama.delivery_of("cheer"), "cheer")
        self.assertEqual(generate_drama.delivery_of("word"), "calm")
        self.assertEqual(generate_drama.delivery_of("line"), "calm")

    def test_a_take_that_cannot_be_heard_inside_its_register_keeps_the_recipes_choice(self):
        """The window never makes a clip unmade: with no take inside it, the recipe's pick stands."""
        import copy

        first = generate_drama.inspect(self.tone(300.0), "shout", check_voice=False)
        first.pitch_hz, first.understood, first.error, first.seed = 300.0, True, 0.0, 1
        second = copy.copy(first)
        second.pitch_hz, second.error, second.seed = 310.0, 0.1, 2
        was = generate_drama.GATE
        try:
            generate_drama.GATE = False
            chosen, _, _ = generate_drama.choose([first, second])
            self.assertEqual(chosen.seed, 1)
        finally:
            generate_drama.GATE = was

    def long_tone(self, seconds: float) -> "np.ndarray":
        import numpy as np

        rate = 24000
        t = np.arange(int(seconds * rate)) / rate
        return (0.3 * np.sin(2 * np.pi * 190.0 * t)).astype(np.float32)

    def test_a_take_that_would_pack_longer_than_the_game_allows_is_a_flaw(self):
        """The packer fails any clip over ten seconds, and no other recipe here measures a take's length."""
        limit = generate_drama.PACK_LONGEST
        self.assertEqual(limit, 10.0)
        long_take = generate_drama.inspect(self.long_tone(limit + 1.0), "line", check_voice=False)
        self.assertTrue(any(f.startswith("too long") for f in long_take.flags))
        self.assertGreater(long_take.extra["packed"], limit)
        short_take = generate_drama.inspect(self.long_tone(2.0), "line", check_voice=False)
        self.assertFalse(any(f.startswith("too long") for f in short_take.flags))

    def test_a_quick_draw_is_kept_over_one_that_would_pack_too_long(self):
        """A sentence with a slow draw and a quick one: the quick one is the clip."""
        import copy

        slow = generate_drama.inspect(self.long_tone(11.0), "line", check_voice=False)
        slow.pitch_hz, slow.understood, slow.error, slow.seed = 190.0, True, 0.0, 1
        quick = copy.copy(slow)
        quick.pitch_hz, quick.error, quick.seed, quick.flags = 190.0, 0.2, 2, []
        quick.audio = self.long_tone(2.0)
        was = generate_drama.GATE
        try:
            generate_drama.GATE = False
            chosen, _, _ = generate_drama.choose([slow, quick])
            self.assertEqual(chosen.seed, 2)
        finally:
            generate_drama.GATE = was

    def test_the_choice_between_equally_fit_takes_prefers_the_one_in_the_voice(self):
        """A take outside the range is never promoted over one the recipe already accepted."""
        import copy

        stray = generate_drama.inspect(self.tone(400.0), "sound", check_voice=False)
        stray.pitch_hz, stray.understood, stray.error, stray.seed = 400.0, True, 0.0, 1
        fit = copy.copy(stray)
        fit.pitch_hz, fit.error, fit.seed = 190.0, 0.2, 2
        was = generate_drama.GATE
        try:
            generate_drama.GATE = False
            chosen, _, _ = generate_drama.choose([stray, fit])
            self.assertEqual(chosen.seed, 2)
            # and the recipe still has the last word when both are in the voice
            worse = copy.copy(fit)
            worse.pitch_hz, worse.error, worse.seed = 200.0, 0.9, 3
            self.assertEqual(generate_drama.choose([fit, worse])[0].seed, 2)
        finally:
            generate_drama.GATE = was

    def test_the_report_says_which_voice_made_the_clips(self):
        report = generate_drama.make_report(drama.Server())
        self.assertEqual(report["generator"], "drama-1")
        self.assertEqual(report["sampleRate"], 24000)
        self.assertEqual(report["models"]["speaker"]["preset"], "storyteller")
        self.assertEqual(report["models"]["speaker"]["quality"], "high")
        self.assertIn("Mara", report["voice"])
        self.assertEqual(report["models"]["aligner"]["repo"], generate_qwen.ALIGNER_REPO)

    def test_the_plan_names_only_what_has_no_master(self):
        lines = [{"id": "word.cat", "text": "Cat."}, {"id": "word.dog", "text": "Dog."}]
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            (out / "word.cat.wav").write_bytes(b"")
            (out / "word.dog.wav").write_bytes(b"")
            todo, seconds = generate_drama.plan(lines, {"word.cat": {"seconds": 1.0}}, out, False)
            self.assertEqual([e["id"] for e in todo], ["word.dog"])
            self.assertAlmostEqual(seconds, 0.42 + 0.55)
            self.assertEqual(len(generate_drama.plan(lines, {"word.cat": {}}, out, True)[0]), 2)

    def test_a_cheer_is_asked_for_in_the_presets_own_voice_and_a_cheer_in_a_happier_one(self):
        maker = generate_drama.DramaMaker.__new__(generate_drama.DramaMaker)
        self.assertEqual(maker.instruction_for("calm"), "")
        self.assertIn("cheerful", maker.instruction_for("cheer"))

    def test_a_second_run_is_refused_a_folder_the_first_one_holds(self):
        """Two runs on one folder lose clips: the report is a whole file, and whoever writes last wins."""
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            (out / ".making").write_text(f"{os.getpid()} since now")
            with self.assertRaises(SystemExit) as caught:
                generate_drama.take_folder(out)
            self.assertIn("already being made", str(caught.exception))

    def test_a_folder_a_run_left_when_it_died_is_taken_over(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            (out / ".making").write_text("4194303 since yesterday")  # a number the system cannot allocate
            self.assertFalse(generate_drama.is_running(4194303))
            generate_drama.take_folder(out)  # no refusal: it prints the takeover and writes its own lock
            self.assertEqual((out / ".making").read_text().split(" ")[0], str(os.getpid()))


if __name__ == "__main__":
    unittest.main()
