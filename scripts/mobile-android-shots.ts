import { migrateCaptureRoute } from './lib/retired-capture';
/// <reference types="node" />

/**
 * Quick Android-emulator screenshots of the live RN app (packages/mobile/).
 *
 * Boots an emulator (arm64 on Apple silicon, x86_64 elsewhere), installs a cached
 * dev-client APK, starts Metro, wires `adb reverse` so the emulator reaches it,
 * launches the app, and captures screens with `adb exec-out screencap`. The cached
 * APK carries no JS — it loads from Metro — so JS changes show up without a rebuild.
 *
 * Usage:
 *   vp run mobile:android-shots                       # boot + install + Metro + launch, then hold Metro
 *   vp run mobile:android-shots -- --to climbs --label climbs --shutdown   # one-shot: boot, shoot, tear down
 *   vp run mobile:android-shots -- screenshot --to board-view --label board   # shoot a running emulator
 *   vp run mobile:android-shots -- screenshot --story <id> --theme light    # shoot a dev story (docs/mobile/mobile-stories.md)
 *   vp run mobile:android-shots -- navigate --to discover                  # deep-link only
 *   vp run mobile:android-shots -- --flow app-store                        # run the Maestro flow
 *   vp run mobile:android-shots -- shutdown                                # stop emulator + Metro + readiness server
 *
 * Screenshots land in .boardsesh/android-screenshots/NN-<label>.png (absolute paths
 * printed). Auto-login (prod test account) is on by default via EXPO_PUBLIC_SCREENSHOT_MODE;
 * pass --no-screenshot-mode for the plain app, and set SCREENSHOT_USER_PASSWORD for the
 * prod test account (the seeded test/test pair only exists on --backend local).
 *
 * `--story`, `--theme`, `--variant`, `--watch`/`--no-watch` and `--metro-log`
 * work as in scripts/mobile-ios-shots.ts: a story waits for its
 * `[stories] ready <id>` line in the Metro log instead of the fixed settle, and
 * the holding `run` starts Metro with file watching on.
 *
 * Recommended agent flow: run the bare command in the background (it holds Metro),
 * then use the `screenshot`/`navigate` subcommands in the foreground to grab shots.
 */

import { type ChildProcess, spawnSync } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { commandExists, runCapture, runInherit, sleepSeconds } from './lib/exec';
import { DEFAULT_SCREENSHOT_FIXTURES_DIR } from './lib/screenshot-fixtures';
import { adbPath, androidEnv, ensureAndroidSdk, resolveAndroidHome } from './lib/android-sdk';
import { bootEmulator, resolveRunningEmulator, shutdownEmulator } from './lib/android-emulator';
import { ANDROID_DEV_PACKAGE, ANDROID_SCHEME } from './lib/android-app';
import { ensureAndroidApk } from './mobile-android-apk';
import {
  METRO_PORT,
  SCREENSHOT_READY_PORT,
  listeningPids,
  portInUse,
  metroLogOffset,
  waitForMetroLogLine,
  metroLogPathForPort,
  shotsMetroWatch,
  stopMetro,
} from './lib/metro-dev-server';
import {
  STORY_THEMES,
  STORY_VARIANTS,
  type StoryTheme,
  type StoryVariant,
  applyStoryOptions,
  assertStoryId,
  resolveMetroLogPath,
  settleAfterStory,
  buildStoryEnv,
  isStoryRootReadyLine,
} from './lib/mobile-stories';
import {
  connectDevClient,
  installDevClient,
  launchDevClient,
  launchDevClientToHome,
  startMetroForDevClient,
  stopDevClientSession,
  type DevClientSession,
} from './lib/android-dev-client';
import {
  DEFAULT_USER_EMAIL,
  DEFAULT_USER_PASSWORD,
  androidShotsReversePorts,
  type ScreenshotOptions,
  applyCleanAndroidStatusBar,
  buildScreenshotEnv,
  clearAndroidStatusBar,
  deviceSlug,
} from './mobile-screenshots';

const LOG = '[mobile:android-shots]';
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAESTRO_DIR = join(ROOT_DIR, 'packages', 'mobile', '.maestro');
const DEFAULT_OUT_DIR = join(ROOT_DIR, '.boardsesh', 'android-screenshots');

// Ordinary application routes. Capture-specific aliases migrate to view stories.
const SCREEN_ROUTES: Record<string, string> = {
  home: 'home',
  climbs: 'climbs',
  discover: 'discover',
  profile: 'profile',
  record: 'record',
};

type ShotsCommand = 'run' | 'screenshot' | 'navigate' | 'shutdown';

interface ShotsOptions {
  command: ShotsCommand;
  /** Screen name (SCREEN_ROUTES key) or a raw deep-link route. */
  to: string | null;
  label: string | null;
  outDir: string;
  /** Tear down emulator + Metro after the run instead of holding Metro alive. */
  shutdown: boolean;
  /** Inject EXPO_PUBLIC_SCREENSHOT_MODE (auto-login, locked theme) into the Metro bundle. */
  screenshotMode: boolean;
  flow: 'app-store' | 'onboarding' | 'help' | null;
  buildLocal: boolean;
  apkTag: string | null;
  appPath: string | null;
  backend: 'prod' | 'local';
  settleSeconds: number;
  headless: boolean;
  /** Dev story id; sets `to` to its route and waits for its ready line instead of the settle. */
  story: string | null;
  theme: StoryTheme | null;
  variant: StoryVariant | null;
  /** Metro file watching for `run`; null = on while holding Metro, off for `--shutdown`. */
  watch: boolean | null;
  /** Metro log to watch for story lines (default: see resolveMetroLogPath). */
  metroLog: string | null;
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

export function parseShotsArgs(argv: readonly string[]): ShotsOptions {
  const args = argv.filter((argument) => argument !== '--');
  const options: ShotsOptions = {
    command: 'run',
    to: null,
    label: null,
    outDir: DEFAULT_OUT_DIR,
    shutdown: false,
    screenshotMode: true,
    flow: null,
    buildLocal: false,
    apkTag: null,
    appPath: null,
    backend: 'prod',
    settleSeconds: 3,
    headless: true,
    story: null,
    theme: null,
    variant: null,
    watch: null,
    metroLog: null,
  };

  let index = 0;
  if (args[index] && !args[index].startsWith('--')) {
    const sub = args[index];
    if (sub === 'screenshot' || sub === 'shot') {
      options.command = 'screenshot';
    } else if (sub === 'navigate' || sub === 'nav') {
      options.command = 'navigate';
    } else if (sub === 'shutdown') {
      options.command = 'shutdown';
    } else if (sub === 'run') {
      options.command = 'run';
    } else {
      throw new Error(`Unknown subcommand: ${sub} (expected screenshot | navigate | shutdown)`);
    }
    index++;
  }

  for (; index < args.length; index++) {
    const flag = args[index];
    const value = args[index + 1];
    switch (flag) {
      case '--to':
        options.to = expectValue(flag, value);
        index++;
        break;
      case '--label':
        options.label = expectValue(flag, value);
        index++;
        break;
      case '--out':
        options.outDir = resolve(expectValue(flag, value));
        index++;
        break;
      case '--flow':
        options.flow = expectEnum(flag, value, ['app-store', 'onboarding', 'help']) as
          | 'app-store'
          | 'onboarding'
          | 'help';
        index++;
        break;
      case '--backend':
        options.backend = expectEnum(flag, value, ['prod', 'local']) as 'prod' | 'local';
        index++;
        break;
      case '--apk-tag':
        options.apkTag = expectValue(flag, value);
        index++;
        break;
      case '--app-path':
        options.appPath = resolve(expectValue(flag, value));
        index++;
        break;
      case '--settle': {
        const seconds = Number(expectValue(flag, value));
        if (!Number.isFinite(seconds) || seconds < 0) {
          throw new Error('--settle requires a non-negative number');
        }
        options.settleSeconds = seconds;
        index++;
        break;
      }
      case '--build-local':
        options.buildLocal = true;
        break;
      case '--shutdown':
        options.shutdown = true;
        break;
      case '--keep-alive':
        options.shutdown = false;
        break;
      case '--no-screenshot-mode':
        options.screenshotMode = false;
        break;
      case '--windowed':
        options.headless = false;
        break;
      case '--story':
        options.story = assertStoryId(expectValue(flag, value));
        index++;
        break;
      case '--theme':
        options.theme = expectEnum(flag, value, STORY_THEMES) as StoryTheme;
        index++;
        break;
      case '--variant':
        options.variant = expectEnum(flag, value, STORY_VARIANTS) as StoryVariant;
        index++;
        break;
      case '--watch':
        options.watch = true;
        break;
      case '--no-watch':
        options.watch = false;
        break;
      case '--metro-log':
        options.metroLog = resolve(expectValue(flag, value));
        index++;
        break;
      default:
        throw new Error(`Unknown argument: ${flag}`);
    }
  }

  migrateCaptureRoute(options);
  applyStoryOptions(options);
  return options;
}

/**
 * Navigate to `options.to`, then wait for a story's ready line (offset taken
 * before the intent fires) or the fixed settle for everything else.
 */
function navigateAndSettle(serial: string, env: NodeJS.ProcessEnv, options: ShotsOptions, metroLogPath: string): void {
  if (!options.to) {
    return;
  }
  const offset = metroLogOffset(metroLogPath);
  navigate(serial, env, options.to);
  if (options.story) {
    settleAfterStory(options.story, metroLogPath, offset, options.settleSeconds, LOG);
  } else {
    sleepSeconds(options.settleSeconds);
  }
}

/** Put the cache SDK on PATH so reused helpers that call bare `adb` resolve it. */
function applyAndroidPath(env: NodeJS.ProcessEnv): void {
  process.env.PATH = env.PATH;
  process.env.ANDROID_HOME = env.ANDROID_HOME;
  process.env.ANDROID_SDK_ROOT = env.ANDROID_SDK_ROOT;
  if (env.JAVA_HOME) {
    process.env.JAVA_HOME = env.JAVA_HOME;
  }
}

function adb(serial: string, args: string[], env: NodeJS.ProcessEnv) {
  return runCapture(adbPath(resolveAndroidHome()), ['-s', serial, ...args], { env });
}

// Conservative allowlist of deep-link route characters. The route is single-quoted
// into an `adb shell` command string, so reject anything that could break out of the
// quotes or inject device-shell commands (a raw `--to` is user-controlled).
const SAFE_ROUTE = /^[A-Za-z0-9?=&_.:/%-]+$/;

/** Fire a VIEW intent for a deep link. The URL is single-quoted for the device shell. */
function navigate(serial: string, env: NodeJS.ProcessEnv, screen: string): void {
  const route = SCREEN_ROUTES[screen] ?? screen;
  if (!SAFE_ROUTE.test(route)) {
    throw new Error(`Unsafe --to route: ${route} (allowed: ${SAFE_ROUTE.source})`);
  }
  const url = `${ANDROID_SCHEME}://${route}`;
  console.log(`${LOG} Navigating to ${url}`);
  adb(serial, ['shell', `am start -a android.intent.action.VIEW -d '${url}'`], env);
}

function nextIndex(outDir: string): number {
  if (!existsSync(outDir)) {
    return 0;
  }
  const indices = readdirSync(outDir)
    .map((file) => /^(\d+)-/.exec(file)?.[1])
    .filter((found): found is string => Boolean(found))
    .map(Number);
  return indices.length > 0 ? Math.max(...indices) + 1 : 0;
}

function captureScreenshot(serial: string, env: NodeJS.ProcessEnv, label: string, outDir: string): string {
  mkdirSync(outDir, { recursive: true });
  const index = String(nextIndex(outDir)).padStart(2, '0');
  const file = join(outDir, `${index}-${deviceSlug(label)}.png`);
  // exec-out streams raw PNG bytes (no on-device file, no CRLF mangling) — correct
  // on a headless `-no-window` emulator. Write straight to the file descriptor.
  const fd = openSync(file, 'w');
  try {
    const result = spawnSync(adbPath(resolveAndroidHome()), ['-s', serial, 'exec-out', 'screencap', '-p'], {
      stdio: ['ignore', fd, 'inherit'],
      env,
    });
    if (result.status !== 0) {
      throw new Error(`adb screencap exited ${result.status ?? 'null'}`);
    }
  } finally {
    closeSync(fd);
  }
  if (!existsSync(file) || statSync(file).size < 1000) {
    throw new Error('screencap produced an empty image');
  }
  return file;
}

function runMaestroFlow(serial: string, options: ShotsOptions, env: NodeJS.ProcessEnv): void {
  if (!commandExists('maestro')) {
    throw new Error('Maestro is not on PATH; install it (https://maestro.mobile.dev) to use --flow.');
  }
  // Resolve by flow NAME rather than a two-way ternary, so a new flow (`help`)
  // picks up its own YAML instead of silently running the store flow. Android
  // variants come first where they exist; `help` has only the shared iPhone
  // flow, and its deep links drive Android the same way.
  const flowName = options.flow ?? 'app-store';
  const androidFlowFile = join(MAESTRO_DIR, `${flowName}-android.yaml`);
  const flowFile = existsSync(androidFlowFile) ? androidFlowFile : join(MAESTRO_DIR, `${flowName}.yaml`);
  if (!existsSync(flowFile)) {
    throw new Error(`flow not found: ${flowFile}`);
  }
  const email = process.env.SCREENSHOT_USER_EMAIL ?? DEFAULT_USER_EMAIL;
  const password = process.env.SCREENSHOT_USER_PASSWORD ?? DEFAULT_USER_PASSWORD;
  const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-android-flow-'));
  try {
    console.log(`${LOG} Running Maestro flow ${options.flow} on ${serial}...`);
    const status = runInherit(
      'maestro',
      [
        '--device',
        serial,
        'test',
        flowFile,
        '-e',
        `APP_ID=${ANDROID_DEV_PACKAGE}`,
        '-e',
        `SCREENSHOT_USER_EMAIL=${email}`,
        '-e',
        `SCREENSHOT_USER_PASSWORD=${password}`,
      ],
      { env, cwd: captureDir },
    );
    if (status !== 0) {
      throw new Error(`Maestro exited ${status}`);
    }
    mkdirSync(options.outDir, { recursive: true });
    const pngs = readdirSync(captureDir).filter((file) => file.endsWith('.png'));
    for (const png of pngs) {
      cpSync(join(captureDir, png), join(options.outDir, png));
    }
    console.log(`${LOG} Copied ${pngs.length} flow screenshot(s) to ${options.outDir}`);
  } finally {
    rmSync(captureDir, { recursive: true, force: true });
  }
}

/** Minimal ScreenshotOptions for buildScreenshotEnv (it reads theme/variant/workout/backend). */
function screenshotEnvOptions(options: ShotsOptions): ScreenshotOptions {
  return {
    platform: 'android',
    flow: 'app-store',
    backend: options.backend,
    devices: [],
    androidDevice: 'Pixel 6',
    appLocales: [],
    variant: null,
    theme: 'dark',
    workout: null,
    // null on both: an ad-hoc dev shot gets the same pinned Aura look and store
    // walls configured by the dev integration bootstrap. Point it
    // somewhere else with EXPO_PUBLIC_SCREENSHOT_BOARDS in the environment.
    renderMode: null,
    boards: null,
    appPath: null,
    // This whole flow is the dev-client + Metro path.
    devClient: true,
    // Ad-hoc dev shots always talk to a real backend: fixtures exist for the
    // store capture's determinism, and a one-off shot wants live data.
    fixtures: 'off',
    fixturesDir: DEFAULT_SCREENSHOT_FIXTURES_DIR,
    fresh: false,
    pseudonymise: true,
    frozenNow: null,
    shutdown: false,
    orientation: null,
  };
}

function printReadyBanner(serial: string): void {
  console.log(`\n${LOG} Ready. Emulator ${serial} | Metro http://localhost:${METRO_PORT}`);
  console.log(`${LOG}   shot:      vp run mobile:android-shots -- screenshot --to climbs --label climbs`);
  console.log(`${LOG}   navigate:  vp run mobile:android-shots -- navigate --to board-view`);
  console.log(`${LOG}   stop:      vp run mobile:android-shots -- shutdown`);
  console.log(`${LOG} Holding Metro — stop this process (or run \`shutdown\`) to release it.\n`);
}

function attachToEmulator(): { serial: string; env: NodeJS.ProcessEnv } {
  const env = androidEnv();
  applyAndroidPath(env);
  if (!existsSync(adbPath(resolveAndroidHome()))) {
    throw new Error('Android SDK not bootstrapped — run `vp run mobile:android-doctor` first.');
  }
  const serial = resolveRunningEmulator(env);
  if (!serial) {
    throw new Error('No running emulator — start one with `vp run mobile:android-shots` (in the background) first.');
  }
  return { serial, env };
}

function runScreenshotSubcommand(options: ShotsOptions): number {
  const { serial, env } = attachToEmulator();
  if (options.to) {
    navigateAndSettle(serial, env, options, resolveMetroLogPath(options.metroLog, ROOT_DIR));
  }
  const label = options.label ?? options.to ?? 'shot';
  const file = captureScreenshot(serial, env, label, options.outDir);
  console.log(`${LOG} Saved ${file}`);
  return 0;
}

function runNavigateSubcommand(options: ShotsOptions): number {
  if (!options.to) {
    throw new Error('navigate requires --to <screen> or --story <id>');
  }
  const { serial, env } = attachToEmulator();
  // A story waits for its ready line, so a capture right after this lands on a painted screen.
  if (options.story) {
    navigateAndSettle(serial, env, options, resolveMetroLogPath(options.metroLog, ROOT_DIR));
  } else {
    navigate(serial, env, options.to);
  }
  return 0;
}

/** Wire the dev-client's reverse ports (Metro, readiness, plus the local backend and web). */
export function connectShotsDevClient(adbBinary: string, serial: string, backend: 'prod' | 'local'): void {
  connectDevClient(adbBinary, serial, androidShotsReversePorts(backend));
}

/** Metro and the detached readiness server both outlive the orchestrator. */
export const ANDROID_SHOTS_SHUTDOWN_PORTS: readonly number[] = [METRO_PORT, SCREENSHOT_READY_PORT];

function stopListeners(ports: readonly number[]): void {
  for (const port of ports) {
    const pids = listeningPids(port);
    for (const pid of pids) {
      runCapture('kill', [String(pid)]);
    }
    if (pids.length > 0) {
      console.log(`${LOG} Stopped listener on port ${port}.`);
    }
    if (portInUse(port)) {
      console.warn(`${LOG} Port ${port} is still in use (no lsof/ss pid found, or another user's process).`);
    }
  }
}

function runShutdownSubcommand(): number {
  const env = androidEnv();
  applyAndroidPath(env);
  const serial = resolveRunningEmulator(env);
  if (serial) {
    clearAndroidStatusBar(serial);
    shutdownEmulator(serial, env);
  } else {
    console.log(`${LOG} No running emulator.`);
  }
  stopListeners(ANDROID_SHOTS_SHUTDOWN_PORTS);
  return 0;
}

/**
 * Hold the process alive while Metro runs (keep-alive). On Ctrl-C / SIGTERM, ask
 * Metro's process group to stop, escalate to SIGKILL after a grace period so an
 * unresponsive bundler doesn't orphan and hold the port, and resolve only once it
 * has actually exited.
 */
function blockUntilExit(metro: ChildProcess): Promise<void> {
  return new Promise<void>((resolvePromise) => {
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      resolvePromise();
    };
    const onSignal = (): void => {
      stopMetro(metro);
      if (metro.pid !== undefined) {
        const pid = metro.pid;
        // Node's setTimeout returns a Timeout handle with unref(); the type-check
        // env resolves the DOM overload (number), so reach unref() through a cast.
        const killTimer = setTimeout(() => {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            // already gone
          }
        }, 5000) as unknown as { unref?: () => void };
        killTimer.unref?.();
      }
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    metro.on('exit', finish);
  });
}

async function runFullPipeline(options: ShotsOptions): Promise<number> {
  if (options.flow) {
    throw new Error(
      'Visual flows now use isolated views. Use vp run mobile:screenshots -- --flow ' +
        options.flow +
        ' (or --story for one view).',
    );
  }
  const toolchain = ensureAndroidSdk();
  applyAndroidPath(toolchain.env);
  const env = process.env;
  const adbBinary = adbPath(resolveAndroidHome());

  const serial = bootEmulator(env, { headless: options.headless });

  const apk = ensureAndroidApk({
    buildLocal: options.buildLocal,
    apkTag: options.apkTag ?? undefined,
    appPath: options.appPath ?? undefined,
  });

  console.log(`${LOG} Installing ${apk} as ${ANDROID_DEV_PACKAGE}...`);
  installDevClient(adbBinary, serial, apk);
  applyCleanAndroidStatusBar(serial);

  const storyMode = Boolean(options.story || options.to?.startsWith('dev/stories/'));
  const resolveMetroEnv = () => {
    if (storyMode) {
      return buildStoryEnv(process.env);
    }
    if (options.screenshotMode) {
      return buildScreenshotEnv(screenshotEnvOptions(options), process.env, null);
    }
    return {
      ...process.env,
    };
  };
  const metroEnv = resolveMetroEnv();
  const watch = shotsMetroWatch(options);
  // Same log as mobile-ios-shots: this port's own file, so `screenshot` reads this
  // Metro's lines and not another session's 8081 Metro sharing TMPDIR.
  const metroLogPath = options.metroLog ?? metroLogPathForPort(METRO_PORT);
  console.log(
    `${LOG} Starting Metro on ${METRO_PORT} (screenshotMode=${options.screenshotMode}, backend=${options.backend}, ` +
      `watch=${watch}, log ${metroLogPath})...`,
  );

  // Declared before the try so a Metro startup failure (startMetroForDevClient
  // throws) still runs the finally below — otherwise clearAndroidStatusBar and
  // the "left emulator running for debugging" hint never fire on that failure.
  let session: DevClientSession | null = null;
  let succeeded = false;
  try {
    session = startMetroForDevClient(metroEnv, { watch, logPath: metroLogPath });
    connectShotsDevClient(adbBinary, serial, options.backend);

    if (storyMode) {
      const storyOffset = metroLogOffset(metroLogPath);
      launchDevClient(adbBinary, serial);
      if (!waitForMetroLogLine(isStoryRootReadyLine, storyOffset, 120, metroLogPath)) {
        throw new Error('Isolated story root did not become ready within 120 seconds');
      }
    } else if (options.screenshotMode) {
      if (launchDevClientToHome(adbBinary, serial, { logPrefix: LOG, metroLogPath })) {
        console.log(`${LOG} App reached home.`);
      } else {
        console.warn(
          `${LOG} Did not see the '$screen /home' marker — the app may be on the login screen ` +
            `(set SCREENSHOT_USER_PASSWORD for the prod test account, or use --backend local).`,
        );
      }
    } else {
      console.log(`${LOG} Launching dev-client against Metro...`);
      launchDevClient(adbBinary, serial);
      const settle = Math.max(options.settleSeconds, 20);
      console.log(`${LOG} Waiting ${settle}s for the JS bundle to load...`);
      sleepSeconds(settle);
    }

    if (options.flow) {
      runMaestroFlow(serial, options, env);
    }

    if (options.to) {
      navigateAndSettle(serial, env, options, metroLogPath);
      const file = captureScreenshot(serial, env, options.label ?? options.to, options.outDir);
      console.log(`${LOG} Saved ${file}`);
    }

    if (options.shutdown) {
      console.log(`${LOG} --shutdown requested; tearing down.`);
    } else {
      printReadyBanner(serial);
      await blockUntilExit(session.metro);
      // Metro is gone now, but the readiness server startMetroForDevClient started is a
      // separate detached process — stop the whole session so nothing lingers on 19870.
      stopDevClientSession(session);
    }
    succeeded = true;
  } finally {
    // session is null when startMetroForDevClient itself threw — nothing to stop
    // in that case, but the emulator-side cleanup/hint below still needs to run.
    if (options.shutdown) {
      if (session) {
        stopDevClientSession(session);
      }
      clearAndroidStatusBar(serial);
      shutdownEmulator(serial, env);
    } else if (!succeeded) {
      // A mid-pipeline failure: free the Metro port, but leave the emulator up for
      // debugging and tell the user how to stop it.
      if (session) {
        stopDevClientSession(session);
      }
      console.error(
        `${LOG} Left emulator ${serial} running for debugging; stop it with: vp run mobile:android-shots -- shutdown`,
      );
    }
  }

  return 0;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let options: ShotsOptions;
  try {
    options = parseShotsArgs(argv);
  } catch (error) {
    console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    switch (options.command) {
      case 'screenshot':
        return runScreenshotSubcommand(options);
      case 'navigate':
        return runNavigateSubcommand(options);
      case 'shutdown':
        return runShutdownSubcommand();
      default:
        return await runFullPipeline(options);
    }
  } catch (error) {
    console.error(`${LOG} FAILED: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then((code) => process.exit(code));
}
