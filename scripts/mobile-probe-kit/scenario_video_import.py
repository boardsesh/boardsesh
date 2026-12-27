#!/usr/bin/env python3
"""A video import from the Logbook to the saved sorting list, one measured run.

    scenario_video_import.py <run-name>

Needs a build with apply_video_import_probes.py, the UI driver, the app in
English, signed in, with photo access already answered and the import intro
already passed.

The phone's video picker belongs to iOS, so the tester picks the videos by hand
when the script says so. Pick the same videos on both builds, and give each one
a climb beforehand (or pick videos the logbook matches), so that Save is there.

It SAVES the picked videos into the app's private library on that phone. It
posts and shares nothing, so those two steps have no marker in a run.
"""
import json, os, sys, time

import ios
from runs import Marks, run_directory

PICK_TIMEOUT_S = 240


def find(predicate, timeout_s):
    """The first element the predicate matches, polled until the timeout."""
    deadline = time.time() + timeout_s
    body = {"using": "predicate string", "value": predicate}
    while time.time() < deadline:
        found = ios.call("POST", f"/session/{ios.session()}/elements", body)["value"]
        if found:
            return next(iter(found[0].values()))
        time.sleep(0.5)
    raise SystemExit(f"Nothing on screen matched {predicate} within {timeout_s} s.")


def press(predicate, marks, label, timeout_s=20):
    element = find(predicate, timeout_s)
    marks.mark(label)
    ios.call("POST", f"/session/{ios.session()}/element/{element}/click", {})


name = sys.argv[1]
directory = run_directory(name)
ios.launch()
time.sleep(9)
ios.prepare_session()
ios.require_foreground()
marks = Marks()

press("type == 'XCUIElementTypeButton' AND label BEGINSWITH 'You'", marks, "you-tab")
time.sleep(2.0)
press("label == 'Import videos'", marks, "import-tap")
print("Pick the videos on the phone now, then confirm the picker.")
save = "type == 'XCUIElementTypeButton' AND label MATCHES 'Save [0-9]+'"
find(save, PICK_TIMEOUT_S)
marks.mark("list-ready")
time.sleep(5.0)  # Let matches, art and ending checks land before the save.
ios.screenshot(os.path.join(directory, "list.png"))
press(save, marks, "save-tap", timeout_s=PICK_TIMEOUT_S)
time.sleep(4.0)
ios.screenshot(os.path.join(directory, "saved.png"))
marks.mark("end")
marks.save(directory)
events = ios.pull_probes(directory)

steps = [event for event in events if event["name"] == "video-funnel"]
for event in steps:
    print(f"{event['step']:<22} atMs {event['atMs']}")
picked = next((event for event in steps if event["step"] == "Video Import Picked"), None)
if picked is None:
    raise SystemExit("No Video Import Picked marker: is this a build with the video import probes?")
ready = next(mark["wall"] for mark in marks.marks if mark["event"] == "list-ready")
gaps = [e["gapMs"] for e in events if e["name"] == "js-frame-gap" and e["atMs"] >= picked["atMs"]]
summary = {
    "run": name,
    # Host clock against the phone's: good to a few hundred ms, and it includes the runner's polling.
    "pickedToSaveButtonMs": ready - picked["wallMs"],
    "framesGapsOver100msAfterPick": sum(1 for gap in gaps if gap >= 100),
    "worstFrameGapMsAfterPick": max(gaps, default=0),
}
json.dump(summary, open(os.path.join(directory, "summary.json"), "w"), indent=1)
print(json.dumps(summary, indent=1))
