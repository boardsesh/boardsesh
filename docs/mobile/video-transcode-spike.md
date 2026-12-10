# On-device video transcoding spike

An iOS Debug-only lab for testing a one-minute beta video before implementing
uploads. Open `com.boardsesh.app://dev/stories/video-transcode` in a locally built
development app. The isolated story root requires no login and starts no application
services. Android, Expo Go, old native binaries, and Release builds cannot export.
The visible lab copy is intentionally English, like the other internal native stories.

## What this measures

Choose a local Photos video, export 720p or 1080p, preview the resulting MP4, then
share its measurement JSON. Photos selection uses passthrough/current representation;
picker copying or an iCloud download happens **before** the measured operation.
The native module measures metadata inspection plus export, and separately records
export-only wall time. It records actual bytes, duration, oriented dimensions,
video/audio codecs, device model, OS version, and thermal state before/after.

Apple's [720p and 1080p presets](https://developer.apple.com/documentation/avfoundation/export-presets)
produce H.264/AAC and choose their own bitrate. This spike **does not set 2, 3, or
5 Mbps**. The displayed bitrate is the measured whole-file average, including
audio/container overhead. HDR-to-SDR picture quality requires visual inspection.
The same-resolution 1080p export still recompresses; this is not a passthrough test.

The screen compares original upload time with export-plus-output-upload time at
an assumed 5 Mbps. No transfer, R2 operation, battery energy, or hardware encoder
utilization is measured. A simulator validates functionality; its times are not
evidence of iPhone speed. Synthetic moving shapes are not a climbing quality test.

Only one export runs at once. Cancel, backgrounding the app, or leaving the screen
cancels it. Failed/cancelled partial outputs are removed. A source must be a readable
local video, at most ten minutes long. Successful videos remain in the module's
cache for preview until **Clear generated videos** removes them. The original is
never modified. The Photos picker may keep its own cache copy until iOS reclaims it.
No network call or analytics is added by this lab.

## Simulator setup

Use the repository's [simulator ownership/build workflow](../qa/ios-simulator-screenshots.md).
Replace the sample UDID with the intended simulator; never use `booted` when controlling it.

1. Start the isolated Metro server from the repository root:

   ```sh
   EXPO_PUBLIC_STORY_MODE=1 vp run dev:mobile -- --lan --port 8093
   ```

2. Build the new native module in a second terminal:

   ```sh
   vp run mobile:ios -- --device '<SIMULATOR_UDID>' --port 8093
   ```

   Expo reuses the server on that port. It rejects `--port` together with
   `--no-bundler`, and `RCT_METRO_PORT` alone does not change the launch URL.
   Use LAN mode here because the native launch advertises the Mac's LAN address.
   Verify `http://<MAC_LAN_IP>:8093/status` returns `packager-status:running`.
   A JS update alone cannot add this module.
   On a fresh checkout, prebuild may replace `ios/build` with the shared-cache
   symlink after Metro starts. If Metro reports a file-map error for that path,
   restart Metro once the wrapper has created the symlink, using step 1 again.

3. Generate the deterministic synthetic fixtures:

   ```sh
   bash scripts/video-transcode-fixtures.sh
   ```

   This creates a 60-second portrait H.264/AAC clip, a lossless remux with a
   90-degree display transform, and an invalid MP4, under the ignored
   `.boardsesh/video-transcode-spike/` folder. It requires local `ffmpeg` and keeps
   existing files. The remux checks orientation handling without another encode.

4. Copy the three fixture files into the installed app's
   `Documents/video-transcode-spike-fixtures/` directory. Resolve the container via
   `xcrun simctl get_app_container '<SIMULATOR_UDID>' com.boardsesh.app data`.
   Hold the simulator lease around copy/navigation/capture commands:

   ```sh
   BOARDSESH_IOS_SIMULATOR_UDID='<SIMULATOR_UDID>' vp exec tsx scripts/mobile-simulator-lease.ts \
     xcrun simctl openurl '<SIMULATOR_UDID>' \
     'com.boardsesh.app://dev/stories/video-transcode?fixture=portrait-60s'
   ```

   The simulator-only `fixture` selector accepts `portrait-60s`, `landscape-60s`,
   and `invalid`, never an arbitrary URL or file path. Select a preset and wait
   for **Export complete**. Save the report before another run overwrites it.

5. Verify both presets, transformed orientation, sound/playback, cancellation,
   invalid input, repeat exports, the Photos picker, and clearing generated output.
   The latest report is `Documents/video-transcode-spike-reports/latest.json`.
   It contains no source names, local paths, video, account identity, or GPS metadata.
   Record the source SHA alongside each captured report. Screenshots go through
   `vp run mobile:screenshot` with the same explicit simulator selection.

## Physical iPhone session — 11 December 2026

Connect and trust the iPhone, enable Developer Mode if required, and select its
name/UDID in the build command. Metro's `--lan` mode lets the phone reach the Mac
on the same network. Installing this development
bundle ID may replace an installed Boardsesh binary; retain the user's app data.
Do not submit App Store review or publish an OTA to supply the native module.

```sh
TAILSCALE_HOSTNAME='<MAC_LAN_IP>' EXPO_PUBLIC_STORY_MODE=1 vp run dev:mobile -- --lan --port 8093
vp run mobile:ios -- --device '<IPHONE_NAME_OR_UDID>' --port 8093
```

The hostname override is needed when the dev wrapper cannot resolve Tailscale:
its fallback advertises `localhost`, which points at the phone itself. Use the
Mac's current LAN IP (no scheme or port), and verify the printed hostname matches.

1. Tap **Video export lab** in Stories; choose a downloaded one-minute climbing clip.
2. Run each preset three times; share each JSON before the next run.
3. Preview footwork/chalk detail, portrait orientation, audio sync, and HDR colours.
4. Cancel an export, retry it, then test leaving the app during an export.
5. Record phone model, input format, charging/Low Power Mode, and thermal conditions.

Try the usual camera format first, then a 4K/HDR clip and an older phone when
available. The retained source allows another preset without reselecting. Keep
the app foregrounded for successful runs. This spike has no background job or
resume guarantee. Choose a target only after measured time, output size, and
climbing detail are acceptable. If presets miss the cost model's byte budget,
the next experiment is an explicit AVAssetReader/AVAssetWriter bitrate setting.

## Simulator results — 10 December 2026

The lab exported a 60-second, 30 fps, 1080 × 1920 synthetic H.264/AAC source
of 151.075 MB. Host: Apple M5 Max, macOS 27.0.1, Xcode 27.2 (27B52).
Target: iPhone Duo simulator, iOS 27.1. These are single successful runs,
not a performance distribution. [Raw reports, probes, and fixture checksums](evidence/video-transcode-simulator-2026-12-10.json)
identify the native implementation and source files.

| Input / preset | Displayed output | Output MB | Total Mbps | Export + inspection seconds |
| --- | --- | ---: | ---: | ---: |
| Portrait / 720p | 720 × 1280 | 70.419 | 9.389 | 20.85 |
| Portrait / 1080p | 1080 × 1920 | 114.637 | 15.285 | 23.12 |
| Rotated / 720p | 1280 × 720 | 70.419 | 9.389 | 19.85 |

Each output retained 60 seconds and H.264/AAC; an independent FFmpeg full decode
passed. The rotated input carries a verified 90-degree display matrix, preserved
in the output's displayed orientation. Native AVPlayer playback was observed.
Photos selection and export, invalid input, cancellation, and retry passed through
the actual screen. The repeatable negative/retry/preview flow is
`packages/mobile/.maestro/video-transcode-lifecycle.yaml` (load fixtures first).
Testing
caught and fixed a cancellation acknowledgement that could overwrite the terminal
status; the native job was already stopped and its partial output removed.

**The presets did not meet the model's 3 Mbps / 22.5 MB per minute assumption.**
This high-motion synthetic pattern is not representative of a climbing clip,
and simulator encoding choices may differ from physical devices. Do not change
the forecast to these bitrates or timings. Measure a real clip on the phone;
an explicit bitrate-controlled experiment is needed before promising the model's
byte budget. The successful export flow alone does not establish that budget.

## Evidence and next implementation boundary

Phone results are **pending**. This spike does not establish fleet success rates,
Android support, energy consumption, low-storage behaviour, or production readiness.
The hosting assumptions and cost forecasts live in
[boardsesh-science PR #4](https://github.com/boardsesh/boardsesh-science/pull/4).
Do not replace phone timing assumptions with simulator times.

A future production path still needs backend validation of untrusted uploads,
presigned object upload, retry/fallback, retention limits, and playback delivery.
No R2 credentials, buckets, endpoints, or production behaviour change here.
