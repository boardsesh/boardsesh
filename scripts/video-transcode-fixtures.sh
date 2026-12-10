#!/usr/bin/env bash
set -euo pipefail

# Synthetic correctness fixtures, not a climbing video quality benchmark.
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FIXTURE_DIR="${1:-$ROOT_DIR/.boardsesh/video-transcode-spike}"
mkdir -p "$FIXTURE_DIR"
export TMPDIR="$FIXTURE_DIR"

if [ ! -f "$FIXTURE_DIR/portrait-60s.mp4" ]; then
  ffmpeg -hide_banner -loglevel error -n \
    -f lavfi -i testsrc2=size=1080x1920:rate=30 \
    -f lavfi -i sine=frequency=440:sample_rate=48000 \
    -t 60 -c:v libx264 -preset veryfast -b:v 20M -pix_fmt yuv420p \
    -c:a aac -b:a 128k -movflags +faststart "$FIXTURE_DIR/portrait-60s.mp4"
fi
if [ ! -f "$FIXTURE_DIR/landscape-60s.mp4" ]; then
  ffmpeg -hide_banner -loglevel error -n -display_rotation 90 -i "$FIXTURE_DIR/portrait-60s.mp4" \
    -c copy "$FIXTURE_DIR/landscape-60s.mp4"
fi
VIDEO_ROTATION="$(ffprobe -v error -select_streams v:0 -show_entries stream_side_data=rotation \
  -of default=noprint_wrappers=1:nokey=1 "$FIXTURE_DIR/landscape-60s.mp4")"
if [ "$VIDEO_ROTATION" != '90' ] && [ "$VIDEO_ROTATION" != '-90' ]; then
  echo 'Landscape fixture lacks a 90-degree display transform. Use a fresh output directory.' >&2
  exit 1
fi
if [ ! -f "$FIXTURE_DIR/invalid.mp4" ]; then
  printf '%s\n' 'This is intentionally not a video.' > "$FIXTURE_DIR/invalid.mp4"
fi
echo "Fixtures ready: $FIXTURE_DIR"
