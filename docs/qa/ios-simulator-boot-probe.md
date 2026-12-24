# iOS simulator boot probe

The `iOS Simulator Boot Probe` PR workflow uses `xcode-27-xlarge` for one controlled capacity comparison. Two preserved probe attempts on `xcode-27` returned exit 0 from `simctl boot`, then failed process reads and simulator cleanup. Their resource counts do not establish the cause. The larger runner uses paid capacity already described in the [Duo diagnostic runbook](ios-simulator-screenshots.md#recovering-an-evicted-simulator-app-cache).

The original C lint-stack attempts timed out in `simctl bootstatus` before app installation. Their empty command output did not identify a runner, runtime or subprocess cause. Keep those failures, both standard-runner probe attempts and the capacity comparison as separate evidence. The comparison is one new-source attempt; it does not add an automatic retry.

The probe requires the available `com.apple.CoreSimulator.SimRuntime.iOS-27-2` runtime and `com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro` device type. It creates one fresh simulator and rejects a returned UUID that already existed. Missing or unavailable targets fail; it does not select an alternate runtime or device.

## What it runs

The worker reproduces the Release guard's public boot commands and synchronous captured-output options:

| Command | Budget |
| --- | --- |
| `xcrun simctl boot <owned UUID>` | 120 seconds |
| `xcrun simctl bootstatus <owned UUID> -b` | 180 seconds |

Both use UTF-8 capture, `SIGKILL` on timeout and an 8 MiB output limit. This is a diagnostic reproduction of those commands, not execution of the Release launch helper. The parent records intent before allowing execution and observes host pressure and worker-owned command state while the worker is synchronously blocked. It joins the worker and bounds cleanup of only its newly created simulator. A command or cleanup failure remains a failure.

The capacity comparison keeps the same probe source and commands, its 600-second overall budget and its 90-second cleanup reserve. It does not add an Xcode pin or change the original Release helper.

It never builds, installs or launches an app. It does not change the Release guard's budgets, original-PID observation or retry rules. A successful probe establishes simulator readiness for this attempt only. The Release app build, installation, launch and subsequent native tests still need their own passing run.

## Evidence

The workflow runs only for same-repository pull requests changing the diagnostic's paths, with `contents: read`, no supplied secrets and a 20-minute outer job limit. It runs the diagnostic tests before the single attempt and retains `.boardsesh/ios-boot-probe` as an artifact for 14 days, including on failure.

`summary.json` contains sanitized toolchain/runtime identifiers, resource and owned-process observations, and command outcomes. Outcomes preserve exit status, signal, error code, duration and timeout state. Raw command output is not retained; stdout/stderr byte counts do not establish what a command printed. No environment dump, unrelated process arguments, application data or credentials belong in the artifact.

Compare the recorded Xcode/SDK/runtime builds before interpreting the capacity comparison; the runner labels alone do not establish identical toolchains. A pass/fail difference, timeout or low free-memory reading alone does not establish a cause. A boot-only result cannot replace the original native CI gate or turn an unrun app check green.
