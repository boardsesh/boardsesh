"""What the climber sent: the file's shape, and the part of it they kept."""

from dataclasses import dataclass
from fractions import Fraction
import json
import os
from pathlib import Path
import subprocess
import time


MAX_BYTES = 250 * 1024 * 1024
MAX_SECONDS = 60
# A clip cut to exactly 60 s can measure a frame or two longer, and its sound
# longer still. Accept that and stop writing at 60.
MAX_KEPT_SECONDS = 61
# One picture. FFmpeg 7.1 sometimes stalls for good when told to write less.
MIN_SECONDS = 1 / 30
# Only the kept part is decoded, so a long source costs little. This bounds its index.
MAX_SOURCE_SECONDS = 30 * 60
MAX_PIXELS = 4096 * 2160
MAX_FPS = 480
# Videos on a climb fill a phone held upright, give or take what nobody sees.
# The app refuses the others first, with the same sum: isFullScreenPortrait in
# packages/shared/video-edit/src/drawing.ts.
PORTRAIT = (1080, 1920)
PORTRAIT_TOLERANCE = 0.02
# A phone sends a smaller copy of a large file, with each edge cut down to an
# even number. That can take a clip the app let through past the tolerance.
EVEN_EDGE = 2
# Files are small and local. These stop a crafted one from opening anything else.
DEMUXER_OPTIONS = [
    "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
    "-max_streams", "12", "-threads", "2",
]


class InvalidMedia(Exception):
    """A deterministic input rejection. Do not retry this file.

    The reason is one of too_long, too_large, unreadable, no_video or timeout.
    It reaches the climber, so it names what is wrong with their video.
    """

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Clip:
    width: int
    height: int
    # The first timestamp in the file. FFmpeg counts from here, players from zero.
    start: float
    seconds: float
    # Counted from the start. Sound can begin well before it.
    first_picture: float
    # Pictures a second on the sizes people watch: 30, 50 or 60.
    fps: int
    hdr: bool
    video: int
    audio: int | None


@dataclass(frozen=True)
class Edit:
    """The climber's choices, in milliseconds on the source's own clock."""

    start_ms: int = 0
    end_ms: int | None = None
    muted: bool = False
    cover_ms: int | None = None


@dataclass(frozen=True)
class Part:
    """The part to encode, in seconds. The cover counts from the part's start."""

    start: float
    seconds: float
    cover: float | None


def shown_fps(fps: Fraction) -> int:
    """Climbing is quick, so a clip filmed at 48 a second or more keeps that smoothness.

    It keeps its own rhythm too: 50 stays 50 and 100 becomes 50, because showing
    50 pictures in 60 slots repeats every fifth one and stutters. Slow motion at
    120 or 240 comes down to 60. Anything slower plays at a steady 30.

    Only a steady 50 or 100 counts. A phone that films 60 and slows down in the
    dark can average 50.3, and at 50 that clip would lose every sixth picture.
    """
    # Cinema's 48 is stored as 47.952.
    if fps < 47.9:
        return 30
    return 50 if any(abs(fps - steady) < 0.1 for steady in (50, 100)) else 60


def remaining(deadline: float) -> float:
    seconds = deadline - time.monotonic()
    if seconds <= 0:
        raise TimeoutError
    return seconds


def run(arguments: list[str], directory: Path, deadline: float) -> bytes:
    # Do not forward credentials to media tools or log arbitrary file metadata.
    result = subprocess.run(
        arguments, cwd=directory, env={"PATH": os.environ["PATH"]},
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=remaining(deadline), check=True,
    )
    return result.stdout


def parse_edit(payload: object) -> Edit:
    if payload is None:
        return Edit()
    if not isinstance(payload, dict):
        raise ValueError
    edit = Edit(*(payload.get(key) for key in ("trimStartMs", "trimEndMs", "muted", "coverAtMs")))
    times = [edit.start_ms, *(time for time in (edit.end_ms, edit.cover_ms) if time is not None)]
    # bool is an int in Python, so compare the exact type.
    if any(type(time) is not int or time < 0 for time in times) or type(edit.muted) is not bool:
        raise ValueError
    if edit.end_ms is not None and edit.end_ms <= edit.start_ms:
        raise ValueError
    return edit


def probe(source: Path, deadline: float) -> Clip:
    size = source.stat().st_size
    if size > MAX_BYTES:
        raise InvalidMedia("too_large")
    if not size:
        raise InvalidMedia("unreadable")
    fields = (
        "format=duration,start_time:stream=index,codec_type,codec_name,width,height,duration,start_time,"
        "color_transfer,avg_frame_rate,sample_aspect_ratio:stream_side_data=rotation:"
        "stream_disposition=attached_pic"
    )
    try:
        # Read headers past our own picture limit, so an 8K clip gets an honest reason.
        metadata = json.loads(run([
            "ffprobe", "-v", "error", *DEMUXER_OPTIONS, "-max_pixels", str(8 * MAX_PIXELS),
            "-show_entries", fields, "-of", "json", "-i", str(source),
        ], source.parent, deadline))
        streams = metadata["streams"]
        video = next((stream for stream in streams
                      if stream["codec_type"] == "video" and not stream["disposition"]["attached_pic"]), None)
        if not video:
            raise InvalidMedia("no_video")
        if video["codec_name"] not in ("hevc", "h264"):
            raise InvalidMedia("unreadable")
        if video.get("sample_aspect_ratio", "1:1") != "1:1":
            raise InvalidMedia("unreadable")
        rotation = next((entry["rotation"] for entry in video.get("side_data_list", [])
                         if "rotation" in entry), 0)
        if rotation % 90:
            raise InvalidMedia("unreadable")
        width, height = video["width"], video["height"]
        if rotation % 180:
            width, height = height, width
        if max(width, height) > 4096 or width * height > MAX_PIXELS:
            raise InvalidMedia("too_large")
        if min(width, height) < 128:
            raise InvalidMedia("unreadable")
        duration = float(metadata["format"]["duration"])
        # A phone can start recording audio before the first picture. Each
        # rendition holds that first frame from zero to preserve lip sync.
        start = float(metadata["format"].get("start_time", 0))
        offset = float(video.get("start_time", start)) - start
        span = float(video.get("duration", duration - offset))
        seconds = span + offset
        if min(span, seconds, duration) <= 0:
            raise InvalidMedia("unreadable")
        if max(seconds, duration) > MAX_SOURCE_SECONDS:
            raise InvalidMedia("too_long")
        fps = Fraction(video["avg_frame_rate"])
        if not 1 <= fps <= MAX_FPS:
            raise InvalidMedia("unreadable")
        hdr = video.get("color_transfer") in ("smpte2084", "arib-std-b67")
        # FFprobe names only the codecs it knows. A phone can add a second,
        # spatial sound track that nothing here can read.
        audio = next((stream["index"] for stream in streams
                      if stream["codec_type"] == "audio" and stream.get("codec_name")), None)
        return Clip(width, height, start, seconds, offset, shown_fps(fps), hdr, video["index"], audio)
    except (KeyError, ValueError, ZeroDivisionError, subprocess.CalledProcessError) as exc:
        raise InvalidMedia("unreadable") from exc


def require_portrait(clip: Clip):
    """The size is as displayed, after rotation. Apps from before this rule have no
    words for a reason of its own, so they hear that we can't read the video."""
    width, height = PORTRAIT
    narrowest = clip.width / (clip.height + EVEN_EDGE) * height / width
    widest = (clip.width + EVEN_EDGE) / clip.height * height / width
    if narrowest >= 1 + PORTRAIT_TOLERANCE or widest <= 1 - PORTRAIT_TOLERANCE:
        raise InvalidMedia("unreadable")


def kept_part(clip: Clip, edit: Edit) -> Part:
    start = max(0.0, edit.start_ms / 1000 - clip.start)
    end = clip.seconds
    if edit.end_ms is not None:
        end = min(end, edit.end_ms / 1000 - clip.start)
    # The cut begins after the last picture, or ends before the first.
    if end <= max(start, clip.first_picture):
        raise InvalidMedia("no_video")
    if end - start > MAX_KEPT_SECONDS:
        raise InvalidMedia("too_long")
    cover = None if edit.cover_ms is None else max(0.0, edit.cover_ms / 1000 - clip.start - start)
    return Part(start, min(max(end - start, MIN_SECONDS), MAX_SECONDS), cover)
