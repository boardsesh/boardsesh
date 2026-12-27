#!/usr/bin/env python3
"""Add the video import funnel markers on top of apply_probes.py. See docs/mobile/mobile-visible-performance.md.

    apply_video_import_probes.py <repo-root>

One `video-funnel` event for each of the five counted steps of an import, at the
moment the app counts it. `step` is the analytics event name: Video Import
Started, Video Import Picked, Video Sort Saved, Video Post Confirmed, Video
Shared Out. Nothing about a video is in it.

Every edit asserts its anchor occurs once, like apply_probes.py.
"""
import sys

if len(sys.argv) != 2:
    sys.exit(__doc__)
path = sys.argv[1].rstrip("/") + "/packages/mobile/src/lib/track-video-import.ts"
text = open(path).read()
anchor = "  track(event.name, event.properties);\n"
import_line = "import { track } from './analytics';\n"
for wanted in (anchor, import_line):
    assert text.count(wanted) == 1, (path, wanted, text.count(wanted))
assert "perfProbe" not in text, (path, "already instrumented")
text = text.replace(anchor, "  perfProbe('video-funnel', { step: event.name });\n" + anchor)
text = text.replace(import_line, import_line + "import { perfProbe } from './perf-probe';\n")
open(path, "w").write(text)
