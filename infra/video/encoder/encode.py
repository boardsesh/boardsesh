"""Portable, local-file-only FFmpeg profile for private portrait beta clips."""

from dataclasses import dataclass
from fractions import Fraction
import json
import os
from pathlib import Path
import subprocess
import time


MAX_BYTES = 250 * 1024 * 1024
MAX_OBJECT_BYTES = 32 * 1024 * 1024
MAX_SECONDS = 60
MAX_FILES = 128
SEGMENT_SECONDS = 4
SOURCE_OPTIONS = [
    "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
    "-max_streams", "12", "-max_pixels", str(4096 * 2160), "-threads", "2",
]


class InvalidMedia(Exception):
    """A deterministic input rejection. Do not retry this file."""


@dataclass(frozen=True)
class Clip:
    width: int
    height: int
    seconds: float
    high_fps: bool
    hdr: bool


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


def probe(source: Path, deadline: float) -> Clip:
    if not 0 < source.stat().st_size <= MAX_BYTES:
        raise InvalidMedia
    fields = (
        "format=duration,start_time:stream=codec_type,codec_name,width,height,duration,start_time,"
        "color_transfer,avg_frame_rate,sample_aspect_ratio:stream_side_data=rotation:"
        "stream_disposition=attached_pic"
    )
    try:
        metadata = json.loads(run([
            "ffprobe", "-v", "error", *SOURCE_OPTIONS, "-show_entries", fields,
            "-of", "json", "-i", str(source),
        ], source.parent, deadline))
        video = next(stream for stream in metadata["streams"]
                     if stream["codec_type"] == "video" and not stream["disposition"]["attached_pic"])
        if video["codec_name"] not in ("hevc", "h264"):
            raise InvalidMedia
        if video.get("sample_aspect_ratio", "1:1") != "1:1":
            raise InvalidMedia
        rotation = next((entry["rotation"] for entry in video.get("side_data_list", [])
                         if "rotation" in entry), 0)
        if rotation % 90:
            raise InvalidMedia
        width, height = video["width"], video["height"]
        if rotation % 180:
            width, height = height, width
        if not 128 <= width < height <= 4096 or width * height > 4096 * 2160:
            raise InvalidMedia
        duration = float(metadata["format"]["duration"])
        # A phone can start recording audio before the first picture. Each
        # rendition holds that first frame from zero to preserve lip sync.
        start = float(metadata["format"].get("start_time", 0))
        offset = float(video.get("start_time", start)) - start
        span = float(video.get("duration", duration - offset))
        seconds = span + offset
        if not (0 < span <= MAX_SECONDS and 0 < seconds <= MAX_SECONDS and 0 < duration <= MAX_SECONDS):
            raise InvalidMedia
        fps = Fraction(video["avg_frame_rate"])
        if not 1 <= fps <= 120:
            raise InvalidMedia
        hdr = video.get("color_transfer") in ("smpte2084", "arib-std-b67")
        return Clip(width, height, seconds, fps >= 48, hdr)
    except (KeyError, ValueError, StopIteration, ZeroDivisionError, subprocess.CalledProcessError) as exc:
        raise InvalidMedia from exc


@dataclass(frozen=True)
class Variant:
    width: int
    height: int
    fps: int
    kbps: int

    @property
    def name(self) -> str:
        return f"v{self.width}"

    def output(self, tonemapped: bool) -> list[str]:
        keyframes = str(SEGMENT_SECONDS * self.fps)
        # Mark the normalized SDR signal on each encoder, including the MPEG-TS stream.
        colors = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"] if tonemapped else []
        return [
            "-map", f"[{self.name}]", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
            "-t", str(MAX_SECONDS), "-c:v", "libx264", "-preset", "veryfast", "-threads:v", "2", *colors,
            "-pix_fmt", "yuv420p", "-b:v", f"{self.kbps}k", "-maxrate", f"{self.kbps}k",
            "-bufsize", f"{self.kbps * 2}k", "-g", keyframes, "-keyint_min", keyframes,
            "-sc_threshold", "0", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "96k",
            "-f", "hls", "-hls_time", str(SEGMENT_SECONDS), "-hls_playlist_type", "vod",
            "-hls_flags", "independent_segments", "-hls_segment_filename", f"{self.name}_%03d.ts",
            f"{self.name}.m3u8",
        ]


def ladder(clip: Clip) -> list[Variant]:
    # Keep a small clip's native resolution. Avoid upscaling either dimension.
    maximum = int(min(clip.width, 1080, 1920 * clip.width / clip.height)) // 2 * 2
    variants = []
    for width in sorted({min(maximum, target) for target in (360, 720, 1080)}):
        height = round(width * clip.height / clip.width / 2) * 2
        fps = 60 if width == maximum and clip.high_fps else 30
        kbps = 650 if width <= 360 else 2200 if width <= 720 else 4500
        variants.append(Variant(width, min(height, clip.height // 2 * 2), fps, kbps))
    return variants


def filters(clip: Clip, variants: list[Variant]) -> str:
    # FFmpeg autorotates using the display matrix before these filters.
    normalise = ""
    if clip.hdr:
        normalise = (
            "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p,"
        )
    labels = "".join(f"[in{variant.width}]" for variant in variants)
    stages = [f"[0:V:0]{normalise}sidedata=mode=delete,split={len(variants)}{labels}"]
    for variant in variants:
        stages.append(
            f"[in{variant.width}]fps={variant.fps}:start_time=0:eof_action=pass,"
            f"scale={variant.width}:{variant.height},"
            f"setsar=1[{variant.name}]"
        )
    return ";".join(stages)


def check_variant(directory: Path, variant: Variant, seconds: float, deadline: float) -> str:
    playlist = directory / f"{variant.name}.m3u8"
    lines = playlist.read_text().splitlines()
    segments = [line for line in lines if line and not line.startswith("#")]
    durations = [float(line.split(":")[1].split(",")[0]) for line in lines if line.startswith("#EXTINF:")]
    if not segments or lines[-1] != "#EXT-X-ENDLIST" or len(durations) != len(segments):
        raise InvalidMedia
    # FFmpeg rounds target duration to zero on very short clips. All our
    # renditions have a four-second keyframe cadence, even one-segment clips.
    if "#EXT-X-TARGETDURATION:0" in lines:
        lines[lines.index("#EXT-X-TARGETDURATION:0")] = f"#EXT-X-TARGETDURATION:{SEGMENT_SECONDS}"
        playlist.write_text("\n".join(lines) + "\n")
    if abs(sum(durations) - seconds) > 0.25:
        raise InvalidMedia
    peak = 0
    for index, (segment, duration) in enumerate(zip(segments, durations)):
        if segment != f"{variant.name}_{index:03d}.ts" or not 0 < duration <= SEGMENT_SECONDS + 0.1:
            raise InvalidMedia
        size = (directory / segment).stat().st_size
        if not size:
            raise InvalidMedia
        peak = max(peak, int(8 * size / duration))
    run([
        "ffmpeg", "-v", "error", "-xerror", "-protocol_whitelist", "file", "-f", "mpegts",
        "-i", segments[0], "-map", "0:v", "-frames:v", "1", "-f", "null", "-",
    ], directory, deadline)
    return (
        f"#EXT-X-STREAM-INF:BANDWIDTH={peak},RESOLUTION={variant.width}x{variant.height},"
        f"FRAME-RATE={variant.fps}.000\n{playlist.name}\n"
    )


def encode(source: Path, directory: Path, deadline: float) -> list[Path]:
    """Write flat, relative HLS playlists and a poster into a fresh directory."""
    source = source.resolve()
    clip = probe(source, deadline)
    variants = ladder(clip)
    directory.mkdir()
    arguments = [
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", *SOURCE_OPTIONS, "-i", str(source),
        "-filter_complex_threads", "2", "-filter_complex", filters(clip, variants),
    ]
    for variant in variants:
        arguments.extend(variant.output(clip.hdr))
    try:
        run(arguments, directory, deadline)
    except subprocess.CalledProcessError as exc:
        raise InvalidMedia from exc

    master = "#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-INDEPENDENT-SEGMENTS\n"
    for variant in variants:
        master += check_variant(directory, variant, clip.seconds, deadline)
    # A one-frame clip has no frame after timestamp zero.
    poster_time = min(1, int(clip.seconds * variants[-1].fps / 3) / variants[-1].fps)
    run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
        "-f", "mpegts", "-i", f"{variants[-1].name}_000.ts", "-ss", str(poster_time),
        "-frames:v", "1", "-map_metadata", "-1", "-q:v", "3", "poster.jpg",
    ], directory, deadline)
    poster = directory / "poster.jpg"
    if not poster.is_file() or not poster.stat().st_size:
        raise InvalidMedia
    playlist = directory / "master.m3u8"
    playlist.write_text(master)
    files = sorted(directory.glob("*.ts")) + [poster] + sorted(directory.glob("v*.m3u8")) + [playlist]
    sizes = [path.stat().st_size for path in files]
    if len(files) > MAX_FILES or max(sizes) > MAX_OBJECT_BYTES or sum(sizes) > MAX_BYTES:
        raise InvalidMedia
    return files
