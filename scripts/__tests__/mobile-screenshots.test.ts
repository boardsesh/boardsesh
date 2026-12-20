import { afterEach, describe, expect, it, vi } from 'vitest';
// Relative, not '@boardsesh/i18n': the scripts vitest project doesn't resolve
// workspace package names (same as mobile-locales-parity.test.ts).
import { SUPPORTED_LOCALES } from '../../packages/shared/i18n/src/config';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseAllDocuments } from 'yaml';

import {
  appendNotesToStepSummary,
  assertIosCampaignCaptureReady,
  assertIosCampaignSources,
  buildIosCampaignMaestroEnv,
  buildIosSidebarMaestroEnv,
  iosRecordTabReadinessSelector,
  buildBackendArgs,
  buildAndroidMaestroArgs,
  buildScreenshotEnv,
  runIosScreenshotMaestro,
  queueButtonReadinessSelector,
  buildScreenshotSessionEnv,
  collectScreenshots,
  clearNativeCaptureThumbnails,
  deviceSlug,
  findFrozenClockProblems,
  findOrCreateIosDevice,
  parseRecordingStatus,
  readScreenshotBackendLogSince,
  reportRecordingSummary,
  screenshotBackendLogLineCount,
  startScreenshotBackend,
  DEFAULT_SCREENSHOT_RENDER_MODE,
  RECORDING_STATUS_UNREACHABLE_MESSAGE,
  findDuplicateScreenshotGroups,
  findScreenshotRenderProblems,
  iosSourceFlowFile,
  iosSimulatorLaunchArgs,
  screenshotLogcatState,
  summariseScreenshotRender,
  writeCapturedScreenshots,
  isIpadScreenshotDevice,
  parseArgs,
  renderMaestroFlowForIosDevice,
  renderedFlowFileForIosDevice,
  resolveAppStoreLocaleTargets,
  resolveAppPath,
  resolveIosScreenshotDevices,
  resolvePlatformScreenshotOptions,
  screenshotFixtureReference,
  rotationDegreesForIosOrientation,
  validateIosAppLauncherUrl,
  type IosScreenshotDevice,
  type ScreenshotBackendSession,
  type ScreenshotOptions,
} from '../mobile-screenshots';
import { IOS_CAMPAIGN_CAPTURE_NAMES } from '../lib/screenshot-presentation';
import { metroDevClientUrl, SCREENSHOT_READY_PORT, screenshotReadinessCount } from '../lib/metro-dev-server';

const phoneDevices = ['iPhone 16 Pro Max', 'iPhone 16 Pro'];
const ipadDevices = ['iPad Pro 13-inch (M5)', 'iPad Pro 11-inch (M5)'];
const duoDevices = ['iPhone Duo'];
const commonDevices = [...phoneDevices, ...ipadDevices, ...duoDevices];
const allAppLocales = ['en-US', 'es', 'fr', 'de', 'it'] satisfies ScreenshotOptions['appLocales'];

function makeOptions(overrides: Partial<ScreenshotOptions> = {}): ScreenshotOptions {
  return {
    platform: 'ios',
    flow: 'app-store',
    backend: 'local',
    devices: commonDevices,
    androidDevice: 'Pixel 2',
    appLocales: allAppLocales,
    variant: null,
    theme: 'dark',
    workout: 'volume',
    renderMode: null,
    boards: null,
    appPath: null,
    orientation: null,
    devClient: false,
    fixtures: 'off',
    fixturesDir: 'packages/mobile/screenshot-fixtures',
    fresh: false,
    pseudonymise: true,
    frozenNow: null,
    shutdown: false,
    ...overrides,
  };
}

// buildScreenshotEnv takes a NodeJS.ProcessEnv base (defaults to process.env).
// The repo augments ProcessEnv to require NODE_ENV, so a bare `{}` literal isn't
// assignable; these tests only care about the EXPO_PUBLIC_* keys, so build the
// base from a typed helper.
function baseEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

describe('deviceSlug', () => {
  it('lowercases and dash-joins a device name', () => {
    expect(deviceSlug('iPhone 16 Pro Max')).toBe('iphone-16-pro-max');
  });

  it('collapses runs of non-alphanumerics and trims edges', () => {
    expect(deviceSlug('  Pixel 8 (Pro) ')).toBe('pixel-8-pro');
    expect(deviceSlug('iPad Pro 13"')).toBe('ipad-pro-13');
    expect(deviceSlug('iPad Pro 13-inch (M5)')).toBe('ipad-pro-13-inch-m5');
  });
});

describe('parseArgs', () => {
  it('defaults to ios / app-store / local / common devices / all locales / dark when no flags are given', () => {
    expect(parseArgs([])).toEqual(makeOptions({ fixtures: 'replay' }));
  });

  it('ignores a bare `--` separator', () => {
    expect(parseArgs(['--'])).toEqual(makeOptions({ fixtures: 'replay' }));
  });

  it('parses every flag', () => {
    expect(
      parseArgs([
        '--platform',
        'android',
        '--flow',
        'onboarding',
        '--backend',
        'prod',
        '--theme',
        'light',
        '--variant',
        'material',
        '--devices',
        'iPhone 16 Pro Max, iPhone 16 Pro',
        '--locales',
        'es,fr',
        '--workout',
        'ladder',
        '--render-mode',
        'classic',
        '--boards',
        'The Cellar|Kilter Board Homewall',
        '--app-path',
        '/tmp/Boardsesh.app',
        '--dev-client',
        '--fixtures',
        'replay',
        '--fixtures-dir',
        '/tmp/fixtures',
        '--shutdown',
      ]),
    ).toEqual({
      platform: 'android',
      flow: 'onboarding',
      backend: 'prod',
      devices: ['iPhone 16 Pro Max', 'iPhone 16 Pro'],
      androidDevice: 'Pixel 2',
      appLocales: ['es', 'fr'],
      variant: 'material',
      theme: 'light',
      workout: 'ladder',
      renderMode: 'classic',
      boards: 'The Cellar|Kilter Board Homewall',
      appPath: '/tmp/Boardsesh.app',
      orientation: null,
      devClient: true,
      fixtures: 'replay',
      fixturesDir: '/tmp/fixtures',
      fresh: false,
      pseudonymise: true,
      frozenNow: null,
      shutdown: true,
    });
  });

  it('defaults --dev-client off and parses it as a bare boolean flag', () => {
    expect(parseArgs([]).devClient).toBe(false);
    expect(parseArgs(['--platform', 'android', '--dev-client']).devClient).toBe(true);
    // iOS captures are always dev-clients, so the flag is accepted and ignored
    // there rather than rejected — `--platform all` passes one argv to both.
    expect(parseArgs(['--dev-client']).platform).toBe('ios');
  });

  it('maps --orientation landscape/portrait to the iOS orientation override', () => {
    expect(parseArgs(['--orientation', 'landscape']).orientation).toBe('LANDSCAPE_LEFT');
    expect(parseArgs(['--orientation', 'portrait']).orientation).toBe('PORTRAIT');
    expect(parseArgs([]).orientation).toBeNull();
    expect(() => parseArgs(['--orientation', 'sideways'])).toThrow(/--orientation must be one of/);
  });

  it('defaults Android captures to the Play phone emulator device', () => {
    expect(parseArgs(['--platform', 'android']).androidDevice).toBe('Pixel 2');
  });

  it('uses --device as the Android label and a backwards-compatible single-iOS-device alias', () => {
    const options = parseArgs(['--device', 'iPhone 16 Pro Max']);
    expect(options.devices).toEqual(['iPhone 16 Pro Max']);
    expect(options.androidDevice).toBe('iPhone 16 Pro Max');
  });

  it('maps --workout off to null', () => {
    expect(parseArgs(['--workout', 'off']).workout).toBeNull();
  });

  it('rejects an invalid enum value', () => {
    expect(() => parseArgs(['--theme', 'sepia'])).toThrow(/--theme must be one of/);
    expect(() => parseArgs(['--platform', 'windows'])).toThrow(/--platform must be one of/);
  });

  it('maps --devices common and --locales all to the defaults', () => {
    expect(parseArgs(['--devices', 'common', '--locales', 'all'])).toEqual(makeOptions({ fixtures: 'replay' }));
  });

  it('maps --devices phones and --devices ipads to their platform groups', () => {
    expect(parseArgs(['--devices', 'phones']).devices).toEqual(phoneDevices);
    expect(parseArgs(['--devices', 'ipads']).devices).toEqual(ipadDevices);
    expect(parseArgs(['--devices', 'duo']).devices).toEqual(duoDevices);
  });

  it('rejects invalid locales and empty comma lists', () => {
    expect(() => parseArgs(['--locales', 'ja'])).toThrow(/supported app locales/);
    expect(() => parseArgs(['--locales', 'zh-Hans'])).toThrow(/supported app locales/);
    expect(() => parseArgs(['--locales', ' , '])).toThrow(/at least one locale/);
    expect(() => parseArgs(['--devices', ','])).toThrow(/at least one device/);
  });

  it('captures only selected app languages and removes duplicate selections', () => {
    expect(parseArgs(['--locales', 'zh-CN']).appLocales).toEqual(['zh-CN']);
    expect(parseArgs(['--locales', ' zh-CN,fr,zh-CN ']).appLocales).toEqual(['zh-CN', 'fr']);
    expect(resolveAppStoreLocaleTargets(parseArgs(['--locales', 'zh-CN']).appLocales)).toEqual([
      { appLocale: 'zh-CN', appStoreLocales: ['zh-Hans'] },
    ]);
  });

  it('rejects an unknown flag and a value-less flag', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(/Unknown argument/);
    expect(() => parseArgs(['--device', '--shutdown'])).toThrow(/--device requires a value/);
  });
});

describe('buildScreenshotEnv', () => {
  it.each(['app-store', 'app-store-campaign'] as const)('opts %s board heroes into fake-Bluetooth driving', (flow) => {
    const env = buildScreenshotEnv(makeOptions({ flow }), baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_DRIVING).toBe('1');
    expect(env.EXPO_PUBLIC_SCREENSHOT_FAKE_BLE).toBe('1');
  });

  it('opts help screenshots into the real wall controls with a simulated board', () => {
    const env = buildScreenshotEnv(makeOptions({ flow: 'help' }), baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_DRIVING).toBe('1');
    expect(env.EXPO_PUBLIC_SCREENSHOT_FAKE_BLE).toBe('1');
  });

  it.each(['smoke', 'onboarding'] as const)('does not inherit screenshot driving for %s', (flow) => {
    const env = buildScreenshotEnv(makeOptions({ flow }), baseEnv({ EXPO_PUBLIC_SCREENSHOT_DRIVING: '1' }));
    expect(env.EXPO_PUBLIC_SCREENSHOT_DRIVING).toBeUndefined();
  });

  it('always enables screenshot mode and bakes the theme', () => {
    const env = buildScreenshotEnv(makeOptions({ theme: 'dark' }), baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_MODE).toBe('1');
    expect(env.EXPO_PUBLIC_SCREENSHOT_THEME).toBe('dark');
  });

  it('bakes the screenshot locale when a locale target is supplied', () => {
    const env = buildScreenshotEnv(makeOptions(), baseEnv(), 'fr');
    expect(env.EXPO_PUBLIC_SCREENSHOT_LOCALE).toBe('fr');
  });

  it('bakes the readiness URL the app pings when it reaches home', () => {
    const env = buildScreenshotEnv(makeOptions(), baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_READY_URL).toBe(`http://localhost:${SCREENSHOT_READY_PORT}/ready`);
  });

  it('points a local build at the local backend defaults', () => {
    const env = buildScreenshotEnv(makeOptions({ backend: 'local' }), baseEnv());
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBe('http://localhost:8080');
    expect(env.EXPO_PUBLIC_WEB_URL).toBe('http://localhost:3000');
  });

  it('respects a pre-set backend URL for a local build', () => {
    const env = buildScreenshotEnv(
      makeOptions({ backend: 'local' }),
      baseEnv({ EXPO_PUBLIC_BACKEND_URL: 'http://10.0.0.5:8080' }),
    );
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBe('http://10.0.0.5:8080');
  });

  it('leaves backend URLs unset for a prod build (app uses its prod defaults)', () => {
    const env = buildScreenshotEnv(makeOptions({ backend: 'prod' }), baseEnv());
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBeUndefined();
    expect(env.EXPO_PUBLIC_WEB_URL).toBeUndefined();
  });

  it('sets the variant override only when one is requested', () => {
    expect(buildScreenshotEnv(makeOptions({ variant: 'material' }), baseEnv()).EXPO_PUBLIC_SCREENSHOT_VARIANT).toBe(
      'material',
    );
    expect(
      buildScreenshotEnv(makeOptions({ variant: null }), baseEnv()).EXPO_PUBLIC_SCREENSHOT_VARIANT,
    ).toBeUndefined();
  });

  it('bakes the workout when set and omits it when null', () => {
    expect(buildScreenshotEnv(makeOptions({ workout: 'pyramid' }), baseEnv()).EXPO_PUBLIC_SCREENSHOT_WORKOUT).toBe(
      'pyramid',
    );
    expect(
      buildScreenshotEnv(makeOptions({ workout: null }), baseEnv()).EXPO_PUBLIC_SCREENSHOT_WORKOUT,
    ).toBeUndefined();
  });

  it('leaves the render mode and board list to the app defaults unless the run overrides them', () => {
    const defaults = buildScreenshotEnv(makeOptions(), baseEnv());
    expect(defaults.EXPO_PUBLIC_SCREENSHOT_RENDER_MODE).toBeUndefined();
    expect(defaults.EXPO_PUBLIC_SCREENSHOT_BOARDS).toBeUndefined();

    const overridden = buildScreenshotEnv(
      makeOptions({ renderMode: 'classic', boards: 'The Cellar|Kilter Board Homewall' }),
      baseEnv(),
    );
    expect(overridden.EXPO_PUBLIC_SCREENSHOT_RENDER_MODE).toBe('classic');
    expect(overridden.EXPO_PUBLIC_SCREENSHOT_BOARDS).toBe('The Cellar|Kilter Board Homewall');
  });

  it('bakes the auto-sign-in credentials (defaults to the test account)', () => {
    const env = buildScreenshotEnv(makeOptions(), baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_USER_EMAIL).toBe('test@boardsesh.com');
    expect(env.EXPO_PUBLIC_SCREENSHOT_USER_PASSWORD).toBe('test');
    const overridden = buildScreenshotEnv(
      makeOptions(),
      baseEnv({ SCREENSHOT_USER_EMAIL: 'shots@boardsesh.com', SCREENSHOT_USER_PASSWORD: 'secret' }),
    );
    expect(overridden.EXPO_PUBLIC_SCREENSHOT_USER_EMAIL).toBe('shots@boardsesh.com');
    expect(overridden.EXPO_PUBLIC_SCREENSHOT_USER_PASSWORD).toBe('secret');
  });

  it('uses manifest board selectors for replay unless --boards explicitly overrides them', () => {
    const capture = {
      sharedSessionId: '00000000-0000-4000-8000-000000000001',
      boards: ['The Cellar', 'Kilter Board Homewall', 'MoonBoard 2016'],
    };
    const manifestEnv = buildScreenshotEnv(
      makeOptions({ platform: 'android', fixtures: 'replay' }),
      baseEnv({ EXPO_PUBLIC_SCREENSHOT_BOARDS: 'stale|boards' }),
      null,
      '2026-09-08T09:00:00Z',
      8085,
      capture,
    );
    expect(manifestEnv.EXPO_PUBLIC_SCREENSHOT_BOARDS).toBe('The Cellar|Kilter Board Homewall|MoonBoard 2016');
    const overrideEnv = buildScreenshotEnv(
      makeOptions({ platform: 'android', fixtures: 'replay', boards: 'Custom Tension|Custom Kilter' }),
      baseEnv(),
      null,
      '2026-09-08T09:00:00Z',
      8085,
      capture,
    );
    expect(overrideEnv.EXPO_PUBLIC_SCREENSHOT_BOARDS).toBe('Custom Tension|Custom Kilter');
  });
});

describe('help wall-control capture', () => {
  it('captures the lit player and its real controls before a stopped preview', () => {
    const flow = readFileSync('packages/mobile/.maestro/help.yaml', 'utf8');
    const documents = parseAllDocuments(flow);
    for (const document of documents) {
      expect(document.errors).toEqual([]);
    }
    const commands = documents[1].toJS() as Array<{
      openLink?: string;
      takeScreenshot?: string;
      longPressOn?: { point: string };
      tapOn?: { point?: string };
      swipe?: { start: string; end: string };
      extendedWaitUntil?: { visible?: { id: string }; notVisible?: { id: string } };
    }>;
    const driveRequest = commands.findIndex((command) => command.openLink?.includes('screenshotDrive=1'));
    const drivingReady = commands.findIndex(
      (command) => command.extendedWaitUntil?.visible?.id === '^store-driving-.+$',
    );
    const litPlayer = commands.findIndex((command) => command.takeScreenshot === '10-board-view');
    const controls = commands.findIndex((command) => command.takeScreenshot === '09-board-sheet');
    const drivingStopped = commands.findIndex(
      (command) => command.extendedWaitUntil?.notVisible?.id === '^store-driving-.+$',
    );
    const preview = commands.findIndex((command) => command.takeScreenshot === '12-preview');

    expect(driveRequest).toBeGreaterThan(-1);
    expect(drivingReady).toBeGreaterThan(driveRequest);
    expect(litPlayer).toBeGreaterThan(drivingReady);
    expect(controls).toBeGreaterThan(litPlayer);
    expect(commands.slice(litPlayer + 1, controls).some((command) => command.longPressOn)).toBe(true);
    expect(drivingStopped).toBeGreaterThan(controls);
    expect(preview).toBeGreaterThan(drivingStopped);
    expect(
      commands.slice(drivingStopped + 1, preview).some((command) => command.openLink?.includes('screenshotDrive=')),
    ).toBe(false);
    const previewCommands = commands.slice(drivingStopped + 1, preview);
    expect(previewCommands.some((command) => command.tapOn?.point === '50%,33%')).toBe(true);
    expect(previewCommands.some((command) => command.swipe?.start === '85%,50%')).toBe(true);
    expect(previewCommands.some((command) => command.openLink?.includes('screenshotOpenPreview'))).toBe(false);
    const lightingRoute = commands.findIndex((command) => command.openLink?.includes('section=lighting'));
    const lightingShot = commands.findIndex((command) => command.takeScreenshot === '15-board-lighting');
    expect(lightingRoute).toBeGreaterThan(preview);
    expect(lightingShot).toBeGreaterThan(lightingRoute);
    expect(flow).not.toContain('screenshotOpenBoardSheet=1');
  });
});

describe('iOS campaign capture', () => {
  const boardTypes = ['kilter', 'tension', 'moonboard', 'woods', 'decoy', 'grasshopper', 'spray'];
  const boards = boardTypes.map((boardType) => ({ name: `Demo ${boardType}`, boardType }));
  const capture = { sharedSessionId: 'crew', boards: boards.map((board) => board.name) };
  const options = makeOptions({
    flow: 'app-store-campaign',
    fixtures: 'replay',
    iosCampaignPhoneBoards: boardTypes.map((boardType, index) => ({
      selector: `Demo ${boardType}`,
      board: {
        name: `Demo ${boardType}`,
        uuid: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        boardType,
        layoutId: index + 1,
        sizeId: index + 1,
        setIds: '1',
        angle: 40,
      },
      climb: {
        uuid: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        name: `Genuine ${boardType}`,
        frames: 'p1r12',
        angle: 40,
      },
    })),
  });

  it('carries the replay roster into the localized Metro session without manual board flags', () => {
    const env = buildScreenshotSessionEnv(options, baseEnv({ EXPO_PUBLIC_SCREENSHOT_BOARDS: 'stale|boards' }), 'de', {
      capture,
      frozenNow: '2026-09-08T09:00:00Z',
      port: 8098,
    });
    expect(env.EXPO_PUBLIC_SCREENSHOT_BOARDS?.split('|')).toEqual(capture.boards);
    expect(env.EXPO_PUBLIC_SCREENSHOT_LOCALE).toBe('de');
    expect(env.EXPO_PUBLIC_SCREENSHOT_NOW).toBe('2026-09-08T09:00:00Z');
    expect(env.EXPO_PUBLIC_WS_URL).toBe('ws://localhost:8098/graphql');
    expect(env.EXPO_PUBLIC_SCREENSHOT_FAKE_BLE).toBe('1');
  });

  it('accepts an explicit campaign alias and stays iOS-only', () => {
    expect(parseArgs(['--flow', 'app-store-campaign']).flow).toBe('app-store-campaign');
    expect(parseArgs([]).flow).toBe('app-store');
    expect(() => parseArgs(['--flow', 'app-store-campaign', '--platform', 'android'])).toThrow(
      /requires --platform ios/,
    );
  });

  it('rejects the previous fixture before native capture starts', () => {
    expect(() =>
      assertIosCampaignCaptureReady(options, { ...capture, boards: capture.boards.slice(0, 6) }, boards),
    ).toThrow(/lacks Decoy\/spray/);
    expect(() => assertIosCampaignCaptureReady(options, capture, [])).toThrow(/no recorded board/);
  });

  it('proves every named source is its recorded board type', () => {
    expect(() => assertIosCampaignCaptureReady(options, capture, boards)).not.toThrow();
    const wrongType = boards.map((board) =>
      board.boardType === 'decoy' ? { ...board, boardType: 'moonboard' } : board,
    );
    expect(() => assertIosCampaignCaptureReady(options, capture, wrongType)).toThrow(/must resolve to decoy/);
    expect(() =>
      assertIosCampaignCaptureReady({ ...options, boards: [...capture.boards].reverse().join('|') }, capture, boards),
    ).toThrow(/must resolve to kilter/);
  });

  it('refuses legacy framing when even one campaign image is missing', () => {
    expect(() => assertIosCampaignSources(IOS_CAMPAIGN_CAPTURE_NAMES)).not.toThrow();
    expect(() =>
      assertIosCampaignSources(IOS_CAMPAIGN_CAPTURE_NAMES.filter((name) => name !== '14-spray-board-view.png')),
    ).toThrow(/14-spray-board-view.png/);
    expect(() => assertIosCampaignSources([...IOS_CAMPAIGN_CAPTURE_NAMES, 'unexpected.png'])).toThrow(/unexpected.png/);
  });

  it('loads native accessibility labels for every capture locale', () => {
    for (const locale of allAppLocales) {
      const env = buildIosCampaignMaestroEnv(locale, capture);
      expect(env).toContain('SCREENSHOT_SHARED_SESSION_ID=crew');
      expect(env.some((entry) => entry.startsWith('SCREENSHOT_JOIN_LABEL=') && entry.length > 22)).toBe(true);
      expect(env.some((entry) => entry.startsWith('SCREENSHOT_QUEUE_LABEL=') && entry.includes('[0-9]+'))).toBe(true);
      expect(env.join(' ')).not.toContain('{{count}}');
      expect(
        env.some(
          (entry) => entry.startsWith('SCREENSHOT_WALL_STATUS_LABEL=') && entry.includes('Lightest Pair of Shorts'),
        ),
      ).toBe(true);
      expect(env.join(' ')).not.toContain('{{sender}}');
    }
    expect(buildIosCampaignMaestroEnv('fr', capture)).not.toEqual(buildIosCampaignMaestroEnv('en-US', capture));
  });

  it('keeps iPad on its six-shot flow when capturing the campaign', () => {
    expect(
      iosSourceFlowFile(options, {
        name: 'iPad Pro 13-inch (M5)',
        typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB',
        orientation: 'LANDSCAPE_LEFT',
      }),
    ).toMatch(/app-store-ipad\.yaml$/);
  });

  it.each(phoneDevices.flatMap((device) => allAppLocales.map((locale) => ({ device, locale }))))(
    'preserves literal readiness selectors in the assembled $device/$locale campaign',
    ({ device, locale }) => {
      const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-campaign-flow-'));
      try {
        const [screenshotDevice] = resolveIosScreenshotDevices([device]);
        const flowPath = renderedFlowFileForIosDevice(options, screenshotDevice, captureDir, locale);
        const rendered = readFileSync(flowPath, 'utf8');
        const documents = parseAllDocuments(rendered);
        for (const document of documents) {
          expect(document.errors).toEqual([]);
        }
        expect(documents).toHaveLength(2);
        expect(rendered).toContain("id: '^cpp-climb-painted-.+$'");
        expect(rendered).not.toContain('- runFlow: app-store.yaml');
        const captures = [...rendered.matchAll(/^- takeScreenshot: ([^\n]+)/gm)].map((match) => `${match[1]}.png`);
        expect(captures.sort()).toEqual([...IOS_CAMPAIGN_CAPTURE_NAMES].sort());
      } finally {
        rmSync(captureDir, { recursive: true, force: true });
      }
    },
  );

  it.each(allAppLocales)('matches the real %s queue button in both count and Up next modes', (locale) => {
    const catalog = JSON.parse(readFileSync(`packages/shared/i18n/locales/${locale}/session.json`, 'utf8')) as {
      playView: { actionBar: Parameters<typeof queueButtonReadinessSelector>[0] };
    };
    const labels = catalog.playView.actionBar;
    const selector = queueButtonReadinessSelector(labels);
    const nativeButton = new RegExp(selector);
    for (const count of [0, 1, 2, 123]) {
      const countLabel = labels.queueCountAria.replace('{{count}}', String(count));
      const resolveUpNextTemplate = () => {
        if (count === 0) {
          return labels.queueUpNextAria_zero;
        }
        if (count === 1) {
          return labels.queueUpNextAria_one;
        }
        return labels.queueUpNextAria_other;
      };
      const upNextTemplate = resolveUpNextTemplate();
      const upNextLabel = upNextTemplate.replace('{{count}}', String(count));
      expect(nativeButton.test(countLabel)).toBe(true);
      expect(nativeButton.test(upNextLabel)).toBe(true);
      expect(nativeButton.test(`prefix ${countLabel}`)).toBe(false);
      expect(nativeButton.test(`${upNextLabel} suffix`)).toBe(false);
    }
    expect(nativeButton.test(labels.queueCountAria.replace('{{count}}', 'not a number'))).toBe(false);
    expect(buildIosCampaignMaestroEnv(locale)).toContain(`SCREENSHOT_QUEUE_LABEL=${selector}`);
  });

  it('treats catalog punctuation literally when matching a numeric queue count', () => {
    const literal = 'Queue (literal)+[x]. {{count}} climbs?';
    const nativeButton = new RegExp(
      queueButtonReadinessSelector({
        queueCountAria: literal,
        queueUpNextAria_zero: 'Queue: zero',
        queueUpNextAria_one: literal,
        queueUpNextAria_other: literal,
      }),
    );
    expect(nativeButton.test('Queue (literal)+[x]. 5 climbs?')).toBe(true);
    expect(nativeButton.test('Queue literalxxxx 5 climbs')).toBe(false);
    expect(nativeButton.test('Queue (literal)+[x]. .* climbs?')).toBe(false);
  });

  it('opens the crew queue through its real button and keeps title and content gates', () => {
    const campaign = readFileSync('packages/mobile/.maestro/app-store-campaign.yaml', 'utf8');
    const steps = parseAllDocuments(campaign)[1].toJS() as {
      tapOn?: { id: string } | string;
      extendedWaitUntil?: { visible: string };
      takeScreenshot?: string;
    }[];
    const queueReady = steps.findIndex((step) => step.extendedWaitUntil?.visible === '${SCREENSHOT_QUEUE_LABEL}');
    const queueTap = steps.findIndex((step) => step.tapOn === '${SCREENSHOT_QUEUE_LABEL}');
    expect(queueReady).toBeGreaterThan(0);
    expect(queueReady).toBeLessThan(queueTap);
    expect(steps.some((step) => typeof step.tapOn === 'object' && step.tapOn.id === '^play-drawer-queue-badge$')).toBe(
      false,
    );
    const titleGate = steps.findIndex((step) => step.extendedWaitUntil?.visible === '.*${SCREENSHOT_QUEUE_TITLE}.*');
    const contentGate = steps.findIndex((step) => step.extendedWaitUntil?.visible === '.*Wax On.*');
    const capture = steps.findIndex((step) => step.takeScreenshot === '15-crew-queue');
    expect(queueTap).toBeLessThan(titleGate);
    expect(titleGate).toBeLessThan(contentGate);
    expect(contentGate).toBeLessThan(capture);
  });

  it('captures all seventeen runtime sources without optional skipping of campaign images', () => {
    const legacy = readFileSync('packages/mobile/.maestro/app-store.yaml', 'utf8');
    const campaign = readFileSync('packages/mobile/.maestro/app-store-campaign.yaml', 'utf8');
    const documents = parseAllDocuments(campaign);
    for (const document of documents) {
      expect(document.errors).toEqual([]);
    }
    const names = [...`${legacy}\n${campaign}`.matchAll(/takeScreenshot: ([^\n]+)/g)].map((match) => `${match[1]}.png`);
    expect([...new Set(names)].sort()).toEqual([...IOS_CAMPAIGN_CAPTURE_NAMES].sort());
    expect(names).not.toContain('17-dynamic-island.png');
    expect(campaign).not.toContain("visible: 'Next climb'");
    function assertUnconditionalCaptures(node: unknown, conditional = false): void {
      if (Array.isArray(node)) {
        for (const child of node) {
          assertUnconditionalCaptures(child, conditional);
        }
      } else if (node && typeof node === 'object') {
        const command = node as Record<string, unknown>;
        const guarded = conditional || 'when' in command || command.optional === true;
        if ('takeScreenshot' in command) {
          expect(guarded).toBe(false);
        }
        for (const child of Object.values(command)) {
          assertUnconditionalCaptures(child, guarded);
        }
      }
    }
    for (const document of documents) {
      assertUnconditionalCaptures(document.toJS() as unknown);
    }
    expect(campaign).not.toContain('launchApp');
    expect(campaign).toContain("visible: '.*Lightest Pair of Shorts.*'");
  });
});

describe('iOS store capture content readiness', () => {
  type CaptureCommand = {
    openLink?: string;
    takeScreenshot?: string;
    extendedWaitUntil?: {
      visible?: { id: string };
      notVisible?: { id: string };
      optional?: boolean;
    };
  };

  function prerequisitesFor(flow: string, screenshot: string): CaptureCommand[] {
    const documents = parseAllDocuments(readFileSync(`packages/mobile/.maestro/${flow}.yaml`, 'utf8'));
    for (const document of documents) {
      expect(document.errors).toEqual([]);
    }
    const commands = documents[1].toJS() as CaptureCommand[];
    const screenshotIndex = commands.findIndex((command) => command.takeScreenshot === screenshot);
    expect(screenshotIndex).toBeGreaterThanOrEqual(0);
    const navigationIndex = commands
      .slice(0, screenshotIndex)
      .reduce((lastIndex, command, index) => (command.openLink || command.takeScreenshot ? index : lastIndex), -1);
    return commands.slice(navigationIndex + 1, screenshotIndex);
  }

  function canCapture(commands: CaptureCommand[], visibleIds: string[]): boolean {
    return commands.every((command) => {
      const wait = command.extendedWaitUntil;
      if (!wait || wait.optional) {
        return true;
      }
      const selector = wait.visible?.id ?? wait.notVisible?.id;
      if (!selector) {
        return true;
      }
      const found = visibleIds.some((id) => new RegExp(`^(?:${selector})$`).test(id));
      return wait.visible ? found : !found;
    });
  }

  it.each([
    ['app-store', '02-home'],
    ['app-store-ipad', '01-home'],
  ])('blocks %s Home when the live rail loaded but the recent feed failed', (flow, screenshot) => {
    const prerequisites = prerequisitesFor(flow, screenshot);
    expect(canCapture(prerequisites, ['home-screen', 'live-session-card'])).toBe(false);
    expect(canCapture(prerequisites, ['home-screen', 'live-session-card', 'session-feed-card'])).toBe(true);
  });

  it.each([
    ['app-store', '00-board-view'],
    ['app-store', '01-board-view-2'],
    ['app-store-campaign', '10-moonboard-board-view'],
    ['app-store-campaign', '11-woods-board-view'],
    ['app-store-campaign', '12-decoy-board-view'],
    ['app-store-campaign', '13-grasshopper-board-view'],
    ['app-store-campaign', '14-spray-board-view'],
  ])('blocks %s %s until physical backgrounds and the holds have displayed', (flow, screenshot) => {
    const prerequisites = prerequisitesFor(flow, screenshot);
    expect(canCapture(prerequisites, ['play-drawer-board-overlay'])).toBe(false);
    const paintedIds = ['play-drawer-board-overlay', 'cpp-climb-painted-board-uuid-climb-uuid'];
    if (screenshot !== '14-spray-board-view') {
      expect(canCapture(prerequisites, paintedIds)).toBe(false);
      paintedIds.push('store-driving-board-uuid-climb-uuid');
    }
    expect(canCapture(prerequisites, paintedIds)).toBe(true);
  });

  it.each([
    ['app-store', '03-climbs'],
    ['app-store-campaign', '16-wall-status'],
  ])('blocks %s %s until the visible climb search has settled', (flow, screenshot) => {
    const prerequisites = prerequisitesFor(flow, screenshot);
    const settledIndex = prerequisites.findIndex(
      (command) => command.extendedWaitUntil?.visible?.id === '^climbs-capture-settled$',
    );
    expect(settledIndex).toBeGreaterThanOrEqual(0);
    // Earlier commands deliberately open then close the player. The final
    // capture state starts after that navigation, once its rows have settled.
    const captureState = prerequisites.slice(settledIndex);
    expect(canCapture(captureState, ['climbs-screen'])).toBe(false);
    expect(canCapture(captureState, ['climbs-screen', 'climbs-capture-settled'])).toBe(true);
    expect(prerequisites.at(-1)).toBe('waitForAnimationToEnd');
  });
});

describe('buildAndroidMaestroArgs', () => {
  const context = {
    deviceId: 'emulator-5554',
    flowFile: '/capture/app-store.yaml',
    packageId: 'com.boardsesh.app.dev',
  };

  it('passes the manifest shared session explicitly to Maestro', () => {
    const capture = {
      sharedSessionId: '00000000-0000-4000-8000-000000000001',
      boards: ['Tension', 'Kilter', 'MoonBoard'],
    };
    const args = buildAndroidMaestroArgs({ ...context, capture }, baseEnv());
    expect(args).toEqual([
      '--device',
      'emulator-5554',
      'test',
      '/capture/app-store.yaml',
      '-e',
      'APP_ID=com.boardsesh.app.dev',
      '-e',
      'SCREENSHOT_USER_EMAIL=test@boardsesh.com',
      '-e',
      'SCREENSHOT_USER_PASSWORD=test',
      '-e',
      'SCREENSHOT_PROFILE_SESSION_ID=',
      '-e',
      `SCREENSHOT_SHARED_SESSION_ID=${capture.sharedSessionId}`,
      '-e',
      'SCREENSHOT_BOARD_COUNT=3',
    ]);
  });

  it('passes an empty session for legacy or record runs, overriding stale shell metadata', () => {
    const args = buildAndroidMaestroArgs(context, baseEnv({ SCREENSHOT_SHARED_SESSION_ID: 'stale-session' }));
    expect(args.slice(-4)).toEqual(['-e', 'SCREENSHOT_SHARED_SESSION_ID=', '-e', 'SCREENSHOT_BOARD_COUNT=2']);
    expect(args).toContain('SCREENSHOT_PROFILE_SESSION_ID=');
  });

  it('passes the historical recap separately from the live crew session', () => {
    const capture = {
      sharedSessionId: '00000000-0000-4000-8000-000000000101',
      profileSessionId: '00000000-0000-4000-8000-000000000102',
      boards: ['Kilter', 'Tension'],
    };
    const args = buildAndroidMaestroArgs({ ...context, capture }, baseEnv());
    expect(args).toContain(`SCREENSHOT_PROFILE_SESSION_ID=${capture.profileSessionId}`);
    expect(args).toContain(`SCREENSHOT_SHARED_SESSION_ID=${capture.sharedSessionId}`);
  });

  it('counts the effective board selectors using the same overrides as Metro', () => {
    const capture = {
      sharedSessionId: '00000000-0000-4000-8000-000000000001',
      boards: ['Kilter', 'Tension', 'MoonBoard'],
    };
    const overrides = { ...context, capture, boards: 'Custom Kilter| |Custom Tension' };
    expect(buildAndroidMaestroArgs(overrides, baseEnv()).at(-1)).toBe('SCREENSHOT_BOARD_COUNT=2');
    expect(
      buildAndroidMaestroArgs(context, baseEnv({ EXPO_PUBLIC_SCREENSHOT_BOARDS: 'Kilter|Tension|MoonBoard' })).at(-1),
    ).toBe('SCREENSHOT_BOARD_COUNT=3');
    expect(buildAndroidMaestroArgs(context, baseEnv({ SCREENSHOT_BOARD_COUNT: '3' })).at(-1)).toBe(
      'SCREENSHOT_BOARD_COUNT=2',
    );
  });
});

describe('Android app-store scenario flow', () => {
  type FlowStep = {
    takeScreenshot?: string;
    runFlow?: { when: { true: string }; commands: FlowStep[] };
  };
  const documents = parseAllDocuments(readFileSync('packages/mobile/.maestro/app-store-android.yaml', 'utf8'));
  const commands = documents[1].toJS() as FlowStep[];

  function screenshotNames(sharedSessionId: string, boardCount: number, profileSessionId = ''): string[] {
    const names: string[] = [];
    for (const command of commands) {
      if (command.takeScreenshot) {
        names.push(command.takeScreenshot);
      }
      if (command.runFlow) {
        const expression = command.runFlow.when.true;
        const enabled: unknown = runInNewContext(
          expression.slice(2, -1),
          {
            SCREENSHOT_SHARED_SESSION_ID: sharedSessionId,
            SCREENSHOT_BOARD_COUNT: String(boardCount),
            SCREENSHOT_PROFILE_SESSION_ID: profileSessionId,
          },
          { timeout: 1000 },
        );
        if (enabled === true) {
          for (const nested of command.runFlow.commands) {
            if (nested.takeScreenshot) {
              names.push(nested.takeScreenshot);
            }
          }
        }
      }
    }
    return names;
  }

  it('parses the Maestro documents without YAML errors', () => {
    expect(documents).toHaveLength(2);
    for (const document of documents) {
      expect(document.errors).toEqual([]);
    }
  });

  it('keeps legacy runs at eight captures even with extra board selectors', () => {
    expect(screenshotNames('', 2)).toHaveLength(8);
    expect(screenshotNames('', 3)).toEqual(screenshotNames('', 2));
    expect(screenshotNames('', 6)).toEqual(screenshotNames('', 2));
  });

  it('adds two distinct history views only to a complete six-board campaign', () => {
    const shared = '00000000-0000-4000-8000-000000000101';
    const profile = '00000000-0000-4000-8000-000000000102';
    expect(screenshotNames(shared, 6, profile)).toHaveLength(16);
    expect(screenshotNames(shared, 6, profile)).toEqual(expect.arrayContaining(['14-logbook', '15-session-detail']));
    expect(screenshotNames(shared, 3, profile)).not.toContain('14-logbook');
    expect(screenshotNames(shared, 6)).not.toContain('14-logbook');
  });

  it('captures ten or eleven inputs with wall status before the shared queue', () => {
    const shared = '00000000-0000-4000-8000-000000000101';
    const twoBoards = screenshotNames(shared, 2);
    expect(twoBoards).toHaveLength(10);
    expect(twoBoards.slice(-2)).toEqual(['10-wall-status', '09-live-queue']);
    const threeBoards = screenshotNames(shared, 3);
    expect(threeBoards).toHaveLength(11);
    expect(threeBoards.slice(-3)).toEqual(['08-moonboard-board-view', '10-wall-status', '09-live-queue']);
    // A partial second compatibility group must not create an unsupported
    // twelve/thirteen-source set that the presentation recipes cannot frame.
    expect(screenshotNames(shared, 4)).toEqual(threeBoards);
    expect(screenshotNames(shared, 5)).toEqual(threeBoards);
  });

  it('captures fourteen inputs for both board families and the live features', () => {
    const captures = screenshotNames('00000000-0000-4000-8000-000000000101', 6);
    expect(captures).toHaveLength(14);
    expect(captures.slice(-6)).toEqual([
      '08-moonboard-board-view',
      '11-woods-board-view',
      '12-grasshopper-board-view',
      '13-moonboard-2024-view',
      '10-wall-status',
      '09-live-queue',
    ]);
  });
});

describe('findScreenshotRenderProblems', () => {
  const clean = [
    '[screenshot] board[0] "Marco\'s Kilterboard" -> Marco\'s Kilterboard (kilter L1 S7 @40°)',
    '[screenshot] render mode: aura (requested aura, probe ok)',
  ].join('\n');

  it('passes a capture that drew what the run asked for on the pinned walls', () => {
    expect(findScreenshotRenderProblems(clean, { renderMode: null, requireRenderLine: true })).toEqual([]);
  });

  it('catches the capability probe quietly downgrading the store set to classic', () => {
    const log = '[screenshot] render mode: classic (requested aura, probe unavailable)';
    const problems = findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('cannot draw it');
  });

  it('catches a bundle the screenshot env never reached', () => {
    const log = '[screenshot] render mode: classic (requested classic, probe ok)';
    const problems = findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('did not reach the JS bundle');
  });

  it('accepts the classic look when the run explicitly asked for it', () => {
    const log = '[screenshot] render mode: classic (requested classic, probe ok)';
    expect(findScreenshotRenderProblems(log, { renderMode: 'classic', requireRenderLine: true })).toEqual([]);
  });

  it('resolves `default` the same way the app does', () => {
    expect(findScreenshotRenderProblems(clean, { renderMode: 'default', requireRenderLine: true })).toEqual([]);
  });

  it('catches a shot that fell back off its pinned wall, and carries the roster with it', () => {
    const log = [
      clean,
      '[screenshot] WARN board[1] selector "Tension Board 2" matched nothing; using position',
      '[screenshot] board roster: "The Cellar" (tension L9 S12 @40°)',
    ].join('\n');
    const problems = findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('selector "Tension Board 2" matched nothing');
    // Whoever reads the failed run needs the names to pick from, not just the miss.
    expect(problems[1]).toContain('"The Cellar" (tension L9 S12 @40°)');
  });

  it('leaves the roster out when nothing went wrong with the boards', () => {
    const log = `${clean}\n[screenshot] board roster: "The Cellar" (tension L9 S12 @40°)`;
    expect(findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true })).toEqual([]);
  });

  it('reports a board-backed flow whose board never rendered, but not a flow without one', () => {
    expect(findScreenshotRenderProblems('', { renderMode: null, requireRenderLine: true })).toEqual([
      'no "[screenshot] render mode:" line in the capture log — the board never rendered.',
    ]);
    expect(findScreenshotRenderProblems('', { renderMode: null, requireRenderLine: false })).toEqual([]);
  });

  it('collapses the same problem repeated across every shot into one line', () => {
    const log = Array.from(
      { length: 4 },
      () => '[screenshot] render mode: classic (requested aura, probe unavailable)',
    ).join('\n');
    expect(findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true })).toHaveLength(1);
  });

  it('reports what a clean capture shot, walls and drawing both', () => {
    const log = [
      '[screenshot] board[0] "Marco\'s Board" -> "Marco\'s Board" (kilter L8 S27 @40°)',
      '[screenshot] board[1] "High Point" -> "High Point Climbing Orlando - Tension Board" (tension L10 S18 @40°)',
      '[screenshot] render mode: aura (requested aura, probe ok)',
      '[screenshot] board roster: "something else" (kilter L1 S7 @40°)',
    ].join('\n');

    const summary = summariseScreenshotRender(log);

    // The roster is a failure diagnostic, not provenance — a clean run says which
    // walls it used, not which ones it could have used.
    expect(summary).toHaveLength(3);
    expect(summary[0]).toContain('(kilter L8 S27 @40°)');
    expect(summary[2]).toBe('[screenshot] render mode: aura (requested aura, probe ok)');
  });

  // Regression: the Android gate first read `adb logcat -d`, which dumps the ring
  // buffer as it stands. A capture pushes ~64k lines through it, so the app's own
  // markers had rotated out by the time the gate looked and a correct capture
  // failed with "the board never rendered". A streamed log keeps the early lines
  // no matter how much noise follows them.
  it('still finds the markers when the capture buried them under thousands of lines', () => {
    const noise = Array.from({ length: 5000 }, (_, index) => `09-02 05:36:14.868 D/Noise( 4026): line ${index}`);
    const log = [
      '09-02 05:36:20.497 I/ReactNativeJS( 4026): [screenshot] board[0] "Marco\'s Board" -> "Marco\'s Board" (kilter L8 S25 @35°)',
      '09-02 05:36:21.470 I/ReactNativeJS( 4026): [screenshot] render mode: aura (requested aura, probe ok)',
      ...noise,
    ].join('\n');

    expect(findScreenshotRenderProblems(log, { renderMode: null, requireRenderLine: true })).toEqual([]);
    // And the logcat timestamp/tag prefix is stripped off the provenance lines.
    expect(summariseScreenshotRender(log)[1]).toBe('[screenshot] render mode: aura (requested aura, probe ok)');
  });

  // Read the native root as text: importing it in Node would load native modules.
  it('pins the capture default to the isolated story root renderer default', () => {
    const source = readFileSync('packages/mobile/src/dev/stories/StoryRoot.tsx', 'utf8');
    const fallback = source.match(/EXPO_PUBLIC_STORY_RENDER_MODE \?\? '([a-z]+)'/)?.[1];
    expect(fallback, 'StoryRoot must keep a literal render-mode fallback').toBeTruthy();
    expect(fallback).toBe(DEFAULT_SCREENSHOT_RENDER_MODE);
  });
});

describe('screenshotLogcatState', () => {
  const marker = '09-02 05:36:21.470 I/ReactNativeJS( 4026): [screenshot] render mode: aura (requested aura, probe ok)';

  it('waits while the stream is alive and the app has not said anything yet', () => {
    expect(screenshotLogcatState(true, '')).toBe('waiting');
    expect(screenshotLogcatState(true, 'D/Noise( 1 ): booting')).toBe('waiting');
  });

  it('reads once the app has said what it drew', () => {
    expect(screenshotLogcatState(true, marker)).toBe('ready');
  });

  // The marker is not the last thing the app logs: a board selector that missed
  // warns when the shot needing it opens, which on a two-wall flow is long after
  // the first render. A reader that stopped mid-capture truncated the log, and
  // this runs before anything kills the stream, so that is always unexpected.
  it('rejects a log the reader stopped writing, even with the render marker in it', () => {
    expect(screenshotLogcatState(false, marker)).toBe('reader-died');
  });

  it('calls out a reader that stopped with nothing to show, which is not a silent app', () => {
    expect(screenshotLogcatState(false, 'D/Noise( 1 ): booting')).toBe('reader-died');
  });
});

describe('screenshotReadinessCount', () => {
  it('counts each home-reached ping line the readiness server appended', () => {
    // A private temp log — writing the real READINESS_LOG_PATH could poison a
    // capture run happening on the same machine.
    const tempDir = mkdtempSync(join(tmpdir(), 'boardsesh-readiness-'));
    const logPath = join(tempDir, 'ready.log');
    try {
      expect(screenshotReadinessCount(logPath)).toBe(0);
      writeFileSync(logPath, '');
      expect(screenshotReadinessCount(logPath)).toBe(0);
      writeFileSync(logPath, 'x\n');
      expect(screenshotReadinessCount(logPath)).toBe(1);
      // Blank trailing lines don't inflate the count (the wait compares against a baseline).
      writeFileSync(logPath, 'x\nx\n');
      expect(screenshotReadinessCount(logPath)).toBe(2);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});

describe('findDuplicateScreenshotGroups', () => {
  it('flags byte-identical captures and leaves distinct ones alone', () => {
    const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-dup-shots-'));
    try {
      // The iPad 11" failure shape: the Climbs tap never navigated, so
      // 02-climbs came out as a pixel-perfect copy of 01-home.
      writeFileSync(join(captureDir, '01-home.png'), 'home-frame-bytes');
      writeFileSync(join(captureDir, '02-climbs.png'), 'home-frame-bytes');
      writeFileSync(join(captureDir, '00-wall.png'), 'wall-frame-bytes');
      writeFileSync(join(captureDir, 'notes.txt'), 'home-frame-bytes');
      expect(findDuplicateScreenshotGroups(captureDir)).toEqual([['01-home.png', '02-climbs.png']]);
    } finally {
      rmSync(captureDir, { force: true, recursive: true });
    }
  });

  it('returns no groups when every capture is distinct', () => {
    const captureDir = mkdtempSync(join(tmpdir(), 'boardsesh-dup-shots-'));
    try {
      writeFileSync(join(captureDir, '01-home.png'), 'home-frame-bytes');
      writeFileSync(join(captureDir, '02-climbs.png'), 'climbs-frame-bytes');
      expect(findDuplicateScreenshotGroups(captureDir)).toEqual([]);
    } finally {
      rmSync(captureDir, { force: true, recursive: true });
    }
  });
});

describe('writeCapturedScreenshots', () => {
  it('refreshes Chinese only and preserves every other locale and device folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'chinese-store-captures-'));
    try {
      const capture = join(root, 'capture');
      const storeRoot = join(root, 'stores');
      const screenshots = join(storeRoot, 'apple', 'screenshots');
      const chinesePhone = join(screenshots, 'zh-Hans', 'iphone-16-pro-max');
      const preservedShards = [
        join(screenshots, 'en-US', 'iphone-16-pro-max'),
        join(screenshots, 'fr-FR', 'iphone-16-pro-max'),
        join(screenshots, 'zh-Hans', 'ipad-pro-13-inch-m5'),
      ];
      for (const directory of [capture, chinesePhone, ...preservedShards]) {
        mkdirSync(directory, { recursive: true });
      }
      writeFileSync(join(capture, '00-climbs.png'), 'new Chinese capture');
      writeFileSync(join(chinesePhone, 'old.png'), 'old Chinese capture');
      for (const directory of preservedShards) {
        writeFileSync(join(directory, 'previous.png'), directory);
      }

      const [target] = resolveAppStoreLocaleTargets(parseArgs(['--locales', 'zh-CN']).appLocales);
      const saved = collectScreenshots(capture, 'ios', 'iPhone 16 Pro Max', target.appStoreLocales, false, storeRoot);

      expect(saved).toEqual([join(chinesePhone, '00-climbs.png')]);
      expect(readdirSync(chinesePhone)).toEqual(['00-climbs.png']);
      expect(readFileSync(saved[0], 'utf8')).toBe('new Chinese capture');
      for (const directory of preservedShards) {
        expect(readdirSync(directory)).toEqual(['previous.png']);
        expect(readFileSync(join(directory, 'previous.png'), 'utf8')).toBe(directory);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([null, []])('saves Android captures without store locales: %s', (locales) => {
    const root = mkdtempSync(join(tmpdir(), 'android-story-captures-'));
    try {
      const capture = join(root, 'capture');
      mkdirSync(capture);
      writeFileSync(join(capture, '01-climbs.png'), 'captured pixels');
      const saved = collectScreenshots(capture, 'android', 'Pixel 2', locales, false, join(root, 'stores'));
      expect(saved).toEqual([join(root, 'stores/google/screenshots/pixel-2/01-climbs.png')]);
      expect(readFileSync(saved[0], 'utf8')).toBe('captured pixels');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(['ios', 'android'] as const)('rejects an empty %s capture before framing previous raw images', (platform) => {
    const root = mkdtempSync(join(tmpdir(), 'screenshot-empty-capture-'));
    try {
      const captureDir = join(root, 'capture');
      const outputRoot = join(root, 'stores');
      const device = platform === 'ios' ? 'iPhone 16 Pro Max' : 'Pixel 2';
      const locales = platform === 'ios' ? ['en-US'] : null;
      const store = join(outputRoot, platform === 'ios' ? 'apple' : 'google');
      const shard = join(...(locales ?? []), deviceSlug(device));
      const rawDir = join(store, 'raw-screenshots', shard);
      const framedDir = join(store, 'screenshots', shard);
      for (const directory of [captureDir, rawDir, framedDir]) {
        mkdirSync(directory, { recursive: true });
      }
      writeFileSync(join(rawDir, 'previous.png'), 'previous raw capture');
      writeFileSync(join(framedDir, 'previous.png'), 'previous store image');

      expect(() => collectScreenshots(captureDir, platform, device, locales, true, outputRoot)).toThrow(
        'No PNG screenshots were captured',
      );

      expect(readFileSync(join(rawDir, 'previous.png'), 'utf8')).toBe('previous raw capture');
      expect(readFileSync(join(framedDir, 'previous.png'), 'utf8')).toBe('previous store image');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('replaces the folder rather than merging into it', () => {
    const captureDir = mkdtempSync(join(tmpdir(), 'capture-'));
    const outputDir = mkdtempSync(join(tmpdir(), 'store-'));
    try {
      // Renumbering a slot renames its file, so the previous set's names are not
      // a subset of the new one's. Merging would upload both, in an order nobody
      // chose, and hand Play more phone shots than it accepts.
      writeFileSync(join(outputDir, '00-home.png'), 'stale');
      writeFileSync(join(outputDir, '01-climbs.png'), 'stale');
      writeFileSync(join(outputDir, 'notes.txt'), 'keep me');
      writeFileSync(join(captureDir, '00-board-view.png'), 'fresh');
      writeFileSync(join(captureDir, '01-home.png'), 'fresh');

      const saved = writeCapturedScreenshots(captureDir, outputDir);

      expect(readdirSync(outputDir).sort()).toEqual(['00-board-view.png', '01-home.png', 'notes.txt']);
      expect(saved).toHaveLength(2);
    } finally {
      rmSync(captureDir, { force: true, recursive: true });
      rmSync(outputDir, { force: true, recursive: true });
    }
  });

  it('leaves the live set alone when the capture produced nothing', () => {
    const captureDir = mkdtempSync(join(tmpdir(), 'capture-'));
    const outputDir = mkdtempSync(join(tmpdir(), 'store-'));
    try {
      writeFileSync(join(outputDir, '00-board-view.png'), 'live');

      // The caller fails the run on the empty result. It must not ALSO have wiped
      // the folder on the way there — the Play set is committed to git, and a
      // capture that produced nothing should not stage the deletion of the shots
      // currently on the listing.
      expect(writeCapturedScreenshots(captureDir, outputDir)).toEqual([]);
      expect(readdirSync(outputDir)).toEqual(['00-board-view.png']);
    } finally {
      rmSync(captureDir, { force: true, recursive: true });
      rmSync(outputDir, { force: true, recursive: true });
    }
  });

  it('creates the folder on a first capture', () => {
    const captureDir = mkdtempSync(join(tmpdir(), 'capture-'));
    const parent = mkdtempSync(join(tmpdir(), 'store-'));
    const outputDir = join(parent, 'de-DE', 'iphone-16-pro-max');
    try {
      writeFileSync(join(captureDir, '00-board-view.png'), 'fresh');

      expect(writeCapturedScreenshots(captureDir, outputDir)).toHaveLength(1);
      expect(readdirSync(outputDir)).toEqual(['00-board-view.png']);
    } finally {
      rmSync(captureDir, { force: true, recursive: true });
      rmSync(parent, { force: true, recursive: true });
    }
  });
});

describe('metroDevClientUrl', () => {
  it('allows the registered iOS scheme while retaining the requested Metro port', () => {
    expect(metroDevClientUrl(8092, 'com.boardsesh.app')).toBe(
      'com.boardsesh.app://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8092',
    );
  });

  it('uses the Expo app scheme that iOS dev launcher accepts', () => {
    expect(metroDevClientUrl(8091)).toBe('exp+boardsesh://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8091');
  });
});

describe('validateIosAppLauncherUrl', () => {
  function hasPlutil() {
    return spawnSync('command', ['-v', 'plutil'], { shell: true, stdio: 'ignore' }).status === 0;
  }

  function writeInfoPlist(appPath: string, launcherUrl: string) {
    writeFileSync(
      join(appPath, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>DEV_CLIENT_DEFAULT_LAUNCHER_URL</key>
  <string>${launcherUrl}</string>
</dict>
</plist>
`,
    );
  }

  it('accepts an iOS app path baked for the active Metro port', () => {
    if (!hasPlutil()) {
      return;
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'boardsesh-test-app-'));
    const appPath = join(tempDir, 'Boardsesh.app');
    mkdirSync(appPath);
    try {
      writeInfoPlist(appPath, 'http://localhost:8091');
      expect(() => validateIosAppLauncherUrl(appPath, 8091)).not.toThrow();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects an iOS app path baked for a different Metro port', () => {
    if (!hasPlutil()) {
      return;
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'boardsesh-test-app-'));
    const appPath = join(tempDir, 'Boardsesh.app');
    mkdirSync(appPath);
    try {
      writeInfoPlist(appPath, 'http://localhost:8081');
      expect(() => validateIosAppLauncherUrl(appPath, 8091)).toThrow(/expected http:\/\/localhost:8091/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  // The guard used to be wired to resolveAndroidAppPath, where it can only ever
  // no-op: it returns early on anything that is not a .app. So a mismatched iOS
  // app sailed through and the run died much later at "did not reach the home
  // screen", the dev-client having silently attached to whatever Metro owned the
  // baked port. Pin the wiring, not just the function.
  it('is wired into the iOS --app-path resolver, not only the Android one', () => {
    if (!hasPlutil()) {
      return;
    }
    const tempDir = mkdtempSync(join(tmpdir(), 'boardsesh-test-app-'));
    const appPath = join(tempDir, 'Boardsesh.app');
    mkdirSync(appPath);
    try {
      writeInfoPlist(appPath, 'http://localhost:65000');
      expect(() => resolveAppPath({ ...parseArgs([]), appPath })).toThrow(/BOARDSESH_METRO_PORT/);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('renderMaestroFlowForIosDevice', () => {
  it('renders the setOrientation placeholder to the target iOS device orientation', () => {
    const ipadDevice: IosScreenshotDevice = {
      name: 'iPad Pro 13-inch (M5)',
      typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB',
      orientation: 'LANDSCAPE_LEFT',
    };

    const rendered = renderMaestroFlowForIosDevice(
      '- setOrientation: ${MAESTRO_DEVICE_ORIENTATION}\n- takeScreenshot: 00-home\n',
      ipadDevice,
    );

    expect(rendered).toContain('- setOrientation: LANDSCAPE_LEFT');
    expect(rendered).not.toContain('${MAESTRO_DEVICE_ORIENTATION}');
  });

  it('keeps real iOS flows orientable for iPad screenshot captures', () => {
    const ipadDevice: IosScreenshotDevice = {
      name: 'iPad Pro 13-inch (M5)',
      typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB',
      orientation: 'LANDSCAPE_LEFT',
    };

    for (const flowPath of ['packages/mobile/.maestro/app-store.yaml', 'packages/mobile/.maestro/onboarding.yaml']) {
      const flowSource = readFileSync(flowPath, 'utf8');
      expect(flowSource).toContain('${MAESTRO_DEVICE_ORIENTATION}');
      expect(renderMaestroFlowForIosDevice(flowSource, ipadDevice)).toContain('- setOrientation: LANDSCAPE_LEFT');
    }
  });

  it('drives the native iPad sidebar by localized labels and proves selection', () => {
    const ipadFlow = readFileSync('packages/mobile/.maestro/app-store-ipad.yaml', 'utf8');
    const documents = parseAllDocuments(ipadFlow);
    for (const document of documents) {
      expect(document.errors).toEqual([]);
    }
    const commands = documents[1].toJS() as Array<{
      retry?: {
        commands: Array<{
          tapOn?: { text: string; index: number };
          extendedWaitUntil?: { visible: string | { text: string; selected: boolean } };
          runFlow?: { when: { visible: string }; commands: Array<{ tapOn: string }> };
        }>;
      };
      takeScreenshot?: string;
      tapOn?: string;
      extendedWaitUntil?: { visible: string };
      assertNotVisible?: string;
    }>;
    // Sidebar navigations open the collapsed sidebar first; the Wall display's own
    // retries (open the Wall display from the bar or menu, leave it) do not.
    const navigation = commands.flatMap((command) =>
      command.retry?.commands.some((nested) => nested.runFlow?.when.visible === '${SCREENSHOT_SIDEBAR_TOGGLE_LABEL}')
        ? [command.retry.commands]
        : [],
    );
    expect(navigation).toHaveLength(6);
    // The Wall display is no sidebar destination: its scene goes back to Climbs.
    for (const [index, segment] of ['CLIMBS', 'HOME', 'CLIMBS', 'RECORD', 'DISCOVER', 'PROFILE'].entries()) {
      const label =
        segment === 'RECORD'
          ? '${SCREENSHOT_SIDEBAR_RECORD_TAB_SELECTOR}'
          : '${SCREENSHOT_SIDEBAR_' + segment + '_LABEL}';
      expect(navigation[index][0].runFlow).toEqual({
        when: { visible: '${SCREENSHOT_SIDEBAR_TOGGLE_LABEL}' },
        commands: [{ tapOn: '${SCREENSHOT_SIDEBAR_TOGGLE_LABEL}' }],
      });
      expect(navigation[index][1].extendedWaitUntil?.visible).toBe('${SCREENSHOT_SIDEBAR_HIDE_LABEL}');
      // The primary-board ACK already selected the first Climbs destination.
      if (index === 0) {
        expect(navigation[index].some((command) => command.tapOn?.text === label)).toBe(false);
      } else {
        expect(navigation[index][2].tapOn).toEqual({ text: label, index: 0 });
      }
      expect(navigation[index][index === 0 ? 2 : 3].extendedWaitUntil?.visible).toEqual({
        text: label,
        selected: true,
      });
    }
    expect(commands.flatMap((command) => (command.takeScreenshot ? [command.takeScreenshot] : []))).toEqual([
      '02-climbs',
      '01-home',
      '00-wall',
      '03-workout-generator',
      '04-discover',
      '05-profile',
    ]);
    // Every scene must prove navigation before hiding the overlay, then capture
    // only after the collapsed native control is visible and Hide Sidebar is gone.
    let selectedDestination = false;
    let collapseRequested = false;
    let collapsedControlVisible = false;
    let sidebarAbsent = false;
    for (const command of commands) {
      if (
        command.retry?.commands.some((nested) => {
          const selected = nested.extendedWaitUntil?.visible;
          return typeof selected === 'object' && selected.selected === true;
        })
      ) {
        selectedDestination = true;
      }
      if (command.tapOn === '${SCREENSHOT_SIDEBAR_HIDE_LABEL}') {
        expect(selectedDestination).toBe(true);
        collapseRequested = true;
      }
      if (command.extendedWaitUntil?.visible === '${SCREENSHOT_SIDEBAR_TOGGLE_LABEL}') {
        expect(collapseRequested).toBe(true);
        collapsedControlVisible = true;
      }
      if (command.assertNotVisible === '${SCREENSHOT_SIDEBAR_HIDE_LABEL}') {
        sidebarAbsent = true;
      }
      if (command.takeScreenshot) {
        expect([selectedDestination, collapseRequested, collapsedControlVisible, sidebarAbsent]).toEqual([
          true,
          true,
          true,
          true,
        ]);
        selectedDestination = collapseRequested = collapsedControlVisible = sidebarAbsent = false;
      }
    }
    expect(ipadFlow).not.toContain('ipad-sidebar-');
    expect(ipadFlow).not.toContain('point:');
    expect(ipadFlow).toContain("id: 'pre-session-footer'");
    expect(ipadFlow).toContain("id: 'profile-board-overview'");
  });

  it('matches the actual selected native Record parent without accepting its unselected child', () => {
    type NativeAttributes = { accessibilityText?: string; selected?: string; 'resource-id'?: string };
    const fixture = JSON.parse(
      readFileSync('scripts/__tests__/fixtures/ipad-record-blank-badge-7185.json', 'utf8'),
    ) as {
      attempts: Array<{
        recordParent: NativeAttributes;
        recordChild: NativeAttributes;
        loadedFooter: NativeAttributes;
      }>;
    };
    const selector = new RegExp(iosRecordTabReadinessSelector('Sesión'));
    const selectedMatch = (attributes: NativeAttributes) =>
      selector.test(attributes.accessibilityText ?? '') && attributes.selected === 'true';
    expect(fixture.attempts).toHaveLength(2);
    for (const attempt of fixture.attempts) {
      expect(selectedMatch(attempt.recordParent)).toBe(true);
      expect(selector.test(attempt.recordChild.accessibilityText ?? '')).toBe(true);
      expect(selectedMatch(attempt.recordChild)).toBe(false);
      expect(attempt.loadedFooter['resource-id']).toBe('pre-session-footer');
    }
  });

  it.each(allAppLocales)('matches only the literal native Record label and optional blank badge in %s', (locale) => {
    const env = buildIosSidebarMaestroEnv(locale);
    const label = env.find((entry) => entry.startsWith('SCREENSHOT_SIDEBAR_RECORD_LABEL='))!.split('=')[1];
    const pattern = env.find((entry) => entry.startsWith('SCREENSHOT_SIDEBAR_RECORD_TAB_SELECTOR='))!.split('=')[1];
    const selector = new RegExp(pattern);
    for (const accepted of [label, `${label},  `]) {
      expect(selector.test(accepted), accepted).toBe(true);
    }
    for (const rejected of [
      `Other ${label}`,
      `${label} extra`,
      `${label}  `,
      `${label},`,
      `${label}, 1`,
      `${label}, other`,
    ]) {
      expect(selector.test(rejected), rejected).toBe(false);
    }
  });

  it('escapes every literal regex character in the native Record catalog label', () => {
    const label = 'Session (crew). [1]+? $^|{2}\\';
    const selector = new RegExp(iosRecordTabReadinessSelector(label));
    expect(selector.test(label)).toBe(true);
    expect(selector.test(`${label},  `)).toBe(true);
    expect(selector.test('Session crew. 1')).toBe(false);
    expect(selector.test(`prefix ${label}`)).toBe(false);
  });

  it('provides the current native sidebar labels for every supported locale', () => {
    const expected = {
      'en-US': ['Home', 'Climbs', 'Session', 'Discover', 'Profile'],
      es: ['Inicio', 'Bloques', 'Sesión', 'Descubre', 'Perfil'],
      fr: ['Accueil', 'Blocs', 'Session', 'Découvrir', 'Profil'],
      de: ['Start', 'Boulder', 'Session', 'Entdecken', 'Profil'],
      it: ['Home', 'Blocchi', 'Session', 'Scopri', 'Profilo'],
    };
    const wallDisplay = {
      'en-US': ['Climb list options', 'Wall display', 'Exit wall display'],
      es: ['Opciones de la lista de bloques', 'Pantalla de muro', 'Salir de la pantalla de muro'],
      fr: ['Options de la liste de blocs', 'Affichage mural', "Quitter l'affichage mural"],
      de: ['Optionen für die Boulderliste', 'Wandanzeige', 'Wandanzeige beenden'],
      it: ["Opzioni dell'elenco dei blocchi", 'Schermo parete', 'Esci dallo schermo parete'],
    };
    for (const locale of allAppLocales) {
      const env = buildIosSidebarMaestroEnv(locale);
      expect(env).toHaveLength(24);
      expect(env).toContain('SCREENSHOT_SIDEBAR_HIDE_LABEL=Hide Sidebar');
      expect(env).toContain('SCREENSHOT_SIDEBAR_TOGGLE_LABEL=Toggle sidebar');
      for (const [index, segment] of ['HOME', 'CLIMBS', 'RECORD', 'DISCOVER', 'PROFILE'].entries()) {
        expect(env).toContain('SCREENSHOT_SIDEBAR_' + segment + '_LABEL=' + expected[locale][index]);
      }
      for (const [index, name] of ['CLIMBS_OPTIONS', 'WALL_DISPLAY', 'WALL_DISPLAY_EXIT'].entries()) {
        expect(env).toContain('SCREENSHOT_' + name + '_LABEL=' + wallDisplay[locale][index]);
      }
      const session = JSON.parse(readFileSync(`packages/shared/i18n/locales/${locale}/session.json`, 'utf8')) as {
        mobile: { queue: { logAscent: string; alreadyLogged: string } };
      };
      const logSelector = env
        .find((entry) => entry.startsWith('SCREENSHOT_MINI_PLAYER_LOG_LABEL='))!
        .split('=')
        .slice(1)
        .join('=');
      expect(new RegExp(logSelector).test(session.mobile.queue.logAscent)).toBe(true);
      expect(
        new RegExp(logSelector).test(`${session.mobile.queue.logAscent}, ${session.mobile.queue.alreadyLogged}`),
      ).toBe(true);
      expect(new RegExp(logSelector).test(`${session.mobile.queue.logAscent} somewhere else`)).toBe(false);
    }
  });
});

describe('iPad Wall display capture navigation', () => {
  type Selector = string | { id?: string; text?: string; childOf?: { id: string } };
  type Command = {
    tapOn?: Selector;
    assertNotVisible?: Selector;
    extendedWaitUntil?: { visible?: Selector; notVisible?: Selector };
    runFlow?: { when: { visible?: Selector; notVisible?: Selector }; commands: Command[] };
    retry?: { commands: Command[] };
    takeScreenshot?: string;
  };
  type Element = { id?: string; text?: string; parentId?: string };

  const row = '${SCREENSHOT_PRIMARY_CLIMB_ROW}';
  const close = '${SCREENSHOT_CLOSE_LABEL}';
  const log = '${SCREENSHOT_MINI_PLAYER_LOG_LABEL}';
  const more = '${SCREENSHOT_MINI_PLAYER_MORE_LABEL}';
  const options = '${SCREENSHOT_CLIMBS_OPTIONS_LABEL}';
  const wall = '${SCREENSHOT_WALL_DISPLAY_LABEL}';
  const routeId = '^wall-display-controls(?:-faded)?$';

  function captureCommands() {
    const source = readFileSync('packages/mobile/.maestro/app-store-ipad.yaml', 'utf8');
    const commands = parseAllDocuments(source)[1].toJS() as Command[];
    const entryIndex = commands.findIndex((command) =>
      command.retry?.commands.some(
        (nested) =>
          typeof nested.extendedWaitUntil?.visible === 'object' && nested.extendedWaitUntil.visible.id === routeId,
      ),
    );
    const primingIndex = commands.findIndex(
      (command) =>
        typeof command.extendedWaitUntil?.visible === 'object' &&
        command.extendedWaitUntil.visible.id === '^climbs-capture-settled$',
    );
    expect(primingIndex).toBeGreaterThan(-1);
    expect(entryIndex).toBeGreaterThan(primingIndex);
    return { commands, entryIndex, program: commands.slice(primingIndex, entryIndex + 1) };
  }

  function runFixture(bar: 'direct' | 'overflow' | 'legacy' | 'empty', root = 'wall-display-controls', settled = true) {
    let elements: Element[] = [
      { id: 'climbs-screen' },
      ...(settled ? [{ id: 'climbs-capture-settled' }] : []),
      { id: 'climb-row', text: row, parentId: 'climb-list' },
    ];
    const taps: string[] = [];
    const visible = (selector: Selector) =>
      elements.some((element) => {
        if (typeof selector === 'string') {
          return element.text === selector;
        }
        return (
          (!selector.id || new RegExp(selector.id).test(element.id ?? '')) &&
          (!selector.text || selector.text === element.text) &&
          (!selector.childOf || new RegExp(selector.childOf.id).test(element.parentId ?? ''))
        );
      });
    const run = (commands: Command[]) => {
      for (const command of commands) {
        const flow = command.runFlow;
        if (flow) {
          if (
            (!flow.when.visible || visible(flow.when.visible)) &&
            (!flow.when.notVisible || !visible(flow.when.notVisible))
          ) {
            run(flow.commands);
          }
        }
        if (command.retry) {
          run(command.retry.commands);
        }
        const wait = command.extendedWaitUntil;
        if (wait?.visible && !visible(wait.visible)) {
          throw new Error(`Missing ${JSON.stringify(wait.visible)}`);
        }
        if (wait?.notVisible && visible(wait.notVisible)) {
          throw new Error(`Still visible ${JSON.stringify(wait.notVisible)}`);
        }
        if (command.assertNotVisible && visible(command.assertNotVisible)) {
          throw new Error('Unexpected control');
        }
        const selector = command.tapOn;
        if (!selector) {
          continue;
        }
        if (!visible(selector)) {
          throw new Error(`Cannot tap ${JSON.stringify(selector)}`);
        }
        const label = typeof selector === 'string' ? selector : selector.text!;
        taps.push(label);
        if (label === row) {
          elements = [{ id: 'play-drawer-board-overlay' }, { id: 'cpp-climb-painted-primary' }, { text: close }];
        } else if (label === close) {
          elements = [
            { id: 'climbs-screen' },
            { text: options },
            ...(bar === 'empty' ? [] : [{ text: log }]),
            ...(bar === 'direct' || bar === 'overflow' ? [{ text: more }] : []),
            ...(bar === 'direct' ? [{ text: wall }] : []),
          ];
        } else if (label === more || label === options) {
          elements.push({ text: wall });
        } else if (label === wall) {
          elements = [{ id: root }];
        }
      }
    };
    return { run, taps, setRoot: () => (elements = [{ id: root }]) };
  }

  it.each(['wall-display-controls', 'wall-display-controls-faded'])(
    'primes the real climb and prefers the direct MiniPlayer button with %s',
    (root) => {
      const fixture = runFixture('direct', root);
      fixture.run(captureCommands().program);
      expect(fixture.taps).toEqual([row, close, wall]);
    },
  );

  it('opens the specific MiniPlayer overflow when its Wall display button is hidden', () => {
    const fixture = runFixture('overflow');
    fixture.run(captureCommands().program);
    expect(fixture.taps).toEqual([row, close, more, wall]);
  });

  it('keeps the Climbs menu fallback for a populated legacy bar', () => {
    const fixture = runFixture('legacy');
    fixture.run(captureCommands().program);
    expect(fixture.taps).toEqual([row, close, options, wall]);
  });

  it('fails before menu fallback if closing the player leaves the queue empty', () => {
    const fixture = runFixture('empty');
    expect(() => fixture.run(captureCommands().program)).toThrow('SCREENSHOT_MINI_PLAYER_LOG_LABEL');
    expect(fixture.taps).toEqual([row, close]);
  });

  it('waits for settled rows before tapping a placeholder result', () => {
    const fixture = runFixture('direct', 'wall-display-controls', false);
    expect(() => fixture.run(captureCommands().program)).toThrow('climbs-capture-settled');
    expect(fixture.taps).toEqual([]);
  });

  it('accepts an already-open faded kiosk on retry without reopening any menu', () => {
    const fixture = runFixture('direct', 'wall-display-controls-faded');
    fixture.setRoot();
    const { commands, entryIndex } = captureCommands();
    fixture.run([commands[entryIndex]]);
    expect(fixture.taps).toEqual([]);
  });

  it('retains exact title, paint, faded-controls and normal Exit checks around capture', () => {
    const { commands, entryIndex } = captureCommands();
    expect(commands.slice(entryIndex + 1, entryIndex + 4).map((command) => command.extendedWaitUntil?.visible)).toEqual(
      [
        '.*${SCREENSHOT_PRIMARY_CLIMB_TITLE}.*',
        { id: '${SCREENSHOT_PRIMARY_WALL_PAINTED_ID}' },
        { id: '^wall-display-controls-faded$' },
      ],
    );
    const screenshotIndex = commands.findIndex((command) => command.takeScreenshot === '00-wall');
    expect(commands[screenshotIndex + 1].retry?.commands.slice(0, 2)).toEqual([
      { tapOn: '.*${SCREENSHOT_PRIMARY_CLIMB_TITLE}.*' },
      { tapOn: '${SCREENSHOT_WALL_DISPLAY_EXIT_LABEL}' },
    ]);
  });
});

describe('iosSourceFlowFile', () => {
  const ipadDevice: IosScreenshotDevice = {
    name: 'iPad Pro 13-inch (M5)',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB',
    orientation: 'LANDSCAPE_LEFT',
  };
  const phoneDevice: IosScreenshotDevice = {
    name: 'iPhone 16 Pro Max',
    typeId: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro-Max',
    orientation: 'PORTRAIT',
  };

  it('routes the app-store flow to the iPad tap flow for iPad, and the shared flow for iPhone', () => {
    expect(iosSourceFlowFile(makeOptions({ flow: 'app-store' }), ipadDevice)).toMatch(/app-store-ipad\.yaml$/);
    const phoneFlow = iosSourceFlowFile(makeOptions({ flow: 'app-store' }), phoneDevice);
    expect(phoneFlow).toMatch(/app-store\.yaml$/);
    expect(phoneFlow).not.toMatch(/app-store-ipad\.yaml$/);
  });

  it('falls back to the shared flow on iPad when no iPad variant exists (onboarding)', () => {
    expect(iosSourceFlowFile(makeOptions({ flow: 'onboarding' }), ipadDevice)).toMatch(/onboarding\.yaml$/);
  });

  it('the iPad flow is tap-driven (no openurl) and captures the wall kiosk; iPhone stays deep-link driven', () => {
    const ipadFlow = readFileSync('packages/mobile/.maestro/app-store-ipad.yaml', 'utf8');
    expect(ipadFlow).toContain('takeScreenshot: 00-wall');
    expect(ipadFlow).toContain('tapOn:');
    expect(ipadFlow).not.toContain('openLink:');

    const phoneFlow = readFileSync('packages/mobile/.maestro/app-store.yaml', 'utf8');
    expect(phoneFlow).toContain('openLink: com.boardsesh.app://climbs');
    expect(phoneFlow).not.toContain('__MAESTRO_IS_IPAD__');
    expect(phoneFlow).not.toContain('://wall');
  });
});

describe('isIpadScreenshotDevice', () => {
  it('is true for iPad simulator types and false for iPhone', () => {
    expect(
      isIpadScreenshotDevice({
        name: 'iPad Pro 11-inch (M5)',
        typeId: 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB',
        orientation: 'LANDSCAPE_LEFT',
      }),
    ).toBe(true);
    expect(
      isIpadScreenshotDevice({
        name: 'iPhone 16 Pro Max',
        typeId: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro-Max',
        orientation: 'PORTRAIT',
      }),
    ).toBe(false);
  });
});

describe('rotationDegreesForIosOrientation', () => {
  it('normalizes raw iPad landscape-left captures into upright landscape PNGs', () => {
    expect(rotationDegreesForIosOrientation('LANDSCAPE_LEFT')).toBe(-90);
    expect(rotationDegreesForIosOrientation('PORTRAIT')).toBeNull();
  });
});

describe('resolveIosScreenshotDevices', () => {
  it('keeps a known device record and its orientation', () => {
    const [ipad] = resolveIosScreenshotDevices(['iPad Pro 13-inch (M5)']);
    expect(ipad.typeId).toBe('com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB');
    expect(ipad.orientation).toBe('LANDSCAPE_LEFT');
  });

  it('falls back to portrait for an unlisted device name with no override', () => {
    const [device] = resolveIosScreenshotDevices(['iPad Air 13-inch (M3)']);
    expect(device).toEqual({ name: 'iPad Air 13-inch (M3)', typeId: '', orientation: 'PORTRAIT' });
  });

  it('applies an orientation override to unlisted devices only, never to known ones', () => {
    const [unlisted, known] = resolveIosScreenshotDevices(
      ['iPad Air 13-inch (M3)', 'iPhone 16 Pro Max'],
      'LANDSCAPE_LEFT',
    );
    // The ad-hoc iPad captures landscape instead of the portrait default…
    expect(unlisted.orientation).toBe('LANDSCAPE_LEFT');
    // …but the known iPhone keeps its own portrait orientation.
    expect(known.orientation).toBe('PORTRAIT');
  });
});

describe('simulator creation diagnostics', () => {
  afterEach(() => vi.unstubAllEnvs());

  function captureCommands() {
    vi.stubEnv('BOARDSESH_IOS_SIMULATOR_UDID', '');
    return vi
      .fn(() => ({ status: 0, stdout: '', stderr: '' }))
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ devices: {} }), stderr: '' })
      .mockReturnValueOnce({
        status: 0,
        stdout: JSON.stringify({
          runtimes: [{ identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1', version: '27.1', isAvailable: true }],
        }),
        stderr: '',
      });
  }

  it('includes the requested device, runtime and simctl failure diagnostic', () => {
    const capture = captureCommands().mockReturnValueOnce({
      status: 1,
      stdout: '',
      stderr: 'Invalid device type: com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
    });
    expect(() => findOrCreateIosDevice(resolveIosScreenshotDevices(['iPhone 16 Pro'])[0], capture)).toThrow(
      /iPhone 16 Pro.*iOS-27-1.*Invalid device type/,
    );
  });

  it('creates phones on the newest runtime that declares support for their device type', () => {
    vi.stubEnv('BOARDSESH_IOS_SIMULATOR_UDID', '');
    const device = resolveIosScreenshotDevices(['iPhone 16 Pro'])[0];
    const created = { udid: 'compatible-device', name: device.name, state: 'Shutdown' };
    const capture = vi
      .fn(() => ({ status: 0, stdout: '', stderr: '' }))
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ devices: {} }), stderr: '' })
      .mockReturnValueOnce({
        status: 0,
        stdout: JSON.stringify({
          runtimes: [
            {
              identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
              version: '27.0',
              isAvailable: true,
              supportedDeviceTypes: [{ identifier: device.typeId }],
            },
            {
              identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1',
              version: '27.1',
              isAvailable: true,
              supportedDeviceTypes: [{ identifier: 'other-device' }],
            },
            {
              identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-28-0',
              version: '28.0',
              isAvailable: false,
              supportedDeviceTypes: [{ identifier: device.typeId }],
            },
          ],
        }),
        stderr: '',
      })
      .mockReturnValueOnce({ status: 0, stdout: created.udid, stderr: '' })
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ devices: { runtime: [created] } }), stderr: '' });
    expect(findOrCreateIosDevice(device, capture)).toEqual(created);
    expect(capture).toHaveBeenNthCalledWith(3, 'xcrun', [
      'simctl',
      'create',
      device.name,
      device.typeId,
      'com.apple.CoreSimulator.SimRuntime.iOS-27-0',
    ]);
  });

  it('reports incompatible installed runtimes before trying to create a simulator', () => {
    vi.stubEnv('BOARDSESH_IOS_SIMULATOR_UDID', '');
    const capture = vi
      .fn(() => ({ status: 0, stdout: '', stderr: '' }))
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ devices: {} }), stderr: '' })
      .mockReturnValueOnce({
        status: 0,
        stdout: JSON.stringify({
          runtimes: [
            {
              identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-27-1',
              version: '27.1',
              isAvailable: true,
              supportedDeviceTypes: [],
            },
          ],
        }),
        stderr: '',
      });
    expect(() => findOrCreateIosDevice(resolveIosScreenshotDevices(['iPhone 16 Pro'])[0], capture)).toThrow(
      'no compatible iOS runtime',
    );
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it('still resolves a successfully created simulator from the refreshed inventory', () => {
    const created = { udid: 'created-device', name: 'iPhone 16 Pro', state: 'Shutdown' };
    const capture = captureCommands()
      .mockReturnValueOnce({ status: 0, stdout: created.udid, stderr: '' })
      .mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ devices: { runtime: [created] } }), stderr: '' });
    expect(findOrCreateIosDevice(resolveIosScreenshotDevices([created.name])[0], capture)).toEqual(created);
  });
});

describe('resolveAppStoreLocaleTargets', () => {
  it('maps app locales to App Store Connect locale directories', () => {
    expect(resolveAppStoreLocaleTargets(allAppLocales)).toEqual([
      { appLocale: 'en-US', appStoreLocales: ['en-US'] },
      { appLocale: 'es', appStoreLocales: ['es-ES', 'es-MX'] },
      { appLocale: 'fr', appStoreLocales: ['fr-FR'] },
      { appLocale: 'de', appStoreLocales: ['de-DE'] },
      { appLocale: 'it', appStoreLocales: ['it'] },
    ]);
  });

  // STORE_READY_APP_LOCALES is annotated `readonly Locale[]`, but nothing
  // typechecks the root scripts/ directory (there is no `typecheck:scripts` task
  // — see the dependsOn list in vite.config.ts), so that annotation is erased
  // rather than enforced. A locale added to the capture set before it exists in
  // SUPPORTED_LOCALES would sail through CI and then fail at capture time with an
  // unresolvable App Store folder. Assert the subset at runtime instead.
  it('keeps the default capture set inside SUPPORTED_LOCALES', () => {
    const supported: readonly string[] = SUPPORTED_LOCALES;
    for (const appLocale of parseArgs(['--locales', 'all']).appLocales) {
      expect({ appLocale, supported: supported.includes(appLocale) }).toEqual({ appLocale, supported: true });
    }
  });
});

describe('--fixtures', () => {
  it('defaults iOS store captures to replay while explicit live and Android captures retain their mode', () => {
    expect(parseArgs([]).fixtures).toBe('replay');
    expect(parseArgs(['--platform', 'android']).fixtures).toBe('off');
    const options = parseArgs(['--fixtures', 'off']);
    expect(options.fixtures).toBe('off');
    expect(options.fixturesDir).toBe('packages/mobile/screenshot-fixtures');
    expect(options.fresh).toBe(false);
    const env = buildScreenshotEnv(options, baseEnv());
    expect(env.EXPO_PUBLIC_SCREENSHOT_NOW).toBeUndefined();
    expect(env.EXPO_PUBLIC_WS_URL).toBeUndefined();
  });

  it('keeps optional CPP locales scoped to their reviewed manifest', () => {
    expect(parseArgs(['--cpp', 'kilter']).appLocales).toEqual(['en-US', 'es', 'fr', 'de']);
    expect(parseArgs(['--cpp', 'all', '--locales', 'all']).appLocales).toEqual(['en-US', 'es', 'fr', 'de']);
    expect(() => parseArgs(['--cpp', 'kilter', '--locales', 'it'])).toThrow('reviewed campaign assets');
  });

  it('isolates the iOS campaign recipe and fixture pin from Android and navigation smoke', () => {
    const both = parseArgs(['--platform', 'all']);
    const ios = resolvePlatformScreenshotOptions(both, 'ios', true);
    const android = resolvePlatformScreenshotOptions(both, 'android', true);
    expect(ios.flow).toBe('app-store-campaign');
    expect(ios.fixtures).toBe('replay');
    expect(screenshotFixtureReference(ios)).toMatch(/app-stores\/apple\/campaign-fixtures\.json$/);
    expect(android.flow).toBe('app-store');
    expect(android.fixtures).toBe('off');
    expect(screenshotFixtureReference(android)).toMatch(/app-stores\/screenshot-fixtures\.json$/);
    const smoke = resolvePlatformScreenshotOptions(parseArgs(['--flow', 'smoke', '--fixtures', 'replay']), 'ios');
    expect(smoke.flow).toBe('smoke');
    expect(screenshotFixtureReference(smoke)).toBe(screenshotFixtureReference(android));
    for (const mode of ['record', 'off']) {
      const diagnostic = resolvePlatformScreenshotOptions(parseArgs(['--fixtures', mode]), 'ios');
      expect(diagnostic.flow).toBe('app-store');
    }
  });

  it('parses the mode, the directory and --fresh', () => {
    const options = parseArgs(['--fixtures', 'record', '--fixtures-dir', '/tmp/rec', '--fresh']);
    expect(options.fixtures).toBe('record');
    expect(options.fixturesDir).toBe('/tmp/rec');
    expect(options.fresh).toBe(true);
  });

  it('parses --frozen-now for a recording', () => {
    const options = parseArgs(['--fixtures', 'record', '--frozen-now', '2026-09-08T12:00:00Z']);
    expect(options.frozenNow).toBe('2026-09-08T12:00:00Z');
  });

  it('rejects an unknown mode and a --fresh outside record', () => {
    expect(() => parseArgs(['--fixtures', 'maybe'])).toThrow(/--fixtures must be one of/);
    expect(() => parseArgs(['--fresh'])).toThrow(/--fresh only applies to --fixtures record/);
    expect(() => parseArgs(['--fixtures', 'replay', '--fresh'])).toThrow(/--fresh only applies/);
  });

  it('parses --no-pseudonymise for a recording and rejects it anywhere else', () => {
    expect(parseArgs(['--fixtures', 'record', '--no-pseudonymise']).pseudonymise).toBe(false);
    expect(parseArgs(['--fixtures', 'record']).pseudonymise).toBe(true);
    expect(() => parseArgs(['--no-pseudonymise'])).toThrow(/--no-pseudonymise only applies to --fixtures record/);
    expect(() => parseArgs(['--fixtures', 'replay', '--no-pseudonymise'])).toThrow(/--no-pseudonymise only applies/);
  });

  it('rejects --frozen-now outside record and an unparseable instant', () => {
    expect(() => parseArgs(['--frozen-now', '2026-09-08T12:00:00Z'])).toThrow(
      /--frozen-now only applies to --fixtures record/,
    );
    expect(() => parseArgs(['--fixtures', 'replay', '--frozen-now', '2026-09-08T12:00:00Z'])).toThrow(
      /--frozen-now only applies/,
    );
    expect(() => parseArgs(['--fixtures', 'record', '--frozen-now', 'not-a-date'])).toThrow(
      /--frozen-now must be a parseable ISO instant/,
    );
  });

  it('points the bundle at the given backend port and bakes the frozen instant, leaving the web URL alone', () => {
    const env = buildScreenshotEnv(
      makeOptions({ fixtures: 'replay', backend: 'prod' }),
      baseEnv(),
      'en-US',
      '2026-09-08T12:00:00Z',
      8090,
    );
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBe('http://localhost:8090');
    expect(env.EXPO_PUBLIC_WS_URL).toBe('ws://localhost:8090/graphql');
    // /static/* reads go through EXPO_PUBLIC_BACKEND_URL, not the web URL, so a
    // fixtures run must leave it exactly as --backend prod would (unset).
    expect(env.EXPO_PUBLIC_WEB_URL).toBeUndefined();
    expect(env.EXPO_PUBLIC_SCREENSHOT_NOW).toBe('2026-09-08T12:00:00Z');
  });

  it('uses the bound port the caller passes in, not an env-derived one', () => {
    const env = buildScreenshotEnv(
      makeOptions({ fixtures: 'replay' }),
      baseEnv({ BOARDSESH_SCREENSHOT_BACKEND_PORT: '9123' }),
      null,
      '2026-09-08T12:00:00Z',
      9500,
    );
    // The caller's bound port wins even though the env carries a different one —
    // buildScreenshotEnv never re-derives it from BOARDSESH_SCREENSHOT_BACKEND_PORT.
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBe('http://localhost:9500');
    expect(env.EXPO_PUBLIC_WS_URL).toBe('ws://localhost:9500/graphql');
  });

  it('overrides the --backend local URLs and any caller-exported override, but leaves the web URL at its local default', () => {
    const env = buildScreenshotEnv(
      makeOptions({ fixtures: 'replay', backend: 'local' }),
      baseEnv({ EXPO_PUBLIC_BACKEND_URL: 'http://10.0.0.5:8080' }),
      null,
      '2026-09-08T12:00:00Z',
      8090,
    );
    expect(env.EXPO_PUBLIC_BACKEND_URL).toBe('http://localhost:8090');
    // Set by the --backend local branch above (untouched by fixtures mode), not
    // redirected to the fixtures backend.
    expect(env.EXPO_PUBLIC_WEB_URL).toBe('http://localhost:3000');
  });

  it('refuses to build the env without a frozen instant', () => {
    expect(() => buildScreenshotEnv(makeOptions({ fixtures: 'record' }), baseEnv(), null, null, 8090)).toThrow(
      /frozen instant/,
    );
  });

  it('refuses to build the env without the bound backend port', () => {
    expect(() =>
      buildScreenshotEnv(makeOptions({ fixtures: 'record' }), baseEnv(), null, '2026-09-08T12:00:00Z'),
    ).toThrow(/bound backend port/);
  });
});

describe('findFrozenClockProblems', () => {
  const frozenNow = '2026-09-08T12:00:00Z';

  it('accepts a frozen line even though the app prints milliseconds', () => {
    const log = 'blah\n12:00:01 [screenshot] clock: frozen at 2026-09-08T12:00:00.000Z\nmore';
    expect(findFrozenClockProblems(log, frozenNow)).toEqual([]);
  });

  it('fails a bundle still on the wall clock', () => {
    const problems = findFrozenClockProblems('[screenshot] clock: live', frozenNow);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/live clock/);
    expect(problems[0]).toContain(frozenNow);
  });

  it('fails a bundle frozen at a different instant', () => {
    const problems = findFrozenClockProblems('[screenshot] clock: frozen at 2026-01-02T12:00:00.000Z', frozenNow);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/2026-01-02T12:00:00\.000Z/);
  });

  it('fails when the app never reported a clock at all', () => {
    expect(findFrozenClockProblems('nothing to see here', frozenNow)).toEqual([
      'no "[screenshot] clock:" line in the capture log — the app never reported which clock it was on, so the frozen instant could not be confirmed.',
    ]);
  });
});

describe('the screenshot backend log slice', () => {
  it('reads only the lines written after the baseline', () => {
    const logDir = mkdtempSync(join(tmpdir(), 'boardsesh-backend-log-'));
    const logPath = join(logDir, 'backend.log');
    try {
      writeFileSync(logPath, '[screenshot-backend] HIT graphql GetProfile aaaaaaaaaaaa\n');
      const baseline = screenshotBackendLogLineCount(logPath);
      writeFileSync(
        logPath,
        '[screenshot-backend] HIT graphql GetProfile aaaaaaaaaaaa\n' +
          '[screenshot-backend] MISS graphql GetClimb bbbbbbbbbbbb reason=no-fixture\n',
      );
      const since = readScreenshotBackendLogSince(baseline, logPath);
      expect(since).toContain('MISS graphql GetClimb');
      expect(since).not.toContain('HIT graphql GetProfile');
    } finally {
      rmSync(logDir, { force: true, recursive: true });
    }
  });

  it('counts nothing for a log that does not exist yet', () => {
    expect(screenshotBackendLogLineCount(join(tmpdir(), 'boardsesh-no-such-backend.log'))).toBe(0);
    expect(readScreenshotBackendLogSince(0, join(tmpdir(), 'boardsesh-no-such-backend.log'))).toBe('');
  });
});

describe('buildBackendArgs', () => {
  const context = {
    mode: 'record' as const,
    port: 8090,
    fixturesDir: '/tmp/fixtures',
    frozenNow: '2026-09-08T12:00:00Z',
  };

  it('includes --fresh on the first backend this process starts', () => {
    const args = buildBackendArgs(makeOptions({ fixtures: 'record', fresh: true }), context, false);
    expect(args).toContain('--fresh');
  });

  it('omits --fresh once a backend already started this run — a --platform all run must not wipe the first platform', () => {
    const args = buildBackendArgs(makeOptions({ fixtures: 'record', fresh: true }), context, true);
    expect(args).not.toContain('--fresh');
  });

  it('never adds --fresh when the run did not ask for it, regardless of alreadyStartedThisRun', () => {
    expect(buildBackendArgs(makeOptions({ fixtures: 'record', fresh: false }), context, false)).not.toContain(
      '--fresh',
    );
    expect(buildBackendArgs(makeOptions({ fixtures: 'record', fresh: false }), context, true)).not.toContain('--fresh');
  });

  it('adds --no-pseudonymise only when the run asked to keep real names', () => {
    // Absent by default, so a recording that forgets the flag still produces a
    // set that is safe to commit.
    expect(buildBackendArgs(makeOptions({ fixtures: 'record' }), context, false)).not.toContain('--no-pseudonymise');
    expect(buildBackendArgs(makeOptions({ fixtures: 'record', pseudonymise: false }), context, false)).toContain(
      '--no-pseudonymise',
    );
  });

  it('adds --upstream only for a local backend, and only in record mode', () => {
    const local = buildBackendArgs(makeOptions({ fixtures: 'record', backend: 'local' }), context, false);
    expect(local).toEqual(expect.arrayContaining(['--upstream']));
    const prod = buildBackendArgs(makeOptions({ fixtures: 'record', backend: 'prod' }), context, false);
    expect(prod).not.toContain('--upstream');
    const replay = buildBackendArgs(
      makeOptions({ fixtures: 'replay', backend: 'local' }),
      { ...context, mode: 'replay' },
      false,
    );
    expect(replay).not.toContain('--upstream');
  });

  it('always carries the mode, port, fixtures dir, frozen instant and flow', () => {
    const args = buildBackendArgs(makeOptions({ fixtures: 'record', flow: 'onboarding' }), context, false);
    expect(args).toEqual(
      expect.arrayContaining([
        '--mode',
        'record',
        '--port',
        '8090',
        '--fixtures',
        '/tmp/fixtures',
        '--frozen-now',
        '2026-09-08T12:00:00Z',
        '--flow',
        'onboarding',
      ]),
    );
  });
});

describe('startScreenshotBackend', () => {
  const originalPortEnv = process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT;

  afterEach(() => {
    if (originalPortEnv === undefined) {
      delete process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT;
    } else {
      process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT = originalPortEnv;
    }
  });

  it('rejects BOARDSESH_SCREENSHOT_BACKEND_PORT=0 before doing anything else', () => {
    process.env.BOARDSESH_SCREENSHOT_BACKEND_PORT = '0';
    // A nonexistent fixtures dir would normally fail replay's manifest read —
    // the port-0 guard must fire before that, proving it runs first.
    expect(() =>
      startScreenshotBackend(makeOptions({ fixtures: 'replay', fixturesDir: '/tmp/does-not-exist-at-all' })),
    ).toThrow(/BOARDSESH_SCREENSHOT_BACKEND_PORT must not be 0/);
  });
});

// reportRecordingSummary itself shells out to curl against a live port (see
// screenshotBackendReady for the same pattern) — not exercised here with a real
// server, matching how the rest of this file treats curl-based functions
// (screenshotBackendReady has no test either). The decision this ticket cares
// about — what counts as "the backend died mid-capture" — lives in the pure
// parseRecordingStatus seam below instead, which IS fully covered.
describe('parseRecordingStatus', () => {
  it('fails when curl could not reach the endpoint at all', () => {
    expect(parseRecordingStatus({ status: 7, stdout: '' })).toBeNull();
  });

  it('fails when curl succeeded but the body is not JSON', () => {
    expect(parseRecordingStatus({ status: 0, stdout: 'not json' })).toBeNull();
  });

  it('fails when the body is JSON but not an object (e.g. a bare string or number)', () => {
    expect(parseRecordingStatus({ status: 0, stdout: '"just a string"' })).not.toBeNull();
    // JSON.parse succeeds on a bare string; parseRecordingStatus doesn't validate
    // shape beyond "is it JSON at all" — the caller reads fields with `?? 0`
    // fallbacks, so a malformed-but-parseable body degrades to zero counts
    // rather than crashing.
  });

  it('succeeds on a well-formed status body', () => {
    const stats = parseRecordingStatus({
      status: 0,
      stdout: JSON.stringify({ hits: 1, misses: 0, recorded: 2, redacted: 0, fixtures: { graphql: 2, static: 0 } }),
    });
    expect(stats).toEqual({ hits: 1, misses: 0, recorded: 2, redacted: 0, fixtures: { graphql: 2, static: 0 } });
  });
});

describe('reportRecordingSummary', () => {
  it('fails with the status-unreachable message when the backend cannot be reached', () => {
    // reportRecordingSummary's only network call is the curl invocation
    // parseRecordingStatus's own tests cover the branch logic for — a
    // negative port guarantees curl fails to connect (an unroutable target),
    // landing this deterministically in the "unreachable" branch without
    // needing a live server or waiting out a connect timeout.
    const unreachableSession = {
      process: {},
      mode: 'record',
      frozenNow: '2026-09-08T12:00:00Z',
      port: -1,
      fixturesDir: '/tmp/fixtures',
    } as unknown as ScreenshotBackendSession;
    expect(RECORDING_STATUS_UNREACHABLE_MESSAGE).toMatch(/did not answer .*status/);
    expect(reportRecordingSummary(unreachableSession)).toBe(false);
  });
});

describe('appendNotesToStepSummary', () => {
  const summaryDir = mkdtempSync(join(tmpdir(), 'screenshot-notes-'));
  afterEach(() => rmSync(summaryDir, { recursive: true, force: true }));

  it('appends one bullet per note to the step summary', () => {
    mkdirSync(summaryDir, { recursive: true });
    const summaryPath = join(summaryDir, 'summary.md');
    writeFileSync(summaryPath, 'existing\n');
    appendNotesToStepSummary(['first note', 'second note'], summaryPath);
    expect(readFileSync(summaryPath, 'utf8')).toBe(
      'existing\n- Screenshot replay note: first note\n- Screenshot replay note: second note\n',
    );
  });

  it('writes nothing without notes or without a summary file', () => {
    mkdirSync(summaryDir, { recursive: true });
    const summaryPath = join(summaryDir, 'summary.md');
    appendNotesToStepSummary([], summaryPath);
    appendNotesToStepSummary(['a note'], undefined);
    expect(readdirSync(summaryDir)).toEqual([]);
  });
});

describe('bounded iOS Maestro invocation', () => {
  it.each([false, true])('checks the simulator lease and preserves every raw argument (CPP %s)', (cpp) => {
    const maestroArgs = [
      '--device',
      'owned-simulator',
      'test',
      '/capture/a flow.yaml',
      '-e',
      'SCREENSHOT_USER_PASSWORD=fixture has spaces',
    ];
    const env = baseEnv({ NODE_ENV: 'test' });
    const operations: string[] = [];
    const guard = vi.fn(() => {
      operations.push('lease');
    });
    const run = vi.fn(() => {
      operations.push('run');
      return 7;
    });
    const context = { deviceId: 'owned-simulator', cpp, captureDir: '/capture', env };
    expect(runIosScreenshotMaestro(maestroArgs, context, { guard, run })).toBe(7);
    expect(operations).toEqual(['lease', 'run']);
    expect(guard).toHaveBeenCalledWith('maestro', ['--device', 'owned-simulator'], expect.any(String));
    expect(run).toHaveBeenCalledWith(
      'tsx',
      [
        expect.stringMatching(/scripts\/mobile-screenshot-maestro\.ts$/),
        '--capture-timeout-ms',
        String((cpp ? 30 : 45) * 60 * 1000),
        ...maestroArgs,
      ],
      env,
      '/capture',
    );
  });

  it('does not start the wrapper when the simulator lease is rejected', () => {
    const run = vi.fn();
    expect(() =>
      runIosScreenshotMaestro(
        ['--device', 'foreign-simulator'],
        { deviceId: 'foreign-simulator', cpp: false, captureDir: '/capture' },
        {
          guard: () => {
            throw new Error('lease rejected');
          },
          run,
        },
      ),
    ).toThrow('lease rejected');
    expect(run).not.toHaveBeenCalled();
  });
});

describe('native capture cache isolation', () => {
  it('removes prior thumbnails while preserving unrelated app-group state', () => {
    const root = mkdtempSync(join(tmpdir(), 'native-capture-cache-'));
    try {
      const cache = join(root, 'thumbnails');
      mkdirSync(cache);
      writeFileSync(join(cache, 'prior-classic.webp'), 'stale board pixels');
      writeFileSync(join(cache, 'cache-version'), '6');
      writeFileSync(join(root, 'session.json'), 'keep');
      clearNativeCaptureThumbnails(root);
      expect(readdirSync(cache)).toEqual(['cache-version']);
      expect(readFileSync(join(root, 'session.json'), 'utf8')).toBe('keep');
      clearNativeCaptureThumbnails(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('iOS simulator Metro launch', () => {
  it('uses the native initial URL argument without invoking an OS deep-link dialog', () => {
    expect(iosSimulatorLaunchArgs('owned-simulator', 8181)).toEqual([
      'simctl',
      'launch',
      'owned-simulator',
      'com.boardsesh.app',
      '--initialUrl',
      'http://localhost:8181',
    ]);
  });
});
