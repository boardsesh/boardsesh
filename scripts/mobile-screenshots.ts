import { captureMetroRuntimeEnv } from './lib/capture-metro-runtime';
import { createCppStoryCapture, cppStorySourceSha256 } from './lib/cpp-story-provenance';
import { guardSimulatorCommand } from './lib/ios-simulator-lease';
import { CPP_MAESTRO_TIMEOUT_MS, IOS_MAESTRO_TIMEOUT_MS } from './mobile-screenshot-maestro';
/// <reference types="node" />

/**
 * Automated native screenshot capture for packages/mobile.
 *
 * The iOS screenshot app is a Debug *dev-client* that loads its JS from Metro at
 * runtime. The screenshot behaviour (EXPO_PUBLIC_SCREENSHOT_MODE, theme,
 * workout) is baked into the Metro JS bundle, NOT the native binary — so the
 * .app is reusable and only the JS regenerates per run. This is why CI can cache
 * the .app (see scripts/mobile-build-sim-app.ts) keyed on native inputs and skip
 * the ~30-min from-scratch compile on JS-only changes.
 *
 * The Android screenshot app is a standalone APK built by Gradle with those same
 * EXPO_PUBLIC_* values present at JS bundle time. The orchestrator installs that
 * APK on an already-booted emulator and runs a platform-specific Maestro flow.
 *
 * Flow: prepare a simulator/emulator, apply a clean status bar, install the app
 * artifact, run a Maestro flow that deep-links to each screen and captures it.
 * iOS PNGs land in app-stores/apple/screenshots/<app-store-locale>/<device>/;
 * Android PNGs land in app-stores/google/screenshots/<device>/.
 *
 * Usage:
 *   vp run mobile:screenshots -- [--platform ios] [--flow app-store|app-store-campaign|onboarding|help|smoke]
 *                                 [--backend local|prod] [--devices common|phones|ipads|duo|<comma-list>]
 *                                 [--locales all|<comma-list>] [--device "iPhone 16 Pro Max"]
 *                                 [--variant material|liquidGlass] [--shutdown]
 *                                 [--app-path <path/to/Boardsesh.app|app.apk>]
 *                                 [--orientation portrait|landscape] [--dev-client]
 *                                 [--cpp kilter|tension|moonboard|spray|all] [--cpp-scenario <json>]
 *                                 [--fixtures off|record|replay] [--fixtures-dir <path>] [--fresh]
 *                                 [--no-pseudonymise]
 *
 * --fixtures points the app at the local record/replay backend
 * (scripts/screenshot-backend.ts) instead of a live one, so the screenshots stop
 * moving whenever PROD's data does. `record` proxies `--backend` and writes down
 * every answer; `replay` serves those bytes and never leaves the machine. See
 * docs/qa/mobile-screenshot-fixtures.md.
 *
 * --dev-client makes the Android capture work the way iOS always has: install the
 * dev-client APK (com.boardsesh.app.dev) and load its JS from a Metro this script
 * starts, instead of installing a standalone APK with JS baked in. iOS is always a
 * dev-client, so the flag is Android-only.
 *
 * Requires: Maestro (https://maestro.mobile.dev) plus platform tooling (xcrun for
 * iOS, adb for Android). For --backend local, bring up the seeded dev DB +
 * backend first (`vp run dev`). iOS can build a Debug simulator .app when
 * --app-path is omitted; Android expects --app-path to point at a prebuilt APK
 * (or resolves a dev-client APK itself with --dev-client).
 * Credentials come from SCREENSHOT_USER_EMAIL / SCREENSHOT_USER_PASSWORD
 * (default test@boardsesh.com / test).
 *
 * The iPhone Duo store capture runs twice in one shard: closed on the outer
 * display (app-store-duo.yaml, plain Maestro), then open on the inner display
 * (app-store-duo-inner.yaml, one Maestro run per shot, captured with simctl
 * because Maestro only sees the outer display). See scripts/lib/ios-duo-hinge.ts.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { assertCppLogbookAttemptsReady, type CppLogbookAttemptsProof } from './lib/cpp-logbook-coverage';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import {
  IOS_CAPTURE_LOG_PREDICATE,
  recordIosProcessCommand,
  iosDiagnosticReportDirectories,
  preserveIosCaptureDiagnostics,
  snapshotIosDiagnosticReports,
} from './lib/ios-capture-diagnostics';
import {
  fixtureSnapshotDirectory,
  FIXTURE_SNAPSHOT_REFERENCE,
  IOS_CAMPAIGN_FIXTURE_REFERENCE,
  readFixtureSnapshotReference,
} from './lib/screenshot-fixture-snapshot';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CPP_TARGETS,
  CPP_MANIFEST_PATH,
  isCppTarget,
  readCppPage,
  cppNavigationCommands,
  isCppAscentId,
  isCppClimbId,
  type CppBoard,
  cppReadinessSelector,
  assertCppCaptureReady,
  resolveCppRecipes,
  type CppTarget,
  type CppSelection,
  type CppRecordedBoard,
  type CppCaptureCoverage,
  type CppPage,
  type CppSceneCoverage,
} from './lib/screenshot-cpp';
import { formatActiveBoardLabel } from '../packages/mobile/src/lib/boards/active-board-label';
import { captionLocaleForStore, IOS_CAMPAIGN_CAPTURE_NAMES } from './lib/screenshot-presentation';
import { SUPPORTED_LOCALES, isSupportedLocale, type Locale } from '../packages/shared/i18n/src/config';
import {
  METRO_LOG_PATH,
  METRO_PORT,
  SCREENSHOT_READY_PORT,
  SMOKE_PING_LOG_PATH,
  dumpMetroLogTail,
  homeReadyMarkerCount,
  metroDevClientUrl,
  portInUse,
  prewarmMetroBundle,
  readinessServerReachable,
  screenshotReadinessCount,
  startMetro,
  startReadinessServer,
  stopMetro,
  stopReadinessServer,
  waitForHomeReady,
  waitForMetro,
  metroLogOffset,
  waitForPortToClose,
} from './lib/metro-dev-server';
import {
  connectDevClient,
  installDevClient,
  launchDevClientToHome,
  launchDevClient,
  startMetroForDevClient,
  stopDevClientSession,
  type DevClientSession,
} from './lib/android-dev-client';
import { ANDROID_DEV_PACKAGE } from './lib/android-app';
import { readScreenshotFixtureManifest } from './lib/screenshot-backend';
import {
  IOS_CRASH_LOG_PREDICATE,
  SMOKE_FAILURE_LABELS,
  SMOKE_ROUTES,
  bestSmokeCounts,
  buildSmokeResult,
  classifySmokeFailure,
  collectSmokeObservations,
  findAndroidNativeCrashes,
  findIosNativeCrashes,
  findSmokePingProblems,
  parseSmokePingLog,
  replayProblemsForSmoke,
  shouldRetrySmoke,
  smokePingsSettled,
  type NativeCrash,
  type SmokeAttempt,
  type SmokePing,
  type SmokeResult,
} from './lib/mobile-smoke';
import {
  DEFAULT_SCREENSHOT_FIXTURES_DIR,
  RE_RECORD_COMMAND,
  findScreenshotBackendNotes,
  findScreenshotBackendProblems,
  parseScreenshotBackendLogLine,
  resolveScreenshotBackendPort,
  startOfSecondIso,
  canonicalJson,
  graphqlFixtureKey,
  normalizeDocument,
  type GraphqlFixtureFile,
  type ScreenshotBackendMode,
  type ScreenshotCaptureScenario,
} from './lib/screenshot-fixtures';
// Orchestrator-to-orchestrator import (mobile-android-shots.ts already does the
// same): resolving a dev-client APK is one behaviour with one cache, and the lib
// layer can't own it because it shells out to gh/gradle.
import { ensureAndroidApk } from './mobile-android-apk';
import { assertCppGradeCountProof, readCppCountFixtures } from './lib/cpp-grade-count';
import { readIosCampaignPrimaryCapture, type IosCampaignPrimaryCapture } from './lib/ios-campaign-primary';
import { iosCampaignPhoneScene, iosCampaignDuoScene } from './lib/ios-campaign-phone-scenes';
import { SEARCH_CLIMBS } from '../packages/mobile/src/lib/graphql/operations';
import { DEFAULT_CLIMB_FILTER_STATE, toClimbSearchInput } from '../packages/shared/climb-filters/src/filter-state';
import {
  buildDuoHingeLibrary,
  captureDuoDisplay,
  duoHingeLogPath,
  installDuoHinge,
  pngIsLit,
  setDuoPose,
} from './lib/ios-duo-hinge';
import { launchIosCaptureReady, waitForIosCaptureReady } from './lib/ios-capture-ready';
import { bootIosCaptureDevice } from './lib/ios-capture-boot';
import { snapshotCaptureLogs, waitForCaptureLogLine, type CaptureLogBoundary } from './lib/capture-readiness-logs';
import { iosStoryNavigationFlow } from './lib/ios-story-navigation';
import {
  matchScreenshotBoardCandidates,
  parseScreenshotBoardSelectors,
} from '../packages/mobile/src/dev/integration/screenshot-board-matching';

import {
  buildStoryEnv,
  isStoryRootReadyLine,
  settleAfterStory,
  storyRoute,
  type StoryVariant,
} from './lib/mobile-stories';
import {
  readVisualStoryCaptures,
  cppStoryCaptures,
  storyForCaptureName,
  type VisualStoryCapture,
} from './lib/mobile-visual-stories';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MOBILE_DIR = resolve(ROOT_DIR, 'packages', 'mobile');
const MAESTRO_DIR = resolve(MOBILE_DIR, '.maestro');
const BUILD_SIM_APP_SCRIPT = resolve(ROOT_DIR, 'scripts', 'mobile-build-sim-app.ts');
const APP_CACHE_DIR = resolve(MOBILE_DIR, '.app-cache');
const OUTPUT_ROOT = resolve(ROOT_DIR, 'app-stores');
/**
 * Where a flow's captures land.
 *
 * `app-store` keeps `app-stores/` itself — that shard IS the store submission,
 * the rolling `screenshots-baseline` prerelease and what `mobile-store-draft.yml`
 * attaches to a version. Every other flow gets its own root underneath.
 *
 * This is not tidiness. `writeCapturedScreenshots` DELETES every PNG in the
 * output directory before writing, and an unframed flow writes straight into
 * `screenshots/<locale>/<device>/`. Sharing the root meant a bare
 * `vp run mobile:screenshots --flow help` — which defaults to the common devices and
 * all four locales — wiped and replaced the existing store shards with
 * help screens, including iPads where deep links don't
 * navigate at all. The next `vp run screenshot:compare` would then diff help
 * pages against the store baseline.
 */
function outputRootForFlow(flow: ScreenshotFlow): string {
  return flow === 'app-store' || flow === 'app-store-campaign' ? OUTPUT_ROOT : join(OUTPUT_ROOT, flow);
}
/**
 * Android's answer to the Metro tee: the device log, streamed to a file for the
 * whole capture.
 *
 * `adb logcat -d` after the fact is not equivalent and was the bug — it dumps the
 * ring buffer as it stands, and a capture run pushes ~64k lines through a buffer
 * that holds a fraction of that, so the app's own markers had already rotated out
 * by the time the gate looked. A reader open from before the app launches sees
 * every line regardless of how much follows it.
 */
export const LOGCAT_LOG_PATH = join(tmpdir(), 'boardsesh-screenshot-logcat.log');
/**
 * The screenshot backend's own stdout+stderr, for the whole capture.
 *
 * Truncated when the backend starts, so the miss gate reads only this run. The
 * gate additionally slices from a per-capture baseline line count, because one
 * backend serves every device (and, on iOS, every locale) in a run — without
 * the slice, device 2 would fail on device 1's misses.
 */
export const SCREENSHOT_BACKEND_LOG_PATH = join(tmpdir(), 'boardsesh-screenshot-backend.log');
const SCREENSHOT_BACKEND_SCRIPT = resolve(ROOT_DIR, 'scripts', 'screenshot-backend.ts');
/** How long `startScreenshotBackend` waits for `/health` to answer before failing the run. */
const SCREENSHOT_BACKEND_READY_TIMEOUT_SECONDS = 10;
// Output is grouped by store (the directory name), not by platform id.
const STORE_BY_PLATFORM: Record<'ios' | 'android', string> = { ios: 'apple', android: 'google' };
const LOG = '[mobile:screenshots]';

const APP_ID = 'com.boardsesh.app';
const MAESTRO_DEVICE_ORIENTATION_PLACEHOLDER = '${MAESTRO_DEVICE_ORIENTATION}';

const DEFAULT_ANDROID_DEVICE = 'Pixel 2';
const DEFAULT_ANDROID_APK = resolve(
  MOBILE_DIR,
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release.apk',
);
// Mirrors packages/mobile/.env.example. iOS simulators reach the host directly,
// so localhost is correct for a sim build pointed at the local dev backend.
const LOCAL_BACKEND_URL = 'http://localhost:8080';
const LOCAL_WEB_URL = 'http://localhost:3000';
// An emulator's localhost is its OWN loopback, so --backend local additionally
// needs these two reversed onto the host. Derived from the URLs above so a port
// move there can't leave the reverse behind.
export const LOCAL_BACKEND_REVERSE_PORTS: readonly number[] = [LOCAL_BACKEND_URL, LOCAL_WEB_URL].map((url) =>
  Number.parseInt(new URL(url).port, 10),
);

/** Ports an emulator must reverse to the host: the local backend and web, none for prod. */
export function androidShotsReversePorts(backend: 'prod' | 'local'): readonly number[] {
  return backend === 'local' ? LOCAL_BACKEND_REVERSE_PORTS : [];
}
export const DEFAULT_USER_EMAIL = 'test@boardsesh.com';
export const DEFAULT_USER_PASSWORD = 'test';
const MAESTRO_INSTALL_HINT = 'Install Maestro: curl -Ls "https://get.maestro.mobile.dev" | bash';

export type ScreenshotPlatform = 'ios' | 'android' | 'all';
/**
 * Which committed Maestro flow a run drives.
 *
 * `app-store` and its iOS replay `app-store-campaign` flow are FRAMED: `collectScreenshots` runs them
 * through `screenshot:frame` (captions, device frames, the recipe table in
 * `scripts/lib/screenshot-presentation.ts`). `onboarding` and `help` write raw,
 * uncaptioned PNGs straight to the shard directory.
 *
 * `smoke` is not a capture at all: it is the mobile E2E gate's navigation smoke
 * (docs/qa/mobile-e2e-gate.md). It walks a few screens, takes no screenshots and
 * writes nothing under `app-stores/`; the run is judged on the app's own pings,
 * the device log and the replay backend's log, and the answer lands in the
 * result file `smokeResultPath()` names.
 */
export type ScreenshotFlow = 'app-store' | 'app-store-campaign' | 'app-store-cpp' | 'onboarding' | 'help' | 'smoke';
export type ScreenshotBackend = 'local' | 'prod';
/**
 * Whether this capture talks to a real backend (`off`), proxies one while
 * writing down what it answered (`record`), or serves those recordings back
 * (`replay`). Orthogonal to `--backend`, which only ever names the UPSTREAM: a
 * recording proxies it, a replay never makes an outbound request at all.
 */
export type ScreenshotFixturesMode = 'off' | 'record' | 'replay';

export type ScreenshotTheme = 'light' | 'dark';
export type IosDeviceOrientation = 'PORTRAIT' | 'LANDSCAPE_LEFT';

export interface IosScreenshotDevice {
  name: string;
  typeId: string;
  orientation: IosDeviceOrientation;
}

// Capture both Dynamic Island display slots at native resolution. The smoke and
// pixel probe remain on one Pro Max; store coverage is a separate inventory.
export const IOS_PHONE_SCREENSHOT_DEVICES: readonly IosScreenshotDevice[] = [
  {
    name: 'iPhone 16 Pro Max',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro-Max',
    orientation: 'PORTRAIT',
  },
  {
    name: 'iPhone 16 Pro',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
    orientation: 'PORTRAIT',
  },
];

export const IOS_IPAD_SCREENSHOT_DEVICES: readonly IosScreenshotDevice[] = [
  {
    name: 'iPad Pro 13-inch (M5)',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB',
    orientation: 'LANDSCAPE_LEFT',
  },
  {
    name: 'iPad Pro 11-inch (M5)',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB',
    orientation: 'LANDSCAPE_LEFT',
  },
];

/** The phones and iPads: every device with a custom product page set too. */
export const IOS_SCREENSHOT_DEVICES: readonly IosScreenshotDevice[] = [
  ...IOS_PHONE_SCREENSHOT_DEVICES,
  ...IOS_IPAD_SCREENSHOT_DEVICES,
];

// The foldable's one App Store set takes both displays: the inner one open
// (landscape, 2853x2007) and the outer one closed (1398x2034). One shard shoots
// both, outer pass first; scripts/lib/ios-duo-hinge.ts folds the simulator in
// between. Needs Xcode 27 and the iOS 27.1 runtime. No custom product page set.
export const IOS_DUO_SCREENSHOT_DEVICES: readonly IosScreenshotDevice[] = [
  {
    name: 'iPhone Duo',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo',
    orientation: 'PORTRAIT',
  },
];

/** The full App Store matrix (`--devices common`). */
export const IOS_STORE_SCREENSHOT_DEVICES: readonly IosScreenshotDevice[] = [
  ...IOS_SCREENSHOT_DEVICES,
  ...IOS_DUO_SCREENSHOT_DEVICES,
];

const COMMON_IOS_DEVICE_NAMES = IOS_STORE_SCREENSHOT_DEVICES.map((device) => device.name);
const PHONE_IOS_DEVICE_NAMES = IOS_PHONE_SCREENSHOT_DEVICES.map((device) => device.name);
const IPAD_IOS_DEVICE_NAMES = IOS_IPAD_SCREENSHOT_DEVICES.map((device) => device.name);
const DUO_IOS_DEVICE_NAMES = IOS_DUO_SCREENSHOT_DEVICES.map((device) => device.name);
const DEFAULT_IOS_DEVICES_ARGUMENT = 'common';
const PHONE_IOS_DEVICES_ARGUMENT = 'phones';
const IPAD_IOS_DEVICES_ARGUMENT = 'ipads';
const DUO_IOS_DEVICES_ARGUMENT = 'duo';
const DEFAULT_LOCALES_ARGUMENT = 'all';

export interface AppStoreLocaleTarget {
  appLocale: Locale;
  appStoreLocales: readonly string[];
}

const APP_STORE_LOCALES_BY_APP_LOCALE: Record<Locale, readonly string[]> = {
  'en-US': ['en-US'],
  es: ['es-ES', 'es-MX'],
  fr: ['fr-FR'],
  de: ['de-DE'],
  it: ['it'],
  'zh-CN': ['zh-Hans'],
};

/** Default / `--locales all` set. Excludes app locales without store screenshot folders yet. */
const STORE_READY_APP_LOCALES: readonly Locale[] = ['en-US', 'es', 'fr', 'de', 'it'];

export interface ScreenshotOptions {
  platform: ScreenshotPlatform;
  flow: ScreenshotFlow;
  backend: ScreenshotBackend;
  devices: string[];
  androidDevice: string;
  appLocales: Locale[];
  variant: string | null;
  theme: ScreenshotTheme;
  /** Workout type the Record/session screen pre-selects (generator screenshot); null = Off. */
  workout: string | null;
  /**
   * Board drawing the capture pins. `null` leaves the app's screenshot default
   * (Aura) in place; `classic` shoots the old look for a comparison set.
   */
  renderMode: string | null;
  /**
   * `|`-separated board selectors, in slot order — slot 0 is the board every
   * board-backed shot sits on, slot 1 the second board-view's wall. `null` leaves
   * the integration defaults (see `src/dev/integration/config.ts`) in place.
   */
  boards: string | null;
  /** Prebuilt/cached app artifact to install; iOS can build one when null. */
  appPath: string | null;
  /**
   * Capture orientation override for iOS device names not in IOS_SCREENSHOT_DEVICES
   * (e.g. an ad-hoc iPad passed via --device). Known devices keep their own
   * orientation; null falls back to portrait for unlisted names.
   */
  orientation: IosDeviceOrientation | null;
  /**
   * Android only: install the dev-client APK and serve its JS from a Metro this
   * script starts, instead of a standalone APK with the bundle baked in. iOS is
   * always a dev-client, so the flag does nothing there.
   */
  devClient: boolean;
  /**
   * Record the app's backend traffic, replay a recorded set, or neither. `off`
   * keeps the capture pointed at the live `--backend` and behaves exactly as it
   * did before fixtures existed.
   */
  fixtures: ScreenshotFixturesMode;
  /** Where the fixture set lives. A relative path resolves against the repo root. */
  fixturesDir: string;
  /** Record only: discard the existing fixture set instead of extending it. */
  fresh: boolean;
  /**
   * Record only, default true: replace every other climber's name, handle and
   * avatar with a stable stand-in before a response is written. Threaded
   * through to the backend as `--no-pseudonymise` when turned off, which is
   * only ever for a deliberate real-data recording that will NOT be committed.
   */
  pseudonymise: boolean;
  /**
   * Record only: override the minted `frozenNow` FLOOR with this one. `null`
   * mints one (now, to the second). This is the START instant the app runs on
   * during the recording, not the value the finished set ships with: the
   * backend bumps the PERSISTED manifest's `frozenNow` past the newest
   * response actually recorded (see docs/qa/mobile-screenshot-fixtures.md, "The
   * frozen clock"), so a run that takes 20 minutes never ships a fixture that
   * would replay as being in the future. Optional even for a multi-shard
   * recording — `mergeFixtureSets` takes the MAXIMUM finalized `frozenNow`
   * across every shard, so shards frozen at different instants still merge
   * into one coherent set.
   */
  frozenNow: string | null;
  shutdown: boolean;
  cpp?: CppSelection | null;
  cppCoverage?: CppCaptureCoverage;
  cppLogbookAttempts?: CppLogbookAttemptsProof;
  cppRecordedBoards?: CppRecordedBoard[];
  cppFixtureSha256?: string;
  cppScenarioFile?: string;
  cppCapturePage?: CppPage;
  iosCampaignPrimaryCapture?: IosCampaignPrimaryCapture;
  iosCampaignPhoneBoards?: IosCampaignPhoneBoard[];
}

export function parseArgs(argv: readonly string[]): ScreenshotOptions {
  const args = argv.filter((argument) => argument !== '--');
  const options: ScreenshotOptions = {
    platform: 'ios',
    flow: 'app-store',
    backend: 'local',
    devices: [...COMMON_IOS_DEVICE_NAMES],
    androidDevice: DEFAULT_ANDROID_DEVICE,
    appLocales: [...STORE_READY_APP_LOCALES],
    variant: null,
    // Dark is the canonical store appearance (the app defaults to dark).
    theme: 'dark',
    // Volume by default so the Record screen captures the workout generator with
    // a visible, selected tile (its shelf is a gesture-handler ScrollView Maestro
    // can't tap/scroll). `--workout off` leaves the generator Off ("Start a session").
    workout: 'volume',
    // null → the app's own screenshot defaults apply, so CI needs no env to get
    // the intended renderer and boards. Both exist to retarget a one-off run.
    renderMode: null,
    boards: null,
    appPath: null,
    orientation: null,
    devClient: false,
    fixtures: 'off',
    fixturesDir: DEFAULT_SCREENSHOT_FIXTURES_DIR,
    fresh: false,
    pseudonymise: true,
    frozenNow: null,
    shutdown: false,
  };

  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    const value = args[index + 1];
    switch (flag) {
      case '--platform':
        options.platform = expectEnum(flag, value, ['ios', 'android', 'all']) as ScreenshotPlatform;
        index++;
        break;
      case '--flow':
        options.flow = expectEnum(flag, value, [
          'app-store',
          'app-store-campaign',
          'onboarding',
          'help',
          'smoke',
        ]) as ScreenshotFlow;
        index++;
        break;
      case '--cpp-scenario':
        options.cppScenarioFile = resolve(expectValue(flag, value));
        index++;
        break;
      case '--cpp':
        if (value !== 'all' && !isCppTarget(value)) {
          throw new Error('--cpp requires kilter|tension|moonboard|spray|all');
        }
        options.cpp = value;
        index++;
        break;
      case '--backend':
        options.backend = expectEnum(flag, value, ['local', 'prod']) as ScreenshotBackend;
        index++;
        break;
      case '--device': {
        const deviceName = expectValue(flag, value);
        options.devices = [deviceName];
        options.androidDevice = deviceName;
        index++;
        break;
      }
      case '--devices':
        options.devices = parseDevicesArgument(expectValue(flag, value));
        index++;
        break;
      case '--locales':
        options.appLocales = parseLocalesArgument(expectValue(flag, value));
        index++;
        break;
      case '--variant':
        options.variant = expectEnum(flag, value, ['material', 'liquidGlass']);
        index++;
        break;
      case '--theme':
        options.theme = expectEnum(flag, value, ['light', 'dark']) as ScreenshotTheme;
        index++;
        break;
      case '--workout': {
        const workout = expectEnum(flag, value, ['volume', 'pyramid', 'ladder', 'gradeFocus', 'off']);
        options.workout = workout === 'off' ? null : workout;
        index++;
        break;
      }
      case '--render-mode':
        options.renderMode = expectEnum(flag, value, ['aura', 'classic', 'default']);
        index++;
        break;
      case '--boards':
        options.boards = expectValue(flag, value);
        index++;
        break;
      case '--app-path':
        options.appPath = resolve(expectValue(flag, value));
        index++;
        break;
      case '--orientation': {
        const orientation = expectEnum(flag, value, ['portrait', 'landscape']);
        options.orientation = orientation === 'landscape' ? 'LANDSCAPE_LEFT' : 'PORTRAIT';
        index++;
        break;
      }
      case '--dev-client':
        options.devClient = true;
        break;
      case '--fixtures':
        options.fixtures = expectEnum(flag, value, ['off', 'record', 'replay']) as ScreenshotFixturesMode;
        index++;
        break;
      case '--fixtures-dir':
        options.fixturesDir = expectValue(flag, value);
        index++;
        break;
      case '--fresh':
        options.fresh = true;
        break;
      case '--no-pseudonymise':
        options.pseudonymise = false;
        break;
      case '--frozen-now':
        options.frozenNow = expectValue(flag, value);
        index++;
        break;
      case '--shutdown':
        options.shutdown = true;
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }

  if (options.cpp) {
    if (
      options.platform !== 'ios' ||
      !['app-store', 'app-store-campaign', 'app-store-cpp'].includes(options.flow) ||
      options.boards
    ) {
      throw new Error('--cpp requires iOS App Store capture and controls its board selectors');
    }
    const campaign = JSON.parse(readFileSync(CPP_MANIFEST_PATH, 'utf8')) as { locales: Record<string, string[]> };
    const campaignLocales = Object.keys(campaign.locales).filter(isSupportedLocale);
    const localesFlag = args.indexOf('--locales');
    if (localesFlag === -1 || args[localesFlag + 1] === 'all') {
      options.appLocales = campaignLocales;
    } else if (options.appLocales.some((locale) => !campaignLocales.includes(locale))) {
      throw new Error(`--cpp locales must have reviewed campaign assets (${campaignLocales.join(', ')})`);
    }
    options.flow = 'app-store-cpp';
    if (!args.includes('--fixtures')) {
      options.fixtures = 'replay';
    }
  }

  if (options.cppScenarioFile && (!options.cpp || options.fixtures !== 'record')) {
    throw new Error('--cpp-scenario requires --cpp with --fixtures record');
  }
  if (options.cpp && options.fixtures === 'off') {
    throw new Error('--cpp requires record or replay fixtures');
  }
  if (options.cpp === 'all' && options.fixtures === 'record') {
    throw new Error('Record one CPP target per scenario; --cpp all requires replay');
  }

  if (options.flow === 'app-store-campaign' && options.platform !== 'ios') {
    throw new Error('--flow app-store-campaign requires --platform ios; Android keeps its existing campaign.');
  }

  if (
    options.platform === 'ios' &&
    (options.flow === 'app-store' || options.flow === 'app-store-campaign') &&
    !args.includes('--fixtures')
  ) {
    options.fixtures = 'replay';
  }

  if (options.flow === 'smoke') {
    // One result file and one retry budget per invocation, so one platform.
    if (options.platform === 'all') {
      throw new Error('--flow smoke runs one platform per invocation; pass --platform ios or --platform android');
    }
    // The pinned fixture set was recorded on the iPhone in en-US, and the smoke
    // can only ask for what that set holds. An explicit flag still wins.
    if (!args.includes('--device') && !args.includes('--devices')) {
      options.devices = ['iPhone 16 Pro Max'];
    }
    if (!args.includes('--locales')) {
      options.appLocales = ['en-US'];
    }
  }

  // Replay has nothing to discard and record is the only mode that writes, so a
  // `--fresh` anywhere else is a typo that would otherwise pass silently and
  // leave the caller believing the set was rebuilt.
  if (options.fresh && options.fixtures !== 'record') {
    throw new Error('--fresh only applies to --fixtures record');
  }

  // Same reasoning as --fresh: only a recording writes fixtures, so turning the
  // rewrite off anywhere else is a no-op the caller would misread as consent to
  // ship real names.
  if (!options.pseudonymise && options.fixtures !== 'record') {
    throw new Error('--no-pseudonymise only applies to --fixtures record');
  }

  // Same reasoning as --fresh: replay reads its frozen instant from the
  // manifest, so overriding it there is a no-op that would silently be ignored.
  if (options.frozenNow !== null) {
    if (options.fixtures !== 'record') {
      throw new Error('--frozen-now only applies to --fixtures record');
    }
    if (Number.isNaN(Date.parse(options.frozenNow))) {
      throw new Error(`--frozen-now must be a parseable ISO instant (got "${options.frozenNow}")`);
    }
  }

  return options;
}

function parseDevicesArgument(value: string): string[] {
  if (value === DEFAULT_IOS_DEVICES_ARGUMENT) {
    return [...COMMON_IOS_DEVICE_NAMES];
  }
  if (value === PHONE_IOS_DEVICES_ARGUMENT) {
    return [...PHONE_IOS_DEVICE_NAMES];
  }
  if (value === IPAD_IOS_DEVICES_ARGUMENT) {
    return [...IPAD_IOS_DEVICE_NAMES];
  }
  if (value === DUO_IOS_DEVICES_ARGUMENT) {
    return [...DUO_IOS_DEVICE_NAMES];
  }
  const devices = value
    .split(',')
    .map((deviceName) => deviceName.trim())
    .filter((deviceName) => deviceName.length > 0);
  if (devices.length === 0) {
    throw new Error('--devices requires at least one device name');
  }
  return devices;
}

function parseLocalesArgument(value: string): Locale[] {
  if (value === DEFAULT_LOCALES_ARGUMENT) {
    return [...STORE_READY_APP_LOCALES];
  }
  const locales = value
    .split(',')
    .map((locale) => locale.trim())
    .filter((locale) => locale.length > 0);
  if (locales.length === 0) {
    throw new Error('--locales requires at least one locale');
  }
  const invalidLocales = locales.filter((locale) => !isSupportedLocale(locale));
  if (invalidLocales.length > 0) {
    throw new Error(
      `--locales must contain supported app locales (${SUPPORTED_LOCALES.join(', ')}) or "all" (got ${invalidLocales.join(', ')})`,
    );
  }
  return Array.from(new Set(locales)) as Locale[];
}

function expectValue(flag: string, value: string | undefined): string {
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function expectEnum(flag: string, value: string | undefined, allowed: readonly string[]): string {
  const resolved = expectValue(flag, value);
  if (!allowed.includes(resolved)) {
    throw new Error(`${flag} must be one of: ${allowed.join(', ')} (got "${resolved}")`);
  }
  return resolved;
}

/** Slug used in the output path, e.g. "iPhone 16 Pro Max" -> "iphone-16-pro-max". */
export function deviceSlug(deviceName: string): string {
  return deviceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Metro is reused across phone and iPad captures. Publish both real surfaces in
// its registry; an iPad flow uses kiosk while a phone flow keeps island.
function cppRuntimeNavigationCommands(
  page: CppPage,
  coverage: CppCaptureCoverage,
  recordedBoards: readonly CppRecordedBoard[],
) {
  const commands = cppNavigationCommands(page, coverage, recordedBoards, false);
  // Stop requesting the modal once its screenshot is captured. Replacing the
  // same Climbs route clears its existing screenshotOpenFilters lifecycle gate.
  const resultsRoute = new URL(commands.search.route, 'http://localhost');
  resultsRoute.searchParams.delete('screenshotOpenFilters');
  resultsRoute.searchParams.set('screenshotCppScene', 'search-results');
  commands['search-results'] = { ...commands.search, route: `${resultsRoute.pathname}${resultsRoute.search}` };
  if (coverage.target === 'spray') {
    // Cherry and Bowlo can be verified empty walls. On iPad, replacing the
    // stack root with their editor renders it inline beside the previous player.
    // Enter the owned list first; the real Create control pushes its modal.
    for (const index of [1, 2]) {
      if (coverage.boardHeroModes?.[page.heroBoards[index].id] !== 'wall-editor') {
        continue;
      }
      const scene = `hero-${index + 1}`;
      const alias = `${scene}-editor-list`;
      commands[alias] = {
        ...commands[scene],
        route: `/climbs?screenshotBoardIndex=${index}&screenshotCppScene=${alias}`,
      };
    }
  }
  if (coverage.target !== 'spray') {
    commands.kiosk = { ...commands.island, route: '/wall-display?screenshotCppScene=kiosk' };
  }
  if (coverage.target !== 'spray') {
    const tabletStatus = new URL(commands.island.route, 'http://localhost');
    tabletStatus.searchParams.set('screenshotCppScene', 'status-ipad');
    if (coverage.heroClimbs) {
      if (!isCppClimbId(coverage.scenes.status.climbId)) {
        throw new Error('CPP tablet status requires its genuine original climb ID');
      }
      tabletStatus.searchParams.set('screenshotClimbId', coverage.scenes.status.climbId);
    }
    commands['status-ipad'] = { ...commands.island, route: `${tabletStatus.pathname}${tabletStatus.search}` };
  }
  return commands;
}

/**
 * Build the env Metro bundles with (EXPO_PUBLIC_* are inlined into the JS bundle
 * at bundle time, so these shape the dev-client's JS, not the native compile).
 * Always sets screenshot mode; for --backend local it points the app at the
 * local dev backend unless the caller already exported an override. --backend
 * prod leaves the URLs unset so the app's production defaults apply.
 *
 * `backendPort` is the fixtures backend's own BOUND port — passed in by the
 * caller (which owns the `ScreenshotBackendSession` that bound it) rather than
 * re-derived from `BOARDSESH_SCREENSHOT_BACKEND_PORT` here, so this function
 * can never bake in a different port than the one actually listening.
 */
export function buildScreenshotEnv(
  options: ScreenshotOptions,
  baseEnv: NodeJS.ProcessEnv = process.env,
  appLocale: Locale | null = null,
  frozenNow: string | null = null,
  backendPort: number | null = null,
  capture: ScreenshotCaptureScenario | null = null,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    EXPO_PUBLIC_SCREENSHOT_MODE: '1',
    // Passed to the dev integration root as presentation props.
    EXPO_PUBLIC_SCREENSHOT_THEME: options.theme,
    // The dev integration bootstrap signs in with these on boot, so the
    // Maestro flow never types into the login form — which pops iOS's
    // "Save Password?" dialog over every shot and blocks the board picker.
    // `||`, not `??`: CI passes these through as EMPTY on a replay run (the
    // capture account is a secret a replay never needs — it signs in against
    // the backend's synthetic session). An empty string has to fall back to the
    // default, or the bundle bakes an empty email and replay's auth route
    // answers `MISS auth email= expected=test@boardsesh.com`.
    EXPO_PUBLIC_SCREENSHOT_USER_EMAIL: baseEnv.SCREENSHOT_USER_EMAIL || DEFAULT_USER_EMAIL,
    EXPO_PUBLIC_SCREENSHOT_USER_PASSWORD: baseEnv.SCREENSHOT_USER_PASSWORD || DEFAULT_USER_PASSWORD,
    // The app GETs this once it reaches home (AnalyticsScreenTracker), so the
    // orchestrator's readiness server sees it directly — a reach-home signal that
    // survives Metro's log-forwarding dying mid-run.
    EXPO_PUBLIC_SCREENSHOT_READY_URL: `http://localhost:${SCREENSHOT_READY_PORT}/ready`,
  };
  if (options.flow === 'smoke') {
    // Only the smoke gets this, so a store capture makes exactly the requests it
    // always has. With it set, each smoke-visited screen reports its content
    // count and the crash screen reports itself (src/dev/integration/screenshot-smoke.ts).
    env.EXPO_PUBLIC_SCREENSHOT_SMOKE_URL = `http://localhost:${SCREENSHOT_READY_PORT}/smoke`;
  }
  const wallControlCapture =
    options.flow === 'app-store' || options.flow === 'app-store-campaign' || options.flow === 'help' || !!options.cpp;
  if (wallControlCapture) {
    env.EXPO_PUBLIC_SCREENSHOT_FAKE_BLE = '1';
    env.EXPO_PUBLIC_SCREENSHOT_DRIVING = '1';
  } else {
    delete env.EXPO_PUBLIC_SCREENSHOT_DRIVING;
  }
  if (options.flow === 'app-store-campaign' && !options.cpp && options.iosCampaignPrimaryCapture) {
    const primary = options.iosCampaignPrimaryCapture;
    const { board } = primary;
    // A regular seven-board capture must not enable CPP's six-slot board mapping.
    delete env.EXPO_PUBLIC_SCREENSHOT_CPP_URL;
    delete env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS;
    env.EXPO_PUBLIC_SCREENSHOT_PRIMARY_BOARD_URL = `http://localhost:${SCREENSHOT_READY_PORT}/cpp`;
    env.EXPO_PUBLIC_SCREENSHOT_PRIMARY_BOARD_COMMANDS = JSON.stringify({
      'hero-1': {
        selector: board.name,
        identity: {
          uuid: board.uuid,
          boardType: board.boardType,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds.split(',').map(Number),
          angle: board.angle,
        },
        route: iosCampaignPrimaryDriveEnabled(primary)
          ? `/climbs?screenshotBoardIndex=0&screenshotOpenFirst=1&screenshotDrive=1&screenshotClimbId=${encodeURIComponent(primary.climb.uuid)}`
          : '/climbs?screenshotBoardIndex=0',
      },
      ...(options.iosCampaignPhoneBoards
        ? compileIosCampaignPhoneNavigation(readIosCampaignPhoneSource(), options.iosCampaignPhoneBoards).commands
        : {}),
      ...(options.iosCampaignPhoneBoards
        ? compileIosCampaignDuoNavigation(
            readFileSync(join(MAESTRO_DIR, DUO_INNER_FLOW_FILE), 'utf8'),
            options.iosCampaignPhoneBoards,
          ).commands
        : {}),
    });
  }
  if (options.cpp && options.cpp !== 'all') {
    env.EXPO_PUBLIC_SCREENSHOT_CPP_URL = `http://localhost:${SCREENSHOT_READY_PORT}/cpp`;
    if (!options.cppCoverage) {
      throw new Error('CPP capture requires explicit fixture coverage');
    }
    const page = options.cppCapturePage ?? readCppPage(options.cpp);
    const commands = cppRuntimeNavigationCommands(page, options.cppCoverage, options.cppRecordedBoards ?? []);
    env.EXPO_PUBLIC_SCREENSHOT_CPP_COMMANDS = JSON.stringify(commands);
  }
  if (appLocale) {
    env.EXPO_PUBLIC_SCREENSHOT_LOCALE = appLocale;
  }
  if (options.variant) {
    env.EXPO_PUBLIC_SCREENSHOT_VARIANT = options.variant;
  }
  if (options.workout) {
    env.EXPO_PUBLIC_SCREENSHOT_WORKOUT = options.workout;
  }
  if (options.renderMode) {
    env.EXPO_PUBLIC_SCREENSHOT_RENDER_MODE = options.renderMode;
  }
  const boards = options.boards ?? capture?.boards.join('|');
  if (boards) {
    env.EXPO_PUBLIC_SCREENSHOT_BOARDS = boards;
  }
  if (options.backend === 'local') {
    env.EXPO_PUBLIC_BACKEND_URL = env.EXPO_PUBLIC_BACKEND_URL ?? LOCAL_BACKEND_URL;
    env.EXPO_PUBLIC_WEB_URL = env.EXPO_PUBLIC_WEB_URL ?? LOCAL_WEB_URL;
  }
  if (options.fixtures !== 'off') {
    if (!frozenNow) {
      // Not a defensive nicety: without the frozen instant the bundle would run
      // on the wall clock against frozen data, and every relative timestamp in
      // the capture would drift from the fixture set it is reading.
      throw new Error('buildScreenshotEnv needs the frozen instant when --fixtures is record or replay');
    }
    if (backendPort === null) {
      throw new Error('buildScreenshotEnv needs the bound backend port when --fixtures is record or replay');
    }
    // Overwrite, not `??`: the fixtures backend IS the backend for this run, so
    // it must win over both the `--backend local` defaults above and any
    // EXPO_PUBLIC_BACKEND_URL the caller exported.
    const backendUrl = `http://localhost:${backendPort}`;
    env.EXPO_PUBLIC_BACKEND_URL = backendUrl;
    env.EXPO_PUBLIC_WS_URL = `${backendUrl.replace(/^http/, 'ws')}/graphql`;
    // EXPO_PUBLIC_WEB_URL is deliberately left alone: the app's `/static/*`
    // reads go through EXPO_PUBLIC_BACKEND_URL, not the web URL, which instead
    // serves dev-only thumbnail routes and share links — redirecting it would
    // make a `--backend local` fixtures capture fail on `MISS route` for every
    // one of those, and would bake `localhost` share URLs into the bundle.
    env.EXPO_PUBLIC_SCREENSHOT_NOW = frozenNow;
  }
  return env;
}

/** Keep the fixture clock, origin and board roster together at both Metro call sites. */
export function buildScreenshotSessionEnv(
  options: ScreenshotOptions,
  baseEnv: NodeJS.ProcessEnv,
  appLocale: Locale | null,
  session: Pick<ScreenshotBackendSession, 'frozenNow' | 'port' | 'capture'> | null,
): NodeJS.ProcessEnv {
  return buildScreenshotEnv(
    options,
    baseEnv,
    appLocale,
    session?.frozenNow ?? null,
    session?.port ?? null,
    session?.capture ?? null,
  );
}

export interface DeviceInfo {
  udid: string;
  name: string;
  state: string;
}

function runInherit(command: string, args: string[], env: NodeJS.ProcessEnv, cwd: string = ROOT_DIR): number {
  guardSimulatorCommand(command, args, ROOT_DIR);
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  return result.status ?? 1;
}

/** Bound every iOS Maestro process, including each tapless Duo inner-display pass. */
export function runIosScreenshotMaestro(
  maestroArgs: readonly string[],
  context: { deviceId: string; cpp: boolean; captureDir: string; env?: NodeJS.ProcessEnv },
  execution: { guard?: typeof guardSimulatorCommand; run?: typeof runInherit } = {},
): number {
  const checkLease = execution.guard ?? guardSimulatorCommand;
  checkLease('maestro', ['--device', context.deviceId], ROOT_DIR);
  const runCommand = execution.run ?? runInherit;
  return runCommand(
    'tsx',
    [
      resolve(ROOT_DIR, 'scripts/mobile-screenshot-maestro.ts'),
      '--capture-timeout-ms',
      String(context.cpp ? CPP_MAESTRO_TIMEOUT_MS : IOS_MAESTRO_TIMEOUT_MS),
      ...maestroArgs,
    ],
    context.env ?? process.env,
    context.captureDir,
  );
}

export function runCapture(
  command: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  timeoutMs?: number,
): { status: number; stdout: string; stderr: string } {
  guardSimulatorCommand(command, args, ROOT_DIR);
  // No `env` key at all when the caller passed none: spawnSync inherits
  // process.env only when the option is absent, and `env: undefined` would be a
  // silent, empty environment.
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    ...(env ? { env } : {}),
    ...(timeoutMs ? { timeout: timeoutMs, killSignal: 'SIGKILL' as const } : {}),
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: [result.stderr, result.error?.message].filter(Boolean).join('\n'),
  };
}

/**
 * The env an app launched on a simulator runs with. `SIMCTL_CHILD_*` variables
 * are handed to the launched process (with the prefix stripped), so this pins
 * the app's timezone to UTC.
 *
 * Without it the capture inherits the host's zone, and every local-date
 * derivation in the app — day dividers, the activity heatmap's today cell, "3h
 * ago" crossing midnight — lands on a different calendar day on a developer's
 * machine than on a UTC CI runner, from the same frozen instant. The Android
 * side pins the same thing with the emulator's `-timezone UTC`.
 */
function simulatorLaunchEnv(): NodeJS.ProcessEnv {
  return { ...process.env, SIMCTL_CHILD_TZ: 'UTC' };
}

/** Expo's explicit process URL avoids its default-launcher fallback resetting the React host. */
export function iosSimulatorLaunchArgs(udid: string, metroPort = METRO_PORT): string[] {
  return ['simctl', 'launch', udid, APP_ID, '--initialUrl', `http://localhost:${metroPort}`];
}

function readPlistString(plistPath: string, key: string): string | null {
  const result = spawnSync('plutil', ['-extract', key, 'raw', '-o', '-', plistPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.trim();
}

export function validateIosAppLauncherUrl(appPath: string, metroPort = METRO_PORT): void {
  if (!appPath.endsWith('.app')) {
    return;
  }
  const infoPlist = join(appPath, 'Info.plist');
  const expectedLauncherUrl = `http://localhost:${metroPort}`;
  const actualLauncherUrl = readPlistString(infoPlist, 'DEV_CLIENT_DEFAULT_LAUNCHER_URL');
  if (actualLauncherUrl !== expectedLauncherUrl) {
    throw new Error(
      `${appPath} was built for DEV_CLIENT_DEFAULT_LAUNCHER_URL=${actualLauncherUrl ?? '(missing)'}, ` +
        `expected ${expectedLauncherUrl}. Rebuild it with BOARDSESH_METRO_PORT=${metroPort} or omit --app-path.`,
    );
  }
}

function commandExists(command: string): boolean {
  return spawnSync('command', ['-v', command], { shell: true, stdio: 'ignore' }).status === 0;
}

/** All simulator devices, flattened across runtimes. */
function listSimulatorDevices(capture = runCapture): DeviceInfo[] {
  const { status, stdout } = capture('xcrun', ['simctl', 'list', 'devices', '--json']);
  if (status !== 0) {
    return [];
  }
  // simctl can emit partial/empty JSON while Xcode is installing or updating
  // components; treat unparseable output as "no devices" rather than throwing a
  // SyntaxError that surfaces as a confusing stack in main()'s catch.
  let parsed: { devices: Record<string, Array<DeviceInfo & { isAvailable?: boolean }>> };
  try {
    parsed = JSON.parse(stdout) as { devices: Record<string, Array<DeviceInfo & { isAvailable?: boolean }>> };
  } catch {
    return [];
  }
  const devices: DeviceInfo[] = [];
  for (const runtimeDevices of Object.values(parsed.devices)) {
    for (const device of runtimeDevices) {
      if (device.isAvailable === false) {
        continue;
      }
      devices.push({ udid: device.udid, name: device.name, state: device.state });
    }
  }
  return devices;
}

interface SimulatorRuntimeInfo {
  identifier: string;
  isAvailable?: boolean;
  version?: string;
  supportedDeviceTypes?: Array<{ identifier?: string }>;
}

/**
 * The newest available iOS runtime that can host `typeId`. The iPhone Duo only
 * exists on iOS 27.1, and that runtime refuses older phones, so "newest" alone
 * picks a runtime the device cannot be created on. Runtimes that do not list
 * their device types are kept.
 */
export function pickIosRuntime(runtimes: readonly SimulatorRuntimeInfo[], typeId: string): string | null {
  const candidates = runtimes
    .filter((runtime) => runtime.isAvailable !== false && /iOS/i.test(runtime.identifier))
    .filter(
      (runtime) =>
        !runtime.supportedDeviceTypes ||
        typeId.length === 0 ||
        runtime.supportedDeviceTypes.some((deviceType) => deviceType.identifier === typeId),
    )
    .sort((a, b) => (a.version ?? '').localeCompare(b.version ?? '', undefined, { numeric: true }));
  return candidates.length > 0 ? candidates[candidates.length - 1].identifier : null;
}

/** Newest available iOS runtime identifier (for creating a missing device). */
function newestIosRuntime(typeId: string, capture = runCapture): string | null {
  const { status, stdout } = capture('xcrun', ['simctl', 'list', 'runtimes', '--json']);
  if (status !== 0) {
    return null;
  }
  // Same defensive parse as listSimulatorDevices: partial JSON during a Xcode
  // component install shouldn't crash the run.
  let parsed: { runtimes: SimulatorRuntimeInfo[] };
  try {
    parsed = JSON.parse(stdout) as { runtimes: SimulatorRuntimeInfo[] };
  } catch {
    return null;
  }
  return pickIosRuntime(parsed.runtimes, typeId);
}

export function resolveIosScreenshotDevices(
  deviceNames: readonly string[],
  orientationOverride: IosDeviceOrientation | null = null,
): IosScreenshotDevice[] {
  return deviceNames.map((deviceName) => {
    const knownDevice = IOS_STORE_SCREENSHOT_DEVICES.find((device) => device.name === deviceName);
    // A known device keeps its own orientation — an override never clobbers a
    // record whose orientation we already know is correct.
    if (knownDevice) {
      return knownDevice;
    }
    // An unlisted device name: usable only if a simulator by that name already
    // exists (typeId: '' tells findOrCreateIosDevice it can't auto-create one, so
    // it errors with a clear message instead). Portrait is the fallback, but an
    // explicit --orientation lets an ad-hoc iPad capture in landscape.
    return {
      name: deviceName,
      typeId: '',
      orientation: orientationOverride ?? 'PORTRAIT',
    };
  });
}

export function resolveAppStoreLocaleTargets(appLocales: readonly Locale[]): AppStoreLocaleTarget[] {
  return appLocales.map((appLocale) => ({
    appLocale,
    appStoreLocales: APP_STORE_LOCALES_BY_APP_LOCALE[appLocale],
  }));
}

export function findOrCreateIosDevice(screenshotDevice: IosScreenshotDevice, capture = runCapture): DeviceInfo {
  const devices = listSimulatorDevices(capture);
  const selectedUdid = process.env.BOARDSESH_IOS_SIMULATOR_UDID;
  if (selectedUdid) {
    const selectedDevice = devices.find((device) => device.udid.toUpperCase() === selectedUdid.toUpperCase());
    if (!selectedDevice) {
      throw new Error(`Selected simulator ${selectedUdid} is unavailable.`);
    }
    if (
      screenshotDevice.name !== selectedDevice.name &&
      screenshotDevice.name.toUpperCase() !== selectedUdid.toUpperCase()
    ) {
      throw new Error(
        `Screenshot device ${screenshotDevice.name} differs from leased simulator ${selectedDevice.name}. Pass the leased device explicitly.`,
      );
    }
    return selectedDevice;
  }
  const booted = devices.find((device) => device.name === screenshotDevice.name && device.state === 'Booted');
  if (booted) {
    return booted;
  }
  const existing = devices.find((device) => device.name === screenshotDevice.name);
  if (existing) {
    return existing;
  }
  if (screenshotDevice.typeId.length === 0) {
    throw new Error(
      `No "${screenshotDevice.name}" simulator found. Create it in Xcode or use one of: ${COMMON_IOS_DEVICE_NAMES.join(', ')}.`,
    );
  }

  const runtime = newestIosRuntime(screenshotDevice.typeId, capture);
  if (!runtime) {
    throw new Error(
      `No "${screenshotDevice.name}" simulator found and no compatible iOS runtime is available for ${screenshotDevice.typeId}. Open Xcode > Settings > Components to install a simulator runtime, or create the device in Xcode.`,
    );
  }
  console.log(`${LOG} Creating simulator "${screenshotDevice.name}" (${runtime})...`);
  const { status, stdout, stderr } = capture('xcrun', [
    'simctl',
    'create',
    screenshotDevice.name,
    screenshotDevice.typeId,
    runtime,
  ]);
  if (status !== 0) {
    throw new Error(
      `Failed to create simulator "${screenshotDevice.name}" (${screenshotDevice.typeId}, ${runtime}): ${stderr.trim() || stdout.trim() || 'simctl returned no diagnostic output'}`,
    );
  }
  const created = listSimulatorDevices(capture).find((device) => device.name === screenshotDevice.name);
  if (!created) {
    throw new Error(`Created "${screenshotDevice.name}" but could not locate it afterwards.`);
  }
  return created;
}

/**
 * The booted simulator an ad-hoc tool should attach to. With one simulator booted,
 * returns it (matching Android's resolveRunningEmulator). With several booted,
 * disambiguates by `name` (the configured screenshot device) and throws when that
 * still isn't unique. Returns null when nothing is booted.
 */
export function resolveBootedIosDevice(name?: string): DeviceInfo | null {
  name = process.env.BOARDSESH_IOS_SIMULATOR_UDID ?? name;
  const booted = listSimulatorDevices().filter((device) => device.state === 'Booted');
  if (booted.length === 0) {
    return null;
  }
  if (name) {
    const named = booted.filter((device) => device.name === name || device.udid === name);
    if (named.length === 1) {
      return named[0];
    }
    throw new Error(`Requested simulator ${name} is not uniquely booted.`);
  }
  if (booted.length === 1) {
    return booted[0];
  }
  throw new Error(
    `Multiple booted simulators (${booted.map((device) => device.name).join(', ')}); pass --device "<name>" to pick one.`,
  );
}

export function bootDevice(device: DeviceInfo): void {
  if (device.state !== 'Booted') {
    console.log(`${LOG} Booting ${device.name} (${device.udid})...`);
  }
  bootIosCaptureDevice({
    device,
    debugDir: process.env.SCREENSHOT_DEBUG_DIR ?? join(tmpdir(), 'boardsesh-ios-boot'),
    run: (args, timeoutMs) => runCapture('xcrun', args, undefined, timeoutMs),
  });
  // Bring up the Simulator window so Maestro's iOS driver has a foreground app.
  spawnSync('open', ['-a', 'Simulator'], { stdio: 'ignore' });
}

export function applyCleanStatusBar(udid: string): void {
  runCapture('xcrun', [
    'simctl',
    'status_bar',
    udid,
    'override',
    '--time',
    '9:41',
    '--batteryState',
    'charged',
    '--batteryLevel',
    '100',
    '--cellularBars',
    '4',
    '--wifiBars',
    '3',
    '--dataNetwork',
    'wifi',
  ]);
}

export function clearStatusBar(udid: string): void {
  runCapture('xcrun', ['simctl', 'status_bar', udid, 'clear']);
}

/**
 * Group the captured PNGs by content hash and return every group with more than
 * one file. Two byte-identical captures mean a navigation step silently failed
 * and the flow screenshotted the same screen twice — seen on the iPad 11",
 * where the Climbs sidebar tap missed and `02-climbs.png` shipped as a
 * pixel-perfect copy of `01-home.png`. Distinct screens never hash equal (the
 * status bar is frozen at 9:41, but screen content always differs), so any
 * duplicate is a real capture failure and the shard should fail loudly instead
 * of uploading a duplicate to the store.
 */
export function findDuplicateScreenshotGroups(captureDir: string): string[][] {
  const pngs = readdirSync(captureDir)
    .filter((file) => file.toLowerCase().endsWith('.png'))
    .sort();
  const filesByHash = new Map<string, string[]>();
  for (const png of pngs) {
    const digest = createHash('sha256')
      .update(readFileSync(join(captureDir, png)))
      .digest('hex');
    const group = filesByHash.get(digest);
    if (group) {
      group.push(png);
    } else {
      filesByHash.set(digest, [png]);
    }
  }
  return [...filesByHash.values()].filter((group) => group.length > 1);
}

/**
 * The app's screenshot default when `--render-mode` is not passed. Kept in step
 * with the renderer fallback in `packages/mobile/src/dev/stories/StoryRoot.tsx`;
 * asserting against it is what catches a bundle that never picked the env up.
 */
export const DEFAULT_SCREENSHOT_RENDER_MODE = 'aura';

// Deliberately not /g: these are shared module constants, and a global regex
// carries `lastIndex` between calls. `matchAll` copies them, but `.exec`/`.test`
// would not, and that failure is intermittent. Matched per line instead, which
// also strips the timestamp Metro and logcat prefix each line with.
const RENDER_MODE_LINE = /\[screenshot\] render mode: (\S+) \(requested (\S+), probe (\S+)\)/;
const BOARD_WARN_LINE = /\[screenshot\] WARN board\[\d+\].*/;
const BOARD_ROSTER_LINE = /\[screenshot\] board roster: .*/;
const RENDER_SUMMARY_LINE = /\[screenshot\] (?:render mode:|board\[\d+\] ").*/;

/**
 * Everything wrong with what the app told us it drew, from the log the capture
 * produced (Metro's tee on iOS, logcat on Android).
 *
 * Both failure modes this catches are SILENT in the PNGs unless you already know
 * what to look for: the capability probe vetoing Aura on a stale binary yields a
 * complete, plausible store set in the old look, and an unmatched board selector
 * yields a complete set on the wrong wall. Neither trips the byte-identical
 * gate, so they'd reach the listing.
 */
export function findScreenshotRenderProblems(
  logText: string,
  options: { renderMode: string | null; requireRenderLine: boolean },
): string[] {
  const problems: string[] = [];
  const wanted = options.renderMode ?? DEFAULT_SCREENSHOT_RENDER_MODE;
  // `default` asks for whatever the app draws by default, which is what the app
  // then reports as the requested mode — so resolve it the same way it does.
  const wantedRequested = wanted === 'default' ? DEFAULT_SCREENSHOT_RENDER_MODE : wanted;

  const lines = logText.split('\n');

  let sawRenderLine = false;
  for (const line of lines) {
    const renderMode = line.match(RENDER_MODE_LINE);
    if (!renderMode) {
      continue;
    }
    const [, effective, requested, probe] = renderMode;
    sawRenderLine = true;
    if (requested !== wantedRequested) {
      problems.push(
        `app asked for the "${requested}" drawing, run wanted "${wantedRequested}" — the screenshot env did not reach the JS bundle.`,
      );
    }
    if (effective !== requested) {
      problems.push(
        `app drew "${effective}" after asking for "${requested}" (capability probe: ${probe}) — the installed binary cannot draw it.`,
      );
    }
  }
  if (options.requireRenderLine && !sawRenderLine) {
    problems.push('no "[screenshot] render mode:" line in the capture log — the board never rendered.');
  }

  const boardProblems: string[] = [];
  for (const line of lines) {
    const warning = line.match(BOARD_WARN_LINE);
    if (warning) {
      boardProblems.push(warning[0].trim());
    }
  }
  // The roster the app logged alongside a miss, so the failing run says what to
  // use instead. Carried separately because the app logs it on its own line —
  // see the truncation note in dev/integration/screenshot-board-matching.ts.
  if (boardProblems.length > 0) {
    for (const line of lines) {
      const roster = line.match(BOARD_ROSTER_LINE);
      if (roster) {
        boardProblems.push(roster[0].trim());
      }
    }
  }
  problems.push(...boardProblems);

  return [...new Set(problems)];
}

/**
 * The `[screenshot]` lines that say what a clean capture actually shot.
 *
 * Provenance, printed on success: "Aura, on Marco's Board" is the whole claim a
 * store set makes, and a board name alone doesn't settle whether it was the 10x12
 * anyone meant. Recording the resolved config in the run log means a set can be
 * traced to its walls months later without re-running the capture.
 */
export function summariseScreenshotRender(logText: string): string[] {
  const summary = logText
    .split('\n')
    .map((line) => line.match(RENDER_SUMMARY_LINE)?.[0].trim())
    .filter((line): line is string => !!line);
  return [...new Set(summary)];
}

/** Print what `findScreenshotRenderProblems` found; true when the capture is clean. */
function reportScreenshotRenderProblems(logText: string, options: ScreenshotOptions, source: string): boolean {
  const problems = findScreenshotRenderProblems(logText, {
    renderMode: options.renderMode,
    // Only the store flow is board-backed; the onboarding flow shoots screens
    // that never mount a board, so a missing render line there is expected.
    // (The smoke opens a board too, and checks the same line in judgeSmokeAttempt.)
    requireRenderLine: options.flow === 'app-store' || options.flow === 'app-store-campaign',
  });
  if (problems.length === 0) {
    for (const line of summariseScreenshotRender(logText)) {
      console.log(`${LOG} ${line}`);
    }
    return true;
  }
  for (const problem of problems) {
    console.error(`${LOG} FAILED: ${problem}`);
  }
  console.error(`${LOG} (read from ${source})`);
  return false;
}

/** Legacy frozen-clock evidence retained for historical capture-log validation. */
const FROZEN_CLOCK_LINE = /\[screenshot\] clock: frozen at (\S+)/;
const LIVE_CLOCK_LINE = /\[screenshot\] clock: live/;

/**
 * Whether the JS bundle actually froze "now" at the instant the fixture set was
 * recorded at.
 *
 * This is the silent half of a replay capture: the bodies come back frozen from
 * disk regardless, so a bundle still on the wall clock produces a complete,
 * plausible store set whose "3h ago" strings and heatmap window drift a little
 * further from the fixtures every day. Nothing else notices.
 *
 * Compared as instants, not strings: the manifest carries a whole-second
 * `2026-09-08T12:00:00Z` while the app logs `Date#toISOString`, which always
 * prints milliseconds.
 */
export function findFrozenClockProblems(logText: string, frozenNow: string): string[] {
  const lines = logText.split('\n');
  const expectedMs = Date.parse(frozenNow);
  let sawClockLine = false;
  const problems: string[] = [];

  for (const line of lines) {
    if (LIVE_CLOCK_LINE.test(line)) {
      sawClockLine = true;
      problems.push(
        `the app ran on the live clock while replaying fixtures frozen at ${frozenNow} — EXPO_PUBLIC_SCREENSHOT_NOW did not reach the JS bundle.`,
      );
      continue;
    }
    const frozen = line.match(FROZEN_CLOCK_LINE);
    if (!frozen) {
      continue;
    }
    sawClockLine = true;
    if (Date.parse(frozen[1]) !== expectedMs) {
      problems.push(
        `the app froze its clock at ${frozen[1]}, but the fixture set was recorded at ${frozenNow} — the two must be the same instant.`,
      );
    }
  }

  if (!sawClockLine) {
    problems.push(
      'no "[screenshot] clock:" line in the capture log — the app never reported which clock it was on, so the frozen instant could not be confirmed.',
    );
  }
  return [...new Set(problems)];
}

/**
 * Copies the capture's notes into the GitHub step summary, when there is one.
 *
 * A note never fails the run, so in the log it sits unread among thousands of
 * Maestro lines. The summary is the one place a green run's caveats get seen.
 */
export function appendNotesToStepSummary(notes: readonly string[], summaryPath: string | undefined): void {
  if (!summaryPath || notes.length === 0) {
    return;
  }
  appendFileSync(summaryPath, `${notes.map((note) => `- Screenshot replay note: ${note}`).join('\n')}\n`);
}

/** Print what `findFrozenClockProblems` found; true when the clock is pinned correctly. */
function reportFrozenClockProblems(logText: string, frozenNow: string, source: string): boolean {
  const problems = findFrozenClockProblems(logText, frozenNow);
  if (problems.length === 0) {
    return true;
  }
  for (const problem of problems) {
    console.error(`${LOG} FAILED: ${problem}`);
  }
  console.error(`${LOG} (read from ${source})`);
  return false;
}

/**
 * Print what the backend log says about this capture; true when nothing in it
 * fails the run.
 *
 * Notes are printed either way — they are the things worth knowing that must
 * not flap the gate (today: batches answered with some ids the recorded set
 * does not cover, which is draw distance, not a broken capture).
 */
function reportScreenshotBackendProblems(logText: string, mode: ScreenshotBackendMode): boolean {
  const notes = findScreenshotBackendNotes(logText);
  for (const note of notes) {
    console.log(`${LOG} NOTE: ${note}`);
  }
  appendNotesToStepSummary(notes, process.env.GITHUB_STEP_SUMMARY);
  const problems = findScreenshotBackendProblems(logText, { mode });
  if (problems.length === 0) {
    return true;
  }
  for (const problem of problems) {
    console.error(`${LOG} FAILED: ${problem}`);
  }
  console.error(`${LOG} (read from ${SCREENSHOT_BACKEND_LOG_PATH})`);
  return false;
}

/**
 * How many lines the backend log holds right now.
 *
 * Snapshotted before each capture so the gate below judges only the traffic that
 * capture produced. One backend serves every device and locale in a run, so
 * without the slice the second device inherits the first's misses and every
 * later shard fails on a problem that was already reported.
 */
export function screenshotBackendLogLineCount(logPath: string = SCREENSHOT_BACKEND_LOG_PATH): number {
  if (!existsSync(logPath)) {
    return 0;
  }
  // Newlines, not `split().length` — the log is being appended to while this
  // reads it, and counting the trailing empty element as a line would make the
  // slice below drop the first line the capture actually produced.
  return readFileSync(logPath, 'utf8').split('\n').length - 1;
}

/** The backend log from `baselineLines` onward. */
export function readScreenshotBackendLogSince(
  baselineLines: number,
  logPath: string = SCREENSHOT_BACKEND_LOG_PATH,
): string {
  if (!existsSync(logPath)) {
    return '';
  }
  return readFileSync(logPath, 'utf8').split('\n').slice(baselineLines).join('\n');
}

/** A running screenshot backend and the fixture metadata used by the capture. */
export interface ScreenshotBackendSession {
  process: ChildProcess;
  mode: ScreenshotBackendMode;
  /** The instant this capture pretends it is — from the manifest on replay, from now on record. */
  frozenNow: string;
  port: number;
  /** Absolute path of the fixture set this session reads or writes. */
  fixturesDir: string;
  capture?: ScreenshotCaptureScenario;
}

/** Where the fixture set lives for this run, absolute. */
export function resolveFixturesDir(options: ScreenshotOptions): string {
  return isAbsolute(options.fixturesDir) ? options.fixturesDir : resolve(ROOT_DIR, options.fixturesDir);
}

/**
 * Has the backend WE started come up on this port?
 *
 * A healthy `/health` on its own is not the answer, and getting that wrong is
 * how a capture ends up reading somebody else's fixture set: when the port is
 * already held, our child exits 1 with EADDRINUSE while the squatter keeps
 * answering `/health` perfectly. So the READY line — which only our child can
 * have written, into a log this function's caller truncated moments ago — is the
 * half that proves whose backend this is.
 */
function screenshotBackendReady(port: number): boolean {
  const healthy =
    runCapture('curl', ['-fsS', '-o', '/dev/null', '--max-time', '2', `http://127.0.0.1:${port}/health`]).status === 0;
  if (!healthy) {
    return false;
  }
  if (!existsSync(SCREENSHOT_BACKEND_LOG_PATH)) {
    return false;
  }
  return readFileSync(SCREENSHOT_BACKEND_LOG_PATH, 'utf8')
    .split('\n')
    .some((line) => {
      const parsed = parseScreenshotBackendLogLine(line);
      return parsed?.event === 'ready' && parsed.port === port;
    });
}

/** Dump the tail of the backend log, the way dumpMetroLogTail does for Metro. */
function dumpScreenshotBackendLogTail(lines = 40): void {
  if (!existsSync(SCREENSHOT_BACKEND_LOG_PATH)) {
    console.error(`${LOG} (no screenshot backend log at ${SCREENSHOT_BACKEND_LOG_PATH} to dump)`);
    return;
  }
  const tail = readFileSync(SCREENSHOT_BACKEND_LOG_PATH, 'utf8').split('\n').slice(-lines).join('\n');
  console.error(`${LOG} --- last ${lines} lines of the screenshot backend log ---\n${tail}\n${LOG} --- end ---`);
}

/** The mode/port/fixturesDir/frozenNow a spawned backend needs, resolved once by the caller. */
interface ScreenshotBackendSpawnContext {
  mode: ScreenshotBackendMode;
  port: number;
  fixturesDir: string;
  frozenNow: string;
}

/**
 * The CLI args `startScreenshotBackend` spawns `scripts/screenshot-backend.ts`
 * with. Pure and exported so the once-per-process `--fresh` rule below is
 * testable without spawning anything.
 *
 * `alreadyStartedThisRun` is true once this process has already started a
 * backend with `--fresh` this run — a `--platform all` capture starts and stops
 * one backend PER PLATFORM, and passing `--fresh` to the second platform's
 * backend would wipe the first platform's recording before it's ever merged.
 */
export function buildBackendArgs(
  options: ScreenshotOptions,
  context: ScreenshotBackendSpawnContext,
  alreadyStartedThisRun: boolean,
): string[] {
  const args = [
    SCREENSHOT_BACKEND_SCRIPT,
    '--mode',
    context.mode,
    '--port',
    String(context.port),
    '--fixtures',
    context.fixturesDir,
    '--frozen-now',
    context.frozenNow,
    '--flow',
    options.flow,
  ];
  if (context.mode === 'record') {
    // `--backend prod` leaves the upstream unset so the CLI's own PROD default
    // applies — one place owns that URL.
    if (options.backend === 'local') {
      args.push('--upstream', LOCAL_BACKEND_URL);
    }
    if (options.fresh && !alreadyStartedThisRun) {
      args.push('--fresh');
    }
    if (!options.pseudonymise) {
      args.push('--no-pseudonymise');
    }
  }
  return args;
}

/**
 * Whether this process has already started a backend with `--fresh` (see
 * `buildBackendArgs`). Module-level, on purpose: it tracks "has THIS `vp run
 * mobile:screenshots` invocation already discarded the fixture set", which is a
 * property of the process, not of any one platform's run.
 */
let freshConsumedThisRun = false;

/**
 * Start the record/replay backend as a SEPARATE detached process, and refuse to
 * continue until it has actually bound.
 *
 * A child process for the same reason startReadinessServer uses one: this
 * orchestrator is fully synchronous (spawnSync for sleep/simctl/maestro), so an
 * in-process server's event loop would never get to accept a connection. Its
 * stdout+stderr go straight to a file descriptor — not through a pipe this
 * process would have to drain, and not through a `>` redirect a shell would
 * block-buffer.
 *
 * Failing here rather than warning is deliberate: a capture that runs on with no
 * backend renders the connectivity placard on every screen, which is a complete
 * set of wrong screenshots.
 */
export function startScreenshotBackend(options: ScreenshotOptions): ScreenshotBackendSession {
  const mode: ScreenshotBackendMode = options.fixtures === 'record' ? 'record' : 'replay';
  let fixturesDir = resolveFixturesDir(options);
  if (mode === 'replay' && fixturesDir === resolve(ROOT_DIR, DEFAULT_SCREENSHOT_FIXTURES_DIR)) {
    const reference = screenshotFixtureReference(options);
    const status = runInherit(
      'vp',
      ['run', 'mobile:screenshot-fixtures-fetch', '--', '--reference', reference],
      process.env,
    );
    if (status !== 0) {
      throw new Error('Could not download the pinned screenshot fixtures');
    }
    fixturesDir = fixtureSnapshotDirectory(readFixtureSnapshotReference(reference));
  }
  const port = resolveScreenshotBackendPort(process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT);
  if (port === 0) {
    // A real port number is baked into the JS bundle's backend URLs (see
    // buildScreenshotEnv) before this process binds anything, so an
    // OS-assigned ephemeral port (what 0 means to `.listen()`) would leave the
    // bundle pointed at a port nothing is actually listening on.
    throw new Error(
      'BOARDSESH_SCREENSHOT_BACKEND_PORT must not be 0 — the orchestrator has to know the exact port before the ' +
        'backend binds it. Pick a fixed port instead.',
    );
  }

  // Replay reproduces the recorded run, so its frozen instant is whatever the
  // recording froze — read from the manifest here (not left to the CLI) because
  // the same instant has to be baked into the JS bundle by buildScreenshotEnv.
  let frozenNow: string;
  let capture: ScreenshotCaptureScenario | undefined;
  if (mode === 'replay') {
    const manifest = readScreenshotFixtureManifest(fixturesDir);
    if (!manifest) {
      throw new Error(`no recorded fixture set under ${fixturesDir} — record one first with \`${RE_RECORD_COMMAND}\`.`);
    }
    frozenNow = manifest.frozenNow;
    capture = manifest.capture;
  } else {
    frozenNow = options.frozenNow ?? startOfSecondIso(new Date());
  }

  const args = buildBackendArgs(options, { mode, port, fixturesDir, frozenNow }, freshConsumedThisRun);

  // A `--platform all` run stops one platform's backend and starts a fresh one
  // for the next; SIGTERM does not guarantee the OS frees the port the instant
  // the child exits, so wait for it the same way the Metro path does between
  // locales — this also covers the ordinary case (nothing was ever using the
  // port), where it returns immediately.
  if (!waitForPortToClose(port)) {
    throw new Error(
      `port ${port} did not close in time for the screenshot backend to bind — so the capture would talk to ` +
        `whatever is on it instead of this run's fixtures. Stop it, or set BOARDSESH_SCREENSHOT_BACKEND_PORT to a ` +
        `free port.`,
    );
  }

  // Truncate, so the miss gate below reads this run and no other.
  const logFd = openSync(SCREENSHOT_BACKEND_LOG_PATH, 'w');
  console.log(`${LOG} Starting the screenshot backend (mode=${mode}, port=${port}, frozenNow=${frozenNow})...`);
  const backend = spawn('tsx', args, {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      ...(options.cppScenarioFile
        ? { BOARDSESH_SCREENSHOT_CAPTURE_SCENARIO: readFileSync(options.cppScenarioFile, 'utf8') }
        : {}),
    },
    stdio: ['ignore', logFd, logFd],
    detached: true,
  });
  closeSync(logFd);
  backend.unref();

  const attempts = SCREENSHOT_BACKEND_READY_TIMEOUT_SECONDS * 2;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (screenshotBackendReady(port)) {
      console.log(`${LOG} Screenshot backend ready on port ${port} (log: ${SCREENSHOT_BACKEND_LOG_PATH}).`);
      // Burn the once-per-run `--fresh` only now that a backend actually came
      // up holding it. Marking it consumed before the readiness check meant a
      // child that died on startup (port taken, bad fixture set) took the wipe
      // with it, and the NEXT platform's backend then extended whatever set was
      // already on disk instead of recording a clean one.
      if (mode === 'record' && options.fresh) {
        freshConsumedThisRun = true;
      }
      return { process: backend, mode, frozenNow, port, fixturesDir, capture };
    }
    spawnSync('sleep', ['0.5']);
  }

  dumpScreenshotBackendLogTail();
  stopScreenshotBackend({ process: backend, mode, frozenNow, port, fixturesDir });
  throw new Error(
    `the screenshot backend never answered /health on port ${port} within ${SCREENSHOT_BACKEND_READY_TIMEOUT_SECONDS}s — ` +
      `is the port already taken? See ${SCREENSHOT_BACKEND_LOG_PATH}.`,
  );
}

/** SIGTERM the backend's process group, so its final manifest rewrite runs. */
export function stopScreenshotBackend(session: ScreenshotBackendSession | null): void {
  if (!session || session.process.pid === undefined) {
    return;
  }
  console.log(`${LOG} Stopping the screenshot backend...`);
  try {
    process.kill(-session.process.pid, 'SIGTERM');
  } catch {
    try {
      session.process.kill('SIGTERM');
    } catch {
      // Already gone.
    }
  }
}

/**
 * The message logged (and returned as the failure) when the backend's own
 * status endpoint can't be read at the end of a recording — the backend died
 * mid-capture, so nothing after that point was recorded reliably.
 */
export const RECORDING_STATUS_UNREACHABLE_MESSAGE =
  'the screenshot backend did not answer /__screenshot-backend/status — it died during the capture; nothing was recorded reliably';

export interface RecordingStatus {
  hits?: number;
  misses?: number;
  recorded?: number;
  redacted?: number;
  fixtures?: { graphql?: number; static?: number };
}

/**
 * Parse the backend's `/__screenshot-backend/status` response from the raw
 * curl result, or `null` when it can't be trusted: a non-zero exit (curl
 * couldn't even reach it) or a 200 whose body isn't JSON. Pure — no process or
 * network I/O — so this decision (what counts as "the backend died
 * mid-capture") is testable without a live server, unlike the curl call
 * itself.
 */
export function parseRecordingStatus(curlResult: { status: number; stdout: string }): RecordingStatus | null {
  if (curlResult.status !== 0) {
    return null;
  }
  try {
    return JSON.parse(curlResult.stdout) as RecordingStatus;
  } catch {
    return null;
  }
}

/**
 * What the recording actually captured. Printed at the end of a record run so
 * the operator can see the fixture set grew before committing it.
 *
 * Fails the run (rather than warning) when the status endpoint can't be read at
 * all: a curl failure or unparseable body means the backend process is gone or
 * wedged, and a recording that ends that way can't be trusted just because the
 * capture's own exit code was 0.
 *
 * A non-zero `redacted` also fails the run: those fixtures carried a live auth
 * token and were dropped, so the set on disk has holes the NEXT capture would
 * only discover as replay misses. (The backend CLI exits 1 on the same
 * condition, but this orchestrator is synchronous and never sees that exit
 * code.)
 */
export function reportRecordingSummary(session: ScreenshotBackendSession): boolean {
  const curlResult = runCapture('curl', [
    '-fsS',
    '--max-time',
    '5',
    `http://127.0.0.1:${session.port}/__screenshot-backend/status`,
  ]);
  const stats = parseRecordingStatus(curlResult);
  if (!stats) {
    console.error(`${LOG} FAILED: ${RECORDING_STATUS_UNREACHABLE_MESSAGE}`);
    return false;
  }
  console.log(
    `${LOG} Recorded ${stats.recorded ?? 0} new response(s); the set now holds ` +
      `${stats.fixtures?.graphql ?? 0} graphql + ${stats.fixtures?.static ?? 0} static fixtures ` +
      `(${stats.hits ?? 0} hit, ${stats.misses ?? 0} missed) in ${session.fixturesDir}.`,
  );
  if ((stats.redacted ?? 0) > 0) {
    console.error(
      `${LOG} FAILED: ${stats.redacted} fixture(s) carried a live auth token and were NOT written — the recording is incomplete.`,
    );
    return false;
  }
  return true;
}

/**
 * Replace a store folder's PNGs with the ones this capture produced.
 *
 * Replace, not merge: the numeric prefix is display order, so renumbering a slot
 * renames its file and a copy-over would leave the old name sitting next to the
 * new one. Both then upload, in an order nobody chose, and Play would be handed
 * more phone shots than it accepts.
 */
export function writeCapturedScreenshots(captureDir: string, outputDir: string): string[] {
  const pngs = readdirSync(captureDir).filter((file) => file.toLowerCase().endsWith('.png'));
  // Nothing to replace the old set with, so leave it alone. The caller fails the
  // run on an empty result either way, and the Play folder is committed to git —
  // a capture that produced nothing should not also stage the deletion of the
  // set that is currently live.
  if (pngs.length === 0) {
    return [];
  }
  mkdirSync(outputDir, { recursive: true });
  for (const existingFile of readdirSync(outputDir)) {
    if (existingFile.toLowerCase().endsWith('.png')) {
      rmSync(join(outputDir, existingFile), { force: true });
    }
  }
  const saved: string[] = [];
  for (const png of pngs) {
    const outputFile = join(outputDir, png);
    cpSync(join(captureDir, png), outputFile);
    saved.push(outputFile);
  }
  return saved;
}

export function collectScreenshots(
  captureDir: string,
  platform: 'ios' | 'android',
  deviceName: string,
  appStoreLocales: readonly string[] | null,
  framed: boolean,
  outputRoot = OUTPUT_ROOT,
  cpp?: CppTarget,
): string[] {
  const storeRoot = join(outputRoot, STORE_BY_PLATFORM[platform], ...(cpp ? ['cpp', cpp] : []));
  const saved: string[] = [];
  for (const storeLocale of appStoreLocales?.length ? appStoreLocales : ['']) {
    const shard = join(storeLocale, deviceSlug(deviceName));
    const output = join(storeRoot, 'screenshots', shard);
    if (!framed) {
      saved.push(...writeCapturedScreenshots(captureDir, output));
      continue;
    }
    const captionLocale = captionLocaleForStore(platform, storeLocale);
    const raw = join(storeRoot, 'raw-screenshots', shard);
    if (writeCapturedScreenshots(captureDir, raw).length === 0) {
      throw new Error(`No PNG screenshots were captured in ${captureDir}; refusing to frame previous images.`);
    }
    if (cpp) {
      cpSync(join(captureDir, 'cpp-capture.json'), join(raw, 'cpp-capture.json'));
    }
    const status = runInherit(
      'vp',
      [
        'run',
        'screenshot:frame',
        '--',
        '--platform',
        platform,
        '--input',
        raw,
        '--output',
        output,
        '--device',
        deviceSlug(deviceName),
        '--locale',
        captionLocale,
        ...(cpp ? ['--cpp', cpp] : []),
      ],
      process.env,
    );
    if (status !== 0) {
      throw new Error(`Screenshot framing failed for ${shard}`);
    }
    saved.push(
      ...readdirSync(output)
        .filter((name) => name.endsWith('.png'))
        .map((name) => join(output, name)),
    );
  }
  return saved;
}

// ---------------------------------------------------------------------------
// The E2E gate's navigation smoke (`--flow smoke`). The decisions are pure and
// live in scripts/lib/mobile-smoke.ts; this half reads the files and prints.
// ---------------------------------------------------------------------------

/** How long after Maestro finishes a screen may still deliver its content ping. */
const SMOKE_PING_WAIT_SECONDS = 60;
/** How long a rebooted emulator gets to report `sys.boot_completed`. */
const ANDROID_REBOOT_TIMEOUT_SECONDS = 300;
/**
 * The simulator's log for the app, streamed for the whole smoke: SpringBoard's
 * exit line and the app's own native logging. See findIosNativeCrashes.
 */
export const IOS_DEVICE_LOG_PATH = join(tmpdir(), 'boardsesh-screenshot-ios-device.log');

/**
 * Where the smoke writes its verdict. The workflow reads this file rather than
 * the exit code, because the exit code cannot say WHY a run failed and the
 * gate counts one failure class (the launch crash) separately.
 */
export function smokeResultPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SMOKE_RESULT_PATH || join(ROOT_DIR, '.boardsesh', 'smoke-result.json');
}

/**
 * Every attempt this invocation has judged. Module-level for the same reason as
 * `freshConsumedThisRun`: the retry budget belongs to the process, and the
 * platform runners below return an exit code, not a record.
 */
const smokeAttempts: SmokeAttempt[] = [];

function readTextIfPresent(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

/** The pings so far, waiting until every route has reported or the bound passes. */
function waitForSmokePings(baseline = 0): SmokePing[] {
  const deadline = Date.now() + SMOKE_PING_WAIT_SECONDS * 1000;
  for (;;) {
    const pings = parseSmokePingLog(readTextIfPresent(SMOKE_PING_LOG_PATH).slice(baseline));
    if (smokePingsSettled(pings, SMOKE_ROUTES) || Date.now() >= deadline) {
      return pings;
    }
    runCapture('sleep', ['1']);
  }
}

function describeNativeCrash(crash: NativeCrash): string {
  const timing = crash.secondsAfterStart === null ? '' : ` (${crash.secondsAfterStart}s after the process started)`;
  const frames = crash.frames.length > 0 ? `\n      ${crash.frames.join('\n      ')}` : '';
  return `the app's process died${timing}: ${crash.headline}${frames}`;
}

/** Keep the files a failed attempt was judged on, next to the other debug artifacts. */
function preserveSmokeEvidence(attemptNumber: number): void {
  const debugDir = process.env.SCREENSHOT_DEBUG_DIR;
  if (!debugDir) {
    return;
  }
  const target = join(debugDir, `smoke-attempt-${attemptNumber}`);
  mkdirSync(target, { recursive: true });
  for (const [source, name] of [
    [SMOKE_PING_LOG_PATH, 'smoke-pings.log'],
    [LOGCAT_LOG_PATH, 'logcat.txt'],
    [IOS_DEVICE_LOG_PATH, 'ios-device.log'],
    [METRO_LOG_PATH, 'metro.log'],
    [SCREENSHOT_BACKEND_LOG_PATH, 'screenshot-backend.log'],
  ] as const) {
    if (existsSync(source)) {
      copyFileSync(source, join(target, name));
    }
  }
  console.error(`${LOG} kept the evidence for smoke attempt ${attemptNumber} in ${target}`);
}

interface SmokeAttemptInput {
  options: ScreenshotOptions;
  readNativeCrashes: () => NativeCrash[];
  logStreamAlive: () => boolean;
  reachedHome: boolean;
  /** Maestro's exit code; null when the run never got that far. */
  maestroStatus: number | null;
  /** Where the app's own `[screenshot]` lines land: Metro's tee on iOS, logcat on Android. */
  readCaptureLog: () => string;
  backendSession: ScreenshotBackendSession | null;
  backendLogBaseline: number;
  /** Ignore content emitted by a terminated app process, while retaining raw evidence. */
  smokePingBaseline?: number;
}

/**
 * Judge one smoke attempt, print the reasons, and record it. Returns the exit
 * code the platform runner hands back.
 */
function judgeSmokeAttempt(input: SmokeAttemptInput): number {
  const { nativeCrashes, pings, logStreamAlive } = collectSmokeObservations({
    ...input,
    readPings: () => parseSmokePingLog(readTextIfPresent(SMOKE_PING_LOG_PATH).slice(input.smokePingBaseline ?? 0)),
    waitForPings: () => waitForSmokePings(input.smokePingBaseline),
  });
  const pingProblems = findSmokePingProblems(pings, SMOKE_ROUTES);

  let backendProblems: string[] = [];
  if (input.backendSession) {
    const backendLog = readScreenshotBackendLogSince(input.backendLogBaseline);
    const notes = findScreenshotBackendNotes(backendLog);
    for (const note of notes) {
      console.log(`${LOG} NOTE: ${note}`);
    }
    appendNotesToStepSummary(notes, process.env.GITHUB_STEP_SUMMARY);
    backendProblems = replayProblemsForSmoke(
      findScreenshotBackendProblems(backendLog, { mode: input.backendSession.mode }),
      input.reachedHome,
    );
  }

  // Rendered content and errors are observed inside the real view tree through
  // smoke pings. The removed screenshot renderer diagnostics are not evidence
  // for this integration flow; native crash detection still requires its log.
  const captureLogProblems = logStreamAlive
    ? []
    : ['the device log stream died: native crashes and render errors cannot be ruled out.'];

  const failureClass = classifySmokeFailure({
    nativeCrashes,
    reachedHome: input.reachedHome,
    backendProblems,
    pingProblems,
    maestroStatus: input.maestroStatus,
    captureLogProblems,
  });

  const problems = [
    ...nativeCrashes.map(describeNativeCrash),
    ...pingProblems.errors,
    ...backendProblems,
    ...(input.reachedHome ? [] : ['the app never signalled home (auto sign-in or bundle load).']),
    ...(input.maestroStatus !== null && input.maestroStatus !== 0
      ? [`Maestro exited with ${input.maestroStatus}: a flow step did not hold.`]
      : []),
    ...pingProblems.content,
    ...captureLogProblems,
  ];
  const counts = [...bestSmokeCounts(pings)].map(([route, count]) => ({ route, count }));
  smokeAttempts.push({ failureClass, problems: failureClass === null ? [] : problems, pings: counts });

  const countSummary = counts.map(({ route, count }) => `${route}=${count}`).join(', ') || 'none';
  if (failureClass === null) {
    console.log(`${LOG} Smoke passed. Content pings: ${countSummary}.`);
    return 0;
  }
  console.error(`${LOG} FAILED: smoke attempt ${smokeAttempts.length}: ${SMOKE_FAILURE_LABELS[failureClass]}.`);
  for (const problem of problems) {
    console.error(`${LOG}   - ${problem}`);
  }
  console.error(`${LOG}   content pings received: ${countSummary}.`);
  preserveSmokeEvidence(smokeAttempts.length);
  return 1;
}

/** Stream the simulator's crash-relevant log lines to IOS_DEVICE_LOG_PATH until killed. */
function startIosDeviceLogStream(udid: string, predicate = IOS_CRASH_LOG_PREDICATE): ChildProcess {
  writeFileSync(IOS_DEVICE_LOG_PATH, '');
  const logFile = openSync(IOS_DEVICE_LOG_PATH, 'a');
  const stream = spawn(
    'xcrun',
    ['simctl', 'spawn', udid, 'log', 'stream', '--style', 'compact', '--level', 'info', '--predicate', predicate],
    { stdio: ['ignore', logFile, 'ignore'] },
  );
  closeSync(logFile);
  stream.on('error', (error) => console.error(`${LOG} simulator log stream failed to start: ${error.message}`));
  return stream;
}

/**
 * Put the device back to a cold state before the one retry a launch crash earns.
 * A reinstall alone reuses the same booted system; the crash's odds have moved
 * with the boot in every run on record, so the retry starts from a new one.
 */
function freshBootForSmokeRetry(options: ScreenshotOptions): void {
  if (options.platform === 'ios') {
    for (const screenshotDevice of resolveIosScreenshotDevices(options.devices, options.orientation)) {
      runCapture('xcrun', ['simctl', 'shutdown', findOrCreateIosDevice(screenshotDevice).udid]);
    }
    return;
  }
  const deviceId = resolveAndroidDeviceId();
  if (!deviceId) {
    throw new Error('no Android device to reboot for the smoke retry');
  }
  console.log(`${LOG} Rebooting ${deviceId}...`);
  runCapture('adb', ['-s', deviceId, 'reboot']);
  runCapture('adb', ['-s', deviceId, 'wait-for-device']);
  const deadline = Date.now() + ANDROID_REBOOT_TIMEOUT_SECONDS * 1000;
  while (runCapture('adb', ['-s', deviceId, 'shell', 'getprop', 'sys.boot_completed']).stdout.trim() !== '1') {
    if (Date.now() >= deadline) {
      throw new Error(`${deviceId} did not finish booting after the smoke retry reboot`);
    }
    runCapture('sleep', ['2']);
  }
  // Dismiss the keyguard, as the emulator action does after its own boot.
  runCapture('adb', ['-s', deviceId, 'shell', 'input', 'keyevent', '82']);
}

/** The smoke's verdict as a step-summary section. */
export function renderSmokeSummary(result: SmokeResult): string {
  const lines = [`### Navigation smoke (${result.platform}): ${result.passed ? 'passed' : 'failed'}`, ''];
  result.attempts.forEach((attempt, index) => {
    const outcome = attempt.failureClass === null ? 'passed' : SMOKE_FAILURE_LABELS[attempt.failureClass];
    const counts = attempt.pings.map(({ route, count }) => `${route}=${count}`).join(', ') || 'none';
    lines.push(`- Attempt ${index + 1}: ${outcome}. Content pings: ${counts}.`);
    // First line only: a backtrace belongs in the log, not the summary.
    for (const problem of attempt.problems) {
      lines.push(`  - ${problem.split('\n')[0]}`);
    }
  });
  return `${lines.join('\n')}\n`;
}

function writeSmokeResult(platform: 'ios' | 'android'): void {
  const result = buildSmokeResult(platform, smokeAttempts);
  const resultPath = smokeResultPath();
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`${LOG} Wrote the smoke result to ${resultPath}.`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderSmokeSummary(result));
  }
}

function flowFileForPlatform(options: ScreenshotOptions, platform: 'ios' | 'android'): string {
  const platformFlowFile = join(MAESTRO_DIR, `${options.flow}-${platform}.yaml`);
  if (existsSync(platformFlowFile)) {
    return platformFlowFile;
  }
  return join(MAESTRO_DIR, `${options.flow}.yaml`);
}

export function isIpadScreenshotDevice(screenshotDevice: IosScreenshotDevice): boolean {
  return screenshotDevice.typeId.includes('iPad');
}

export function isDuoScreenshotDevice(screenshotDevice: IosScreenshotDevice): boolean {
  return screenshotDevice.typeId.includes('iPhone-Duo');
}

/** Store flows that shoot the Duo's two passes instead of the phone listing. */
export function usesDuoStoreFlow(options: ScreenshotOptions, screenshotDevice: IosScreenshotDevice): boolean {
  return (
    !options.cpp &&
    (options.flow === 'app-store' || options.flow === 'app-store-campaign') &&
    isDuoScreenshotDevice(screenshotDevice)
  );
}

export const DUO_INNER_FLOW_FILE = 'app-store-duo-inner.yaml';
/** A segment with this comment on a line of its own starts from a freshly launched app at home. */
export const DUO_RELAUNCH_MARKER = '# duo: relaunch';

export interface DuoInnerShot {
  /** Capture name without `.png`. */
  name: string;
  /** A complete Maestro flow: the source's header plus this shot's commands. */
  flow: string;
  relaunch: boolean;
}

/**
 * Split the inner-display flow at each `takeScreenshot` into one flow per shot.
 * Maestro only sees the Duo's outer display, so the orchestrator runs each
 * shot's commands, then captures the inner display itself.
 */
export function splitDuoInnerFlow(source: string): DuoInnerShot[] {
  const separator = source.indexOf('\n---\n');
  if (separator < 0) {
    throw new Error('Duo inner flow has no `---` header separator');
  }
  const header = source.slice(0, separator + 5);
  const shots: DuoInnerShot[] = [];
  let commands: string[] = [];
  for (const line of source.slice(separator + 5).split('\n')) {
    const screenshot = /^- takeScreenshot:\s*(\S+)\s*$/.exec(line);
    if (!screenshot) {
      commands.push(line);
      continue;
    }
    const body = commands.join('\n');
    if (!/^- /m.test(body)) {
      throw new Error(`Duo inner shot ${screenshot[1]} has no commands before it`);
    }
    const relaunch = body.split('\n').some((commandLine) => commandLine.trim() === DUO_RELAUNCH_MARKER);
    shots.push({ name: screenshot[1], flow: `${header}${body}\n`, relaunch });
    commands = [];
  }
  if (/^- /m.test(commands.join('\n'))) {
    throw new Error('Duo inner flow has commands after its last takeScreenshot');
  }
  if (shots.length === 0) {
    throw new Error('Duo inner flow takes no screenshots');
  }
  return shots;
}

/** Compile the exact source registered in Metro before splitting the inner-display passes. */
export function buildIosDuoInnerShots(
  options: ScreenshotOptions,
  screenshotDevice: IosScreenshotDevice,
): DuoInnerShot[] {
  let source = readFileSync(join(MAESTRO_DIR, DUO_INNER_FLOW_FILE), 'utf8');
  if (options.flow === 'app-store-campaign' && !options.cpp) {
    if (!options.iosCampaignPhoneBoards) {
      throw new Error('Duo campaign requires verified board navigation');
    }
    source = compileIosCampaignDuoNavigation(source, options.iosCampaignPhoneBoards).source;
  }
  return splitDuoInnerFlow(renderMaestroFlowForIosDevice(source, screenshotDevice));
}

/**
 * The Maestro flow source for an iOS device. iPad deep links don't navigate on
 * the simulator — the "Open in 'Boardsesh'?" scheme-confirm dialog swallows every
 * `openurl` — so iPad uses localized sidebar accessibility labels from a
 * dedicated `<flow>-ipad.yaml`. Falls back to the shared `<flow>[-ios].yaml`
 * (iPhone's deep-link flow) when no iPad variant exists.
 */
export function iosSourceFlowFile(options: ScreenshotOptions, screenshotDevice: IosScreenshotDevice): string {
  if (options.cpp) {
    return join(MAESTRO_DIR, 'app-store-cpp.yaml');
  }
  if (usesDuoStoreFlow(options, screenshotDevice)) {
    return join(MAESTRO_DIR, 'app-store-duo.yaml');
  }
  if (isIpadScreenshotDevice(screenshotDevice)) {
    const ipadFlow = options.flow === 'app-store-campaign' ? 'app-store' : options.flow;
    const ipadFlowFile = join(MAESTRO_DIR, `${ipadFlow}-ipad.yaml`);
    if (existsSync(ipadFlowFile)) {
      return ipadFlowFile;
    }
  }
  return flowFileForPlatform(options, 'ios');
}

// The iPad flow taps native sidebar items by catalog-derived accessibility labels
// (see buildIosSidebarMaestroEnv) and verifies each navigation via
// the item's `selected` accessibility state — no per-device coordinate math.
// Only the orientation placeholder needs substituting per device.
export function renderMaestroFlowForIosDevice(flowSource: string, screenshotDevice: IosScreenshotDevice): string {
  return flowSource.replaceAll(MAESTRO_DEVICE_ORIENTATION_PLACEHOLDER, screenshotDevice.orientation);
}

/** Match the genuine native row's localized status, literal title and metadata. */
export function cppLogbookReadinessSelector(
  climbName: string,
  locale: Locale,
  ascentId: unknown,
): { id: string; text: string } {
  if (!isCppAscentId(ascentId)) {
    throw new Error('CPP logbook readiness requires a genuine ascent UUID');
  }
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'you.json'), 'utf8'),
  ) as { mobile: { logbook: { row: { a11yFlashed: string; a11ySent: string; project: string } } } };
  const row = catalog.mobile.logbook.row;
  const statuses = [row.a11yFlashed, row.a11ySent, row.project].map(cppReadinessSelector).join('|');
  // LogbookRow groups its title into one accessible button with this prefix and
  // comma-delimited metadata. The verified ascent UUID identifies this row;
  // comma-containing climb titles cannot select a different ascent by prefix.
  return {
    id: `logbook-entry-${cppReadinessSelector(ascentId)}`,
    text: `^(?:${statuses}) ${cppReadinessSelector(climbName)}, .+$`,
  };
}

/** Select the real native menu; the original row gate still follows these steps. */
export function cppLogbookAttemptsCommands(locale: Locale): string[] {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'you.json'), 'utf8'),
  ) as {
    mobile: { logbook: { capsules: { status: string }; status: { attempts: string; all: string } } };
  };
  const labels = catalog.mobile.logbook;
  const status = `^${cppReadinessSelector(labels.capsules.status)}$`;
  const attempts = `^${cppReadinessSelector(labels.status.attempts)}$`;
  const all = `^${cppReadinessSelector(labels.status.all)}$`;
  const restingOrAttempts = `^(?:${cppReadinessSelector(labels.capsules.status)}|${cppReadinessSelector(labels.status.attempts)})$`;
  // The simulator preserves logbook preferences between retries/locales. An
  // already selected Attempts capsule needs no tap; never toggle back to All.
  return [
    `- extendedWaitUntil:\n    visible: ${JSON.stringify(restingOrAttempts)}\n    timeout: 30000`,
    `- extendedWaitUntil:\n    notVisible: ${JSON.stringify(all)}\n    timeout: 30000`,
    `- runFlow:\n    when:\n      visible: ${JSON.stringify(status)}\n    commands:\n      - tapOn: ${JSON.stringify(status)}\n      - extendedWaitUntil:\n          visible: ${JSON.stringify(all)}\n          timeout: 30000\n      - tapOn: ${JSON.stringify(attempts)}`,
    `- extendedWaitUntil:\n    notVisible: ${JSON.stringify(all)}\n    timeout: 30000`,
    `- extendedWaitUntil:\n    visible: ${JSON.stringify(attempts)}\n    timeout: 30000`,
  ];
}

/** The native badge exists only for integer counts above one. */
function cppFrameCountReadinessSelector(locale: Locale): string {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'climbs.json'), 'utf8'),
  ) as { mobile: { climbRow: { frameCount_other: string } } };
  return catalog.mobile.climbRow.frameCount_other
    .split('{{count}}')
    .map(cppReadinessSelector)
    .join('(?:[2-9]|[1-9][0-9]+)');
}

/** Native composed content can announce its frame badge before the title. */
export function cppClimbRowReadinessSelector(climbName: string, locale: Locale): string {
  return `^(?:${cppFrameCountReadinessSelector(locale)}, )?${cppReadinessSelector(climbName)}, .+$`;
}

/** Native queue rows announce the exact climb title followed by their position. */
export function cppQueueReadinessSelectors(climbName: string, locale: Locale): { row: string; header: string } {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'session.json'), 'utf8'),
  ) as { queueDrawer: { title: string }; mobile: { queue: { positionLabel: string; addedByAria: string } } };
  const position = catalog.mobile.queue.positionLabel.split('{{position}}').map(cppReadinessSelector).join('[0-9]+');
  const addedBy = catalog.mobile.queue.addedByAria.split('{{name}}').map(cppReadinessSelector).join('.+');
  return {
    row: `^${cppReadinessSelector(climbName)}, ${position}(?:, ${addedBy})?(?:, ${cppFrameCountReadinessSelector(locale)})?$`,
    // The native header also contains the localized climb count. Its composite
    // announcement can include that text alongside the real queue title.
    header: `.*${cppReadinessSelector(catalog.queueDrawer.title)}.*`,
  };
}

export function cppBoardHeaderReadinessSelector(board: CppBoard, coverage: CppCaptureCoverage): string {
  const name = coverage.boardNames?.[board.id];
  if (!name?.trim()) {
    throw new Error(`CPP board ${board.id} needs its genuine recorded name`);
  }
  const label = formatActiveBoardLabel({ name, boardType: board.boardType, angle: board.angle ?? null });
  return `^${cppReadinessSelector(label!)}${board.angle == null ? '(?: • -?[0-9]+(?:\\.[0-9]+)?°)?' : ''}$`;
}

/** The capsule announces the actual lit climb, never an arbitrary list row. */
export function cppWallStatusReadinessSelector(climbName: string, locale: Locale): string {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'session.json'), 'utf8'),
  ) as { mobile: { boardPresence: { stripA11yLabel: string; stripA11yLabelWithSender: string } } };
  const expand = (template: string) =>
    template
      .split(/(\{\{(?:name|grade|sender)\}\})/)
      .map((part) => {
        if (part === '{{name}}') {
          return cppReadinessSelector(climbName);
        }
        if (part === '{{grade}}') {
          return '[^,\\r\\n]*';
        }
        if (part === '{{sender}}') {
          return '[^\\r\\n]+';
        }
        return cppReadinessSelector(part);
      })
      .join('');
  const labels = catalog.mobile.boardPresence;
  return `^(?:${expand(labels.stripA11yLabel)}|${expand(labels.stripA11yLabelWithSender)})$`;
}

/** Actual GradeRail labels and its genuine, localized count subtitle. */
export function cppGradeFilterSelectors(filter: NonNullable<CppSceneCoverage['gradeFilter']>, locale: Locale) {
  if (
    !filter.minLabel?.trim() ||
    (filter.maxLabel !== undefined && !filter.maxLabel.trim()) ||
    !Number.isInteger(filter.minGradeId) ||
    !Number.isInteger(filter.maxGradeId) ||
    filter.minGradeId > filter.maxGradeId ||
    !Number.isSafeInteger(filter.expectedCount) ||
    filter.expectedCount < 1
  ) {
    throw new Error('CPP grade filter requires genuine bounds, labels and a positive count');
  }
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'climbs.json'), 'utf8'),
  ) as {
    mobile: {
      gradeRail: { selectedFilterAria: string };
      filter: Record<string, string>;
    };
  };
  const grade = (template: string, label: string) =>
    `^${cppReadinessSelector(template.replaceAll('{{grade}}', () => label))}$`;
  const countTemplate =
    catalog.mobile.filter[`matchingCount_${new Intl.PluralRules(locale).select(filter.expectedCount)}`];
  if (!countTemplate) {
    throw new Error(`Missing native matchingCount plural for ${locale}`);
  }
  const countLabel = countTemplate.replace(/\{\{count(?:, number)?\}\}/g, () =>
    new Intl.NumberFormat(locale).format(filter.expectedCount),
  );
  return {
    minSelected: grade(catalog.mobile.gradeRail.selectedFilterAria, filter.minLabel),
    maxSelected: filter.maxLabel ? grade(catalog.mobile.gradeRail.selectedFilterAria, filter.maxLabel) : undefined,
    reset: `^${cppReadinessSelector(catalog.mobile.filter.reset)}$`,
    close: `^${cppReadinessSelector(catalog.mobile.filter.close)}$`,
    count: `^${cppReadinessSelector(countLabel)}$`,
  };
}

export function cppMirrorSelectors(locale: Locale) {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'session.json'), 'utf8'),
  ) as {
    playView: { actionBar: { mirrorAria: string; unmirrorAria: string } };
  };
  return {
    mirror: `^${cppReadinessSelector(catalog.playView.actionBar.mirrorAria)}$`,
    unmirror: `^${cppReadinessSelector(catalog.playView.actionBar.unmirrorAria)}$`,
  };
}

/** The real list's error CTA retries its current query without changing inputs. */
export function cppClimbListErrorSelectors(locale: Locale) {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'common.json'), 'utf8'),
  ) as { mobile: { offlineState: { errorTitle: string; retry: string } } };
  const { errorTitle, retry } = catalog.mobile.offlineState;
  // UIKit flattens climbs-screen into a sibling marker. The generic FlashList
  // remains the real ancestor while its stricter owned-results ID is absent.
  const childOf = { id: '^climb-list$' };
  return {
    error: { text: `^${cppReadinessSelector(errorTitle)}$`, childOf },
    retry: { text: `^${cppReadinessSelector(retry)}$`, childOf, enabled: true },
  };
}

/** Strict target fixture text supplies content gates; no default campaign scenes are reused. */
export function renderCppMaestroFlow(
  target: CppTarget,
  device: IosScreenshotDevice,
  coverage?: CppCaptureCoverage,
  locale: Locale = 'en-US',
  recordFixtures = false,
  logbookAttempts?: CppLogbookAttemptsProof,
): string {
  if (!coverage || coverage.target !== target) {
    throw new Error(`Missing CPP content gates for ${target}`);
  }
  if (
    target === 'moonboard' &&
    !recordFixtures &&
    (!logbookAttempts ||
      logbookAttempts.target !== target ||
      logbookAttempts.ascentId !== coverage.scenes.logbook.ascentId ||
      !/^[a-f0-9]{64}$/.test(logbookAttempts.variablesHash) ||
      !/^[a-f0-9]{64}$/.test(logbookAttempts.responseSha256))
  ) {
    throw new Error('MoonBoard replay requires the prepared genuine Attempts page');
  }
  const page = readCppPage(target);
  const ipad = isIpadScreenshotDevice(device);
  const navigation = cppRuntimeNavigationCommands(page, coverage, []);
  const scenes = [
    ...page.heroBoards.map((board, index) => ({
      command: `hero-${index + 1}`,
      filename: `hero-${index + 1}`,
      ready:
        coverage.heroClimbs?.[board.id]?.readyText ??
        coverage.boardReadyTextByLocale?.[board.id]?.[locale] ??
        coverage.boardReadyText[board.id],
      wallEditor: coverage.boardHeroModes?.[board.id] === 'wall-editor',
      variant: board,
    })),
    ...page.otherBoards.map((board, index) => ({
      command: `other-${index + 1}`,
      filename: `other-${index + 1}`,
      ready:
        coverage.heroClimbs?.[board.id]?.readyText ??
        coverage.boardReadyTextByLocale?.[board.id]?.[locale] ??
        coverage.boardReadyText[board.id],
      wallEditor: coverage.boardHeroModes?.[board.id] === 'wall-editor',
      variant: board,
    })),
    // Restore a real primary solo climb after the other-board trio. It differs
    // from the lit wall climb, so the wall-status capsule names a different climb
    // from the pick (it shows either way since the 2026-11-02 owner decision).
    ...(coverage.accessoryClimb
      ? [
          {
            command: 'accessory-prepare',
            filename: '',
            ready: coverage.accessoryClimb.readyText,
            wallEditor: false,
            variant: page.primaryBoard,
          },
        ]
      : []),
    ...['search', 'workout', 'status', 'queue', 'logbook', 'led', 'island']
      .filter((scene) => scene !== 'island' || ipad || !page.recipes.phone.some((recipe) => recipe.liveActivity))
      .map((scene) => {
        const resolveCommand = () => {
          if (target !== 'spray' && ipad && scene === 'island') {
            return 'kiosk' as const;
          }
          if (target !== 'spray' && ipad && scene === 'status') {
            return 'status-ipad' as const;
          }
          return scene;
        };
        const resolveFilename = () => {
          if (target === 'spray') {
            return '08-holds' as const;
          }
          if (ipad) {
            return '08-kiosk' as const;
          }
          return '08-island' as const;
        };
        return {
          command: resolveCommand(),
          filename: [
            '02-search',
            '03-logbook',
            target === 'spray' ? '04-setting' : '04-led',
            '05-queue',
            '06-workout',
            target === 'spray' ? '07-playlist' : '07-status',
            resolveFilename(),
          ][['search', 'logbook', 'led', 'queue', 'workout', 'status', 'island'].indexOf(scene)],
          ready: coverage.scenes[scene].readyTextByLocale?.[locale] ?? coverage.scenes[scene].readyText,
          wallEditor: false,
          variant: undefined,
        };
      }),
  ];
  const commands: string[] = [];
  const gradeFilter = coverage.scenes.search.gradeFilter;
  const gradeSelectors = gradeFilter ? cppGradeFilterSelectors(gradeFilter, locale) : null;
  const gradeControl = (text: string, selected?: boolean) => ({
    text,
    ...(selected === undefined ? {} : { selected }),
  });
  // UIKit's accessibility tree exposes the filter toolbar, column and chips
  // as peers. Match the real control's exact ID/label/state, not JSX ancestry.
  const filterReset = { id: '^sheet-top-bar-trailing$', text: gradeSelectors?.reset };
  const resetFilters = `- tapOn: ${JSON.stringify({ ...filterReset, enabled: true })}\n- extendedWaitUntil:\n    visible: ${JSON.stringify({ ...filterReset, enabled: false })}\n    timeout: 90000\n- waitForAnimationToEnd:\n    timeout: 30000`;
  const dismiss = `- repeat:\n    times: 2\n    commands:\n      - runFlow:\n          when:\n            visible: \${SCREENSHOT_CLOSE_LABEL}\n          commands:\n            - tapOn: \${SCREENSHOT_CLOSE_LABEL}\n            - waitForAnimationToEnd`;
  // Close only the real open-state control; a second tap would reopen it.
  const openSidebar = 'id: "^ToggleSidebar$"\ntext: "^${SCREENSHOT_SIDEBAR_HIDE_LABEL}$"';
  const collapseSidebarCommands = [
    `- repeat:\n    times: 3\n    while:\n      visible:\n${openSidebar
      .split('\n')
      .map((line) => `        ${line}`)
      .join('\n')}\n    commands:\n      - tapOn:\n${openSidebar
      .split('\n')
      .map((line) => `          ${line}`)
      .join('\n')}\n      - waitForAnimationToEnd:\n          timeout: 30000`,
    `- extendedWaitUntil:\n    notVisible:\n${openSidebar
      .split('\n')
      .map((line) => `      ${line}`)
      .join('\n')}\n    timeout: 15000`,
    '- waitForAnimationToEnd:\n    timeout: 30000',
  ];
  const editorCatalog =
    target === 'spray' && ipad
      ? (JSON.parse(readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'climbs.json'), 'utf8')) as {
          mobile: { create: { fab: { ariaLabel: string }; actions: { close: string } } };
        })
      : undefined;
  for (const scene of scenes) {
    const tabletWallEditor = target === 'spray' && ipad && scene.wallEditor;
    const navigationScene = tabletWallEditor ? `${scene.command}-editor-list` : scene.command;
    const resolveSelectedHero = () => {
      if (scene.command === 'accessory-prepare') {
        return coverage.accessoryClimb;
      }
      if (scene.variant) {
        return coverage.heroClimbs?.[scene.variant.id];
      }
      return undefined;
    };
    const selectedHero = resolveSelectedHero();
    const resolveSceneCommands = () => {
      if (scene.command === 'queue') {
        return ['queue-join', scene.command];
      }
      if (scene.command === 'search') {
        return [scene.command, ...(gradeSelectors ? ['search-grade'] : []), 'search-results'];
      }
      return [navigationScene];
    };
    const sceneCommands = resolveSceneCommands();
    for (const command of sceneCommands) {
      if (!navigation[command]) {
        throw new Error(`CPP ${target} has no native navigation command for ${command}`);
      }
    }
    if (!scene.ready?.trim()) {
      throw new Error(`Missing CPP ready text for ${scene.command}`);
    }
    commands.push(dismiss);
    if (scene.command === 'logbook') {
      if (!ipad) {
        commands.push('- extendedWaitUntil:\n    notVisible:\n      id: play-drawer-board-overlay\n    timeout: 60000');
      }
    }
    if (scene.command === 'queue') {
      commands.push(
        "- evalScript: ${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=queue-join').body).sequence}",
        "- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: ${output.cppAcknowledged = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/status?waitFor=' + output.cppSequence).body).acknowledged}\n      - assertTrue: ${output.cppAcknowledged == output.cppSequence}",
        '- extendedWaitUntil:\n    visible: ${SCREENSHOT_JOIN_LABEL}\n    timeout: 90000',
        '- tapOn: ${SCREENSHOT_JOIN_LABEL}',
        '- waitForAnimationToEnd',
      );
      if (ipad) {
        commands.push(
          // Join replaces its route with Session. Wait for that native selection
          // before using the Climbs tab, which UIKit also exposes when collapsed.
          '- extendedWaitUntil:\n    visible:\n      text: ${SCREENSHOT_SIDEBAR_RECORD_LABEL}\n      selected: true\n    timeout: 90000',
          '- extendedWaitUntil:\n    visible:\n      text: ${SCREENSHOT_SIDEBAR_CLIMBS_LABEL}\n      selected: false\n    timeout: 90000',
          // Retained French tablet traces hit this unique enabled tab correctly,
          // but the first tap sometimes leaves Session selected. Recheck native
          // selection before each bounded retry; a completed tap is not readiness.
          target === 'spray'
            ? '- tapOn:\n    text: ${SCREENSHOT_SIDEBAR_CLIMBS_LABEL}\n    selected: false'
            : '- repeat:\n    times: 3\n    while:\n      visible:\n        text: ${SCREENSHOT_SIDEBAR_CLIMBS_LABEL}\n        selected: false\n        enabled: true\n    commands:\n      - tapOn:\n          text: ${SCREENSHOT_SIDEBAR_CLIMBS_LABEL}\n          selected: false\n          enabled: true\n      - waitForAnimationToEnd:\n          timeout: 10000',
          '- extendedWaitUntil:\n    visible:\n      text: ${SCREENSHOT_SIDEBAR_CLIMBS_LABEL}\n      selected: true\n    timeout: 90000',
        );
      }
    }
    commands.push(
      `- evalScript: \${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=${navigationScene}').body).sequence}`,
      "- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: ${output.cppAcknowledged = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/status?waitFor=' + output.cppSequence).body).acknowledged}\n      - assertTrue: ${output.cppAcknowledged == output.cppSequence}",
    );
    if (tabletWallEditor) {
      const create = { text: `^${cppReadinessSelector(editorCatalog!.mobile.create.fab.ariaLabel)}$`, enabled: true };
      commands.push(
        '- extendedWaitUntil:\n    visible:\n      id: "^climbs-screen$"\n    timeout: 90000',
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(cppBoardHeaderReadinessSelector(scene.variant!, coverage))}\n    timeout: 90000`,
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(create)}\n    timeout: 90000`,
        `- tapOn: ${JSON.stringify(create)}`,
      );
    }
    if (selectedHero && !scene.wallEditor) {
      if (!isCppClimbId(selectedHero.climbId) || selectedHero.boardId !== coverage.boardIds?.[scene.variant!.id]) {
        throw new Error(`CPP ${scene.command} requires a genuine selected climb on its actual board`);
      }
      if (
        recordFixtures &&
        ipad &&
        scene.variant?.boardType !== 'spray' &&
        (scene.command.startsWith('hero-') || scene.command.startsWith('other-'))
      ) {
        const listError = cppClimbListErrorSelectors(locale);
        const paintedHero = {
          id: `^${cppReadinessSelector(`cpp-climb-painted-${selectedHero.boardId}-${selectedHero.climbId}`)}$`,
        };
        // A live list can settle into its genuine error state before data lands.
        // Tap only that list's real retry CTA on the acknowledged, owned board.
        // Wait after a real retry tap only. Normal loads keep the original
        // 90-second paint gate instead of gaining a shorter recording deadline.
        commands.push(
          `- retry:\n    maxRetries: 2\n    commands:\n      - runFlow:\n          when:\n            visible: ${JSON.stringify(listError.error)}\n          commands:\n            - assertVisible:\n                id: "^climbs-screen$"\n            - assertVisible: ${JSON.stringify(cppBoardHeaderReadinessSelector(scene.variant!, coverage))}\n            - tapOn: ${JSON.stringify(listError.retry)}\n            - extendedWaitUntil:\n                visible: ${JSON.stringify(paintedHero)}\n                timeout: 30000`,
        );
      }
    }
    if (scene.command === 'logbook') {
      const rowSelector = cppLogbookReadinessSelector(scene.ready, locale, coverage.scenes.logbook.ascentId);
      commands.push(
        '- extendedWaitUntil:\n    visible:\n      id: logbook-screen\n    timeout: 90000',
        ...(target === 'moonboard' && !recordFixtures ? cppLogbookAttemptsCommands(locale) : []),
        // Maestro 2.6.1 has no scrollUntilVisible parent/max-swipes options.
        // A bounded loop swipes only from the real FlashList and stops once
        // this verified ascent's composite accessibility row is visible.
        `- repeat:\n    times: 5\n    while:\n      notVisible:\n        id: ${JSON.stringify(rowSelector.id)}\n        text: ${JSON.stringify(rowSelector.text)}\n    commands:\n      - swipe:\n          from:\n            id: logbook-screen\n          direction: UP\n          duration: 700\n      - waitForAnimationToEnd:\n          timeout: 30000`,
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(rowSelector.id)}\n      text: ${JSON.stringify(rowSelector.text)}\n    timeout: 90000`,
      );
    } else if (scene.command === 'status' && target === 'spray') {
      // Projects renders ClimbListRow as one accessible name/author/grade row.
      // Match that real row; Maestro cannot find a standalone title inside it.
      const rowSelector = { id: '^climb-row$', text: cppClimbRowReadinessSelector(scene.ready, locale) };
      commands.push(`- extendedWaitUntil:\n    visible: ${JSON.stringify(rowSelector)}\n    timeout: 90000`);
    } else if (scene.command === 'status' && target !== 'spray') {
      commands.push(
        '- extendedWaitUntil:\n    visible:\n      id: climbs-screen\n    timeout: 90000',
        '- extendedWaitUntil:\n    notVisible:\n      id: play-drawer-board-overlay\n    timeout: 60000',
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(cppWallStatusReadinessSelector(scene.ready, locale))}\n    timeout: 90000`,
      );
    } else if (scene.command === 'status-ipad') {
      const status = coverage.scenes.status;
      if (!isCppClimbId(status.climbId)) {
        throw new Error('CPP tablet wall status requires its genuine climb ID');
      }
      commands.push(
        '- extendedWaitUntil:\n    visible:\n      id: climbs-screen\n    timeout: 90000',
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-list-${status.boardId}`))}\n    timeout: 90000`,
        '- extendedWaitUntil:\n    visible:\n      id: play-drawer-board-overlay\n    timeout: 60000',
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(cppBoardHeaderReadinessSelector(page.primaryBoard, coverage))}\n    timeout: 90000`,
        '- extendedWaitUntil:\n    visible:\n      id: board-sheet-stats\n    timeout: 60000',
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-wall-hero-${status.boardId}-${status.climbId}`))}\n    timeout: 90000`,
      );
      if (coverage.heroClimbs) {
        commands.push(
          `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-painted-${status.boardId}-${status.climbId}`))}\n    timeout: 90000`,
        );
      }
    } else if (scene.command !== 'queue') {
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(cppReadinessSelector(scene.ready))}\n    timeout: 90000`,
      );
    }
    commands.push('- waitForAnimationToEnd:\n    timeout: 30000');
    if (selectedHero && !scene.wallEditor) {
      commands.push(
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-painted-${selectedHero.boardId}-${selectedHero.climbId}`))}\n    timeout: 90000`,
      );
      if (selectedHero.gradeLabel) {
        commands.push(
          `- extendedWaitUntil:\n    visible: ${JSON.stringify(`^${cppReadinessSelector(selectedHero.gradeLabel)}$`)}\n    timeout: 90000`,
        );
      }
    }
    if (
      !ipad &&
      coverage.accessoryClimb &&
      (!scene.filename || scene.command === 'workout' || scene.command === 'status')
    ) {
      const primary = coverage.accessoryClimb;
      if (!scene.filename) {
        commands.push(
          dismiss,
          '- extendedWaitUntil:\n    notVisible:\n      id: play-drawer-board-overlay\n    timeout: 60000',
          '- waitForAnimationToEnd:\n    timeout: 30000',
        );
      }
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify({ id: `^cpp-accessory-climb-${cppReadinessSelector(primary.climbId)}$`, text: `^${cppReadinessSelector(primary.readyText)}$` })}\n    timeout: 90000`,
      );
    }
    if (ipad && scene.variant && !scene.wallEditor) {
      const uuid = coverage.boardIds?.[scene.variant.id];
      if (!uuid?.trim()) {
        throw new Error(`CPP ${scene.variant.id} lacks its genuine board UUID`);
      }
      const scrollSelectedHero =
        target !== 'spray' &&
        selectedHero !== undefined &&
        (scene.command.startsWith('hero-') || scene.command.startsWith('other-'));
      const listId = cppReadinessSelector(`cpp-climb-list-${uuid}`);
      const listSelector = { id: scrollSelectedHero ? `^${listId}$` : listId };
      const rowSelector = {
        id: scrollSelectedHero ? '^climb-row$' : 'climb-row',
        text: cppClimbRowReadinessSelector(scene.ready, locale),
      };
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(listSelector)}\n    timeout: 90000`,
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(cppBoardHeaderReadinessSelector(scene.variant, coverage))}\n    timeout: 90000`,
      );
      if (scrollSelectedHero)
      // A genuine selected hero can be eighth in the first ten query rows,
      // below the tablet viewport even after its detail has painted. Search
      // only this owned board's FlashList and retain the final exact row gate.
      {
        commands.push(
          `- repeat:\n    times: 3\n    while:\n      notVisible: ${JSON.stringify(rowSelector)}\n    commands:\n      - swipe:\n          from: ${JSON.stringify(listSelector)}\n          direction: UP\n          duration: 700\n      - waitForAnimationToEnd:\n          timeout: 30000`,
        );
      }
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(rowSelector)}\n    timeout: 90000`,
        '- extendedWaitUntil:\n    visible:\n      id: play-drawer-board-overlay\n    timeout: 60000',
        '- waitForAnimationToEnd:\n    timeout: 30000',
      );
    }
    if (
      !ipad &&
      !scene.wallEditor &&
      (scene.command.startsWith('hero-') ||
        scene.command.startsWith('other-') ||
        scene.command === 'queue' ||
        (scene.command === 'island' && target !== 'spray'))
    ) {
      commands.push('- extendedWaitUntil:\n    visible:\n      id: play-drawer-board-overlay\n    timeout: 60000');
    }
    if (scene.command === 'island' && target === 'spray') {
      commands.push('- extendedWaitUntil:\n    visible:\n      id: spray-hold-editor-board\n    timeout: 60000');
    }
    if (scene.wallEditor) {
      commands.push('- extendedWaitUntil:\n    visible:\n      id: create-climb-editor\n    timeout: 60000');
    }
    if (tabletWallEditor) {
      commands.push(
        '- extendedWaitUntil:\n    notVisible:\n      id: "^play-drawer-board-overlay$"\n    timeout: 60000',
        '- extendedWaitUntil:\n    notVisible:\n      id: "^board-sheet-stats$"\n    timeout: 60000',
      );
    }
    if (scene.command === 'search') {
      commands.push('- extendedWaitUntil:\n    visible:\n      id: climb-filter-column\n    timeout: 60000');
    }
    if (scene.command === 'search' && gradeSelectors) {
      // Maestro's visible selector finds hierarchy entries even offscreen, and
      // tapOn uses their coordinates. Use the fixed real header Reset, then
      // the capture route's validated native live-filter action for the range.
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify({ id: '^sheet-top-bar-leading$', text: gradeSelectors.close, enabled: true })}\n    timeout: 90000`,
        `- runFlow:\n    when:\n      visible: ${JSON.stringify({ ...filterReset, enabled: true })}\n    commands:\n${resetFilters
          .split('\n')
          .map((line) => `      ${line}`)
          .join('\n')}`,
        `- extendedWaitUntil:\n    visible: ${JSON.stringify({ ...filterReset, enabled: false })}\n    timeout: 90000`,
        "- evalScript: ${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=search-grade').body).sequence}",
        "- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: ${output.cppAcknowledged = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/status?waitFor=' + output.cppSequence).body).acknowledged}\n      - assertTrue: ${output.cppAcknowledged == output.cppSequence}",
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(gradeControl(gradeSelectors.minSelected, true))}\n    timeout: 90000`,
      );
      if (gradeFilter?.maxLabel && gradeFilter.maxLabel !== gradeFilter.minLabel) {
        commands.push(
          `- extendedWaitUntil:\n    visible: ${JSON.stringify(gradeControl(gradeSelectors.maxSelected!, true))}\n    timeout: 90000`,
        );
      }
      if (recordFixtures) {
        const proofCondition = `\${output.cppGradeCount.sequence == output.cppSequence && output.cppGradeCount.locale == '${locale}' && output.cppGradeCount.proof.totalCount > 0}`;
        const recordedCountProof = `- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: \${output.cppGradeCount = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/grade-count?sequence=' + output.cppSequence + '&locale=${locale}').body)}\n      - assertTrue: ${proofCondition}`;
        const commandAck =
          "- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: ${output.cppAcknowledged = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/status?waitFor=' + output.cppSequence).body).acknowledged}\n      - assertTrue: ${output.cppAcknowledged == output.cppSequence}";
        const remountFilters = [
          `- tapOn: ${JSON.stringify({ id: '^sheet-top-bar-leading$', text: gradeSelectors.close, enabled: true })}`,
          '- extendedWaitUntil:\n    notVisible:\n      id: climb-filter-column\n    timeout: 60000',
          "- evalScript: ${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=search-results').body).sequence}",
          commandAck,
          "- evalScript: ${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=search-grade').body).sequence}",
          commandAck,
          '- extendedWaitUntil:\n    visible:\n      id: climb-filter-column\n    timeout: 90000',
          `- extendedWaitUntil:\n    visible: ${JSON.stringify(gradeControl(gradeSelectors.minSelected, true))}\n    timeout: 90000`,
          ...(gradeFilter?.maxLabel && gradeFilter.maxLabel !== gradeFilter.minLabel
            ? [
                `- extendedWaitUntil:\n    visible: ${JSON.stringify(gradeControl(gradeSelectors.maxSelected!, true))}\n    timeout: 90000`,
              ]
            : []),
          recordedCountProof,
        ].join('\n');
        // Recording can finish a genuine upstream count after the phone's
        // request expires. Remount only a missing native count; a 30s wait
        // lets an initially pending query expire before the next mount refetches.
        // Recheck proof even when a later attempt skips the remount branch.
        commands.push(
          recordedCountProof,
          `- retry:\n    maxRetries: 2\n    commands:\n      - runFlow:\n          when:\n            notVisible: \${output.cppGradeCount.selector}\n          commands:\n${remountFilters
            .split('\n')
            .map((line) => `            ${line}`)
            .join(
              '\n',
            )}\n      - assertTrue: ${proofCondition}\n      - extendedWaitUntil:\n          visible: \${output.cppGradeCount.selector}\n          timeout: 30000`,
        );
      }
      commands.push(
        recordFixtures
          ? '- extendedWaitUntil:\n    visible: ${output.cppGradeCount.selector}\n    timeout: 90000'
          : `- extendedWaitUntil:\n    visible: ${JSON.stringify(gradeSelectors.count)}\n    timeout: 90000`,
        '- waitForAnimationToEnd:\n    timeout: 30000',
      );
    }
    const mirrorHero =
      target === 'tension' && !!scene.filename && scene.variant?.id === page.primaryBoard.id && !!selectedHero;
    const mirrorSelectors = mirrorHero ? cppMirrorSelectors(locale) : null;
    if (mirrorSelectors && selectedHero) {
      commands.push(
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-local-mirror-${selectedHero.boardId}-${selectedHero.climbId}`))}\n    timeout: 60000`,
        `- extendedWaitUntil:\n    visible:\n      text: ${JSON.stringify(mirrorSelectors.mirror)}\n      selected: false\n    timeout: 60000`,
        `- tapOn: ${JSON.stringify(mirrorSelectors.mirror)}`,
        `- extendedWaitUntil:\n    visible:\n      text: ${JSON.stringify(mirrorSelectors.unmirror)}\n      selected: true\n    timeout: 60000`,
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-painted-${selectedHero.boardId}-${selectedHero.climbId}-mirrored`))}\n    timeout: 60000`,
        '- waitForAnimationToEnd:\n    timeout: 30000',
      );
    }
    if (scene.command === 'queue') {
      const selectors = cppQueueReadinessSelectors(scene.ready, locale);
      // The modal removes sidebar controls from accessibility while leaving the
      // floating sidebar drawn underneath. Verify it is closed before opening.
      if (ipad) {
        commands.push(
          ...collapseSidebarCommands,
          '- extendedWaitUntil:\n    visible:\n      id: "^ToggleSideBar$"\n      text: "^${SCREENSHOT_SIDEBAR_TOGGLE_LABEL}$"\n    timeout: 15000',
        );
      }
      commands.push(
        '- tapOn: ${SCREENSHOT_QUEUE_LABEL}',
        '- swipe:\n    start: "50%,54%"\n    end: "50%,15%"\n    duration: 700',
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(selectors.header)}\n    timeout: 60000`,
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(selectors.row)}\n    timeout: 90000`,
        '- waitForAnimationToEnd:\n    timeout: 30000',
      );
    }
    if (scene.command === 'island' && target !== 'spray') {
      commands.push(
        '- tapOn:\n    point: "87%,84%"',
        '- waitForAnimationToEnd',
        '- pressKey: home',
        '- longPressOn:\n    point: "50%,3%"',
        '- extendedWaitUntil:\n    visible: "Next climb"\n    timeout: 15000',
      );
    }
    if (scene.filename && scene.variant && scene.variant.boardType !== 'spray' && !scene.wallEditor) {
      const drivingId = selectedHero
        ? `^${cppReadinessSelector(`store-driving-${selectedHero.boardId}-${selectedHero.climbId}${mirrorHero ? '-mirrored' : ''}`)}$`
        : '^store-driving-.+$';
      commands.push(`- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(drivingId)}\n    timeout: 60000`);
    }
    if (ipad) {
      commands.push(...collapseSidebarCommands);
    }
    if (scene.filename) {
      commands.push(`- takeScreenshot: ${scene.filename}`);
    }
    if (tabletWallEditor) {
      const close = { text: `^${cppReadinessSelector(editorCatalog!.mobile.create.actions.close)}$`, enabled: true };
      commands.push(
        `- extendedWaitUntil:\n    visible: ${JSON.stringify(close)}\n    timeout: 60000`,
        `- tapOn: ${JSON.stringify(close)}`,
        '- extendedWaitUntil:\n    notVisible:\n      id: "^create-climb-editor$"\n    timeout: 60000',
      );
    }
    if (mirrorSelectors && selectedHero) {
      commands.push(
        `- tapOn: ${JSON.stringify(mirrorSelectors.unmirror)}`,
        `- extendedWaitUntil:\n    visible:\n      text: ${JSON.stringify(mirrorSelectors.mirror)}\n      selected: false\n    timeout: 60000`,
        `- extendedWaitUntil:\n    visible:\n      id: ${JSON.stringify(cppReadinessSelector(`cpp-climb-painted-${selectedHero.boardId}-${selectedHero.climbId}`))}\n    timeout: 60000`,
        '- waitForAnimationToEnd:\n    timeout: 30000',
      );
    }
    if (scene.command === 'search') {
      if (gradeSelectors) {
        commands.push(
          `- extendedWaitUntil:\n    visible: ${JSON.stringify({ ...filterReset, enabled: true })}\n    timeout: 90000`,
          // Reset is disabled iff all live filters, including BOTH grade
          // bounds and the name, are cleared. Any may be offscreen in the rail.
          resetFilters,
        );
      }
      // The current native filter sheet has leading Close and trailing Reset.
      // Close through its real control before clearing the route opener, then
      // require dismissal so the next scene cannot remain behind the sheet.
      const closeFilters =
        "- tapOn:\n    id: sheet-top-bar-leading\n- evalScript: ${output.cppSequence = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/set?scene=search-results').body).sequence}\n- retry:\n    maxRetries: 3\n    commands:\n      - evalScript: ${output.cppAcknowledged = JSON.parse(http.get(SCREENSHOT_CPP_URL + '/status?waitFor=' + output.cppSequence).body).acknowledged}\n      - assertTrue: ${output.cppAcknowledged == output.cppSequence}\n- extendedWaitUntil:\n    notVisible:\n      id: climb-filter-column\n    timeout: 60000\n- waitForAnimationToEnd:\n    timeout: 30000";
      // A static iPad filter column has no native sheet action to dismiss.
      commands.push(
        ipad
          ? `- runFlow:\n    when:\n      visible:\n        id: sheet-top-bar-leading\n    commands:\n${closeFilters
              .split('\n')
              .map((line) => `      ${line}`)
              .join('\n')}`
          : closeFilters,
      );
    }
  }
  return readFileSync(join(MAESTRO_DIR, 'app-store-cpp.yaml'), 'utf8').replace(/^CPP_COMMANDS$/m, () =>
    commands.join('\n'),
  );
}

export function rotationDegreesForIosOrientation(orientation: IosDeviceOrientation): number | null {
  return orientation === 'LANDSCAPE_LEFT' ? -90 : null;
}

export function renderedFlowFileForIosDevice(
  options: ScreenshotOptions,
  screenshotDevice: IosScreenshotDevice,
  captureDir: string,
  locale: Locale = 'en-US',
): string {
  const flowFile = iosSourceFlowFile(options, screenshotDevice);
  if (!existsSync(flowFile)) {
    return flowFile;
  }
  const renderedFlowFile = join(captureDir, `${options.flow}-${deviceSlug(screenshotDevice.name)}.yaml`);
  let source = readFileSync(flowFile, 'utf8');
  if (
    options.flow === 'app-store-campaign' &&
    !isIpadScreenshotDevice(screenshotDevice) &&
    !usesDuoStoreFlow(options, screenshotDevice)
  ) {
    // Inline the existing ten-shot flow: Maestro resolves relative subflows from
    // this temporary directory, where the committed app-store.yaml does not live.
    const legacyCommands = readFileSync(join(MAESTRO_DIR, 'app-store.yaml'), 'utf8').split('\n---\n')[1];
    // A replacement string expands $' in single-quoted regex anchors into the
    // campaign suffix. The callback inserts the legacy YAML bytes literally.
    source = source.replace('- runFlow: app-store.yaml', () => legacyCommands);
    if (!options.cpp) {
      if (!options.iosCampaignPhoneBoards) {
        throw new Error('Default phone campaign requires verified board navigation');
      }
      source = compileIosCampaignPhoneNavigation(source, options.iosCampaignPhoneBoards).source;
    }
  }
  if (options.cpp && options.cpp !== 'all') {
    source = renderCppMaestroFlow(
      options.cpp,
      screenshotDevice,
      options.cppCoverage,
      locale,
      options.fixtures === 'record',
      options.cppLogbookAttempts,
    );
  }
  writeFileSync(renderedFlowFile, renderMaestroFlowForIosDevice(source, screenshotDevice));
  return renderedFlowFile;
}

function readPngDimensions(filePath: string): { width: number; height: number } | null {
  const { status, stdout } = runCapture('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath]);
  if (status !== 0) {
    return null;
  }
  const widthMatch = stdout.match(/pixelWidth:\s*(\d+)/);
  const heightMatch = stdout.match(/pixelHeight:\s*(\d+)/);
  const width = widthMatch ? Number.parseInt(widthMatch[1], 10) : Number.NaN;
  const height = heightMatch ? Number.parseInt(heightMatch[1], 10) : Number.NaN;
  return Number.isFinite(width) && Number.isFinite(height) ? { width, height } : null;
}

function normalizeCapturedIosScreenshots(captureDir: string, screenshotDevice: IosScreenshotDevice): number {
  const rotationDegrees = rotationDegreesForIosOrientation(screenshotDevice.orientation);
  if (rotationDegrees === null) {
    return 0;
  }

  const pngs = readdirSync(captureDir).filter((file) => file.toLowerCase().endsWith('.png'));
  for (const png of pngs) {
    const screenshotPath = join(captureDir, png);
    const dimensions = readPngDimensions(screenshotPath);
    if (dimensions && dimensions.width > dimensions.height) {
      continue;
    }
    const { status } = runCapture('sips', ['-r', String(rotationDegrees), screenshotPath]);
    if (status !== 0) {
      console.error(`${LOG} FAILED: could not rotate landscape iOS screenshot ${png}.`);
      return status;
    }
  }
  return 0;
}

/** Load the hinge library into the Duo's SpringBoard and start closed. Returns its log path. */
function prepareDuoHinge(udid: string): string {
  const logPath = duoHingeLogPath(udid);
  console.log(`${LOG} Loading the Duo hinge helper into SpringBoard...`);
  installDuoHinge(udid, buildDuoHingeLibrary(join(tmpdir(), 'boardsesh-duo-hinge')), logPath);
  setDuoPose(udid, 'closed', logPath);
  return logPath;
}

function captureIosDevice(
  options: ScreenshotOptions,
  screenshotDevice: IosScreenshotDevice,
  appPath: string,
  localeTarget: AppStoreLocaleTarget,
  backendSession: ScreenshotBackendSession | null,
): number {
  const device = findOrCreateIosDevice(screenshotDevice);
  bootDevice(device);
  // Before the status bar overrides: loading the hinge library restarts SpringBoard.
  const duoHingeLog = usesDuoStoreFlow(options, screenshotDevice) ? prepareDuoHinge(device.udid) : null;
  applyCleanStatusBar(device.udid);

  console.log(`${LOG} Installing ${appPath} on ${device.name} for ${localeTarget.appLocale}...`);
  // Install in place to preserve app data and the simulator keychain.
  const install = runCapture('xcrun', ['simctl', 'install', device.udid, appPath]);
  if (install.status !== 0) {
    console.error(`${LOG} FAILED: simctl install exited ${install.status}.`);
    return install.status;
  }

  const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-shots-'));
  // Every exit below this point but the last is a failure, and the finally block
  // cannot see a return value — so the last statement of the try flips this.
  let captureSucceeded = false;
  // CPP failures also need live process evidence; post-job collection runs after shutdown.
  const deviceLogStream =
    options.flow === 'smoke' || options.cpp
      ? startIosDeviceLogStream(
          device.udid,
          options.flow === 'smoke' ? `(${IOS_CRASH_LOG_PREDICATE}) OR (${IOS_CAPTURE_LOG_PREDICATE})` : undefined,
        )
      : null;
  const diagnosticReportDirectories = options.cpp ? iosDiagnosticReportDirectories(device.udid) : [];
  const diagnosticReportBaseline = snapshotIosDiagnosticReports(diagnosticReportDirectories);
  const smokeCrashes = (): NativeCrash[] => findIosNativeCrashes(readTextIfPresent(IOS_DEVICE_LOG_PATH));
  // A dead process will not reach home, so stop waiting for it (smoke only).
  const giveUpOnCrash =
    options.flow === 'smoke' && deviceLogStream
      ? () => smokeCrashes().length > 0 || !deviceLogStreamAlive(deviceLogStream.pid)
      : undefined;
  try {
    // Metro is already up and pre-warmed by runIos (once per locale, before this
    // per-device loop), so this goes straight to launching the app.
    //
    // Every device in a locale shares one Metro log, and startMetro only truncates
    // it when Metro starts — so a `$screen /home` line from the previous device is
    // still in the log. Snapshot the current marker count and wait for it to
    // INCREASE (not merely be present), or device 2+ would skip the readiness wait
    // on a stale marker and capture a blank/loading frame.
    let homeReadyBaseline = homeReadyMarkerCount();
    if (options.cpp || options.flow === 'app-store-campaign') {
      runCapture('curl', ['--fail', '--silent', `http://localhost:${SCREENSHOT_READY_PORT}/cpp/set?scene=reset`]);
    }
    let readinessBaseline = screenshotReadinessCount();
    let smokePingBaseline = 0;
    // Snapshot before the app can talk to the backend, so the gate below judges
    // only this device's traffic (one backend serves the whole run).
    const backendLogBaseline = screenshotBackendLogLineCount();

    // Pass Expo's native process argument, rather than a custom-scheme openurl:
    // no OS confirmation dialog. SDK 58's default-launcher fallback starts loading
    // then navigates back to its launcher, resetting the React host. Its explicit
    // initial URL branch returns after loading and preserves the app host.
    const checkedProcessCommand = (args: string[]): boolean => {
      const result = recordIosProcessCommand(
        process.env.SCREENSHOT_DEBUG_DIR ?? join(tmpdir(), 'boardsesh-ios-process'),
        args,
        () => runCapture('xcrun', args, simulatorLaunchEnv()),
      );
      if (result.status !== 0) {
        console.error(`${LOG} FAILED: ${args.join(' ')} exited ${result.status}: ${result.stderr || result.stdout}`);
      }
      return result.status === 0;
    };
    const reachedHome = launchIosCaptureReady({
      snapshot: () => {
        // Termination may take long enough for the old process to emit readiness.
        // Snapshot after it exits, before launching; retain full logs as evidence.
        homeReadyBaseline = homeReadyMarkerCount();
        readinessBaseline = screenshotReadinessCount();
        smokePingBaseline = readTextIfPresent(SMOKE_PING_LOG_PATH).length;
        return { homeReadyBaseline, readinessBaseline };
      },
      launch: () => {
        console.log(`${LOG} Launching the app with Metro as its explicit initial URL...`);
        return checkedProcessCommand(iosSimulatorLaunchArgs(device.udid));
      },
      terminate: () => checkedProcessCommand(['simctl', 'terminate', device.udid, APP_ID]),
      waitReady: (baseline) => {
        console.log(`${LOG} Waiting for the app to auto-sign-in and reach home...`);
        return waitForHomeReady(baseline.homeReadyBaseline, baseline.readinessBaseline, 120, giveUpOnCrash);
      },
      beforeRetry: (attempt) => {
        console.log(`${LOG} Not home yet; terminating and re-launching (attempt ${attempt}/3)...`);
      },
      giveUp: giveUpOnCrash,
    });
    if (!reachedHome && options.flow === 'smoke') {
      dumpMetroLogTail();
      return judgeSmokeAttempt({
        options,
        readNativeCrashes: smokeCrashes,
        reachedHome: false,
        maestroStatus: null,
        readCaptureLog: () => '',
        logStreamAlive: () => deviceLogStreamAlive(deviceLogStream?.pid),
        backendSession,
        backendLogBaseline,
        smokePingBaseline,
      });
    }
    if (!reachedHome) {
      console.error(`${LOG} FAILED: app did not reach the home screen (auto sign-in / bundle load).`);
      // Diagnose which reach-home signal (if any) moved: a marker gain means the app
      // reached home but the readiness ping never arrived; a readiness gain we somehow
      // missed; neither means the app never loaded its JS at all.
      console.error(
        `${LOG} reach-home signals: marker ${homeReadyMarkerCount() - homeReadyBaseline} new, ` +
          `readiness ${screenshotReadinessCount() - readinessBaseline} new ` +
          `(server reachable from host: ${readinessServerReachable() ? 'yes' : 'NO'}).`,
      );
      dumpMetroLogTail();
      return 1;
    }

    if (options.cpp && options.cpp !== 'all' && backendSession?.mode === 'record') {
      console.log(`${LOG} Waiting for the six verified CPP roster identities before Maestro...`);
      try {
        options.cppRecordedBoards = waitForCppRecordedRoster(
          options.cpp,
          options.cppCapturePage ?? readCppPage(options.cpp),
          options.cppCoverage,
          backendSession.fixturesDir,
        );
        console.log(`${LOG} CPP roster preflight passed (${options.cppRecordedBoards.length} unique recorded boards).`);
      } catch (error) {
        console.error(
          `${LOG} CPP pre-Maestro roster gate failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        console.error(`${LOG} Recording directory: ${backendSession.fixturesDir}`);
        dumpMetroLogTail();
        throw error;
      }
    }
    const sourceFlowFile = iosSourceFlowFile(options, screenshotDevice);
    if (!existsSync(sourceFlowFile)) {
      console.error(`${LOG} FAILED: flow not found: ${sourceFlowFile}`);
      return 1;
    }
    const flowFile = renderedFlowFileForIosDevice(options, screenshotDevice, captureDir, localeTarget.appLocale);
    // `||` — see buildScreenshotEnv: CI passes these empty on a replay run.
    const email = process.env.SCREENSHOT_USER_EMAIL || DEFAULT_USER_EMAIL;
    const password = process.env.SCREENSHOT_USER_PASSWORD || DEFAULT_USER_PASSWORD;
    console.log(`${LOG} Running Maestro flow ${options.flow} on ${device.udid} (${screenshotDevice.orientation})...`);
    // Credentials are passed via `-e`, which is the ONLY mechanism Maestro 2.6.1
    // offers: `maestro test` has no `--env-file` and does not read `${VAR}` from
    // the shell environment (verified — env-only resolves to empty and login
    // fails). The value is therefore briefly visible in the process arg list
    // (`ps aux`) for the run's duration. This is acceptable here: CI runs on an
    // ephemeral, single-tenant runner, and locally it's the developer's own
    // machine. Revisit with `--env-file` if/when we bump to a Maestro that has it.
    const maestroArgs = (maestroFlowFile: string): string[] => [
      '--device',
      device.udid,
      'test',
      maestroFlowFile,
      // The flows load their JS via this dev-client deep link (port-agnostic).
      '-e',
      `MAESTRO_DEV_CLIENT_URL=${metroDevClientUrl()}`,
      '-e',
      `SCREENSHOT_USER_EMAIL=${email}`,
      '-e',
      `SCREENSHOT_USER_PASSWORD=${password}`,
      ...(options.cpp ? ['-e', `SCREENSHOT_CPP_URL=http://localhost:${SCREENSHOT_READY_PORT}/cpp`] : []),
      ...(['app-store', 'app-store-campaign'].includes(options.flow) || options.cpp
        ? buildIosCampaignMaestroEnv(localeTarget.appLocale, backendSession?.capture, options.iosCampaignPrimaryCapture)
        : []),
      ...(isIpadScreenshotDevice(screenshotDevice) &&
      ['app-store', 'app-store-campaign', 'app-store-cpp'].includes(options.flow)
        ? buildIosSidebarMaestroEnv(localeTarget.appLocale)
        : []),
    ];
    const runIosMaestroFlow = (maestroFlowFile: string) =>
      runIosScreenshotMaestro(maestroArgs(maestroFlowFile), {
        deviceId: device.udid,
        cpp: Boolean(options.cpp),
        captureDir,
      });
    const maestroStatus = runIosMaestroFlow(flowFile);
    if (options.flow === 'smoke') {
      // No screenshots to collect: the run is judged on evidence, pass or fail.
      const smokeStatus = judgeSmokeAttempt({
        options,
        readNativeCrashes: smokeCrashes,
        reachedHome: true,
        maestroStatus,
        readCaptureLog: () => readTextIfPresent(METRO_LOG_PATH),
        logStreamAlive: () => deviceLogStreamAlive(deviceLogStream?.pid),
        backendSession,
        backendLogBaseline,
        smokePingBaseline,
      });
      captureSucceeded = smokeStatus === 0;
      return smokeStatus;
    }
    if (maestroStatus !== 0) {
      console.error(`${LOG} FAILED: Maestro exited with ${maestroStatus}.`);
      return maestroStatus;
    }

    if (duoHingeLog) {
      // Second pass: unfold, then shoot the inner display one shot at a time.
      const shots = buildIosDuoInnerShots(options, screenshotDevice);
      setDuoPose(device.udid, 'open', duoHingeLog);
      for (const [index, shot] of shots.entries()) {
        if (shot.relaunch) {
          // A fresh app must not replay the previous shot's retained command
          // before it reaches home and receives this shot's new sequence.
          if (options.flow === 'app-store-campaign') {
            const reset = runCapture('curl', [
              '--fail',
              '--silent',
              `http://localhost:${SCREENSHOT_READY_PORT}/cpp/set?scene=reset`,
            ]);
            if (reset.status !== 0) {
              throw new Error('Could not reset Duo navigation before relaunch');
            }
          }
          const markerBaseline = homeReadyMarkerCount();
          const readyBaseline = screenshotReadinessCount();
          runCapture('xcrun', ['simctl', 'terminate', device.udid, APP_ID]);
          runCapture('xcrun', iosSimulatorLaunchArgs(device.udid), simulatorLaunchEnv());
          if (!waitForHomeReady(markerBaseline, readyBaseline, 120)) {
            console.error(`${LOG} FAILED: the app did not return home before Duo shot ${shot.name}.`);
            dumpMetroLogTail();
            return 1;
          }
        }
        const shotFlowFile = join(captureDir, `duo-inner-${String(index).padStart(2, '0')}.yaml`);
        writeFileSync(shotFlowFile, shot.flow);
        console.log(`${LOG} Duo inner display: ${shot.name}...`);
        const shotStatus = runIosMaestroFlow(shotFlowFile);
        if (shotStatus !== 0) {
          console.error(`${LOG} FAILED: Maestro exited with ${shotStatus} before Duo shot ${shot.name}.`);
          return shotStatus;
        }
        const shotPath = join(captureDir, `${shot.name}.png`);
        // Judge the PNG that will ship, not a second screenshot taken after it.
        if (captureDuoDisplay(device.udid, 'open', shotPath) !== 0 || !pngIsLit(shotPath)) {
          console.error(`${LOG} FAILED: the Duo's inner display was dark for ${shot.name}.`);
          return 1;
        }
      }
      // The captures are done; folding back is tidying up. The finally block
      // below tries again, so a failure here only warns.
      try {
        setDuoPose(device.udid, 'closed', duoHingeLog);
      } catch (error) {
        console.warn(
          `${LOG} Could not fold the Duo back yet: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const normalizeStatus = normalizeCapturedIosScreenshots(captureDir, screenshotDevice);
    if (normalizeStatus !== 0) {
      return normalizeStatus;
    }

    // The app's own `[screenshot]` markers land in Metro's stdout, which startMetro
    // tees here (truncated per locale, so this is only ever the current run's).
    const metroLog = existsSync(METRO_LOG_PATH) ? readFileSync(METRO_LOG_PATH, 'utf8') : '';
    if (!reportScreenshotRenderProblems(metroLog, options, METRO_LOG_PATH)) {
      return 1;
    }

    if (backendSession) {
      const backendLog = readScreenshotBackendLogSince(backendLogBaseline);
      if (!reportScreenshotBackendProblems(backendLog, backendSession.mode)) {
        return 1;
      }
      // Both modes carry a frozenNow — replay reads it from the manifest, record
      // mints one (or takes --frozen-now) — so the bundle's clock is checked
      // against it either way.
      if (!reportFrozenClockProblems(metroLog, backendSession.frozenNow, METRO_LOG_PATH)) {
        return 1;
      }
    }

    if (options.cpp && options.cpp !== 'all') {
      resolveCppRecipes(
        readCppPage(options.cpp),
        deviceSlug(device.name),
        readdirSync(captureDir).filter((file) => file.endsWith('.png')),
      );
    }
    if (
      options.flow === 'app-store-campaign' &&
      !isIpadScreenshotDevice(screenshotDevice) &&
      !usesDuoStoreFlow(options, screenshotDevice)
    ) {
      assertIosCampaignSources(readdirSync(captureDir).filter((file) => file.endsWith('.png')));
    }

    const duplicateGroups = findDuplicateScreenshotGroups(captureDir);
    if (duplicateGroups.length > 0) {
      for (const group of duplicateGroups) {
        console.error(
          `${LOG} FAILED: byte-identical captures ${group.join(' = ')} — a navigation step did not take effect.`,
        );
      }
      return 1;
    }

    if (options.cpp && options.cpp !== 'all') {
      if (!backendSession) {
        throw new Error('CPP captures require a record/replay fixture session');
      }
      if (options.cppCoverage?.scenes.search?.gradeFilter) {
        const recorded = readScreenshotFixtureManifest(backendSession.fixturesDir);
        if (!recorded) {
          throw new Error('CPP grade count recording manifest is missing');
        }
        assertCppGradeCountProof(recorded, readCppCountFixtures(backendSession.fixturesDir, recorded));
        options.cppCoverage = recorded.capture?.cpp;
      }
      writeFileSync(
        join(captureDir, 'cpp-capture.json'),
        JSON.stringify({
          target: options.cpp,
          fixtureSha256: options.cppFixtureSha256,
          verified: !!options.cppFixtureSha256,
          coverage: options.cppCoverage,
        }),
      );
    }
    const saved = collectScreenshots(
      captureDir,
      'ios',
      device.name,
      localeTarget.appStoreLocales,
      options.flow === 'app-store' || options.flow === 'app-store-campaign' || !!options.cpp,
      options.cpp ? OUTPUT_ROOT : outputRootForFlow(options.flow),
      options.cpp && options.cpp !== 'all' ? options.cpp : undefined,
    );
    if (saved.length === 0) {
      console.error(`${LOG} WARNING: flow completed but no PNGs were captured.`);
      return 1;
    }
    console.log(
      `${LOG} Saved ${saved.length} screenshot(s) to ${relative(ROOT_DIR, options.cpp ? OUTPUT_ROOT : outputRootForFlow(options.flow))}/${STORE_BY_PLATFORM.ios}${options.cpp ? `/cpp/${options.cpp}` : ''}/screenshots/{${localeTarget.appStoreLocales.join(',')}}/${deviceSlug(device.name)}/`,
    );
    for (const file of saved) {
      console.log(`${LOG}   ${file}`);
    }
    captureSucceeded = true;
  } finally {
    if (!captureSucceeded) {
      if (options.cpp) {
        preserveFailedRunArtifacts(captureDir);
      }
      if (options.cpp && process.env.SCREENSHOT_DEBUG_DIR) {
        try {
          preserveIosCaptureDiagnostics({
            udid: device.udid,
            debugDir: process.env.SCREENSHOT_DEBUG_DIR,
            nativeLogPath: IOS_DEVICE_LOG_PATH,
            reportDirectories: diagnosticReportDirectories,
            baseline: diagnosticReportBaseline,
            runCommand: (args) => {
              const result = spawnSync('xcrun', args, {
                encoding: 'utf8',
                timeout: 15000,
                killSignal: 'SIGKILL',
                maxBuffer: 1024 * 1024,
              });
              return { status: result.status ?? 1, stdout: result.stdout ?? '' };
            },
          });
        } catch {
          console.error(`${LOG} CPP native diagnostic collection did not complete.`);
        }
      }
      if (process.env.SCREENSHOT_DEBUG_DIR) {
        runCapture(
          'xcrun',
          ['simctl', 'io', device.udid, 'screenshot', join(captureDir, 'failure-screen.png')],
          undefined,
          options.cpp ? 15000 : undefined,
        );
      }
      preserveFailedRunArtifacts(captureDir);
    }
    deviceLogStream?.kill();
    rmSync(captureDir, { force: true, recursive: true });
    if (duoHingeLog && !options.shutdown) {
      try {
        setDuoPose(device.udid, 'closed', duoHingeLog);
      } catch (error) {
        console.error(`${LOG} Could not fold the Duo back: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    clearStatusBar(device.udid);
    if (options.shutdown) {
      runCapture('xcrun', ['simctl', 'shutdown', device.udid]);
    }
  }

  return 0;
}

/**
 * Stream the device log to `LOGCAT_LOG_PATH` until the returned process is killed.
 *
 * Started before Maestro launches the app, so the app's `[screenshot]` markers
 * cannot rotate out from under the capture gate. Multiple readers on logcat are
 * fine — the CI wrapper keeps its own stream for the debug artifact, and neither
 * consumes the buffer.
 */
function startLogcatStream(deviceId: string): ChildProcess {
  writeFileSync(LOGCAT_LOG_PATH, '');
  const logFile = openSync(LOGCAT_LOG_PATH, 'a');
  let stream: ChildProcess;
  try {
    stream = spawn('adb', ['-s', deviceId, 'logcat'], { stdio: ['ignore', logFile, 'ignore'] });
  } catch (error) {
    // The exit handler below is what normally closes this; if the spawn never
    // happened there is nothing to hang it on.
    closeSync(logFile);
    throw error;
  }
  stream.on('exit', () => closeSync(logFile));
  // Named rather than swallowed: a stream that never started reads to the gate as
  // an app that never logged, and those have different fixes.
  stream.on('error', (error) => console.error(`${LOG} adb logcat stream failed to start: ${error.message}`));
  return stream;
}

/**
 * Whether the streamed device log is worth reading yet.
 *
 * A dead reader beats a present marker. This runs after Maestro has finished and
 * before anything kills the stream, so a stopped reader is always unexpected —
 * and the marker is not the last thing the app logs. A board selector that missed
 * warns whenever the shot that needs it opens, which on a two-wall flow is long
 * after the first render. Accepting a truncated log because the render line
 * happened to land in it is exactly how a fallback wall reaches the store.
 *
 * `reader-died` and `waiting` are separate because they need different fixes: one
 * is a broken reader, the other an app that has not spoken yet.
 */
export function screenshotLogcatState(streamAlive: boolean, logText: string): 'ready' | 'reader-died' | 'waiting' {
  if (!streamAlive) {
    return 'reader-died';
  }
  if (RENDER_MODE_LINE.test(logText)) {
    return 'ready';
  }
  return 'waiting';
}

/**
 * Whether the log stream is still writing, asked of the OS rather than of Node.
 *
 * `ChildProcess.exitCode` is populated when the event loop delivers the child's
 * exit, and this orchestrator is spawnSync from end to end — the loop never turns
 * between starting the stream and reading it, so `exitCode` reads `null` however
 * long ago adb died. `ps` has no such blind spot. An empty result is a process
 * that is gone; `Z` is one that exited and is still waiting to be reaped by an
 * event loop that will not run until the capture is over.
 */
function deviceLogStreamAlive(pid: number | undefined): boolean {
  if (pid === undefined) {
    return false;
  }
  const state = runCapture('ps', ['-o', 'stat=', '-p', String(pid)]).stdout.trim();
  return state.length > 0 && !state.startsWith('Z');
}

/** Bytes written so far, or 0 if the stream has not created the file yet. */
function logcatSize(): number {
  try {
    return statSync(LOGCAT_LOG_PATH).size;
  } catch {
    return 0;
  }
}

/**
 * The streamed device log, once the app's markers have actually landed in it.
 *
 * Waits for the marker rather than sleeping a fixed two seconds: `adb logcat`
 * buffers, and a slow emulator can trail the capture by more than a guess — a
 * gate that reads too early is the bug this whole file just fixed.
 *
 * Returns null when the stream died before recording anything.
 */
function readSettledLogcat(stream: ChildProcess): string | null {
  let lastSize = -1;
  let logcat = '';
  for (let attempt = 0; attempt < 15; attempt += 1) {
    // A real capture writes ~9MB here; re-reading all of it 15 times to answer
    // one boolean is 130MB of pointless I/O, so only re-read once adb has
    // actually appended something.
    const size = logcatSize();
    if (size !== lastSize) {
      lastSize = size;
      logcat = size > 0 ? readFileSync(LOGCAT_LOG_PATH, 'utf8') : '';
    }
    const state = screenshotLogcatState(deviceLogStreamAlive(stream.pid), logcat);
    if (state === 'ready') {
      return logcat;
    }
    if (state === 'reader-died') {
      console.error(
        `${LOG} FAILED: the adb logcat stream is no longer running, so the log is truncated and anything the app logged after it died is missing.`,
      );
      return null;
    }
    runCapture('sleep', ['1']);
  }
  // Out of patience. Hand back whatever landed and let the gate name what is
  // missing from it — "no render mode line" says more than "timed out" — but say
  // out loud that we stopped waiting, so a genuinely slow emulator is
  // distinguishable from an app that never logged.
  console.error(`${LOG} the capture log never showed a render-mode line in 15 polls; checking what did land.`);
  return logcat;
}

/** Campaign fixtures are explicit; an old two/six-board bundle must never masquerade as the new listing. */
export function assertIosCampaignSources(capturedNames: readonly string[]): void {
  const missing = IOS_CAMPAIGN_CAPTURE_NAMES.filter((name) => !capturedNames.includes(name));
  const unexpected = capturedNames.filter((name) => !(IOS_CAMPAIGN_CAPTURE_NAMES as readonly string[]).includes(name));
  if (missing.length || unexpected.length) {
    throw new Error(
      `Incomplete iOS campaign capture; missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'}. Refusing legacy framing.`,
    );
  }
}

export type IosCampaignBoard = CppRecordedBoard & { layoutName?: string | null; hasLeds?: boolean };

export interface IosCampaignPhoneBoard {
  selector: string;
  board: CppRecordedBoard & { setIds: string };
  climb: { uuid: string; name: string; frames: string; angle: number };
}

const IOS_CAMPAIGN_BOARD_TYPES = ['kilter', 'tension', 'moonboard', 'woods', 'decoy', 'grasshopper', 'spray'];

const canonicalCampaignSets = (setIds: string) =>
  setIds
    .split(',')
    .map(Number)
    .sort((left, right) => left - right)
    .join(',');

/** Read every commanded identity from a genuine exact default-search seed. */
export function readIosCampaignPhoneBoards(
  fixturesDir: string,
  selectors: readonly string[],
  recordedBoards: readonly IosCampaignBoard[],
): IosCampaignPhoneBoard[] {
  if (selectors.length !== IOS_CAMPAIGN_BOARD_TYPES.length) {
    throw new Error('Phone campaign needs exactly seven board selectors');
  }
  const manifest = readScreenshotFixtureManifest(fixturesDir);
  if (!manifest || manifest.flow !== 'app-store-campaign') {
    throw new Error('Phone campaign requires its recorded manifest');
  }
  const captures = selectors.map((selector, index) => {
    const candidates = matchScreenshotBoardCandidates(recordedBoards, selector);
    if (
      !candidates.length ||
      candidates.some(
        (board) =>
          !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(board.uuid) ||
          board.boardType !== IOS_CAMPAIGN_BOARD_TYPES[index] ||
          !Number.isSafeInteger(board.layoutId) ||
          board.layoutId < 1 ||
          !Number.isSafeInteger(board.sizeId) ||
          board.sizeId < 1 ||
          !Number.isFinite(board.angle) ||
          !board.setIds ||
          !/^\d+(,\d+)*$/.test(board.setIds),
      )
    ) {
      throw new Error(`Phone campaign board[${index}] has no genuine recorded identity`);
    }
    const identities = new Map(
      candidates.map((board) => [
        canonicalJson({
          uuid: board.uuid,
          boardType: board.boardType,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: canonicalCampaignSets(board.setIds!),
          angle: board.angle,
        }),
        board,
      ]),
    );
    if (identities.size !== 1) {
      throw new Error(`Phone campaign board[${index}] identity is ambiguous`);
    }
    const recorded = [...identities.values()][0];
    const board = { ...recorded, setIds: recorded.setIds! };
    const expectedInput = toClimbSearchInput(
      DEFAULT_CLIMB_FILTER_STATE,
      {
        boardName: board.boardType,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        setIds: canonicalCampaignSets(board.setIds),
        angle: board.angle,
      },
      { page: 0, pageSize: 6 },
    );
    const seeds = manifest.graphql
      .filter((entry) => entry.operationName === 'SearchClimbs')
      .flatMap((entry) => {
        const fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8')) as GraphqlFixtureFile;
        const variables = fixture.variables as { input?: { setIds?: unknown } } | undefined;
        const input = variables?.input;
        if (
          !input ||
          typeof input.setIds !== 'string' ||
          canonicalJson({ ...input, setIds: canonicalCampaignSets(input.setIds) }) !== canonicalJson(expectedInput)
        ) {
          return [];
        }
        if (normalizeDocument(fixture.query) !== normalizeDocument(SEARCH_CLIMBS)) {
          throw new Error('Phone campaign seed document changed');
        }
        const key = graphqlFixtureKey(fixture, (text) => createHash('sha256').update(text).digest('hex'));
        const response = fixture.response as {
          errors?: unknown[];
          data?: {
            searchClimbs?: {
              climbs?: Array<{
                uuid: string;
                name: string;
                frames: string;
                boardType: string;
                layoutId: number;
                angle: number;
                compatibleSizeIds?: number[];
              }>;
            };
          };
        };
        if (
          fixture.status !== 200 ||
          response.errors?.length ||
          fixture.operationName !== entry.operationName ||
          key.documentHash !== entry.documentHash ||
          key.variablesHash !== entry.variablesHash ||
          fixture.documentHash !== entry.documentHash ||
          fixture.variablesHash !== entry.variablesHash
        ) {
          throw new Error('Phone campaign seed provenance is invalid');
        }
        const climb = response.data?.searchClimbs?.climbs?.[0];
        if (
          !climb ||
          !isCppClimbId(climb.uuid) ||
          !climb.name?.trim() ||
          !climb.frames?.trim() ||
          climb.boardType !== board.boardType ||
          climb.layoutId !== board.layoutId ||
          climb.angle !== board.angle ||
          (climb.compatibleSizeIds && !climb.compatibleSizeIds.includes(board.sizeId))
        ) {
          throw new Error('Phone campaign seed has no genuine compatible hero climb');
        }
        return [{ uuid: climb.uuid, name: climb.name, frames: climb.frames, angle: climb.angle }];
      });
    const uniqueSeeds = new Map(seeds.map((climb) => [canonicalJson(climb), climb]));
    if (uniqueSeeds.size !== 1) {
      throw new Error(`Phone campaign board[${index}] needs one unambiguous exact seed`);
    }
    return { selector, board, climb: [...uniqueSeeds.values()][0] };
  });
  if (new Set(captures.map(({ board }) => board.uuid)).size !== 7) {
    throw new Error('Phone campaign board UUIDs must be distinct');
  }
  return captures;
}

function readIosCampaignPhoneSource(): string {
  const source = readFileSync(join(MAESTRO_DIR, 'app-store-campaign.yaml'), 'utf8');
  const legacy = readFileSync(join(MAESTRO_DIR, 'app-store.yaml'), 'utf8').split('\n---\n')[1];
  return source.replace('- runFlow: app-store.yaml', () => legacy);
}

/** Replace only default campaign Climbs links; every occurrence has its own latch identity. */
export function compileIosCampaignPhoneNavigation(source: string, boards: readonly IosCampaignPhoneBoard[]) {
  return compileIosCampaignClimbsNavigation(source, boards, 'phone');
}

export function compileIosCampaignDuoNavigation(source: string, boards: readonly IosCampaignPhoneBoard[]) {
  return compileIosCampaignClimbsNavigation(source, boards, 'duo');
}

function compileIosCampaignClimbsNavigation(
  source: string,
  boards: readonly IosCampaignPhoneBoard[],
  device: 'phone' | 'duo',
) {
  const deviceLabel = device === 'duo' ? 'Duo' : 'Phone';
  if (boards.length !== 7) {
    throw new Error(`${deviceLabel} campaign navigation requires seven verified boards`);
  }
  const sequenceVariable = device === 'duo' ? 'campaignDuoSequence' : 'campaignPhoneSequence';
  const acknowledgedVariable = device === 'duo' ? 'campaignDuoAcknowledged' : 'campaignPhoneAcknowledged';
  const commands: Record<
    string,
    {
      selector: string;
      identity: { uuid: string; boardType: string; layoutId: number; sizeId: number; setIds: number[]; angle: number };
      route: string;
    }
  > = {};
  const rewritten = source.replace(
    /^([ \t]*)- openLink:\s*(com\.boardsesh\.app:\/\/climbs(?:\?[^\r\n]*)?)[ \t]*$/gm,
    (_line, indent: string, rawLink: string) => {
      const link = new URL(rawLink.trim());
      const rawIndex = link.searchParams.get('screenshotBoardIndex');
      if (
        link.searchParams.getAll('screenshotBoardIndex').length > 1 ||
        (rawIndex !== null && !/^[0-6]$/.test(rawIndex))
      ) {
        throw new Error(`${deviceLabel} campaign link has an invalid board index`);
      }
      const index = rawIndex === null ? 0 : Number(rawIndex);
      const capture = boards[index];
      const scene = (device === 'duo' ? iosCampaignDuoScene : iosCampaignPhoneScene)(Object.keys(commands).length);
      link.searchParams.set('screenshotBoardIndex', String(index));
      link.searchParams.set('screenshotCppScene', scene);
      if (link.searchParams.get('screenshotOpenFirst')) {
        link.searchParams.set('screenshotClimbId', capture.climb.uuid);
      }
      commands[scene] = {
        // Preflight accepts native selector aliases; the runtime command resolver
        // intentionally requires the resolved recorded name plus exact identity.
        selector: capture.board.name,
        identity: {
          uuid: capture.board.uuid,
          boardType: capture.board.boardType,
          layoutId: capture.board.layoutId,
          sizeId: capture.board.sizeId,
          setIds: capture.board.setIds.split(',').map(Number),
          angle: capture.board.angle,
        },
        route: `/climbs${link.search}`,
      };
      return [
        `- evalScript: \${output.${sequenceVariable} = JSON.parse(http.get(SCREENSHOT_PRIMARY_BOARD_URL + '/set?scene=${scene}').body).sequence}`,
        '- retry:',
        '    maxRetries: 3',
        '    commands:',
        `      - evalScript: \${output.${acknowledgedVariable} = JSON.parse(http.get(SCREENSHOT_PRIMARY_BOARD_URL + '/status?waitFor=' + output.${sequenceVariable}).body).acknowledged}`,
        `      - assertTrue: \${output.${acknowledgedVariable} == output.${sequenceVariable}}`,
      ]
        .map((line) => `${indent}${line}`)
        .join('\n');
    },
  );
  if (/^\s*- openLink:\s*['"]?com\.boardsesh\.app:\/\/climbs/m.test(rewritten)) {
    throw new Error(`Uncompiled ${device} campaign Climbs link`);
  }
  return { source: rewritten, commands };
}

export function readIosCampaignBoards(fixturesDir: string): IosCampaignBoard[] {
  const manifest = readScreenshotFixtureManifest(fixturesDir);
  return (manifest?.graphql ?? [])
    .filter((entry) => entry.operationName === 'GetMyBoards')
    .flatMap((entry) => {
      const fixture = JSON.parse(readFileSync(join(fixturesDir, entry.file), 'utf8')) as {
        response?: { data?: { myBoards?: { boards?: IosCampaignBoard[] } } };
      };
      return fixture.response?.data?.myBoards?.boards ?? [];
    });
}

/** Home mounting precedes its async roster query; do not validate an empty recording mid-flight. */
export function waitForCppRecordedRoster(
  target: CppTarget,
  page: CppPage,
  coverage: CppCaptureCoverage | undefined,
  fixturesDir: string,
  readBoards: () => CppRecordedBoard[] = () => readIosCampaignBoards(fixturesDir) as CppRecordedBoard[],
  pause: () => void = () => {
    runCapture('sleep', ['1']);
  },
  maxAttempts = 30,
): CppRecordedBoard[] {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const recorded = [...new Map(readBoards().map((board) => [board.uuid, board])).values()];
    try {
      assertCppCaptureReady(target, page, coverage, recorded, fixturesDir, false);
      return recorded;
    } catch (error) {
      lastError = error;
    }
    if (attempt + 1 < maxAttempts) {
      pause();
    }
  }
  throw new Error(
    `CPP roster did not become ready within ${maxAttempts} checks: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}

export function assertIosCampaignCaptureReady(
  options: ScreenshotOptions,
  capture?: ScreenshotCaptureScenario,
  recordedBoards: readonly Pick<IosCampaignBoard, 'name' | 'layoutName' | 'boardType'>[] = [],
): void {
  const boards = parseScreenshotBoardSelectors(options.boards ?? capture?.boards.join('|') ?? '');
  if (options.fixtures !== 'replay' || !capture?.sharedSessionId || boards.length < 7) {
    throw new Error(
      'app-store-campaign needs a verified replay campaign fixture with a shared crew session and seven board selectors ' +
        'in order: Kilter, Tension, MoonBoard, Woods, Decoy, Grasshopper, spray wall. ' +
        'The previous fixture lacks Decoy/spray captures; record and sanitize the missing sources before running this flow.',
    );
  }
  const expectedTypes = ['kilter', 'tension', 'moonboard', 'woods', 'decoy', 'grasshopper', 'spray'];
  for (const [index, expectedType] of expectedTypes.entries()) {
    // Same precedence as the app's matchScreenshotBoard, without positional fallback.
    const recorded = matchScreenshotBoardCandidates(recordedBoards, boards[index])[0];
    if (recorded?.boardType !== expectedType) {
      throw new Error(
        `app-store-campaign board[${index}] "${boards[index]}" must resolve to ${expectedType} in recorded GetMyBoards responses; found ${recorded?.boardType ?? 'no recorded board'}. Record and sanitize the missing campaign fixture.`,
      );
    }
  }
}

/** No-lights walls keep their existing capture semantics and never wait for a BLE drive. */
export function iosCampaignPrimaryDriveEnabled(primary: IosCampaignPrimaryCapture): boolean {
  return primary.board.boardType !== 'spray' && primary.board.hasLeds !== false;
}

/** UIKit appends its blank native status badge to the selected Record tab label. */
export function iosRecordTabReadinessSelector(label: string): string {
  return `^${cppReadinessSelector(label)}(?:,\\s+)?$`;
}

/** Read accessibility labels from the same catalog as the native UI for all store locales. */
export function buildIosSidebarMaestroEnv(locale: Locale): string[] {
  const directory = join(ROOT_DIR, 'packages/shared/i18n/locales', locale);
  const common = JSON.parse(readFileSync(join(directory, 'common.json'), 'utf8')) as {
    mobile: { nav: { home: string; climbs: string; profile: string } };
  };
  const session = JSON.parse(readFileSync(join(directory, 'session.json'), 'utf8')) as {
    mobile: {
      session: { recordTab: string };
      boardPresence: { wallDisplay: { open: string; exitA11y: string } };
      queue: { logAscent: string; alreadyLogged: string };
    };
  };
  const playlists = JSON.parse(readFileSync(join(directory, 'playlists.json'), 'utf8')) as {
    bottomTabBar: { discover: string };
  };
  const climbs = JSON.parse(readFileSync(join(directory, 'climbs.json'), 'utf8')) as {
    mobile: { listOptions: { title: string } };
  };
  const labels = {
    SCREENSHOT_SIDEBAR_HOME_LABEL: common.mobile.nav.home,
    SCREENSHOT_SIDEBAR_CLIMBS_LABEL: common.mobile.nav.climbs,
    SCREENSHOT_SIDEBAR_RECORD_LABEL: session.mobile.session.recordTab,
    SCREENSHOT_SIDEBAR_RECORD_TAB_SELECTOR: iosRecordTabReadinessSelector(session.mobile.session.recordTab),
    SCREENSHOT_SIDEBAR_DISCOVER_LABEL: playlists.bottomTabBar.discover,
    SCREENSHOT_SIDEBAR_PROFILE_LABEL: common.mobile.nav.profile,
    // Prefer the populated MiniPlayer; older chrome keeps the Climbs menu entry.
    SCREENSHOT_CLIMBS_OPTIONS_LABEL: climbs.mobile.listOptions.title,
    SCREENSHOT_WALL_DISPLAY_LABEL: session.mobile.boardPresence.wallDisplay.open,
    SCREENSHOT_WALL_DISPLAY_EXIT_LABEL: session.mobile.boardPresence.wallDisplay.exitA11y,
    SCREENSHOT_MINI_PLAYER_LOG_LABEL: `^${cppReadinessSelector(session.mobile.queue.logAscent)}(?:, ${cppReadinessSelector(session.mobile.queue.alreadyLogged)})?$`,
    // These UIKit-owned controls follow the simulator system language, not the JS catalog.
    // Store capture simulators use English; an unsupported native language fails closed.
    SCREENSHOT_SIDEBAR_HIDE_LABEL: 'Hide Sidebar',
    SCREENSHOT_SIDEBAR_TOGGLE_LABEL: 'Toggle sidebar',
  };
  return Object.entries(labels).flatMap(([name, label]) => ['-e', `${name}=${label}`]);
}

type QueueButtonLabels = {
  queueCountAria: string;
  queueUpNextAria_zero: string;
  queueUpNextAria_one: string;
  queueUpNextAria_other: string;
};

/** Match the real queue button in either mode; the optional drawn badge is not a control. */
export function queueButtonReadinessSelector(labels: QueueButtonLabels): string {
  const templates = [
    labels.queueCountAria,
    labels.queueUpNextAria_zero,
    labels.queueUpNextAria_one,
    labels.queueUpNextAria_other,
  ];
  const alternatives = templates.map((template) =>
    template.split('{{count}}').map(cppReadinessSelector).join('[0-9]+'),
  );
  return `^(?:${[...new Set(alternatives)].join('|')})$`;
}

/** Read accessibility labels from the same catalog as the native UI for all store locales. */
export function buildIosCampaignMaestroEnv(
  locale: Locale,
  capture?: ScreenshotCaptureScenario,
  primary?: IosCampaignPrimaryCapture,
): string[] {
  const catalog = JSON.parse(
    readFileSync(join(ROOT_DIR, 'packages/shared/i18n/locales', locale, 'session.json'), 'utf8'),
  ) as {
    mobileJoin: { join: string };
    mobile: { boardPresence: { stripA11yLabelWithSender: string } };
    queueDrawer: { title: string };
    playView: { closeAria: string; actionBar: QueueButtonLabels & { moreActionsForAria: string } };
  };
  const labels = {
    ...(primary
      ? {
          SCREENSHOT_PRIMARY_BOARD_URL: `http://localhost:${SCREENSHOT_READY_PORT}/cpp`,
          SCREENSHOT_PRIMARY_DRIVING: iosCampaignPrimaryDriveEnabled(primary) ? '1' : '0',
          SCREENSHOT_PRIMARY_DRIVING_ID: `^store-driving-${cppReadinessSelector(primary.board.uuid)}-${cppReadinessSelector(primary.climb.uuid)}$`,
          SCREENSHOT_PRIMARY_CURRENT_DRIVING_ID: `^store-current-driving-${cppReadinessSelector(primary.board.uuid)}-${cppReadinessSelector(primary.climb.uuid)}$`,
          SCREENSHOT_PRIMARY_KIOSK_DRIVING_ID: `^store-kiosk-driving-${cppReadinessSelector(primary.board.uuid)}-${cppReadinessSelector(primary.climb.uuid)}$`,
          SCREENSHOT_PRIMARY_CLIMB_ROW: cppClimbRowReadinessSelector(primary.climb.name, locale),
          SCREENSHOT_PRIMARY_CLIMB_TITLE: cppReadinessSelector(primary.climb.name),
          SCREENSHOT_PRIMARY_WALL_PAINTED_ID: `^${cppReadinessSelector(primary.paintedId)}$`,
          SCREENSHOT_MINI_PLAYER_MORE_LABEL: `^${cppReadinessSelector(catalog.playView.actionBar.moreActionsForAria.replaceAll('{{name}}', () => primary.climb.name))}$`,
        }
      : {}),
    SCREENSHOT_SHARED_SESSION_ID: capture?.sharedSessionId ?? '',
    SCREENSHOT_JOIN_LABEL: catalog.mobileJoin.join,
    SCREENSHOT_CLOSE_LABEL: catalog.playView.closeAria,
    SCREENSHOT_QUEUE_LABEL: queueButtonReadinessSelector(catalog.playView.actionBar),
    SCREENSHOT_QUEUE_TITLE: catalog.queueDrawer.title,
    SCREENSHOT_WALL_STATUS_LABEL: catalog.mobile.boardPresence.stripA11yLabelWithSender
      .replace('{{name}}', 'Lightest Pair of Shorts')
      .replace('{{grade}}', '.*')
      .replace('{{sender}}', '.*'),
  };
  return Object.entries(labels).flatMap(([name, label]) => ['-e', `${name}=${label}`]);
}

export function buildAndroidMaestroArgs(
  context: {
    deviceId: string;
    flowFile: string;
    packageId: string;
    capture?: ScreenshotCaptureScenario;
    boards?: string | null;
  },
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const boards = context.boards ?? context.capture?.boards.join('|') ?? env.EXPO_PUBLIC_SCREENSHOT_BOARDS;
  // Match dev/integration/config.ts: blank selectors use the two default boards.
  const boardCount = boards?.split('|').filter((selector) => selector.trim().length > 0).length || 2;
  return [
    '--device',
    context.deviceId,
    'test',
    context.flowFile,
    '-e',
    `APP_ID=${context.packageId}`,
    '-e',
    `SCREENSHOT_USER_EMAIL=${env.SCREENSHOT_USER_EMAIL || DEFAULT_USER_EMAIL}`,
    '-e',
    `SCREENSHOT_USER_PASSWORD=${env.SCREENSHOT_USER_PASSWORD || DEFAULT_USER_PASSWORD}`,
    '-e',
    `SCREENSHOT_PROFILE_SESSION_ID=${context.capture?.profileSessionId ?? ''}`,
    '-e',
    `SCREENSHOT_SHARED_SESSION_ID=${context.capture?.sharedSessionId ?? ''}`,
    '-e',
    `SCREENSHOT_BOARD_COUNT=${boardCount}`,
  ];
}

function runAndroid(options: ScreenshotOptions): number {
  if (!commandExists('adb') || runCapture('adb', ['version']).status !== 0) {
    console.error(`${LOG} FAILED: Android platform tooling (adb) is not available.`);
    return 1;
  }
  if (!commandExists('maestro')) {
    console.error(`${LOG} FAILED: Maestro not found on PATH. ${MAESTRO_INSTALL_HINT}`);
    return 1;
  }

  const deviceId = resolveAndroidDeviceId();
  if (!deviceId) {
    console.error(`${LOG} FAILED: no ready Android device/emulator found in \`adb devices\`.`);
    return 1;
  }

  // A standalone APK carries its JS — and therefore its backend URL — from build
  // time, so pointing it at a local fixtures backend is impossible. Say so
  // instead of capturing a full set against the live backend under a flag that
  // claims otherwise.
  if (options.fixtures !== 'off' && !options.devClient) {
    console.error(
      `${LOG} FAILED: --fixtures needs --dev-client on Android; a standalone APK bakes its backend URL in.`,
    );
    return 1;
  }
  // The smoke is judged on what happens between launch and home, and only the
  // dev-client path launches the app from here.
  if (options.flow === 'smoke' && !options.devClient) {
    console.error(`${LOG} FAILED: --flow smoke needs --dev-client on Android.`);
    return 1;
  }

  // The dev-client APK carries no JS, so it resolves through the shared APK
  // cache (download the latest rn-android-dev-* release, or build one) and runs
  // under the side-by-side .dev package.
  const appPath = options.devClient
    ? ensureAndroidApk({ appPath: options.appPath ?? undefined })
    : resolveAndroidAppPath(options);
  const packageId = options.devClient ? ANDROID_DEV_PACKAGE : APP_ID;
  const deviceName = androidDeviceName(options);
  console.log(`${LOG} Installing ${appPath} on ${deviceId} (${deviceName})...`);
  if (options.devClient) {
    // Throws on a failed install; main() turns that into a FAILED line + exit 1.
    installDevClient('adb', deviceId, appPath);
  } else {
    runCapture('adb', ['-s', deviceId, 'uninstall', APP_ID]);
    const installStatus = runInherit('adb', ['-s', deviceId, 'install', '-r', appPath], process.env);
    if (installStatus !== 0) {
      console.error(`${LOG} FAILED: adb install exited ${installStatus}.`);
      return installStatus;
    }
    // The uninstall should leave a fresh data directory. Clear again after install
    // so reruns against an already-installed, same-signature APK also start signed
    // out with no stale active board.
    runCapture('adb', ['-s', deviceId, 'shell', 'pm', 'clear', APP_ID]);
  }
  // Drop whatever an earlier run left in the ring buffer, then start streaming to
  // a file BEFORE Maestro launches the app — see LOGCAT_LOG_PATH for why a
  // post-hoc `logcat -d` loses the app's markers on a chatty run.
  runCapture('adb', ['-s', deviceId, 'logcat', '-c']);
  const logcatStream = startLogcatStream(deviceId);
  applyCleanAndroidStatusBar(deviceId);

  const flowFile = flowFileForPlatform(options, 'android');
  if (!existsSync(flowFile)) {
    console.error(`${LOG} FAILED: flow not found: ${flowFile}`);
    return 1;
  }

  const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-android-shots-'));
  // See captureIosDevice: the finally block cannot see a return value, so the
  // last statement of the try flips this.
  let captureSucceeded = false;
  let devClientSession: DevClientSession | null = null;
  let backendSession: ScreenshotBackendSession | null = null;
  let backendLogBaseline = 0;
  const smokeCrashes = (): NativeCrash[] => findAndroidNativeCrashes(readTextIfPresent(LOGCAT_LOG_PATH), packageId);
  try {
    if (options.fixtures !== 'off') {
      backendSession = startScreenshotBackend(options);
    }
    if (options.devClient) {
      // Android captures the single en-US tree (the locale matrix is iOS-only),
      // so no locale is baked into the bundle here.
      const metroEnv = buildScreenshotSessionEnv(options, process.env, null, backendSession);
      console.log(
        `${LOG} Starting Metro on ${METRO_PORT} (backend=${options.backend}, theme=${options.theme}, flow=${options.flow}${options.variant ? `, variant=${options.variant}` : ''}${options.fixtures !== 'off' ? `, fixtures=${options.fixtures}` : ''})...`,
      );
      devClientSession = startMetroForDevClient(metroEnv);
      // The emulator's localhost is its own loopback, so the fixtures backend
      // needs reversing onto the host exactly like the local dev backend does.
      const reversePorts = [
        ...androidShotsReversePorts(options.backend),
        ...(backendSession ? [backendSession.port] : []),
      ];
      connectDevClient('adb', deviceId, reversePorts);
      backendLogBaseline = screenshotBackendLogLineCount();
      const reachedHome = launchDevClientToHome('adb', deviceId, {
        logPrefix: LOG,
        // A dead process will not reach home, so stop waiting for it (smoke only).
        giveUpWhen: options.flow === 'smoke' ? () => smokeCrashes().length > 0 : undefined,
      });
      if (!reachedHome && options.flow === 'smoke') {
        // Give the crash dumper a moment to finish writing its backtrace.
        runCapture('sleep', ['5']);
        return judgeSmokeAttempt({
          options,
          readNativeCrashes: smokeCrashes,
          reachedHome: false,
          maestroStatus: null,
          readCaptureLog: () => '',
          logStreamAlive: () => deviceLogStreamAlive(logcatStream.pid),
          backendSession,
          backendLogBaseline,
        });
      }
      if (!reachedHome) {
        console.error(`${LOG} FAILED: dev-client never reached home`);
        return 1;
      }
    }

    console.log(`${LOG} Running Maestro flow ${options.flow} on ${deviceId}...`);
    const maestroStatus = runInherit(
      'maestro',
      buildAndroidMaestroArgs({
        deviceId,
        flowFile,
        packageId,
        capture: backendSession?.capture,
        boards: options.boards,
      }),
      process.env,
      captureDir,
    );
    if (options.flow === 'smoke') {
      // No screenshots to collect: the run is judged on evidence, pass or fail.
      // The settled read waits for the board's render line, which only a flow
      // that ran to the end can have produced.
      if (maestroStatus === 0) {
        readSettledLogcat(logcatStream);
      }
      const smokeStatus = judgeSmokeAttempt({
        options,
        readNativeCrashes: smokeCrashes,
        reachedHome: true,
        maestroStatus,
        readCaptureLog: () => readTextIfPresent(LOGCAT_LOG_PATH),
        logStreamAlive: () => deviceLogStreamAlive(logcatStream.pid),
        backendSession,
        backendLogBaseline,
      });
      captureSucceeded = smokeStatus === 0;
      return smokeStatus;
    }
    if (maestroStatus !== 0) {
      console.error(`${LOG} FAILED: Maestro exited with ${maestroStatus}.`);
      return maestroStatus;
    }

    const logcat = readSettledLogcat(logcatStream);
    if (logcat === null) {
      return 1;
    }
    if (!reportScreenshotRenderProblems(logcat, options, LOGCAT_LOG_PATH)) {
      return 1;
    }

    if (backendSession) {
      const backendLog = readScreenshotBackendLogSince(backendLogBaseline);
      if (!reportScreenshotBackendProblems(backendLog, backendSession.mode)) {
        return 1;
      }
      // Both modes carry a frozenNow — replay reads it from the manifest, record
      // mints one (or takes --frozen-now) — so the bundle's clock is checked
      // against it either way.
      if (!reportFrozenClockProblems(logcat, backendSession.frozenNow, LOGCAT_LOG_PATH)) {
        return 1;
      }
      if (backendSession.mode === 'record' && !reportRecordingSummary(backendSession)) {
        return 1;
      }
    }

    const duplicateGroups = findDuplicateScreenshotGroups(captureDir);
    if (duplicateGroups.length > 0) {
      for (const group of duplicateGroups) {
        console.error(
          `${LOG} FAILED: byte-identical captures ${group.join(' = ')} — a navigation step did not take effect.`,
        );
      }
      return 1;
    }

    const saved = collectScreenshots(
      captureDir,
      'android',
      deviceName,
      null,
      options.flow === 'app-store' || options.flow === 'app-store-campaign' || !!options.cpp,
      options.cpp ? OUTPUT_ROOT : outputRootForFlow(options.flow),
      options.cpp && options.cpp !== 'all' ? options.cpp : undefined,
    );
    if (saved.length === 0) {
      console.error(`${LOG} WARNING: flow completed but no PNGs were captured.`);
      return 1;
    }
    console.log(
      `${LOG} Saved ${saved.length} screenshot(s) to ${relative(ROOT_DIR, options.cpp ? OUTPUT_ROOT : outputRootForFlow(options.flow))}/${STORE_BY_PLATFORM.android}/screenshots/${deviceSlug(deviceName)}/`,
    );
    for (const file of saved) {
      console.log(`${LOG}   ${file}`);
    }
    captureSucceeded = true;
  } finally {
    // First, so a Maestro failure (or any early return above) still takes Metro
    // and the readiness server down with it.
    if (devClientSession) {
      stopDevClientSession(devClientSession);
    }
    stopScreenshotBackend(backendSession);
    logcatStream.kill();
    clearAndroidStatusBar(deviceId);
    if (!captureSucceeded) {
      preserveFailedRunArtifacts(captureDir);
    }
    rmSync(captureDir, { force: true, recursive: true });
    if (options.shutdown && deviceId.startsWith('emulator-')) {
      runCapture('adb', ['-s', deviceId, 'emu', 'kill']);
    }
  }

  return 0;
}

/**
 * Keep the evidence of a failed run: whatever Maestro shot before it gave up,
 * and the screenshot backend's own log.
 *
 * captureDir is a temp dir the finally block removes, so the partial set (which
 * step went wrong) would otherwise vanish; CI's capture script exports
 * SCREENSHOT_DEBUG_DIR (uploaded as an artifact) for exactly this.
 *
 * The backend log matters just as much and used to be left behind: it lives in
 * the OS temp dir, so the artifact carried the PNGs and the device log but not
 * the one file that says which operation missed and with what variables.
 * Diagnosing run 34240391447 meant brute-forcing a 12-character hash offline;
 * the log now rides along.
 */
function preserveFailedRunArtifacts(captureDir: string): void {
  const debugDir = process.env.SCREENSHOT_DEBUG_DIR;
  if (!debugDir) {
    return;
  }
  const pngs = readdirSync(captureDir).filter((file) => file.endsWith('.png'));
  if (pngs.length > 0) {
    const target = join(debugDir, 'captures');
    mkdirSync(target, { recursive: true });
    for (const png of pngs) {
      copyFileSync(join(captureDir, png), join(target, png));
    }
    console.error(`${LOG} kept ${pngs.length} capture(s) from the failed run in ${target}`);
  }
  mkdirSync(debugDir, { recursive: true });
  for (const [source, filename] of [
    [SCREENSHOT_BACKEND_LOG_PATH, 'screenshot-backend.log'],
    [METRO_LOG_PATH, 'metro.log'],
  ]) {
    if (!existsSync(source)) {
      continue;
    }
    copyFileSync(source, join(debugDir, filename));
    console.error(`${LOG} kept ${filename} from the failed run in ${debugDir}`);
  }
}

function resolveAndroidDeviceId(): string | null {
  const explicitSerial = process.env.ANDROID_SERIAL;
  if (explicitSerial && explicitSerial.length > 0) {
    return explicitSerial;
  }

  const { status, stdout } = runCapture('adb', ['devices']);
  if (status !== 0) {
    return null;
  }
  const readyDevices = stdout
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(/\s+/))
    .filter((parts) => parts[1] === 'device')
    .map((parts) => parts[0]);
  return readyDevices[0] ?? null;
}

function androidDeviceName(options: ScreenshotOptions): string {
  return options.androidDevice;
}

function resolveAndroidAppPath(options: ScreenshotOptions): string {
  if (options.appPath) {
    if (!existsSync(options.appPath)) {
      throw new Error(`--app-path not found: ${options.appPath}`);
    }
    return options.appPath;
  }
  if (existsSync(DEFAULT_ANDROID_APK)) {
    return DEFAULT_ANDROID_APK;
  }
  throw new Error(
    `Android capture requires --app-path <path/to/app.apk>. Build the screenshot APK first, or place one at ${DEFAULT_ANDROID_APK}.`,
  );
}

export function applyCleanAndroidStatusBar(deviceId: string): void {
  runCapture('adb', ['-s', deviceId, 'shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1']);
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'enter',
  ]);
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'clock',
    '-e',
    'hhmm',
    '0941',
  ]);
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'battery',
    '-e',
    'level',
    '100',
    '-e',
    'plugged',
    'true',
  ]);
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'network',
    '-e',
    'wifi',
    'show',
    '-e',
    'level',
    '4',
    '-e',
    'mobile',
    'show',
    '-e',
    'datatype',
    'lte',
    '-e',
    'sims',
    '1',
    '-e',
    'nosim',
    'false',
  ]);
  runCapture('adb', ['-s', deviceId, 'shell', 'cmd', 'notification', 'dismiss-all']);
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'notifications',
    '-e',
    'visible',
    'false',
  ]);
}

export function clearAndroidStatusBar(deviceId: string): void {
  runCapture('adb', [
    '-s',
    deviceId,
    'shell',
    'am',
    'broadcast',
    '-a',
    'com.android.systemui.demo',
    '-e',
    'command',
    'exit',
  ]);
}

/** The regular tablet flow needs verified campaign identities before building or launching. */
export function assertIosRegularIpadCaptureFlow(
  options: ScreenshotOptions,
  devices: readonly IosScreenshotDevice[],
): void {
  if (!options.cpp && options.flow === 'app-store' && devices.some(isIpadScreenshotDevice)) {
    throw new Error(
      'Regular iPad captures require --flow app-store-campaign --fixtures replay with a verified campaign fixture',
    );
  }
}

function runIos(options: ScreenshotOptions): number {
  if (!commandExists('xcrun') || runCapture('xcrun', ['simctl', 'help']).status !== 0) {
    console.log(`${LOG} Skipped: iOS simulator tooling (xcrun simctl) not available.`);
    return 0;
  }
  if (!commandExists('maestro')) {
    console.error(`${LOG} FAILED: Maestro not found on PATH. ${MAESTRO_INSTALL_HINT}`);
    return 1;
  }

  // Abort if the port is already taken: expo would silently skip starting our
  // dev server (non-interactive), and the flow would then load whatever foreign
  // Metro is on the port — capturing the wrong app's bundle. Fail loud instead.
  if (portInUse(METRO_PORT)) {
    console.error(
      `${LOG} FAILED: port ${METRO_PORT} is already in use; another Metro would serve the wrong bundle. ` +
        `Stop it, or set BOARDSESH_METRO_PORT to a free port.`,
    );
    return 1;
  }

  const screenshotDevices = resolveIosScreenshotDevices(options.devices, options.orientation).filter((device) => {
    if (!options.cpp || !isDuoScreenshotDevice(device)) {
      return true;
    }
    console.log(`${LOG} Skipping ${device.name}: custom product pages have no iPhone Duo set.`);
    return false;
  });
  assertIosRegularIpadCaptureFlow(options, screenshotDevices);
  const appPath = resolveAppPath(options);
  const localeTargets = resolveAppStoreLocaleTargets(options.appLocales);

  const readinessServer = startReadinessServer(
    options.cpp && options.fixtures === 'record'
      ? resolveScreenshotBackendPort(process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT)
      : undefined,
  );
  let backendSession: ScreenshotBackendSession | null = null;
  try {
    // Started once for the whole run (every locale, every device), so the
    // per-capture gate slices the log from a baseline rather than reading it whole.
    if (options.fixtures !== 'off') {
      backendSession = startScreenshotBackend(options);
    }
    if (options.cpp && options.cpp !== 'all') {
      const fixturesDir = backendSession?.fixturesDir ?? resolveFixturesDir(options);
      const manifest = readScreenshotFixtureManifest(fixturesDir);
      const capture = manifest?.capture as (ScreenshotCaptureScenario & { cpp?: CppCaptureCoverage }) | undefined;
      if (
        options.fixtures === 'replay' &&
        resolveFixturesDir(options) === resolve(ROOT_DIR, DEFAULT_SCREENSHOT_FIXTURES_DIR)
      ) {
        options.cppFixtureSha256 = readFixtureSnapshotReference(screenshotFixtureReference(options)).sha256;
      }
      options.cppCoverage = capture?.cpp;
      let selectors = capture?.boards;
      if (options.cppScenarioFile) {
        selectors = (JSON.parse(readFileSync(options.cppScenarioFile, 'utf8')) as ScreenshotCaptureScenario).boards;
      }
      const page = readCppPage(options.cpp);
      if (!selectors || selectors.length !== 6 || new Set(selectors).size !== 6) {
        throw new Error('CPP fixture must name its six verified roster boards');
      }
      const variants = [...page.heroBoards, ...page.otherBoards].map((board, index) => ({
        ...board,
        selector: selectors[index],
      }));
      options.cppCapturePage = {
        ...page,
        heroBoards: variants.slice(0, 3),
        otherBoards: variants.slice(3),
        primaryBoard: variants.find((board) => board.id === page.primaryBoard.id)!,
      };
      options.boards = selectors.join('|');
      options.cppRecordedBoards = readIosCampaignBoards(fixturesDir) as CppRecordedBoard[];
      if (options.fixtures === 'replay' && manifest) {
        assertCppGradeCountProof(manifest, readCppCountFixtures(fixturesDir, manifest));
        options.cppLogbookAttempts = assertCppLogbookAttemptsReady(
          manifest,
          manifest.graphql.map(
            (entry) =>
              JSON.parse(
                readFileSync(join(fixturesDir, entry.file), 'utf8'),
              ) as import('./lib/screenshot-fixtures').GraphqlFixtureFile,
          ),
        );
      }
      if (options.fixtures === 'replay') {
        assertCppCaptureReady(
          options.cpp,
          options.cppCapturePage,
          options.cppCoverage,
          options.cppRecordedBoards,
          fixturesDir,
        );
      } else if (options.cppScenarioFile) {
        const scenario = JSON.parse(readFileSync(options.cppScenarioFile, 'utf8')) as ScreenshotCaptureScenario & {
          cpp?: CppCaptureCoverage;
        };
        if (scenario.cpp?.target !== options.cpp) {
          throw new Error('CPP recording scenario target mismatch');
        }
        options.cppCoverage = scenario.cpp;
      }
      if (!options.cppCoverage) {
        throw new Error('CPP recording needs --cpp-scenario with real seeded scene identities');
      }
    }
    if (options.flow === 'app-store-campaign') {
      assertIosCampaignCaptureReady(
        options,
        backendSession?.capture,
        backendSession ? readIosCampaignBoards(backendSession.fixturesDir) : [],
      );
      if (!backendSession) {
        throw new Error('Regular campaign requires a verified fixture backend');
      }
      options.iosCampaignPrimaryCapture = readIosCampaignPrimaryCapture(
        backendSession.fixturesDir,
        parseScreenshotBoardSelectors(options.boards ?? backendSession.capture?.boards.join('|') ?? '')[0] ?? '',
        readIosCampaignBoards(backendSession.fixturesDir),
      );
      if (screenshotDevices.some((device) => !isIpadScreenshotDevice(device))) {
        options.iosCampaignPhoneBoards = readIosCampaignPhoneBoards(
          backendSession.fixturesDir,
          parseScreenshotBoardSelectors(options.boards ?? backendSession.capture?.boards.join('|') ?? ''),
          readIosCampaignBoards(backendSession.fixturesDir),
        );
      }
    }
    const status = runIosLocales(options, appPath, screenshotDevices, localeTargets, backendSession);
    if (status !== 0) {
      return status;
    }
    if (backendSession?.mode === 'record' && !reportRecordingSummary(backendSession)) {
      return 1;
    }
    return 0;
  } finally {
    stopScreenshotBackend(backendSession);
    stopReadinessServer(readinessServer);
  }
}

function runIosLocales(
  options: ScreenshotOptions,
  appPath: string,
  screenshotDevices: readonly IosScreenshotDevice[],
  localeTargets: readonly AppStoreLocaleTarget[],
  backendSession: ScreenshotBackendSession | null,
): number {
  for (let localeIndex = 0; localeIndex < localeTargets.length; localeIndex++) {
    if (localeIndex > 0 && !waitForPortToClose(METRO_PORT)) {
      console.error(`${LOG} FAILED: Metro port ${METRO_PORT} did not close after the previous locale run.`);
      return 1;
    }
    const localeTarget = localeTargets[localeIndex];
    const metroEnv = captureMetroRuntimeEnv(
      buildScreenshotSessionEnv(options, process.env, localeTarget.appLocale, backendSession),
      MOBILE_DIR,
    );
    console.log(
      `${LOG} Starting Metro on ${METRO_PORT} (backend=${options.backend}, theme=${options.theme}, flow=${options.flow}, locale=${localeTarget.appLocale}${options.variant ? `, variant=${options.variant}` : ''}${options.fixtures !== 'off' ? `, fixtures=${options.fixtures}` : ''})...`,
    );
    const metro = startMetro(metroEnv);
    try {
      if (!waitForMetro()) {
        console.error(`${LOG} FAILED: Metro did not become ready on port ${METRO_PORT}.`);
        return 1;
      }
      prewarmMetroBundle();
      for (const screenshotDevice of screenshotDevices) {
        const status = captureIosDevice(options, screenshotDevice, appPath, localeTarget, backendSession);
        if (status !== 0) {
          return status;
        }
      }
    } finally {
      stopMetro(metro);
    }
  }

  return 0;
}

/**
 * Resolve the Boardsesh.app to install: a prebuilt/cached one (--app-path, the CI
 * common path) or a freshly built Debug simulator app (local one-command DX).
 */
export function resolveAppPath(options: ScreenshotOptions): string {
  if (options.appPath) {
    if (!existsSync(options.appPath)) {
      throw new Error(`--app-path not found: ${options.appPath}`);
    }
    // A dev-client bakes its Metro URL in at build time. Handed one built for a
    // different port, the app silently attaches to whatever Metro owns that port
    // — a developer's own dev server, serving a bundle with no screenshot mode —
    // and the run dies much later at "did not reach the home screen" with no hint
    // why. Fail here instead, where the remedy is obvious.
    validateIosAppLauncherUrl(options.appPath);
    return options.appPath;
  }
  console.log(`${LOG} No --app-path given; building a Debug simulator app (slow — CI passes a cached .app)...`);
  const status = runInherit('tsx', [BUILD_SIM_APP_SCRIPT, '--', '--app-out', APP_CACHE_DIR], process.env);
  if (status !== 0) {
    throw new Error(`simulator app build failed (exit ${status})`);
  }
  const built = join(APP_CACHE_DIR, 'Boardsesh.app');
  if (!existsSync(built)) {
    throw new Error(`build reported success but ${built} is missing`);
  }
  return built;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  let options: ScreenshotOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  // --devices (the iOS device matrix) and --locales (the iOS locale matrix) only
  // feed runIos; runAndroid captures the single --device into one en-US tree. Warn
  // if they were passed for an android-only run so they don't look silently
  // honoured. (`--platform all` still runs iOS, which does consume them.)
  if (options.platform === 'android') {
    const ignoredIosFlags = ['--devices', '--locales'].filter((flag) => argv.includes(flag));
    if (ignoredIosFlags.length > 0) {
      console.warn(
        `${LOG} ${ignoredIosFlags.join(' and ')} only affect iOS captures and are ignored for --platform android; ` +
          `use --device to pick the Android device.`,
      );
    }
  }

  const platforms: Array<'ios' | 'android'> = options.platform === 'all' ? ['ios', 'android'] : [options.platform];

  for (const platform of platforms) {
    const status =
      options.flow === 'smoke'
        ? runSmoke(options, platform)
        : runPlatform(options, platform, !argv.includes('--fixtures'));
    if (status !== 0) {
      return status;
    }
  }

  return 0;
}

/** Resolve each platform separately so an all-platform run cannot move Android onto the iOS fixture. */
export function resolvePlatformScreenshotOptions(
  options: ScreenshotOptions,
  platform: 'ios' | 'android',
  useFixtureDefaults = false,
): ScreenshotOptions {
  const fixtures =
    platform === 'ios' && options.flow === 'app-store' && useFixtureDefaults ? 'replay' : options.fixtures;
  return {
    ...options,
    platform,
    fixtures,
    flow:
      platform === 'ios' && options.flow === 'app-store' && fixtures === 'replay' ? 'app-store-campaign' : options.flow,
  };
}

export function screenshotFixtureReference(options: ScreenshotOptions): string {
  if (options.cpp && options.cpp !== 'all') {
    const reference = readCppPage(options.cpp).fixtureReference;
    if (!reference) {
      throw new Error(
        `CPP ${options.cpp} needs a verified fixtureReference; record and pin its own complete capture first`,
      );
    }
    return reference;
  }
  if (
    options.platform === 'ios' &&
    (options.flow === 'app-store' || options.flow === 'app-store-campaign') &&
    options.fixtures === 'replay'
  ) {
    return IOS_CAMPAIGN_FIXTURE_REFERENCE;
  }
  return FIXTURE_SNAPSHOT_REFERENCE;
}

/** Only derived thumbnail pixels in this simulator's app group are disposable. */
export function clearNativeCaptureThumbnails(container: string): void {
  const directory = join(container, 'thumbnails');
  if (!existsSync(directory)) {
    return;
  }
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.webp')) {
      rmSync(join(directory, entry.name));
    }
  }
}

function endNativeActivityCapture(deviceId: string, captureDir: string): void {
  const flow = join(captureDir, 'end-native-activity.yaml');
  writeFileSync(
    flow,
    `appId: ${APP_ID}\n---\n- openLink: com.boardsesh.app://dev/stories/native-live-activity?end=1&shot=${Date.now()}\n- tapOn:\n    text: Open\n    optional: true\n`,
  );
  const boundary = snapshotCaptureLogs([METRO_LOG_PATH, IOS_DEVICE_LOG_PATH], IOS_DEVICE_LOG_PATH);
  const status = runIosScreenshotMaestro(['--device', deviceId, 'test', flow], { deviceId, cpp: false, captureDir });
  if (status !== 0 || !waitForCaptureLogLine((line) => line.includes('[stories] native ended'), boundary, 15)) {
    throw new Error('Native activity cleanup was not confirmed');
  }
}

/** Wait for the real native thumbnail cache, then expand ActivityKit before capturing pixels. */
function prepareNativeActivityCapture(
  deviceId: string,
  board: string,
  offset: number,
  captureDir: string,
  nativeBoundary: readonly CaptureLogBoundary[],
): void {
  const line = waitForCaptureLogLine(
    (candidate) =>
      candidate.includes(`[stories] native started ${board} `) ||
      candidate.includes('[stories] error native-live-activity'),
    [{ path: METRO_LOG_PATH, offset }, ...nativeBoundary],
    30,
  );
  const filename = line?.match(/\[stories\] native started [a-z0-9-]+ ([A-Za-z0-9-]+-classic\.webp)/)?.[1];
  if (!filename) {
    throw new Error(line ?? 'Native activity did not initialize');
  }
  const container = runCapture('xcrun', ['simctl', 'get_app_container', deviceId, APP_ID, 'group.com.boardsesh.app']);
  if (container.status !== 0 || !container.stdout.trim()) {
    throw new Error('Native activity app-group container unavailable');
  }
  const thumbnail = join(container.stdout.trim(), 'thumbnails', filename);
  const deadline = Date.now() + 30000;
  while ((!existsSync(thumbnail) || statSync(thumbnail).size === 0) && Date.now() < deadline) {
    runCapture('sleep', ['0.25']);
  }
  if (!existsSync(thumbnail) || statSync(thumbnail).size === 0) {
    throw new Error(`Native activity thumbnail did not load: ${filename}`);
  }
  const flow = join(captureDir, 'expand-native-activity.yaml');
  writeFileSync(
    flow,
    [
      `appId: ${APP_ID}`,
      '---',
      '- pressKey: home',
      '- longPressOn:',
      '    point: "50%,3%"',
      '- waitForAnimationToEnd:',
      '    timeout: 5000',
    ].join('\n') + '\n',
  );
  if (runIosScreenshotMaestro(['--device', deviceId, 'test', flow], { deviceId, cpp: true, captureDir }) !== 0) {
    throw new Error('Could not expand the native Live Activity');
  }
}

/** Visual captures load only injected view props; the smoke runner retains real application providers. */
function runVisualStories(options: ScreenshotOptions, platform: 'ios' | 'android'): number {
  if (!commandExists(platform === 'ios' ? 'xcrun' : 'adb')) {
    if (platform === 'ios') {
      console.log(`${LOG} Skipped: iOS simulator tooling is unavailable.`);
      return 0;
    }
    throw new Error('Android platform tooling (adb) is unavailable');
  }
  if (!commandExists('maestro')) {
    throw new Error(`Maestro not found. ${MAESTRO_INSTALL_HINT}`);
  }
  if (portInUse(METRO_PORT)) {
    throw new Error(`Metro port ${METRO_PORT} is already occupied`);
  }
  const iosDevices =
    platform === 'ios'
      ? resolveIosScreenshotDevices(options.devices, options.orientation).filter(
          (device) => !options.cpp || !isDuoScreenshotDevice(device),
        )
      : [];
  const androidId = platform === 'android' ? resolveAndroidDeviceId() : null;
  if (platform === 'android' && !androidId) {
    throw new Error('No ready Android emulator');
  }
  const appPath =
    platform === 'ios' ? resolveAppPath(options) : ensureAndroidApk({ appPath: options.appPath ?? undefined });
  const localeTargets =
    platform === 'ios'
      ? resolveAppStoreLocaleTargets(options.appLocales)
      : [{ appLocale: 'en-US' as const, appStoreLocales: [] }];
  const variant = (options.variant ?? (platform === 'ios' ? 'liquidGlass' : 'material')) as StoryVariant;
  const storySourceSha256 = options.cpp ? cppStorySourceSha256() : undefined;
  const storyEnv = buildStoryEnv(process.env);
  const metroEnv = platform === 'ios' ? captureMetroRuntimeEnv(storyEnv, MOBILE_DIR) : storyEnv;
  const metro = startMetro(metroEnv);
  let nativeBackend: ScreenshotBackendSession | null = null;
  try {
    if (!waitForMetro()) {
      throw new Error('Story Metro did not become ready');
    }
    prewarmMetroBundle(platform);
    const devices =
      platform === 'ios'
        ? iosDevices.map((descriptor) => ({ descriptor, device: findOrCreateIosDevice(descriptor) }))
        : [{ descriptor: null, device: { udid: androidId!, name: androidDeviceName(options), state: 'Booted' } }];
    for (const { descriptor, device } of devices) {
      const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-view-stories-'));
      let succeeded = false;
      let hingeLog: string | null = null;
      let nativeActivityStarted = false;
      let deviceLogStream: ChildProcess | null = null;
      const reportDirectories = descriptor ? iosDiagnosticReportDirectories(device.udid) : [];
      const reportBaseline = snapshotIosDiagnosticReports(reportDirectories);
      const preserveNativeFailure = () => {
        // Collect while this simulator and app are still alive. Post-job log
        // collection runs after shutdown and otherwise loses launch failures.
        if (descriptor && process.env.SCREENSHOT_DEBUG_DIR) {
          try {
            const diagnosticDir = preserveIosCaptureDiagnostics({
              udid: device.udid,
              debugDir: process.env.SCREENSHOT_DEBUG_DIR,
              nativeLogPath: IOS_DEVICE_LOG_PATH,
              reportDirectories,
              baseline: reportBaseline,
              runCommand: (args) => runCapture('xcrun', args, undefined, 15000),
            });
            const launchLog = join(captureDir, 'ios-launch.json');
            if (existsSync(launchLog)) {
              copyFileSync(launchLog, join(diagnosticDir, 'ios-launch.json'));
            }
            runCapture(
              'xcrun',
              ['simctl', 'io', device.udid, 'screenshot', join(diagnosticDir, 'failure-screen.png')],
              undefined,
              15000,
            );
          } catch (error) {
            console.error(
              `${LOG} Story native diagnostic collection failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      };
      try {
        if (descriptor) {
          bootDevice(device);
          deviceLogStream = startIosDeviceLogStream(device.udid, IOS_CAPTURE_LOG_PREDICATE);
          if (usesDuoStoreFlow(options, descriptor)) {
            hingeLog = prepareDuoHinge(device.udid);
          }
          applyCleanStatusBar(device.udid);
          if (runCapture('xcrun', ['simctl', 'install', device.udid, appPath]).status !== 0) {
            throw new Error('Story app install failed');
          }
          runCapture('xcrun', ['simctl', 'terminate', device.udid, APP_ID]);
        } else {
          installDevClient('adb', device.udid, appPath);
          connectDevClient('adb', device.udid, []);
          applyCleanAndroidStatusBar(device.udid);
        }
        const readinessPaths = descriptor ? [METRO_LOG_PATH, IOS_DEVICE_LOG_PATH] : [METRO_LOG_PATH];
        let rootBoundary = snapshotCaptureLogs(readinessPaths, descriptor ? IOS_DEVICE_LOG_PATH : undefined);
        const launchStoryApp = () => {
          const launchArgs = iosSimulatorLaunchArgs(device.udid);
          const launchResult = runCapture('xcrun', launchArgs, simulatorLaunchEnv());
          writeFileSync(
            join(captureDir, 'ios-launch.json'),
            JSON.stringify({ args: launchArgs, ...launchResult }, null, 2),
          );
          if (launchResult.status !== 0) {
            throw new Error(`Story app launch failed: ${launchResult.stderr}`);
          }
        };
        if (descriptor) {
          launchStoryApp();
        } else {
          launchDevClient('adb', device.udid);
        }
        const waitForRoot = () => waitForCaptureLogLine(isStoryRootReadyLine, rootBoundary, 120) !== null;
        const rootReady = descriptor
          ? waitForIosCaptureReady({
              waitReady: waitForRoot,
              beforeRetry: (attempt) => {
                preserveNativeFailure();
                console.log(`${LOG} Story root not ready; terminating and re-launching (attempt ${attempt}/3)...`);
              },
              relaunch: () => {
                if (runCapture('xcrun', ['simctl', 'terminate', device.udid, APP_ID]).status !== 0) {
                  throw new Error('Could not stop the previous story process');
                }
                rootBoundary = snapshotCaptureLogs(readinessPaths, descriptor ? IOS_DEVICE_LOG_PATH : undefined);
                launchStoryApp();
              },
            })
          : waitForRoot();
        if (!rootReady) {
          throw new Error('Isolated story root did not become ready after bounded launch attempts');
        }
        for (const localeTarget of localeTargets) {
          const passes: Array<{ captures: VisualStoryCapture[]; inner: boolean }> = [];
          if (options.cpp && options.cpp !== 'all') {
            passes.push({
              captures: cppStoryCaptures(
                readCppPage(options.cpp),
                descriptor && isIpadScreenshotDevice(descriptor) ? 'ipad' : 'phone',
              ),
              inner: false,
            });
          } else if (descriptor && usesDuoStoreFlow(options, descriptor)) {
            passes.push({ captures: readVisualStoryCaptures(join(MAESTRO_DIR, 'app-store-duo.yaml')), inner: false });
            passes.push({ captures: readVisualStoryCaptures(join(MAESTRO_DIR, DUO_INNER_FLOW_FILE)), inner: true });
          } else if (descriptor && options.flow === 'app-store-campaign' && !isIpadScreenshotDevice(descriptor)) {
            passes.push({
              captures: IOS_CAMPAIGN_CAPTURE_NAMES.map((filename) => ({
                name: filename.replace(/\.png$/, ''),
                storyId: storyForCaptureName(filename),
              })),
              inner: false,
            });
          } else {
            const flow = descriptor ? iosSourceFlowFile(options, descriptor) : flowFileForPlatform(options, 'android');
            passes.push({ captures: readVisualStoryCaptures(flow), inner: false });
          }
          for (const pass of passes) {
            if (hingeLog) {
              setDuoPose(device.udid, pass.inner ? 'open' : 'closed', hingeLog);
            }
            for (const capture of pass.captures) {
              if (capture.nativeActivityBoard && !descriptor) {
                throw new Error('Native Live Activity captures require iOS');
              }
              if (capture.nativeActivityBoard && !nativeBackend) {
                nativeBackend = startScreenshotBackend({ ...options, fixtures: 'replay' });
              }
              if (capture.nativeActivityBoard) {
                // End the activity and stop its process before evicting pixels:
                // endSession alone does not cancel native thumbnail tasks.
                endNativeActivityCapture(device.udid, captureDir);
                if (runCapture('xcrun', ['simctl', 'terminate', device.udid, APP_ID]).status !== 0) {
                  throw new Error('Could not stop the previous native thumbnail producer');
                }
                const container = runCapture('xcrun', [
                  'simctl',
                  'get_app_container',
                  device.udid,
                  APP_ID,
                  'group.com.boardsesh.app',
                ]);
                if (container.status !== 0 || !container.stdout.trim()) {
                  throw new Error('Native activity app-group container unavailable');
                }
                clearNativeCaptureThumbnails(container.stdout.trim());
                const restartBoundary = snapshotCaptureLogs(
                  readinessPaths,
                  descriptor ? IOS_DEVICE_LOG_PATH : undefined,
                );
                if (
                  runCapture('xcrun', iosSimulatorLaunchArgs(device.udid), simulatorLaunchEnv()).status !== 0 ||
                  !waitForCaptureLogLine(isStoryRootReadyLine, restartBoundary, 120)
                ) {
                  throw new Error('Story root did not restart for a fresh native capture');
                }
              }
              const route = capture.nativeActivityBoard
                ? `dev/stories/native-live-activity?board=${capture.nativeActivityBoard}&server=${encodeURIComponent(`http://localhost:${nativeBackend!.port}`)}&shot=${Date.now()}`
                : `${storyRoute({ id: capture.storyId, theme: options.theme, variant, renderMode: options.renderMode ?? 'aura' })}&locale=${localeTarget.appLocale}`;
              const flowFile = join(captureDir, 'navigate-story.yaml');
              writeFileSync(
                flowFile,
                descriptor
                  ? iosStoryNavigationFlow(
                      APP_ID,
                      `com.boardsesh.app://${route}`,
                      pass.inner ? 'LANDSCAPE_LEFT' : descriptor.orientation,
                    )
                  : [
                      `appId: ${ANDROID_DEV_PACKAGE}`,
                      '---',
                      `- openLink: com.boardsesh.app://${route}`,
                      '- tapOn:',
                      '    text: Open',
                      '    optional: true',
                    ].join('\n') + '\n',
              );
              const offset = metroLogOffset(METRO_LOG_PATH);
              const nativeBoundary = descriptor ? snapshotCaptureLogs([IOS_DEVICE_LOG_PATH], IOS_DEVICE_LOG_PATH) : [];
              const args = ['--device', device.udid, 'test', flowFile];
              const status = descriptor
                ? runIosScreenshotMaestro(args, { deviceId: device.udid, cpp: false, captureDir })
                : runInherit('maestro', args, process.env, captureDir);
              if (status !== 0) {
                throw new Error(`Story navigation failed for ${capture.storyId}`);
              }
              if (capture.nativeActivityBoard) {
                nativeActivityStarted = true;
                prepareNativeActivityCapture(
                  device.udid,
                  capture.nativeActivityBoard,
                  offset,
                  captureDir,
                  nativeBoundary,
                );
              } else {
                settleAfterStory(capture.storyId, METRO_LOG_PATH, offset, 0, LOG, nativeBoundary);
              }
              const path = join(captureDir, `${capture.name}.png`);
              if (descriptor) {
                const captureStatus = hingeLog
                  ? captureDuoDisplay(device.udid, pass.inner ? 'open' : 'closed', path)
                  : runCapture('xcrun', ['simctl', 'io', device.udid, 'screenshot', path]).status;
                if (captureStatus !== 0) {
                  throw new Error(`Native screenshot failed for ${capture.name}`);
                }
                if (hingeLog && !pngIsLit(path)) {
                  throw new Error(`Duo display is dark for ${capture.name}`);
                }
              } else {
                const descriptor = openSync(path, 'w');
                try {
                  const result = spawnSync('adb', ['-s', device.udid, 'exec-out', 'screencap', '-p'], {
                    stdio: ['ignore', descriptor, 'inherit'],
                  });
                  if (result.status !== 0) {
                    throw new Error(`Android screenshot failed for ${capture.name}`);
                  }
                } finally {
                  closeSync(descriptor);
                }
              }
              if (
                capture.nativeActivityBoard &&
                runCapture('vp', ['exec', 'tsx', 'scripts/assert-native-island-capture.ts', path]).status !== 0
              ) {
                throw new Error('The native screenshot does not contain the expanded Dynamic Island');
              }
              if (!existsSync(path) || statSync(path).size < 1000) {
                throw new Error(`Empty screenshot: ${capture.name}`);
              }
            }
          }
          if (descriptor && !hingeLog && normalizeCapturedIosScreenshots(captureDir, descriptor) !== 0) {
            throw new Error('Screenshot orientation normalization failed');
          }
          const duplicates = findDuplicateScreenshotGroups(captureDir);
          if (duplicates.length) {
            throw new Error(`Duplicate screenshots: ${duplicates.map((group) => group.join(' = ')).join('; ')}`);
          }
          if (options.cpp && options.cpp !== 'all') {
            writeFileSync(
              join(captureDir, 'cpp-capture.json'),
              JSON.stringify(
                createCppStoryCapture(
                  {
                    target: options.cpp,
                    sourceSha256: storySourceSha256!,
                    locale: localeTarget.appLocale,
                    device: deviceSlug(device.name),
                    theme: options.theme,
                    variant,
                    renderMode: options.renderMode ?? 'aura',
                  },
                  captureDir,
                ),
              ),
            );
          }
          const saved = collectScreenshots(
            captureDir,
            platform,
            device.name,
            localeTarget.appStoreLocales,
            options.flow === 'app-store' || options.flow === 'app-store-campaign' || !!options.cpp,
            options.cpp ? OUTPUT_ROOT : outputRootForFlow(options.flow),
            options.cpp && options.cpp !== 'all' ? options.cpp : undefined,
          );
          if (!saved.length) {
            throw new Error('No story captures were saved');
          }
          console.log(`${LOG} Saved ${saved.length} view screenshots for ${device.name} / ${localeTarget.appLocale}`);
        }
        succeeded = true;
      } finally {
        if (descriptor && nativeActivityStarted) {
          try {
            endNativeActivityCapture(device.udid, captureDir);
          } catch (error) {
            console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        try {
          if (!succeeded) {
            preserveNativeFailure();
            preserveFailedRunArtifacts(captureDir);
          }
        } finally {
          deviceLogStream?.kill('SIGTERM');
        }
        rmSync(captureDir, { recursive: true, force: true });
        if (descriptor) {
          if (hingeLog) {
            setDuoPose(device.udid, 'closed', hingeLog);
          }
          clearStatusBar(device.udid);
          if (options.shutdown) {
            runCapture('xcrun', ['simctl', 'shutdown', device.udid]);
          }
        } else {
          clearAndroidStatusBar(device.udid);
        }
      }
    }
    return 0;
  } finally {
    stopMetro(metro);
    stopScreenshotBackend(nativeBackend);
  }
}

function runPlatform(
  originalOptions: ScreenshotOptions,
  platform: 'ios' | 'android',
  useFixtureDefaults: boolean,
): number {
  const options = resolvePlatformScreenshotOptions(originalOptions, platform, useFixtureDefaults);
  if (options.cpp === 'all') {
    for (const target of CPP_TARGETS) {
      const status = runPlatform({ ...options, cpp: target }, platform, false);
      if (status !== 0) {
        return status;
      }
    }
    return 0;
  }
  if (options.cpp) {
    options.boards = [...readCppPage(options.cpp).heroBoards, ...readCppPage(options.cpp).otherBoards]
      .map((board) => board.selector)
      .join('|');
  }
  try {
    if (options.flow !== 'smoke') {
      return runVisualStories(options, platform);
    }
    return platform === 'ios' ? runIos(options) : runAndroid(options);
  } catch (error) {
    console.error(`${LOG} FAILED: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

/**
 * One smoke attempt, plus the single fresh-boot retry a launch crash earns, then
 * the result file. Every other failure class is final on the first attempt: a
 * retry there would hide exactly what the gate exists to report.
 */
function runSmoke(options: ScreenshotOptions, platform: 'ios' | 'android'): number {
  const attempt = (): number => {
    const judgedBefore = smokeAttempts.length;
    const status = runPlatform(options, platform, false);
    // A failure that never reached judgeSmokeAttempt happened before the app
    // launched (no device, a failed install, a port in use).
    if (status !== 0 && smokeAttempts.length === judgedBefore) {
      smokeAttempts.push({
        failureClass: 'setup',
        problems: ['the run failed before the app launched; see the FAILED line above.'],
        pings: [],
      });
    }
    return status;
  };

  let status = attempt();
  if (status !== 0 && shouldRetrySmoke(smokeAttempts)) {
    console.warn(`${LOG} The app died natively at launch with no replay miss; retrying once from a fresh boot.`);
    try {
      freshBootForSmokeRetry(options);
      status = attempt();
    } catch (error) {
      console.error(`${LOG} FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  writeSmokeResult(platform);
  return status;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
