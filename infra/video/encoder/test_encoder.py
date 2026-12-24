"""Run via vp exec python3 -B -m unittest discover -s infra/video/encoder -v."""

from contextlib import contextmanager
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from encode import MAX_BYTES
from server import Encoder


WORKER = "https://video.example.test"
JOB = {"sourceUrl": WORKER + "/read", "outputBaseUrl": WORKER + "/put"}
FILTERS = subprocess.check_output(["ffmpeg", "-hide_banner", "-filters"], text=True)


class MockStorage(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200 if self.path == "/read" else 404)
        self.send_header("Content-Length", str(self.server.size or len(self.server.clip)))
        self.end_headers()
        self.wfile.write(self.server.clip)

    def do_PUT(self):
        filename = self.path.removeprefix("/put/")
        self.server.files[filename] = self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(self.server.write_status)
        self.end_headers()


@contextmanager
def listen(handler):
    with HTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()


def fixture(*, size="216x384", duration=1, fps=30, audio=False, hdr=False, rotation=False, video_delay=0):
    with tempfile.TemporaryDirectory() as scratch:
        clip = Path(scratch) / "clip.mp4"
        cmd = ["ffmpeg", "-v", "error", "-itsoffset", str(video_delay), "-f", "lavfi", "-i",
               f"testsrc2=size={size}:rate={fps}:duration={duration}"]
        if audio:
            cmd.extend(["-f", "lavfi", "-i", f"sine=duration={duration + video_delay}", "-c:a", "aac"])
        if video_delay:
            cmd.extend(["-fps_mode", "passthrough"])
        if hdr:
            cmd.extend([
                "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
                "-c:v", "libx265", "-x265-params", "log-level=error:pools=none",
            ])
        else:
            cmd.extend(["-c:v", "libx264"])
        cmd.extend(["-metadata", "title=private-title", "-preset", "ultrafast", str(clip)])
        subprocess.run(cmd, check=True)
        if rotation:
            rotated = Path(scratch) / "rotated.mp4"
            subprocess.run([
                "ffmpeg", "-v", "error", "-display_rotation", "90", "-i", str(clip),
                "-c", "copy", str(rotated),
            ], check=True)
            return rotated.read_bytes()
        return clip.read_bytes()


class TestEncoder(unittest.TestCase):
    def request(self, clip, *, job=JOB, size=None, write_status=204):
        with listen(MockStorage) as storage, listen(Encoder) as encoder:
            storage.clip, storage.size = clip, size
            storage.files, storage.write_status = {}, write_status
            with patch.dict("os.environ", WORKER_ORIGIN=WORKER), patch(
                "http.client.HTTPSConnection",
                side_effect=lambda host, timeout: http.client.HTTPConnection(*storage.server_address, timeout=timeout),
            ):
                connection = http.client.HTTPConnection(*encoder.server_address)
                connection.request("POST", "/encode", body=json.dumps(job))
                response = connection.getresponse()
                result = json.loads(response.read())
                connection.close()
                return response.status, result, storage.files

    def test_rotated_movie_creates_playable_adaptive_stream_and_poster(self):
        status, result, files = self.request(fixture(
            size="768x432", duration=5, fps=60, audio=True, rotation=True,
        ))
        self.assertEqual(status, 200)
        self.assertEqual(result["files"], list(files))
        self.assertEqual(result["files"][-1], "master.m3u8")
        self.assertIn(b"RESOLUTION=360x640,FRAME-RATE=30.000", files["master.m3u8"])
        self.assertIn(b"RESOLUTION=432x768,FRAME-RATE=60.000", files["master.m3u8"])
        self.assertTrue(files["poster.jpg"].startswith(bytes.fromhex("ffd8")))
        for name in ("v360", "v432"):
            playlist = files[f"{name}.m3u8"].decode()
            self.assertIn(f"#EXTINF:4.000000,\n{name}_000.ts", playlist)
            self.assertIn(f"#EXTINF:1.000000,\n{name}_001.ts", playlist)
        with tempfile.TemporaryDirectory() as directory:
            for name, body in files.items():
                self.assertNotIn(b"private-title", body)
                (Path(directory) / name).write_bytes(body)
            streams = subprocess.check_output([
                "ffprobe", "-v", "error", "-show_entries", "stream=codec_name", "master.m3u8",
            ], cwd=directory, text=True)
            self.assertIn("codec_name=h264", streams)
            self.assertIn("codec_name=aac", streams)
            subprocess.run([
                "ffmpeg", "-v", "error", "-xerror", "-i", "master.m3u8", "-f", "null", "-",
            ], cwd=directory, check=True)

    def test_silent_small_clip_keeps_original_dimensions(self):
        status, _, files = self.request(fixture())
        self.assertEqual(status, 200)
        self.assertIn(b"RESOLUTION=216x384", files["master.m3u8"])
        self.assertEqual(len(files), 4)

    def test_short_clip_has_nonzero_hls_target_duration(self):
        status, _, files = self.request(fixture(duration=0.3))
        self.assertEqual(status, 200)
        self.assertNotIn(b"#EXT-X-TARGETDURATION:0", files["v216.m3u8"])

    def test_one_frame_clip_still_gets_a_poster(self):
        status, _, files = self.request(fixture(duration=0.033))
        self.assertEqual(status, 200)
        self.assertTrue(files["poster.jpg"].startswith(bytes.fromhex("ffd8")))

    def test_short_high_fps_clip_keeps_both_renditions(self):
        status, _, files = self.request(fixture(size="432x768", duration=0.0083, fps=120))
        self.assertEqual(status, 200)
        for width in (360, 432):
            self.assertTrue(files[f"v{width}_000.ts"])

    def test_audio_leading_the_picture_preserves_the_full_timeline(self):
        status, _, files = self.request(fixture(duration=4, audio=True, video_delay=1))
        self.assertEqual(status, 200)
        self.assertIn(b"#EXTINF:4.000000,", files["v216.m3u8"])
        self.assertIn(b"#EXTINF:1.000000,", files["v216.m3u8"])

    @unittest.skipUnless(" zscale " in FILTERS, "requires the FFmpeg build in the encoder image")
    def test_hdr_converts_to_sdr(self):
        status, _, files = self.request(fixture(hdr=True))
        self.assertEqual(status, 200)
        info = subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "stream=color_transfer", "-i", "-",
        ], input=files["v216_000.ts"])
        self.assertIn(b"color_transfer=bt709", info)

    def test_rejects_invalid_clips_before_any_upload(self):
        for source in (b"not video", fixture(size="384x216"), fixture(duration=61, fps=2)):
            self.assertEqual(self.request(source), (422, {}, {}))
        self.assertEqual(self.request(b"", size=MAX_BYTES + 1), (422, {}, {}))

    def test_rejects_cross_origin_grants(self):
        for key in JOB:
            job = {**JOB, key: WORKER + ".example.org/grant"}
            self.assertEqual(self.request(b"", job=job), (400, {}, {}))

    def test_failed_transfer_keeps_grants_out_of_response_and_stops_publication(self):
        status, result, files = self.request(fixture(), write_status=503)
        self.assertEqual(status, 503)
        self.assertEqual(result, {})
        self.assertNotIn("master.m3u8", files)


if __name__ == "__main__":
    unittest.main()
