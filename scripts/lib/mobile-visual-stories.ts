import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { captureDuoDisplay, pngIsLit } from './ios-duo-hinge';
import { iosStoryNavigationFlow } from './ios-story-navigation';
import type { CaptureLogBoundary } from './capture-readiness-logs';
import type { CppPage } from './screenshot-cpp';
import { IOS_CAMPAIGN_CAPTURE_NAMES } from './screenshot-presentation';
import {
  CPP_STORY_SCENES,
  CPP_STORY_TARGETS,
  type CppStoryTarget,
} from '../../packages/mobile/src/dev/fixtures/cpp-scenes';

export interface VisualStoryCapture {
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

/** Still capture runs only after readiness. Video users take over the same device instead. */
export function saveStoryScreenshot(
  capture: VisualStoryCapture,
  directory: string,
  deviceId: string,
  platform: 'ios' | 'android',
  hinge: 'open' | 'closed' | null,
  run: (command: string, args: string[]) => { status: number },
): void {
  const path = join(directory, `${capture.name}.png`);
  if (platform === 'ios') {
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
  if (
    capture.nativeActivityBoard &&
    run('vp', ['exec', 'tsx', 'scripts/assert-native-island-capture.ts', path]).status !== 0
  ) {
    throw new Error('The native screenshot does not contain the expanded Dynamic Island');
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
type CaptureSurface = 'ios-store' | 'default';
const IOS_STORE_VIEW_BY_NAME: Record<string, string> = {
  ...VIEW_BY_NAME,
  profile: 'profile-summary--established',
  logbook: 'logbook-screen--cross-board',
};

export function storyForCaptureName(name: string, surface: CaptureSurface = 'default'): string {
  const capture = name.replace(/\.png$/, '');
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

export function cppStoryCaptures(page: CppPage, device: 'phone' | 'ipad'): VisualStoryCapture[] {
  const target = (Object.keys(CPP_STORY_TARGETS) as CppStoryTarget[]).find(
    (candidate) => CPP_STORY_TARGETS[candidate].boardId === page.primaryBoard.id,
  );
  if (!target) {
    throw new Error(`No CPP scene fixtures for ${page.primaryBoard.id}`);
  }
  const names = [...new Set(page.recipes[device].flatMap((recipe) => recipe.sources))];
  return names.map((filename) => {
    const name = filename.replace(/\.png$/, '');
    if (name === '08-island') {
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
