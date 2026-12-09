# iOS simulator boot probe

The `iOS Simulator Boot Probe` PR workflow investigates simulator readiness on the ordinary `xcode-27` runner. The two recorded C lint-stack attempts timed out in `simctl bootstatus` before app installation. Their empty command output did not identify a runner, runtime or subprocess cause.

The probe requires the available `com.apple.CoreSimulator.SimRuntime.iOS-27-2` runtime and `com.apple.CoreSimulator.SimDeviceType.iPhone-18-Pro` device type. It creates one fresh simulator and rejects a returned UUID that already existed. Missing or unavailable targets fail; it does not select an alternate runtime, device or paid runner.

## What it runs

The worker reproduces the Release guard's public boot commands and synchronous captured-output options:

| Command | Budget |
| --- | --- |
| `xcrun simctl boot <owned UUID>` | 120 seconds |
| `xcrun simctl bootstatus <owned UUID> -b` | 180 seconds |

Both use UTF-8 capture, `SIGKILL` on timeout and an 8 MiB output limit. This is a diagnostic reproduction of those commands, not execution of the Release launch helper. The parent records intent before allowing execution and observes host pressure and worker-owned command state while the worker is synchronously blocked. It joins the worker and bounds cleanup of only its newly created simulator. A command or cleanup failure remains a failure.

It never builds, installs or launches an app. It does not change the Release guard's budgets, original-PID observation or retry rules. A successful probe establishes simulator readiness for this attempt only. The Release app build, installation, launch and subsequent native tests still need their own passing run.

## Evidence

The workflow runs only for same-repository pull requests changing the diagnostic's paths, with `contents: read`, no supplied secrets and a 20-minute outer job limit. It runs the diagnostic tests before the single attempt and retains `.boardsesh/ios-boot-probe` as an artifact for 14 days, including on failure.

`summary.json` contains sanitized toolchain/runtime identifiers, resource and owned-process observations, and command outcomes. Outcomes preserve exit status, signal, error code, duration and timeout state. Raw command output is not retained; stdout/stderr byte counts do not establish what a command printed. No environment dump, unrelated process arguments, application data or credentials belong in the artifact.

Compare the selected Xcode/SDK/runtime builds and host pressure with the original failures before proposing a configuration change. A timeout or low free-memory reading alone does not establish a cause. A boot-only result cannot replace the original native CI gate or turn an unrun app check green.
