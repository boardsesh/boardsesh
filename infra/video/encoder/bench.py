"""How good the encoder's picture is, and what it costs. Run via vp run video:bench -- <folder of clips>.

Runs this folder's own profile on real clips, scores every size against the
source with VMAF and adds up time and bytes. The clips are somebody's private
footage: nothing is uploaded, and what is printed holds no name, path or
picture. docs/operations/hosted-beta.md has the numbers of the last run.
"""

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import random
import resource
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

from encode import ladder, write_output
from source import DEMUXER_OPTIONS, MAX_SECONDS, Clip, Edit, InvalidMedia, kept_part, probe


# https://developers.cloudflare.com/containers/platform/pricing/, read on 27 December 2026.
DOLLARS_PER_VCPU_SECOND = 0.00002
DOLLARS_PER_GIB_SECOND = 0.0000025
# R2 standard storage, for a month.
DOLLARS_PER_GB_MONTH = 0.015
SEED = 20261227
# Scoring every second picture halves the wait and moves the mean by less than 0.1.
SCORE_EVERY = 2


@dataclass(frozen=True)
class Score:
    side: int
    fps: int
    mean: float
    low: float
    kbps: float


@dataclass(frozen=True)
class Result:
    seconds: float
    high_fps: bool
    encode_seconds: float
    stored_bytes: int
    scores: list[Score]


def lowest_percent(values: list[float]) -> float:
    """The picture that 99 in 100 are better than: one bad second shows here and not in the mean."""
    ordered = sorted(values)
    return ordered[max(0, len(ordered) // 100 - 1)] if len(ordered) >= 100 else ordered[0]


def cpu_seconds() -> float:
    """What FFmpeg has used so far, on all cores together. A busy machine doesn't change it, as it does a clock."""
    used = resource.getrusage(resource.RUSAGE_CHILDREN)
    return used.ru_utime + used.ru_stime


def encode_dollars(cpu: float, vcpus: float, gib: float) -> float:
    """CPU is billed as used. Memory is billed for as long as it takes, which is no less than all cores busy."""
    return cpu * DOLLARS_PER_VCPU_SECOND + cpu / vcpus * gib * DOLLARS_PER_GIB_SECOND


def storage_dollars(stored_bytes: float) -> float:
    return stored_bytes / 1e9 * DOLLARS_PER_GB_MONTH


def measure(directory: Path, source: Path, clip: Clip, start: float, seconds: float, side: int, fps: int,
            size: tuple[int, int]) -> Score:
    """VMAF of one size, shown as large as the largest one, against the source at that size."""
    size_of = f"scale={size[0]}:{size[1]}:flags=bicubic,format=yuv420p"
    # What was written starts on its first picture, whatever its container says.
    shown = f"setpts=PTS-STARTPTS,fps={fps},{size_of}"
    # The encoder holds the first picture from zero when the sound starts first. Count
    # the source the same way, or the two are a few pictures apart for the whole clip.
    original = f"fps={fps}:start_time=0:eof_action=pass,{size_of}"
    log = directory / f"vmaf-{side}.json"
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-i", f"v{side}.m3u8",
        *DEMUXER_OPTIONS, "-ss", f"{start:.6f}", "-t", f"{seconds:.6f}", "-i", str(source),
        "-filter_complex",
        f"[0:v]{shown}[shown];[1:{clip.video}]{original}[source];"
        f"[shown][source]libvmaf=log_fmt=json:log_path={log.name}:n_threads=8:n_subsample={SCORE_EVERY}",
        "-f", "null", "-",
    ], cwd=directory, check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    frames = [frame["metrics"]["vmaf"] for frame in json.loads(log.read_text())["frames"]]
    stored = sum(path.stat().st_size for path in directory.glob(f"v{side}_*.ts"))
    return Score(side, fps, statistics.fmean(frames), lowest_percent(frames), stored * 8 / seconds / 1000)


def bench(source: Path, scratch: Path) -> Result | None:
    """None for a clip the bench has nothing to say about: unreadable, too small, or in HDR.

    Also None when FFmpeg fails on it. Its error would print the path of the clip.
    """
    deadline = time.monotonic() + 3600
    # FFprobe runs in the clip's own folder, where a relative path would point somewhere else.
    source = source.resolve()
    try:
        clip = probe(source, deadline)
        # What a phone would post of a long clip: its first minute.
        edit = Edit(end_ms=round((clip.start + min(clip.seconds, MAX_SECONDS)) * 1000))
        part = kept_part(clip, edit)
    except (InvalidMedia, OSError):
        return None
    # A tone-mapped picture has no source to compare with. The 1080 size is what the target is about.
    if clip.hdr or min(clip.width, clip.height) < 1080:
        return None
    with tempfile.TemporaryDirectory(dir=scratch) as holder:
        directory = Path(holder) / "out"
        began = cpu_seconds()
        try:
            files, _ = write_output(source, directory, edit, False, deadline)
            took = cpu_seconds() - began
            variants = ladder(clip)
            largest = variants[-1]
            scores = [
                measure(directory, source, clip, part.start, part.seconds, variant.side, variant.fps,
                        (largest.width, largest.height))
                for variant in variants
            ]
        except (InvalidMedia, RuntimeError, subprocess.SubprocessError, OSError, ValueError, KeyError):
            return None
        return Result(part.seconds, clip.high_fps, took, sum(path.stat().st_size for path in files), scores)


def summary(results: list[Result], vcpus: float, gib: float) -> str:
    """Totals only. A row per clip would say which of somebody's videos is which."""
    lines = []
    for high_fps in (False, True):
        group = [result for result in results if result.high_fps == high_fps]
        if not group:
            continue
        minutes = sum(result.seconds for result in group) / 60
        encode = sum(result.encode_seconds for result in group) / minutes
        stored = sum(result.stored_bytes for result in group) / minutes
        lines.append(f"\nSources at {'48 fps and over' if high_fps else 'under 48 fps'}: {len(group)} clips, "
                     f"{minutes:.1f} minutes")
        lines.append("| Size | fps | VMAF mean | Worst clip | Lowest 1% | kbps |")
        lines.append("|---|---|---|---|---|---|")
        for side in sorted({score.side for result in group for score in result.scores}):
            scores = [score for result in group for score in result.scores if score.side == side]
            rates = "/".join(str(fps) for fps in sorted({score.fps for score in scores}))
            lines.append(
                f"| {side} | {rates} | {statistics.fmean(score.mean for score in scores):.1f} | "
                f"{min(score.mean for score in scores):.1f} | "
                f"{statistics.fmean(score.low for score in scores):.1f} | "
                f"{statistics.fmean(score.kbps for score in scores):,.0f} |"
            )
        lines.append(f"Per minute of video: {encode:.0f} CPU-seconds to encode here "
                     f"(${encode_dollars(encode, vcpus, gib):.4f} at {vcpus:g} vCPU and {gib:g} GiB), "
                     f"{stored / 2**20:.0f} MiB stored "
                     f"(${storage_dollars(stored) * 1000:.2f} a month per 1,000 minutes)")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("clips", type=Path, help="a folder of .mov and .mp4 files, read in place")
    parser.add_argument("--count", type=int, default=30, help="how many clips to take (default 30)")
    parser.add_argument("--seed", type=int, default=SEED, help="which clips: the same seed takes the same ones")
    parser.add_argument("--scratch", type=Path, default=Path.home() / ".cache/boardsesh/video-bench",
                        help="encodes go in a new folder inside this one, which is deleted again")
    parser.add_argument("--vcpus", type=float, default=2, help="of the Cloudflare instance (standard-3 has 2)")
    parser.add_argument("--gib", type=float, default=8, help="of the Cloudflare instance (standard-3 has 8)")
    options = parser.parse_args()

    if "libvmaf" not in subprocess.check_output(["ffmpeg", "-hide_banner", "-filters"], text=True):
        print("This FFmpeg has no libvmaf filter. Homebrew's has one.", file=sys.stderr)
        return 2
    candidates = sorted(path for path in options.clips.rglob("*")
                        if path.suffix.lower() in (".mov", ".mp4") and path.is_file())
    random.Random(options.seed).shuffle(candidates)
    options.scratch.mkdir(parents=True, exist_ok=True)
    # A folder of this run alone. The one that was named may hold somebody's files.
    scratch = Path(tempfile.mkdtemp(dir=options.scratch))
    results, skipped = [], 0
    try:
        for source in candidates:
            if len(results) == options.count:
                break
            result = bench(source, scratch)
            if result:
                results.append(result)
                print(f"{len(results)} of {options.count}", file=sys.stderr)
            else:
                skipped += 1
    finally:
        # A stopped run leaves nothing of the clips behind either.
        shutil.rmtree(scratch, ignore_errors=True)
    print(f"{skipped} clips left out: unreadable, under 1080p, in HDR, or FFmpeg failed on them", file=sys.stderr)
    if not results:
        print("No SDR clip of 1080p or more in that folder.", file=sys.stderr)
        return 1
    print(summary(results, options.vcpus, options.gib))
    return 0


if __name__ == "__main__":
    sys.exit(main())
