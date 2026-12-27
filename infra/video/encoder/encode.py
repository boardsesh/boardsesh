"""Portable, local-file-only FFmpeg profile for climb videos."""

from dataclasses import dataclass
import json
from pathlib import Path
import subprocess

from source import (
    DEMUXER_OPTIONS, MAX_BYTES, MAX_PIXELS, Clip, Edit, InvalidMedia, Part, kept_part, probe,
    require_portrait, run,
)


# 60 s at 1080 and 60 pictures a second is about 69 MiB at most. infra/video/worker/env.ts has the same limit.
MAX_OBJECT_BYTES = 96 * 1024 * 1024
AUDIO_KBPS = 128
# On the size for a weak signal, where every bit counts.
SMALL_AUDIO_KBPS = 96
# By short side, up to and including: (quality, most kbit/s at 30 pictures a
# second, most at 50 or 60, preset, quality for a heavy source). Quality is x264's CRF,
# where lower is better. A still wall then takes few bits and a dyno gets up to
# the ceiling, where a fixed rate gave both the same. The ceilings keep a full
# minute of all sizes under MAX_BYTES. docs/operations/hosted-beta.md has what
# these score.
PROFILES = (
    (360, 22, 900, 900, "veryfast", 22),
    (720, 18, 3500, 4500, "medium", 16),
    (1080, 20, 8000, 9000, "medium", 17),
)
THREADS = 4
# For a heavy source: over 1080 at 50 or 60 pictures a second. A video that runs
# out of time is lost, and on six such clips the slower preset took twice the CPU
# time. So these keep the quick preset and get their quality from bits: with the
# quality in the last column they scored the same, in less time than before.
HEAVY_PRESET = "veryfast"
MAX_FILES = 128
SEGMENT_SECONDS = 4
POSTER_SIDE = 400
# Decode a little before the cut. A keyframe can lead pictures that are shown
# before it, and those need the group of pictures in front of it.
LEAD_SECONDS = 1.0


@dataclass(frozen=True)
class Variant:
    side: int
    width: int
    height: int
    fps: int
    crf: int
    # The most it may use, in kbit/s. Most of a clip stays well under it.
    cap: int
    preset: str

    @property
    def name(self) -> str:
        return f"v{self.side}"

    def output(self, seconds: float, *, tonemapped: bool, sound: bool, movie: str | None) -> list[str]:
        # Mark the normalized SDR signal on each encoder, including the MPEG-TS stream.
        colors = ["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"] if tonemapped else []
        audio = (
            ["-map", f"[a{self.side}]", "-c:a", "aac", "-ac", "2", "-ar", "48000",
             "-b:a", f"{SMALL_AUDIO_KBPS if self.side <= 360 else AUDIO_KBPS}k"]
            if sound else []
        )
        # One encode, two containers. A second of keyframe distance keeps
        # scrubbing and side by side playback quick to land on a picture.
        targets = (
            f"[f=hls:hls_time={SEGMENT_SECONDS}:hls_playlist_type=vod:hls_flags=independent_segments:"
            f"hls_segment_filename={self.name}_%03d.ts]{self.name}.m3u8"
        )
        if movie:
            targets += f"|[f=mp4:movflags=+faststart]{movie}"
        return [
            "-map", f"[{self.name}]", *audio, "-map_metadata", "-1", "-map_chapters", "-1",
            "-t", f"{seconds:.6f}", "-c:v", "libx264", "-preset", self.preset, "-profile:v", "high",
            "-threads:v", str(THREADS), *colors, "-pix_fmt", "yuv420p", "-crf", str(self.crf),
            # A second's worth. With two, one hard move after a still wall made a piece half as
            # large again as the ceiling, and players then pass over that size.
            "-maxrate", f"{self.cap}k", "-bufsize", f"{self.cap}k",
            "-g", str(self.fps), "-keyint_min", str(self.fps), "-sc_threshold", "0",
            "-flags", "+global_header", "-f", "tee", targets,
        ]


def ladder(clip: Clip) -> list[Variant]:
    """Sizes by the short side, so portrait, landscape and square share them."""
    short, long = sorted((clip.width, clip.height))
    # Keep a small clip's native resolution. Avoid upscaling either dimension.
    maximum = int(min(short, 1080, 1920 * short / long)) // 2 * 2
    # Reading and shrinking 4K at 60 pictures a second takes most of the time limit alone.
    heavy = short > 1080 and clip.fps > 30
    variants = []
    for side in sorted({min(maximum, target) for target in (360, 720, 1080)}):
        width, height = (min(round(edge * side / short / 2) * 2, edge // 2 * 2) for edge in (clip.width, clip.height))
        # The smallest size is for a weak signal, where half the pictures is the
        # better trade. A clip that small has no other size, so it keeps them.
        fps = clip.fps if side > 360 or side == maximum else 30
        _, crf, cap, fast_cap, preset, heavy_crf = next(profile for profile in PROFILES if side <= profile[0])
        variants.append(Variant(
            side, width, height, fps, heavy_crf if heavy else crf, fast_cap if fps > 30 else cap,
            HEAVY_PRESET if heavy else preset,
        ))
    return variants


def filters(clip: Clip, variants: list[Variant], sound: bool) -> str:
    # FFmpeg autorotates using the display matrix before these filters.
    largest = variants[-1]
    # Drop surplus pictures and shrink before tone mapping. That step works on
    # 32-bit floats, and on a minute of 4K it would use up the time limit alone.
    normalise = (
        f"fps={largest.fps}:start_time=0:eof_action=pass,"
        f"scale={largest.width}:{largest.height}:flags=lanczos,"
    )
    if clip.hdr:
        normalise += (
            "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,"
        )
    labels = "".join(f"[in{variant.side}]" for variant in variants)
    stages = [
        f"[0:{clip.video}]{normalise}format=yuv420p,sidedata=mode=delete,setsar=1,split={len(variants)}{labels}",
    ]
    for variant in variants:
        stages.append(
            f"[in{variant.side}]fps={variant.fps}:start_time=0:eof_action=pass,"
            f"scale={variant.width}:{variant.height}:flags=lanczos,setsar=1[{variant.name}]"
        )
    if sound:
        # Fill gaps and an early end with silence, so sound keeps step with the
        # picture and both tracks are the same length. Cut first: FFmpeg 7 fails
        # when aresample is left to drop a whole track.
        labels = "".join(f"[a{variant.side}]" for variant in variants)
        stages.append(
            f"[0:{clip.audio}]atrim=start=0,aresample=48000:async=1:first_pts=0,apad,"
            f"asplit={len(variants)}{labels}"
        )
    return ";".join(stages)


def transcode(source: Path, directory: Path, clip: Clip, part: Part, variants: list[Variant],
              movies: dict[Variant, str], sound: bool, deadline: float):
    seek = part.start - LEAD_SECONDS
    # Seeking to a picture also skips the sound before it. A cut near the first
    # picture may need that sound, so read the file from the top.
    if seek <= max(0, clip.first_picture):
        seek = 0
    arguments = [
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", *DEMUXER_OPTIONS, "-max_pixels", str(MAX_PIXELS),
        # Land on a keyframe and keep every picture from there. Zero is then the
        # exact cut, and the filters drop what lies before it.
        "-itsoffset", f"{seek - part.start:.6f}", *(["-noaccurate_seek", "-ss", f"{seek:.6f}"] if seek else []),
        "-i", str(source),
        "-filter_complex_threads", str(THREADS), "-filter_complex", filters(clip, variants, sound),
    ]
    for variant in variants:
        arguments.extend(variant.output(
            part.seconds, tonemapped=clip.hdr, sound=sound, movie=movies.get(variant),
        ))
    try:
        run(arguments, directory, deadline)
    except subprocess.CalledProcessError as exc:
        raise InvalidMedia("unreadable") from exc


def codecs(directory: Path, segment: str, deadline: float) -> str:
    """The RFC 6381 names of what was written. x264 picks the level itself."""
    streams = json.loads(run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts",
        "-show_entries", "stream=codec_name,profile,level", "-of", "json", "-i", segment,
    ], directory, deadline))["streams"]
    names = []
    for stream in streams:
        if (stream["codec_name"], stream["profile"]) == ("h264", "High"):
            names.append(f"avc1.6400{stream['level']:02x}")
        elif (stream["codec_name"], stream["profile"]) == ("aac", "LC"):
            names.append("mp4a.40.2")
        else:
            raise RuntimeError("Unexpected output codec")
    return ",".join(names)


def bandwidth(sizes: list[int], durations: list[float]) -> tuple[int, int]:
    """Peak and average bits per second."""
    segments = list(zip(sizes, durations))
    # A tail of a few frames is all keyframe. Measured alone it claims a peak
    # the stream never reaches, and players then avoid that size.
    if len(segments) > 1 and segments[-1][1] < SEGMENT_SECONDS / 2:
        tail_size, tail_duration = segments.pop()
        size, duration = segments.pop()
        segments.append((size + tail_size, duration + tail_duration))
    peak = max(8 * size / duration for size, duration in segments)
    return int(peak), int(8 * sum(sizes) / sum(durations))


def check_variant(directory: Path, variant: Variant, seconds: float, deadline: float) -> tuple[str, float]:
    playlist = directory / f"{variant.name}.m3u8"
    lines = playlist.read_text().splitlines()
    segments = [line for line in lines if line and not line.startswith("#")]
    durations = [float(line.split(":")[1].split(",")[0]) for line in lines if line.startswith("#EXTINF:")]
    if not segments or lines[-1] != "#EXT-X-ENDLIST" or len(durations) != len(segments):
        raise InvalidMedia("unreadable")
    # FFmpeg rounds target duration to zero on very short clips.
    if "#EXT-X-TARGETDURATION:0" in lines:
        lines[lines.index("#EXT-X-TARGETDURATION:0")] = f"#EXT-X-TARGETDURATION:{SEGMENT_SECONDS}"
        playlist.write_text("\n".join(lines) + "\n")
    # A file that stops early still encodes without an error.
    if abs(sum(durations) - seconds) > 0.25:
        raise InvalidMedia("unreadable")
    sizes = []
    for index, (segment, duration) in enumerate(zip(segments, durations)):
        if segment != f"{variant.name}_{index:03d}.ts" or not 0 < duration <= SEGMENT_SECONDS + 0.1:
            raise InvalidMedia("unreadable")
        sizes.append((directory / segment).stat().st_size)
    if not all(sizes):
        raise InvalidMedia("unreadable")
    run([
        "ffmpeg", "-v", "error", "-xerror", "-protocol_whitelist", "file", "-f", "mpegts",
        "-i", segments[0], "-map", "0:v", "-frames:v", "1", "-f", "null", "-",
    ], directory, deadline)
    peak, average = bandwidth(sizes, durations)
    return (
        f"#EXT-X-STREAM-INF:BANDWIDTH={peak},AVERAGE-BANDWIDTH={average},"
        f'CODECS="{codecs(directory, segments[0], deadline)}",'
        f"RESOLUTION={variant.width}x{variant.height},FRAME-RATE={variant.fps}.000\n{playlist.name}\n"
    ), sum(durations)


def write_posters(directory: Path, movie: str, variant: Variant, seconds: float, cover: float | None,
                  deadline: float) -> list[Path]:
    frames = max(1, round(seconds * variant.fps))
    if cover is None:
        # A one-frame clip has no frame after timestamp zero.
        frame = min(variant.fps, frames // 3)
    else:
        # The phone rounds down to a whole millisecond. Don't fall back a frame for it.
        frame = min(int((cover + 0.001) * variant.fps), frames - 1)
    # Aim between two frames, so rounding can never pick a neighbour.
    seek = ["-ss", f"{(frame - 0.5) / variant.fps:.6f}"] if frame else []
    shrink = min(1, POSTER_SIDE / variant.side)
    width, height = (round(edge * shrink / 2) * 2 for edge in (variant.width, variant.height))
    image = ["-frames:v", "1", "-map_metadata", "-1", "-q:v", "3"]
    # A JPEG is always read as BT.601. Without this the holds change colour
    # when the poster gives way to a BT.709 video.
    colours = "scale=out_color_matrix=bt601:out_range=pc"
    run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file", "-f", "mov",
        *seek, "-i", movie, "-filter_complex", f"[0:v]{colours},split[full][in];[in]scale={width}:{height}[small]",
        "-map", "[full]", *image, "poster.jpg", "-map", "[small]", *image, "poster-small.jpg",
    ], directory, deadline)
    posters = [directory / "poster.jpg", directory / "poster-small.jpg"]
    if not all(poster.is_file() and poster.stat().st_size for poster in posters):
        raise InvalidMedia("unreadable")
    return posters


def write_output(source: Path, directory: Path, edit: Edit, portrait_only: bool,
                 deadline: float) -> tuple[list[Path], dict]:
    source = source.resolve()
    clip = probe(source, deadline)
    if portrait_only:
        require_portrait(clip)
    part = kept_part(clip, edit)
    variants = ladder(clip)
    largest = variants[-1]
    # Players open the first size listed, and the smallest looks broken on a phone.
    default = [variant for variant in variants if variant.side <= 720][-1]
    movies = {default: "video-720.mp4"}
    if largest != default:
        movies[largest] = "video-1080.mp4"
    sound = clip.audio is not None and not edit.muted
    directory.mkdir()
    transcode(source, directory, clip, part, variants, movies, sound, deadline)

    master = "#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-INDEPENDENT-SEGMENTS\n"
    lengths = {}
    for variant in [default, *(other for other in reversed(variants) if other != default)]:
        entry, lengths[variant] = check_variant(directory, variant, part.seconds, deadline)
        master += entry
    seconds = lengths[largest]
    posters = write_posters(directory, movies[largest], largest, seconds, part.cover, deadline)
    playlist = directory / "master.m3u8"
    playlist.write_text(master)
    files = [
        *sorted(directory.glob("*.ts")), *(directory / name for name in movies.values()), *posters,
        *sorted(directory.glob("v*.m3u8")), playlist,
    ]
    sizes = [path.stat().st_size for path in files]
    if len(files) > MAX_FILES or not all(sizes) or max(sizes) > MAX_OBJECT_BYTES or sum(sizes) > MAX_BYTES:
        raise RuntimeError("Output outside the limits")
    return files, {
        "width": largest.width, "height": largest.height,
        "durationMs": round(seconds * 1000), "hasAudio": sound,
    }


def encode(source: Path, directory: Path, edit: Edit, portrait_only: bool,
           deadline: float) -> tuple[list[Path], dict]:
    """Write flat, relative HLS playlists, MP4s and posters into a fresh directory."""
    try:
        return write_output(source, directory, edit, portrait_only, deadline)
    except (TimeoutError, subprocess.TimeoutExpired) as exc:
        # Another attempt gets the same file, the same limit and the same result.
        raise InvalidMedia("timeout") from exc
