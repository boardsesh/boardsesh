"""Run via vp exec python3 -B -m unittest discover -s infra/video/encoder -v."""

from array import array
from contextlib import contextmanager
from dataclasses import dataclass
import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import re
import subprocess
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

from encode import AUDIO_KBPS, MAX_OBJECT_BYTES, ladder
from server import Encoder
from source import MAX_BYTES, MAX_SECONDS, Clip, InvalidMedia, require_portrait, shown_fps


WORKER = "https://video.example.test"
JOB = {"sourceUrl": WORKER + "/read", "outputBaseUrl": WORKER + "/put", "edit": None}
FILTERS = subprocess.check_output(["ffmpeg", "-hide_banner", "-filters"], text=True)
SAMPLE_RATE = 48000


class MockStorage(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200 if self.path == "/read" else 404)
        self.send_header("Content-Length", str(self.server.size or len(self.server.clip)))
        self.end_headers()
        try:
            self.wfile.write(self.server.clip)
        except ConnectionError:
            # The encoder may stop reading a clip it has already refused.
            pass

    def do_PUT(self):
        filename = self.path.removeprefix("/put/")
        self.server.types[filename] = self.headers["Content-Type"]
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


def edit(start=0, end=None, *, muted=False, cover=None):
    return {"trimStartMs": start, "trimEndMs": end, "muted": muted, "coverAtMs": cover}


@contextmanager
def scratch(files=()):
    with tempfile.TemporaryDirectory() as directory:
        for name, body in dict(files).items():
            (Path(directory) / name).write_bytes(body)
        yield Path(directory)


def ffmpeg(*arguments, cwd=None):
    return subprocess.run(["ffmpeg", "-v", "error", "-xerror", *map(str, arguments)], cwd=cwd, check=True,
                          stdout=subprocess.PIPE).stdout


def fixture(*, size="216x384", duration=1, fps=30, audio=None, hdr=False, rotation=False, video_delay=0, extra=()):
    """A moving test picture. `audio` is the length of its sound track."""
    with scratch() as directory:
        clip = directory / "clip.mp4"
        cmd = ["-itsoffset", video_delay, "-f", "lavfi", "-i", f"testsrc2=size={size}:rate={fps}:duration={duration}"]
        if audio:
            cmd.extend(["-f", "lavfi", "-i", f"sine=duration={audio}", "-c:a", "aac"])
        if video_delay:
            cmd.extend(["-fps_mode", "passthrough"])
        if hdr:
            cmd.extend([
                "-vf", "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
                "-c:v", "libx265", "-x265-params", "log-level=error:pools=none",
            ])
        else:
            cmd.extend(["-c:v", "libx264"])
        ffmpeg(*cmd, *extra, "-metadata", "title=private-title", "-preset", "ultrafast", clip)
        if rotation:
            rotated = directory / "rotated.mp4"
            ffmpeg("-display_rotation", 90, "-i", clip, "-c", "copy", rotated)
            return rotated.read_bytes()
        return clip.read_bytes()


def numbered(*, duration=6, tone_at=3, extra=()):
    """Every picture shows its own number as eight bars, black for 0 and white for 1.
    A tone starts at `tone_at` seconds."""
    with scratch() as directory:
        clip = directory / "clip.mp4"
        ffmpeg(
            "-f", "lavfi", "-i", f"nullsrc=size=8x14:rate=30:duration={duration},"
            "geq=lum='16+219*mod(floor(N/pow(2,X)),2)':cb=128:cr=128,scale=216:384:flags=neighbor,setsar=1",
            "-f", "lavfi", "-i", f"sine=duration={duration},volume=0:enable='lt(t,{tone_at})'",
            "-c:v", "libx264", "-c:a", "aac", *extra, clip,
        )
        return clip.read_bytes()


@dataclass
class Reply:
    status: int
    body: dict
    files: dict
    types: dict

    def probe(self, name, entries, *options):
        with scratch(self.files) as directory:
            return json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", *options, "-show_entries", entries, "-of", "json", name,
            ], cwd=directory))

    def streams(self, name):
        return self.probe(name, "stream=codec_type,width,height,start_time,duration,avg_frame_rate,r_frame_rate")["streams"]

    def renditions(self):
        lines = self.files["master.m3u8"].decode().splitlines()
        return [(line, lines[index + 1]) for index, line in enumerate(lines) if line.startswith("#EXT-X-STREAM-INF")]


def numbers(body, suffix=".mp4"):
    """The number shown by each picture of an encoded `numbered` clip."""
    with scratch({"in" + suffix: body}) as directory:
        bars = ffmpeg("-i", "in" + suffix, "-an", "-vf", "scale=8:1:flags=area,format=gray", "-fps_mode", "passthrough",
                      "-f", "rawvideo", "-", cwd=directory)
    return [sum((bars[picture + bit] > 127) << bit for bit in range(8)) for picture in range(0, len(bars), 8)]


def tone_starts(files, name):
    with scratch(files) as directory:
        samples = array("h", ffmpeg("-i", name, "-vn", "-ac", 1, "-ar", SAMPLE_RATE, "-f", "s16le", "-", cwd=directory))
    return next(index for index, sample in enumerate(samples) if abs(sample) > 1000) / SAMPLE_RATE


def colour(files, name):
    """The red, green and blue of a picture that is one flat colour."""
    with scratch(files) as directory:
        return ffmpeg("-i", name, "-frames:v", 1, "-vf", "crop=2:2,scale=1:1,format=rgb24", "-f", "rawvideo", "-",
                      cwd=directory)


class EncoderTest(unittest.TestCase):
    def request(self, clip, *, cut=None, size=None, write_status=204, **job):
        with listen(MockStorage) as storage, listen(Encoder) as encoder:
            storage.clip, storage.size = clip, size
            storage.files, storage.types, storage.write_status = {}, {}, write_status
            with patch.dict("os.environ", WORKER_ORIGIN=WORKER), patch(
                "http.client.HTTPSConnection",
                side_effect=lambda host, timeout: http.client.HTTPConnection(*storage.server_address, timeout=timeout),
            ):
                connection = http.client.HTTPConnection(*encoder.server_address)
                connection.request("POST", "/encode", body=json.dumps({**JOB, "edit": cut, **job}))
                response = connection.getresponse()
                result = json.loads(response.read())
                connection.close()
                return Reply(response.status, result, storage.files, storage.types)

    def encode(self, clip, **options):
        reply = self.request(clip, **options)
        self.assertEqual(reply.status, 200, reply.body)
        return reply

    def assert_rejected(self, reason, clip, **options):
        reply = self.request(clip, **options)
        self.assertEqual((reply.status, reply.body, reply.files), (422, {"reason": reason}, {}))


class TestOutput(EncoderTest):
    def test_rotated_movie_creates_playable_stream_movie_and_posters(self):
        reply = self.encode(fixture(size="768x432", duration=5, fps=60, audio=5, rotation=True))
        files = reply.files
        self.assertEqual(reply.body["files"], list(files))
        self.assertEqual(reply.body["files"][-1], "master.m3u8")
        self.assertEqual(reply.body["media"], {"width": 432, "height": 768, "durationMs": 5000, "hasAudio": True})
        self.assertEqual(reply.types["video-720.mp4"], "video/mp4")
        self.assertNotIn("video-1080.mp4", files)
        (first, name), (second, _) = reply.renditions()
        self.assertEqual(name, "v432.m3u8")
        self.assertIn("RESOLUTION=432x768,FRAME-RATE=60.000", first)
        self.assertIn("RESOLUTION=360x640,FRAME-RATE=30.000", second)
        for name in ("v360", "v432"):
            playlist = files[f"{name}.m3u8"].decode()
            self.assertIn(f"#EXTINF:4.000000,\n{name}_000.ts", playlist)
            self.assertIn(f"#EXTINF:1.000000,\n{name}_001.ts", playlist)
        for body in files.values():
            self.assertNotIn(b"private-title", body)
        with scratch(files) as directory:
            for name in ("master.m3u8", "video-720.mp4"):
                self.assertEqual({stream["codec_type"] for stream in reply.streams(name)}, {"video", "audio"})
                ffmpeg("-i", name, "-f", "null", "-", cwd=directory)
        for poster, width in (("poster.jpg", 432), ("poster-small.jpg", 400)):
            self.assertEqual(reply.streams(poster)[0]["width"], width)

    def test_movie_starts_at_zero_with_a_keyframe_every_second_and_loads_quickly(self):
        reply = self.encode(fixture(size="432x768", duration=3, fps=60, audio=3))
        movie = reply.files["video-720.mp4"]
        self.assertLess(movie.index(b"moov"), movie.index(b"mdat"))
        for stream in reply.streams("video-720.mp4"):
            self.assertEqual(float(stream["start_time"]), 0)
            self.assertAlmostEqual(float(stream["duration"]), 3, places=2)
        for name in ("video-720.mp4", "v360_000.ts"):
            packets = reply.probe(name, "packet=pts_time,flags", "-select_streams", "v:0")["packets"]
            keyframes = [float(packet["pts_time"]) for packet in packets if "K" in packet["flags"]]
            start = keyframes[0]
            self.assertEqual([round(time - start, 3) for time in keyframes], [0, 1, 2])

    def test_landscape_and_square_use_the_short_side(self):
        reply = self.encode(fixture(size="1920x1080", duration=0.5))
        self.assertEqual(
            [re.search(r"RESOLUTION=(\w+)", entry)[1] for entry, _ in reply.renditions()],
            ["1280x720", "1920x1080", "640x360"],
        )
        self.assertEqual(reply.streams("video-720.mp4")[0]["width"], 1280)
        self.assertEqual(reply.streams("video-1080.mp4")[0]["width"], 1920)
        self.assertEqual(reply.streams("poster.jpg")[0]["width"], 1920)
        self.assertEqual(reply.streams("poster-small.jpg")[0]["height"], 400)
        reply = self.encode(fixture(size="500x500", duration=0.5))
        self.assertEqual((reply.body["media"]["width"], reply.body["media"]["height"]), (500, 500))

    def test_silent_small_clip_keeps_original_dimensions(self):
        reply = self.encode(fixture(size="217x385", extra=["-pix_fmt", "yuv444p"]))
        self.assertIn(b"RESOLUTION=216x384", reply.files["master.m3u8"])
        self.assertEqual(reply.streams("poster-small.jpg")[0]["width"], 216)
        self.assertFalse(reply.body["media"]["hasAudio"])
        self.assertEqual(len(reply.files), 6)

    def test_master_playlist_names_the_codecs_and_bitrates_that_were_written(self):
        reply = self.encode(fixture(size="720x1280", duration=4.1, audio=4))
        movie = reply.files["video-720.mp4"]
        # The MP4 keeps x264's own profile, flags and level bytes in avcC.
        written = movie[movie.index(b"avcC") + 5:][:3].hex()
        entries = [entry for entry, _ in reply.renditions()]
        self.assertIn(f'CODECS="avc1.{written},mp4a.40.2"', entries[0])
        self.assertEqual(len({re.search(r"avc1\.(\w+)", entry)[1] for entry in entries}), 2)
        for entry in entries:
            peak, average = (int(re.search(rf"[:,]{name}=(\d+)", entry)[1])
                             for name in ("BANDWIDTH", "AVERAGE-BANDWIDTH"))
            # The last segment is three pictures. It must not pass for a peak.
            self.assertTrue(average <= peak < 1.5 * average, entry)

    def test_very_short_clips_still_get_everything(self):
        for clip in (fixture(duration=0.3), fixture(duration=0.033), fixture(size="432x768", duration=0.0083, fps=120)):
            reply = self.encode(clip)
            self.assertNotIn(b"#EXT-X-TARGETDURATION:0", b"".join(reply.files.values()))
            self.assertTrue(reply.files["poster.jpg"].startswith(bytes.fromhex("ffd8")))
            self.assertTrue(reply.files["video-720.mp4"])

    def test_uneven_and_high_frame_rates_become_constant(self):
        uneven = fixture(duration=2, extra=["-vf", "select='mod(n,7)*mod(n,3)'", "-fps_mode", "vfr"])
        for clip, rate in ((uneven, "30/1"), (fixture(duration=0.5, fps=240), "60/1")):
            stream = self.encode(clip).streams("video-720.mp4")[0]
            self.assertEqual((stream["avg_frame_rate"], stream["r_frame_rate"]), (rate, rate))

    def test_sound_recorded_before_the_first_picture_is_kept(self):
        # The second cut is far enough in to seek, but not past the first picture.
        for delay, start in ((1, 0), (2.5, 1200)):
            with self.subTest(delay=delay):
                tone = f"volume=0:enable='not(between(t,{delay - 0.3},{delay - 0.2}))'"
                source = fixture(duration=4, audio=delay + 4, video_delay=delay, extra=["-af", tone])
                reply = self.encode(source, cut=edit(start))
                self.assertEqual(reply.body["media"]["durationMs"], (delay + 4) * 1000 - start)
                for name in ("video-720.mp4", "v216.m3u8"):
                    self.assertAlmostEqual(tone_starts(reply.files, name), delay - 0.3 - start / 1000, delta=0.06)

    def test_posters_have_the_colours_of_the_video(self):
        for matrix in ("bt709", "smpte170m"):
            paint = f"drawbox=t=fill:color=0x00BC56,setparams=colorspace={matrix}"
            files = self.encode(fixture(size="432x768", extra=["-vf", paint])).files
            expected = colour(files, "video-720.mp4")
            for poster in ("poster.jpg", "poster-small.jpg"):
                for channel, wanted in zip(colour(files, poster), expected, strict=True):
                    self.assertAlmostEqual(channel, wanted, delta=5, msg=(matrix, poster))

    @unittest.skipUnless(" zscale " in FILTERS, "requires the FFmpeg build in the encoder image")
    def test_hdr_converts_to_sdr(self):
        for size in ("216x384", "2160x3840"):
            reply = self.encode(fixture(size=size, hdr=True))
            for name in ("video-720.mp4", "v360_000.ts" if size == "2160x3840" else "v216_000.ts"):
                stream = reply.probe(name, "stream=color_transfer,pix_fmt")["streams"][0]
                self.assertEqual(stream, {"color_transfer": "bt709", "pix_fmt": "yuv420p"})


class TestEdit(EncoderTest):
    def test_trim_lands_on_the_exact_picture_and_keeps_sound_in_step(self):
        keyframes = ["-x264-params", "keyint=60:min-keyint=60:scenecut=0:bframes=3:open-gop=1"]
        source = numbered(extra=keyframes)
        # Between keyframes, just before one, inside the first second.
        for start, first in ((1700, 51), (1967, 59), (400, 12)):
            with self.subTest(start=start):
                reply = self.encode(source, cut=edit(start, start + 3000))
                self.assertEqual(reply.body["media"]["durationMs"], 3000)
                self.assertEqual(numbers(reply.files["video-720.mp4"]), list(range(first, first + 90)))
                self.assertEqual(numbers(reply.files["v216_000.ts"], ".ts"), list(range(first, first + 90)))
                for stream in reply.streams("video-720.mp4"):
                    self.assertEqual(float(stream["start_time"]), 0)
                expected = 3 - start / 1000
                self.assertAlmostEqual(tone_starts(reply.files, "video-720.mp4"), expected, delta=0.02)
                # MPEG-TS cannot hide the encoder's 21 ms of lead-in sound.
                self.assertAlmostEqual(tone_starts(reply.files, "v216.m3u8"), expected, delta=0.04)

    def test_trim_past_the_end_stops_at_the_end(self):
        reply = self.encode(numbered(), cut=edit(5000, 90_000))
        self.assertEqual(reply.body["media"]["durationMs"], 1000)

    def test_cut_shorter_than_a_picture_keeps_one(self):
        # Without sound, because that is what stalls when the length is wrong.
        reply = self.encode(fixture(fps=60), cut=edit(500, 510))
        self.assertEqual(reply.body["media"]["durationMs"], 33)

    def test_removed_sound_leaves_no_track(self):
        reply = self.encode(fixture(size="432x768", audio=1), cut=edit(muted=True))
        self.assertFalse(reply.body["media"]["hasAudio"])
        for name in ("video-720.mp4", "v360_000.ts", "v432_000.ts"):
            self.assertEqual([stream["codec_type"] for stream in reply.streams(name)], ["video"])
        self.assertNotIn(b"mp4a", reply.files["master.m3u8"])

    def test_sound_that_ends_before_the_cut_becomes_silence(self):
        # Just past the cut, just before it, and too early for the encoder to read any.
        for audio, start in ((2.01, 2000), (1.9, 2000), (0.5, 3000)):
            with self.subTest(audio=audio):
                reply = self.encode(fixture(duration=4, audio=audio, extra=["-g", 15]), cut=edit(start, start + 1000))
                durations = [float(stream["duration"]) for stream in reply.streams("video-720.mp4")]
                self.assertEqual([round(duration, 2) for duration in durations], [1, 1])

    def test_cover_is_the_picture_the_climber_chose(self):
        source = numbered()
        # 2466 ms is picture 74 rounded down. Covers outside the cut use its edges.
        for cover, expected in ((2466, 74), (500, 60), (5900, 119)):
            reply = self.encode(source, cut=edit(2000, 4000, cover=cover))
            for poster in ("poster.jpg", "poster-small.jpg"):
                self.assertEqual(numbers(reply.files[poster], ".jpg"), [expected])

    def test_a_minute_is_kept_and_more_is_refused(self):
        reply = self.encode(fixture(duration=60.5, fps=2, audio=60.6))
        self.assertEqual(reply.body["media"]["durationMs"], 60_000)
        lengths = re.findall(rb"#EXTINF:([\d.]+)", reply.files["v216.m3u8"])
        self.assertEqual([float(length) for length in lengths], [4] * 15)
        longer = fixture(duration=90, fps=2)
        self.assert_rejected("too_long", longer)
        self.assert_rejected("too_long", longer, cut=edit(10_000, 72_000))
        self.assertEqual(self.encode(longer, cut=edit(80_000, 85_000)).body["media"]["durationMs"], 5000)

    def test_malformed_edits_are_not_encoded(self):
        for cut in ([], {}, edit(-1), edit(1.5), edit(True), edit(end="1"), edit(2, 2), edit(muted=None), edit(cover=-1)):
            reply = self.request(b"", cut=cut)
            self.assertEqual((reply.status, reply.body), (400, {}), cut)


class TestRejections(EncoderTest):
    def test_each_unusable_file_says_why(self):
        with scratch() as directory:
            ffmpeg("-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac", directory / "sound.mp4")
            sound = (directory / "sound.mp4").read_bytes()
        moov_first = fixture(duration=4, audio=4, extra=["-movflags", "+faststart"])
        self.assert_rejected("unreadable", b"not video")
        self.assert_rejected("unreadable", moov_first[:len(moov_first) // 2])
        self.assert_rejected("unreadable", fixture(size="96x128"))
        self.assert_rejected("no_video", sound)
        self.assert_rejected("no_video", fixture(), cut=edit(5000))
        self.assert_rejected("no_video", fixture(audio=2, video_delay=1), cut=edit(0, 1000))
        self.assert_rejected("too_large", fixture(size="4320x7680", duration=0.1))
        self.assert_rejected("too_large", b"", size=MAX_BYTES + 1)
        with patch("source.MAX_SOURCE_SECONDS", 3):
            self.assert_rejected("too_long", moov_first, cut=edit(0, 1000))

    def test_a_video_on_a_climb_has_to_be_full_screen_portrait(self):
        for size in ("768x432", "432x432", "432x576", "432x936"):
            with self.subTest(size=size):
                clip = fixture(size=size, duration=0.1)
                self.assert_rejected("unreadable", clip, portraitOnly=True)
                # A pilot clip, and a Worker that doesn't know the rule yet.
                self.encode(clip, portraitOnly=False)
                self.encode(clip)

    def test_portrait_counts_after_rotation(self):
        # What an Osmo Pocket films, and a phone held upright: stored on its side.
        for size, rotation in (("1728x3072", False), ("3840x2160", True)):
            with self.subTest(size=size):
                reply = self.encode(fixture(size=size, duration=0.1, rotation=rotation), portraitOnly=True)
                self.assertEqual((reply.body["media"]["width"], reply.body["media"]["height"]), (1080, 1920))
        self.assert_rejected("unreadable", fixture(size="432x768", duration=0.1, rotation=True), portraitOnly=True)

    def test_portrait_has_two_percent_to_either_side(self):
        # The sizes in packages/shared/video-edit/src/__tests__/drawing.test.ts, with two
        # pixels more to either side for a copy with even edges.
        for width, height, fits in (
            (1080, 1920, True), (1728, 3072, True), (2160, 3840, True), (1088, 1920, True), (1059, 1920, True),
            (1101, 1920, True), (1058, 1920, True), (1080, 1882, True), (1056, 1920, False), (1103, 1920, False),
            (3840, 2160, False), (1080, 1080, False), (1080, 1440, False), (886, 1920, False),
        ):
            with self.subTest(size=(width, height)):
                clip = Clip(width, height, start=0, seconds=1, first_picture=0, fps=30, hdr=False, video=0,
                            audio=None)
                if fits:
                    require_portrait(clip)
                else:
                    with self.assertRaises(InvalidMedia) as refusal:
                        require_portrait(clip)
                    self.assertEqual(refusal.exception.reason, "unreadable")

    def test_takes_the_smaller_copy_of_every_size_the_app_takes(self):
        def smaller_copy(width, height):
            # renderSize in VideoCutter.swift and cutSize in VideoCutPlan.kt.
            scale = min(1, 1080 / min(width, height), 1920 / max(width, height))
            return [max(2, int(edge * scale / 2 + 1e-6) * 2) for edge in (width, height)]

        for height in range(640, 4097, 7):
            for width in range(height * 9 // 16 - 60, height * 9 // 16 + 60):
                if abs(width / height * 16 / 9 - 1) < 0.02:
                    require_portrait(Clip(*smaller_copy(width, height), start=0, seconds=1, first_picture=0,
                                          fps=30, hdr=False, video=0, audio=None))

    def test_only_the_encode_itself_can_time_out_for_good(self):
        clip = fixture(size="432x768", duration=5)
        for seconds in (0, 0.2):
            with patch("server.ENCODE_SECONDS", seconds):
                self.assert_rejected("timeout", clip)
        with patch("server.DOWNLOAD_SECONDS", 0):
            self.assertEqual(self.request(clip).status, 503)

    def test_file_limit_has_room_for_a_full_minute(self):
        portrait = Clip(1080, 1920, start=0, seconds=60, first_picture=0, fps=60, hdr=False, video=0, audio=1)
        sizes = ladder(portrait)
        # Containers and short bursts add a few percent.
        most = [1.1 * (size.cap + AUDIO_KBPS) * 1000 / 8 * MAX_SECONDS for size in sizes]
        self.assertGreater(MAX_OBJECT_BYTES, most[-1])
        # Every size as a stream, and the two largest again as a movie.
        self.assertGreater(MAX_BYTES, sum(most) + sum(most[1:]))
        with patch("encode.MAX_OBJECT_BYTES", 1000):
            reply = self.request(fixture())
            self.assertEqual((reply.status, reply.files), (503, {}))

    def test_quick_clips_keep_their_own_rhythm_on_the_sizes_people_watch(self):
        for filmed, shown in ((24, 30), (30, 30), (47.952, 60), (50, 50), (50.3, 60), (57, 60), (59.94, 60),
                              (100, 50), (120, 60), (150, 60), (240, 60)):
            with self.subTest(filmed=filmed):
                clip = Clip(1080, 1920, start=0, seconds=1, first_picture=0, fps=shown_fps(filmed), hdr=False,
                            video=0, audio=None)
                self.assertEqual([size.fps for size in ladder(clip)], [30, shown, shown])
        small = Clip(360, 640, start=0, seconds=1, first_picture=0, fps=60, hdr=False, video=0, audio=None)
        self.assertEqual([size.fps for size in ladder(small)], [60])
        large = Clip(2160, 3840, start=0, seconds=1, first_picture=0, fps=60, hdr=False, video=0, audio=None)
        self.assertEqual([(size.preset, size.crf) for size in ladder(large)],
                         [("veryfast", 22), ("veryfast", 16), ("veryfast", 17)])
        self.assertEqual(ladder(Clip(**{**vars(large), "fps": 30}))[-1].preset, "medium")

    def test_a_clip_at_50_keeps_50_on_both_sizes_people_watch_and_under_the_ceiling(self):
        reply = self.encode(fixture(size="1080x1920", duration=2, fps=50, audio=2))
        shapes = {line.split("RESOLUTION=")[1] for line, _ in reply.renditions()}
        self.assertEqual(shapes, {"720x1280,FRAME-RATE=50.000", "1080x1920,FRAME-RATE=50.000",
                                  "360x640,FRAME-RATE=30.000"})
        sizes = ladder(Clip(1080, 1920, start=0, seconds=2, first_picture=0, fps=50, hdr=False, video=0, audio=1))
        for movie, size in (("video-720.mp4", sizes[1]), ("video-1080.mp4", sizes[2])):
            self.assertEqual(reply.streams(movie)[0]["r_frame_rate"], "50/1")
            # testsrc2 is harder than any climb, so this is the ceiling at work.
            self.assertLess(len(reply.files[movie]) * 8 / 2 / 1000, 1.25 * (size.cap + AUDIO_KBPS))

    def test_rejects_cross_origin_grants(self):
        for key in ("sourceUrl", "outputBaseUrl"):
            reply = self.request(b"", **{key: WORKER + ".example.org/grant"})
            self.assertEqual((reply.status, reply.body, reply.files), (400, {}, {}))

    def test_failed_transfer_keeps_grants_out_of_response_and_stops_publication(self):
        reply = self.request(fixture(), write_status=503)
        self.assertEqual((reply.status, reply.body), (503, {}))
        self.assertNotIn("master.m3u8", reply.files)


if __name__ == "__main__":
    unittest.main()
