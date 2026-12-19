#!/usr/bin/env bash
# Capture Android Play Store screenshots inside the android-emulator-runner step.
#
# reactivecircus/android-emulator-runner splits its `script:` input by newline
# and runs each line as its OWN `sh -c` (see the action's script-parser). That
# makes inline multi-line shell impossible: for-loops, cross-line variables, and
# backslash line-continuations each blow up ("Syntax error: end of file
# unexpected (expecting \"done\")"). So the capture logic lives here and the
# workflow invokes it on a single line.
#
# Inputs come from the environment (set on the workflow step):
#   SCREENSHOT_FLOW            app-store | onboarding | smoke   (default app-store)
#   SCREENSHOT_ANDROID_DEVICE  output device label      (default "Pixel 2")
#   SCREENSHOT_APK_PATH        dev-client APK to install (required, no default)
#   SCREENSHOT_DEV_CLIENT      '1' to pass --dev-client to the orchestrator
#   SCREENSHOT_RENDER_MODE     board drawing            (empty = the app default, Aura)
#   SCREENSHOT_BOARDS          "|"-separated walls      (empty = the app default)
#   SCREENSHOT_FIXTURES        replay | record | live   (default replay = serve the committed fixture set)
#   SCREENSHOT_FROZEN_NOW      record only: ISO instant to freeze "now" at (empty = mint one)
#   SCREENSHOT_ATTEMPTS        how many times to run the orchestrator (default 3). The E2E
#                              gate's smoke passes 1: the orchestrator owns its one retry
#                              there, and only for a native crash at launch.
set -euo pipefail

flow="${SCREENSHOT_FLOW:-app-store}"
device="${SCREENSHOT_ANDROID_DEVICE:-Pixel 2}"
apk_path="${SCREENSHOT_APK_PATH:-}"
if [ -z "$apk_path" ]; then
  echo "::error::SCREENSHOT_APK_PATH is required (no default APK path any more)."
  exit 1
fi
if [ ! -f "$apk_path" ]; then
  echo "::error::SCREENSHOT_APK_PATH=$apk_path does not exist."
  exit 1
fi

# The dev-client APK has no bundled JS — it loads from the Metro dev server the
# orchestrator starts, so these values have to reach the orchestrator (which
# puts them in Metro's env) rather than a JS bundle baked at build time. The
# capture gate checks the app drew what the run asked for, so without them a
# `render_mode=classic` run fails itself: the app reports "classic", the gate
# still expects the default, and a legitimate comparison capture reds out.
# Empty means neither side overrides anything.
retarget=()
if [ -n "${SCREENSHOT_RENDER_MODE:-}" ]; then
  retarget+=(--render-mode "$SCREENSHOT_RENDER_MODE")
fi
if [ -n "${SCREENSHOT_BOARDS:-}" ]; then
  retarget+=(--boards "$SCREENSHOT_BOARDS")
fi
if [ "${SCREENSHOT_DEV_CLIENT:-}" = "1" ]; then
  retarget+=(--dev-client)
fi

# The record/replay backend. `replay` (the default) serves the committed fixture
# set, so captures are deterministic. `live` passes nothing, so the capture talks
# to PROD exactly as it did before fixtures existed. A recording run starts from
# an empty set so what it uploads is only what THIS capture asked for; the merge
# step unions it with the iOS shards.
fixtures="${SCREENSHOT_FIXTURES:-replay}"
if [ "$fixtures" != "live" ]; then
  retarget+=(--fixtures "$fixtures")
  if [ "$fixtures" = "record" ]; then
    retarget+=(--fresh)
    if [ -n "${SCREENSHOT_FROZEN_NOW:-}" ]; then
      retarget+=(--frozen-now "$SCREENSHOT_FROZEN_NOW")
    fi
  fi
fi

# Diagnostics land here; the workflow uploads it as an artifact (always()). The
# device-side app logs (network errors, screen markers) are the only window into
# why a screen captured empty, since the emulator is killed when this step ends.
debug_dir="${GITHUB_WORKSPACE:-$PWD}/android-capture-debug"
mkdir -p "$debug_dir"
# The orchestrator copies the PNGs Maestro shot before a failure here, plus the
# screenshot backend's own log (see preserveFailedRunArtifacts in
# scripts/mobile-screenshots.ts).
export SCREENSHOT_DEBUG_DIR="$debug_dir"

logcat_pid=""
cleanup() {
  [ -n "$logcat_pid" ] && kill "$logcat_pid" 2>/dev/null || true
  # Maestro writes the view hierarchy + failure screenshot under ~/.maestro/tests;
  # copy it out (best-effort) so we can see what Maestro could match on a failure.
  cp -R "$HOME/.maestro/tests" "$debug_dir/maestro-tests" 2>/dev/null || true
}
trap cleanup EXIT

# Stream the app's logcat to a file for the whole capture (cleared first so it's
# just this run). Backgrounded; killed in cleanup.
adb logcat -c 2>/dev/null || true
adb logcat -v time > "$debug_dir/logcat.txt" 2>&1 &
logcat_pid=$!

# `sys.boot_completed` fires before the window manager is fully up, so an
# `adb shell wm …` right after the runner reports "booted" can hit a transient
# "device offline" (exit 1). Wait for the device, then retry the display setup
# until it sticks.
adb wait-for-device

# Belt-and-suspenders: force GPU composition by disabling hardware overlays, so a
# HW-composited layer can't hide from `adb screencap`. A no-op on the swiftshader
# CI emulator (no overlays) — the board-view's actual blank-capture fix is the
# pre-screenshot redraw swipe in app-store-android.yaml — but cheap insurance for
# any HW-accelerated config. Best-effort.
adb shell service call SurfaceFlinger 1008 i32 1 2>/dev/null || true

wm_ready=0
for attempt in 1 2 3 4 5 6; do
  if adb shell wm size 1080x1920 && adb shell wm density 420; then
    wm_ready=1
    break
  fi
  echo "display setup not ready (attempt ${attempt}/6); retrying in 5s…"
  sleep 5
done
[ "$wm_ready" = 1 ] || {
  echo "::error::adb wm display setup failed after retries"
  exit 1
}

# Bounded retry. The dev-client cold start dies natively often enough that two
# attempts is not enough — TWO DISTINCT crashes are on record, and the store flow
# cold-launches the app four times per run:
#
#   * SIGSEGV inside React Native's Fabric mounting
#     (MountingCoordinator::pullTransaction) — CI run 34214269041, on the third
#     of four cold launches.
#   * SIGABRT from a JNI "field operation on NULL object" in
#     libexpo-modules-core.so on the mqt_v_js thread — CI run 34248313427, again
#     on a relaunch, with the app never reaching home-screen.
#
# A fresh orchestrator run reinstalls the APK, restarts Metro and reruns the
# whole flow; the emulator stays up. The blank/size gates in the workflow still
# judge the final set, so a retry cannot launder a bad capture — it only covers
# a crash. Three attempts fit the job's 75-minute ceiling: APK resolve <= 19 min
# plus 3 x ~10 min of capture plus setup.
attempts="${SCREENSHOT_ATTEMPTS:-3}"
for attempt in $(seq 1 "$attempts"); do
  if vp run mobile:screenshots -- \
    --platform android \
    --flow "$flow" \
    --backend prod \
    --device "$device" \
    ${retarget[@]+"${retarget[@]}"} \
    --app-path "$apk_path"; then
    echo "capture succeeded on attempt ${attempt}/${attempts}"
    exit 0
  fi
  if [ "$attempt" -lt "$attempts" ]; then
    if ! timeout 10s adb get-state 2>/dev/null | grep -qx device; then
      free -m || true
      sudo -n dmesg 2>/dev/null | grep -Ei 'out of memory: killed process|qemu.*(segfault|trap)' | tail -5 || true
      echo "::error::Android emulator disconnected. Restart the job with a fresh emulator."
      exit 1
    fi
    echo "::warning::capture attempt ${attempt}/${attempts} failed; retrying with a fresh install + Metro"
    # Let the previous orchestrator's Metro / readiness process group exit and
    # release their ports before the next attempt binds them.
    sleep 15
  fi
done
echo "::error::capture failed after ${attempts} attempts"
exit 1
