"""The sums of the bench, and one small clip through all of it."""

from pathlib import Path
import subprocess
import tempfile
import unittest

from bench import Result, Score, bench, encode_dollars, lowest_percent, storage_dollars, summary


FILTERS = subprocess.check_output(["ffmpeg", "-hide_banner", "-filters"], text=True)


class Sums(unittest.TestCase):
    def test_lowest_percent_is_the_worst_frame_of_a_short_clip(self):
        self.assertEqual(lowest_percent([90.0, 40.0, 95.0]), 40.0)

    def test_lowest_percent_passes_over_one_bad_frame_in_a_long_clip(self):
        self.assertEqual(lowest_percent([10.0, 50.0, *[90.0] * 198]), 50.0)

    def test_a_minute_on_two_cores_and_eight_gib(self):
        self.assertAlmostEqual(encode_dollars(60, 2, 8), 0.0036)

    def test_a_gigabyte_for_a_month(self):
        self.assertAlmostEqual(storage_dollars(1e9), 0.015)

    def test_summary_keeps_frame_rates_apart_and_names_no_clip(self):
        slow = Result(30, False, 20, 50 * 2**20, [Score(720, 30, 90, 80, 2000), Score(1080, 30, 94, 85, 4000)])
        fast = Result(60, True, 90, 100 * 2**20, [Score(1080, 60, 88, 70, 4500)])
        text = summary([slow, slow, fast], 2, 8)
        self.assertIn("under 48 fps: 2 clips, 1.0 minutes", text)
        self.assertIn("| 1080 | 30 | 94.0 | 94.0 | 85.0 | 4,000 |", text)
        self.assertIn("48 fps and over: 1 clips, 1.0 minutes", text)
        self.assertIn("90 s to encode here ($0.0054 at 2 vCPU and 8 GiB), 100 MiB stored", text)


@unittest.skipUnless("libvmaf" in FILTERS, "FFmpeg without libvmaf")
class WholeRun(unittest.TestCase):
    def clip(self, directory: Path, size: str) -> Path:
        path = directory / "clip.mp4"
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", f"testsrc2=size={size}:rate=30:duration=1",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path),
        ], check=True)
        return path

    def test_scores_every_size_and_leaves_nothing_behind(self):
        with tempfile.TemporaryDirectory() as holder:
            scratch = Path(holder) / "scratch"
            scratch.mkdir()
            result = bench(self.clip(Path(holder), "1080x1920"), scratch)
            self.assertEqual([score.side for score in result.scores], [360, 720, 1080])
            self.assertTrue(all(0 < score.low <= score.mean <= 100 and score.kbps > 0 for score in result.scores))
            self.assertAlmostEqual(result.seconds, 1, places=1)
            self.assertEqual(list(scratch.iterdir()), [])

    def test_says_nothing_about_a_clip_under_1080(self):
        with tempfile.TemporaryDirectory() as holder:
            self.assertIsNone(bench(self.clip(Path(holder), "720x1280"), Path(holder)))


if __name__ == "__main__":
    unittest.main()
