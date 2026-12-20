import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANDROID_DEV_PACKAGE, ANDROID_SCHEME } from './android-app';
import { captureDuoDisplay, pngIsLit } from './ios-duo-hinge';
import { iosStoryNavigationFlow, orientedStoryUrl } from './ios-story-navigation';
import { StoryReadyTimeout } from './mobile-stories';
import type { CaptureLogBoundary } from './capture-readiness-logs';
import type { CppPage } from './screenshot-cpp';
import { IOS_CAMPAIGN_CAPTURE_NAMES, type ScreenshotRecipe } from './screenshot-presentation';
import {
  CPP_STORY_SCENES,
  CPP_STORY_TARGETS,
  type CppStoryTarget,
} from '../../packages/mobile/src/dev/fixtures/cpp-scenes';

type CppNavigation = 'prime' | 'reuse' | 'restart' | 'reprime';

export interface VisualStoryCapture {
  cppNavigation?: CppNavigation;
  name: string;
  storyId: string;
  nativeActivityBoard?: string;
}

export interface ReadyStory {
  deviceId: string;
  name: string;
  shot: number;
  logs: CaptureLogBoundary[];
}

export function storyNavigationFlow(appId: string, url: string, orientation?: 'PORTRAIT' | 'LANDSCAPE_LEFT') {
  if (orientation) {
    return iosStoryNavigationFlow(appId, url, orientation);
  }
  return [`appId: ${appId}`, '---', `- openLink: ${url}`, '- tapOn:', '    text: Open', '    optional: true', ''].join(
    '\n',
  );
}

// adb shell joins its arguments before parsing them on the device. Preserve
// query separators as data and only allow the generated story route grammar.
export function playStoryIntent(serial: string, route: string): string[] {
  if (!/^dev\/stories\/[a-z0-9-]+\?[a-zA-Z0-9_.%=&-]+$/.test(route)) {
    throw new Error('Invalid Android story route');
  }
  return [
    '-s',
    serial,
    'shell',
    `am start -a android.intent.action.VIEW -d '${ANDROID_SCHEME}://${route}' -p ${ANDROID_DEV_PACKAGE}`,
  ];
}

interface StoryNavigation {
  playDevice?: string;
  appId: string;
  storyId: string;
  directory: string;
  orientation?: 'PORTRAIT' | 'LANDSCAPE_LEFT';
  cppNavigation?: CppNavigation;
  route: (shot: number) => string;
  openUrl: (url: string) => number;
  restart: () => boolean;
  runFlow: (path: string) => number;
  waitForPaint: (expectedShot?: number) => void;
}

/** Maestro handles permission and rotation on the first view. Subsequent CPP
 * stills can reuse both. An unanswered link gets one new shot via Maestro. */
export function navigateVisualStory(request: StoryNavigation): number {
  const { orientation, cppNavigation, storyId } = request;
  const restart = () => {
    if (!request.restart()) {
      throw new Error(`Story root did not restart for ${storyId}`);
    }
  };
  if (orientation && (cppNavigation === 'restart' || cppNavigation === 'reprime')) {
    restart();
  }
  const url = (shot: number) => `com.boardsesh.app://${request.route(shot)}`;
  let shot = Date.now();
  if (request.playDevice) {
    const result = spawnSync('adb', playStoryIntent(request.playDevice, request.route(shot)), {
      encoding: 'utf8',
      timeout: 15000,
    });
    if (result.status !== 0 || /^Error:/m.test(result.stderr + result.stdout)) {
      throw new Error(
        `Android story navigation failed for ${storyId}: ${result.error?.message ?? result.stderr + result.stdout}`,
      );
    }
    request.waitForPaint(shot);
    return shot;
  }
  if (orientation && (cppNavigation === 'reuse' || cppNavigation === 'restart')) {
    if (request.openUrl(orientedStoryUrl(url(shot), orientation)) === 0) {
      try {
        request.waitForPaint(shot);
        return shot;
      } catch (error) {
        if (!(error instanceof StoryReadyTimeout)) {
          throw error;
        }
      }
    }
    console.warn(`[mobile:screenshots] Retrying ${storyId} with Maestro after a fresh launch`);
    restart();
    shot = Math.max(shot + 1, Date.now());
  }
  const flow = join(request.directory, 'navigate-story.yaml');
  writeFileSync(flow, storyNavigationFlow(request.appId, url(shot), orientation));
  if (request.runFlow(flow) !== 0) {
    throw new Error(`Story navigation failed for ${storyId}`);
  }
  request.waitForPaint(orientation && cppNavigation ? shot : undefined);
  return shot;
}

const ISLAND_SHOT = '08-island';

/** The Island can collapse while the XCTest driver is shutting down. Save
 * the pixels in the same flow that verifies the expanded widget controls. */
export function writeIslandFlow(directory: string, appId: string): string {
  const flow = join(directory, 'expand-native-activity.yaml');
  rmSync(join(directory, ISLAND_SHOT + '.png'), { force: true });
  writeFileSync(
    flow,
    [
      `appId: ${appId}`,
      '---',
      '- pressKey: home',
      '- waitForAnimationToEnd:',
      '    timeout: 5000',
      '- longPressOn:',
      '    point: "50%,3%"',
      '- extendedWaitUntil:',
      '    visible: "^(Next climb|Bloque siguiente|Bloc suivant|Nächster Boulder)$"',
      '    timeout: 15000',
      `- takeScreenshot: ${ISLAND_SHOT}`,
      '',
    ].join('\n'),
  );
  return flow;
}

/** Still capture runs only after readiness. Video users take over the same device instead. */
export function saveStoryScreenshot(
  capture: VisualStoryCapture,
  directory: string,
  deviceId: string,
  platform: 'ios' | 'android',
  hinge: 'open' | 'closed' | null,
  run: (command: string, args: string[]) => { status: number; stderr?: string },
): void {
  const path = join(directory, `${capture.name}.png`);
  if (capture.nativeActivityBoard) {
    if (platform !== 'ios' || capture.name !== ISLAND_SHOT) {
      throw new Error('Unexpected native activity capture');
    }
    const validation = run('vp', ['exec', 'tsx', 'scripts/assert-native-island-capture.ts', path]);
    if (validation.status !== 0) {
      throw new Error(`Invalid expanded Dynamic Island: ${validation.stderr?.trim() || 'validation failed'}`);
    }
  } else if (platform === 'ios') {
    const status = hinge
      ? captureDuoDisplay(deviceId, hinge, path)
      : run('xcrun', ['simctl', 'io', deviceId, 'screenshot', path]).status;
    if (status !== 0) {
      throw new Error(`Native screenshot failed for ${capture.name}`);
    }
    if (hinge && !pngIsLit(path)) {
      throw new Error(`Duo display is dark for ${capture.name}`);
    }
  } else {
    const descriptor = openSync(path, 'w');
    try {
      const result = spawnSync('adb', ['-s', deviceId, 'exec-out', 'screencap', '-p'], {
        stdio: ['ignore', descriptor, 'inherit'],
      });
      if (result.status !== 0) {
        throw new Error(`Android screenshot failed for ${capture.name}`);
      }
    } finally {
      closeSync(descriptor);
    }
  }
  if (statSync(path).size < 1000) {
    throw new Error(`Empty screenshot: ${capture.name}`);
  }
}

/** Every shipping image names its view explicitly. Never substitute another board's geometry. */
const VIEW_BY_NAME: Record<string, string> = {
  home: 'home--feed',
  'home-live': 'home--feed',
  climbs: 'climbs--populated',
  search: 'climb-filters--open',
  discover: 'discover-library--library',
  profile: 'progress--overview',
  logbook: 'logbook--populated',
  'session-detail': 'workout-server-data--detail',
  'workout-generator': 'workout-generator--volume',
  workout: 'workout-generator--volume',
  'playlist-detail': 'playlist-detail--populated',
  playlist: 'playlist-detail--populated',
  'board-view': 'player--kilter',
  'board-view-2': 'player--tension',
  'kilter-board-view': 'player--kilter',
  'tension-board-view': 'player--tension',
  'moonboard-board-view': 'player--moonboard',
  'moonboard-2024-view': 'player--moonboard-2024',
  'woods-board-view': 'player--woods',
  'decoy-board-view': 'player--decoy',
  'grasshopper-board-view': 'player--grasshopper',
  'spray-board-view': 'player--spray',
  'board-sheet': 'board-selector--populated',
  wall: 'wall-kiosk--live',
  'wall-status': 'wall-status--connected',
  status: 'wall-status--connected',
  kiosk: 'wall-kiosk--live',
  'live-queue': 'queue-sheet--up-next',
  'crew-queue': 'queue-sheet--up-next',
  queue: 'queue-sheet--up-next',
  'holds-filter': 'climb-pickers--holds',
  holds: 'climb-pickers--holds',
  'zone-filter': 'climb-pickers--zone',
  setters: 'climb-pickers--setters',
  'share-beta': 'beta--share',
  'beta-shelf': 'beta--shelf',
  preview: 'player--preview',
  'board-lighting': 'board-lighting--settings',
  'climb-actions': 'climbs--actions',
  'onboarding-welcome': 'onboarding--welcome',
  'onboarding-board-history': 'onboarding--board-history',
  setting: 'spray-editor--setting',
};

// Help reuses 08-logbook and Android has its own Profile composite. Keep those
// inventories unchanged when selecting the one-scroll screens for the App Store.
type CaptureSurface = 'ios-store' | 'android-store' | 'default';
const IOS_STORE_VIEW_BY_NAME: Record<string, string> = {
  ...VIEW_BY_NAME,
  profile: 'profile-summary--established',
  logbook: 'logbook-screen--cross-board',
};

export function storyForCaptureName(name: string, surface: CaptureSurface = 'default'): string {
  const capture = name.replace(/\.png$/, '');
  if (surface === 'android-store' && capture === '05-workout-generator') {
    return 'workout-generator--options';
  }
  if (surface === 'ios-store' && capture === '03-climbs') {
    return 'climbs--wall';
  }
  if (surface === 'ios-store' && capture === '07-workout-generator') {
    return 'workout-generator--options';
  }
  const key = capture.replace(/^\d+-/, '');
  const story = (surface === 'ios-store' ? IOS_STORE_VIEW_BY_NAME : VIEW_BY_NAME)[key];
  if (!story) {
    throw new Error(`No view story registered for capture ${name}`);
  }
  return story;
}

export function iosStoreCapture(filename: string): VisualStoryCapture {
  const name = filename.replace(/\.png$/, '');
  return { name, storyId: storyForCaptureName(filename, 'ios-store') };
}

export function iosPhoneCaptures(device: string): VisualStoryCapture[] {
  return IOS_CAMPAIGN_CAPTURE_NAMES.map((filename) => {
    const capture = iosStoreCapture(filename);
    // The floating Start button covers the last workout choices in longer translations.
    if (device === 'iphone-16-pro' && capture.name === '05-workout-generator') {
      return { ...capture, storyId: 'workout-generator--compact' };
    }
    return capture;
  });
}

/** Existing capture filenames remain the store/help contract; commands are story-only. */
export function readVisualStoryCaptures(flowFile: string, surface: CaptureSurface = 'default'): VisualStoryCapture[] {
  const source = readFileSync(flowFile, 'utf8');
  const captures = [...source.matchAll(/^\s*- takeScreenshot:\s*([\w-]+)\s*$/gm)].map((match) => ({
    name: match[1],
    storyId: storyForCaptureName(match[1], surface),
  }));
  if (!captures.length) {
    throw new Error(`Visual flow has no captures: ${flowFile}`);
  }
  if (new Set(captures.map(({ name }) => name)).size !== captures.length) {
    throw new Error(`Duplicate capture filename in ${flowFile}`);
  }
  return captures;
}

/** Only native stories can show the board-specific playlist and beta picker.
 * Original backend recordings retain the manifest's queue, grade and filter scenes. */
export function cppStoryRecipes(page: CppPage, device: 'phone' | 'ipad'): ScreenshotRecipe[] {
  return page.recipes[device].map((recipe) => {
    if (recipe.caption === 'cppSearch' || recipe.caption === 'cppTensionSearch') {
      if (
        'story' in recipe ||
        recipe.sources.length !== 1 ||
        recipe.sources[0] !== '02-search.png' ||
        recipe.liveActivity ||
        recipe.boardLabels
      ) {
        throw new Error(`Unsupported CPP search replacement for ${recipe.output}`);
      }
      return {
        output: recipe.output,
        caption: page.primaryBoard.family === 'spray' ? 'cppLinkBeta' : 'cppReel',
        layout: 'store-beta',
        sources: page.primaryBoard.family === 'spray' ? ['02-beta.png', 'hero-1.png'] : ['02-beta.png'],
      };
    }
    if (!('story' in recipe)) {
      return recipe;
    }
    if (recipe.story !== 'playlist' || recipe.sources.length !== 1 || recipe.liveActivity || recipe.boardLabels) {
      throw new Error(`Unsupported CPP story for ${recipe.output}`);
    }
    return { output: recipe.output, caption: 'cppPlaylist', layout: 'screen', sources: ['07-playlist.png'] };
  });
}

export function cppStoryCaptures(page: CppPage, device: 'phone' | 'ipad'): VisualStoryCapture[] {
  const target = (Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[]).find(
    (candidate) => CPP_STORY_TARGETS[candidate].boardId === page.primaryBoard.id,
  );
  if (!target) {
    throw new Error(`No CPP scene fixtures for ${page.primaryBoard.id}`);
  }
  const names = [...new Set(cppStoryRecipes(page, device).flatMap((recipe) => recipe.sources))];
  return names.map((filename) => {
    const name = filename.replace(/\.png$/, '');
    if (name === ISLAND_SHOT) {
      return { name, storyId: 'native-live-activity', nativeActivityBoard: page.primaryBoard.id };
    }
    const board = /^(hero|other)-([123])$/.exec(name);
    if (board) {
      const variants = board[1] === 'hero' ? page.heroBoards : page.otherBoards;
      return { name, storyId: `player--${variants[Number(board[2]) - 1].id}` };
    }
    const scene = name.replace(/^\d+-/, '');
    if (!(CPP_STORY_SCENES[target] as readonly string[]).includes(scene)) {
      throw new Error(`No ${target} CPP story for ${name}`);
    }
    return { name, storyId: `cpp-scenes--${target}-${scene}` };
  });
}

/** A native sheet can stay above a newly focused tab after that tab reports
 * ready. Photograph full screens first, then open each sheet in a clean app.
 * Only scheduling changes. The manifest still uses cppStoryCaptures order. */
export function cppStillPlan(page: CppPage, device: 'phone' | 'ipad', nextLocale: boolean): VisualStoryCapture[] {
  const screens: VisualStoryCapture[] = [];
  const sheets: VisualStoryCapture[] = [];
  const activities: VisualStoryCapture[] = [];
  for (const capture of cppStoryCaptures(page, device)) {
    if (capture.nativeActivityBoard) {
      activities.push(capture);
    } else if (/-(queue|search|status)$/.test(capture.storyId)) {
      sheets.push({ ...capture, cppNavigation: 'restart' });
    } else {
      const first = nextLocale ? 'reprime' : 'prime';
      screens.push({ ...capture, cppNavigation: screens.length ? 'reuse' : first });
    }
  }
  return [...screens, ...sheets, ...activities];
}
