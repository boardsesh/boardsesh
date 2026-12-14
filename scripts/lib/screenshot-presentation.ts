import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateLiveActivityFixture,
  type LiveActivityFixture,
  type LiveActivityBoardFamily,
} from './screenshot-live-activity';

export const PRESENTATION_VERSION = 1;
export const PRESENTATION_MANIFEST = 'presentation.json';
export const PRESENTATION_ROOT = fileURLToPath(new URL('../../app-stores/presentation/', import.meta.url));

export const CAPTION_IDS = [
  'board',
  'boards',
  'home',
  'climbs',
  'session',
  'workout',
  'discover',
  'playlist',
  'logbook',
  'profile',
  'wall',
  'wallKiosk',
  'boardFamily',
  'liveQueue',
  'liveClimb',
  'wallStatus',
  'moreBoards',
  'crossBoardLogbook',
  'storeBoards',
  'storeCrew',
  'storeSpray',
  'storeMoreBoards',
  'storeIsland',
  'cppIsland',
  'storeLiveActivity',
  'cppLiveActivity',
  'cppKilterGrade',
  'cppKilterLayouts',
  'cppKilterLogbookImport',
  'cppKiosk',
  'cppLogbook',
  'cppMoonboardGrade',
  'cppMoonboardLogbook',
  'cppMoonboardSets',
  'cppOtherBoards',
  'cppQueue',
  'cppSearch',
  'cppSprayHolds',
  'cppSprayOtherBoards',
  'cppSprayProjects',
  'cppSpraySetting',
  'cppSprayWalls',
  'cppSprayWorkout',
  'cppStatus',
  'cppTensionLayouts',
  'cppTensionLogbookImport',
  'cppTensionMirrorBoard',
  'cppTensionQueue',
  'cppTensionSearch',
  'cppWorkout',
] as const;
export type CaptionId = (typeof CAPTION_IDS)[number];
export const CAPTION_LOCALES = ['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'] as const;
export type CaptionLocale = (typeof CAPTION_LOCALES)[number];
export interface ScreenshotCaption {
  headline: string;
  description: string;
  /** Exact headline substring set in the showcase's italic display face. */
  emphasis?: string;
}
export type CaptionCatalog = Record<CaptionId, ScreenshotCaption>;

export const STORE_CAPTION_LOCALES: Readonly<Record<string, CaptionLocale>> = {
  'en-US': 'en-US',
  'es-ES': 'es',
  'es-MX': 'es',
  'fr-FR': 'fr',
  'de-DE': 'de',
  it: 'it',
  'zh-Hans': 'zh-CN',
};

export function captionLocaleForStore(platform: 'ios' | 'android', storeLocale: string): CaptionLocale {
  if (platform === 'android') {
    return 'en-US';
  }
  const locale = STORE_CAPTION_LOCALES[storeLocale];
  if (!locale) {
    throw new Error(`No screenshot captions for Apple store locale ${storeLocale}`);
  }
  return locale;
}

const PHONE_CAPTIONS: Readonly<Record<string, CaptionId>> = {
  '00-board-view.png': 'board',
  '01-board-view-2.png': 'boards',
  '02-home.png': 'home',
  '03-climbs.png': 'climbs',
  '04-session-detail.png': 'session',
  '05-workout-generator.png': 'workout',
  '06-discover.png': 'discover',
  '07-playlist-detail.png': 'playlist',
  '08-logbook.png': 'logbook',
  '09-profile.png': 'profile',
};
const IPAD_CAPTIONS: Readonly<Record<string, CaptionId>> = {
  '00-wall.png': 'wallKiosk',
  '01-home.png': 'home',
  '02-climbs.png': 'climbs',
  '03-workout-generator.png': 'workout',
  '04-discover.png': 'discover',
  '05-profile.png': 'profile',
};
// iPhone Duo: one App Store set across both displays. 00-04 are the inner
// display open (landscape), 05-07 the outer display closed (portrait); the
// frame follows each capture's own aspect ratio.
const DUO_CAPTIONS: Readonly<Record<string, CaptionId>> = {
  '00-board-view.png': 'board',
  '01-board-view-2.png': 'boards',
  '02-climbs.png': 'climbs',
  '03-home.png': 'home',
  '04-playlist-detail.png': 'playlist',
  '05-profile.png': 'profile',
  '06-session-detail.png': 'session',
  '07-workout-generator.png': 'workout',
};
const ANDROID_CAPTIONS: Readonly<Record<string, CaptionId>> = {
  '00-tension-board-view.png': 'board',
  '01-kilter-board-view.png': 'boards',
  '02-home.png': 'home',
  '03-climbs.png': 'climbs',
  '04-discover.png': 'discover',
  '05-workout-generator.png': 'workout',
  '06-profile.png': 'profile',
  '07-board-sheet.png': 'wall',
};

export function screenshotCaptions(platform: 'ios' | 'android', device: string): Readonly<Record<string, CaptionId>> {
  if (platform === 'android') {
    return ANDROID_CAPTIONS;
  }
  if (device.startsWith('ipad-')) {
    return IPAD_CAPTIONS;
  }
  if (device === 'iphone-duo') {
    return DUO_CAPTIONS;
  }
  if (device.startsWith('iphone-')) {
    return PHONE_CAPTIONS;
  }
  throw new Error(`No screenshot presentation for device ${device}`);
}

export type ScreenshotLayout =
  | 'screen'
  | 'board-family'
  | 'more-boards'
  | 'live-climb'
  | 'wall-status'
  | 'wall-column'
  | 'cross-board-logbook'
  | 'store-hero'
  | 'store-boards'
  | 'store-spray'
  | 'store-queue'
  | 'store-wall'
  | 'store-island'
  | 'store-live-activity';
export interface ScreenshotRecipe {
  output: string;
  caption: CaptionId;
  layout: ScreenshotLayout;
  /** Actual native captures, in their compositing order. */
  sources: readonly string[];
  /** Reviewed physical-device card pixels, separate from this run's native phone captures. */
  liveActivity?: { boardFamily: LiveActivityBoardFamily };
  /** Printed outside the native trio, in exactly the same order as sources. */
  boardLabels?: readonly string[];
}

export function validateScreenshotBoardLabels(
  candidate: unknown,
  layout: ScreenshotLayout,
  sourceCount: number,
): readonly string[] | undefined {
  if (candidate === undefined) {
    return undefined;
  }
  if (
    layout !== 'store-boards' ||
    sourceCount !== 3 ||
    !Array.isArray(candidate) ||
    candidate.length !== 3 ||
    candidate.some((label) => typeof label !== 'string' || !label.trim())
  ) {
    throw new Error('Board labels require three nonblank names matching a store-boards source trio');
  }
  return candidate;
}

export const IOS_CAMPAIGN_CAPTURE_NAMES = [
  ...Object.keys(PHONE_CAPTIONS),
  '10-moonboard-board-view.png',
  '11-woods-board-view.png',
  '12-decoy-board-view.png',
  '13-grasshopper-board-view.png',
  '14-spray-board-view.png',
  '15-crew-queue.png',
  '16-wall-status.png',
] as const;

const IOS_CAMPAIGN_RECIPES: readonly ScreenshotRecipe[] = [
  {
    output: '00-your-boards.png',
    caption: 'storeBoards',
    layout: 'store-boards',
    sources: ['00-board-view.png', '14-spray-board-view.png', '10-moonboard-board-view.png'],
  },
  { output: '01-spray-wall.png', caption: 'storeSpray', layout: 'store-spray', sources: ['14-spray-board-view.png'] },
  {
    output: '02-more-boards.png',
    caption: 'storeMoreBoards',
    layout: 'store-boards',
    sources: ['11-woods-board-view.png', '12-decoy-board-view.png', '13-grasshopper-board-view.png'],
  },
  { output: '03-your-crew.png', caption: 'storeCrew', layout: 'store-queue', sources: ['15-crew-queue.png'] },
  { output: '04-on-the-wall.png', caption: 'wallStatus', layout: 'store-wall', sources: ['16-wall-status.png'] },
  { output: '05-one-logbook.png', caption: 'crossBoardLogbook', layout: 'screen', sources: ['08-logbook.png'] },
  { output: '06-session-plan.png', caption: 'workout', layout: 'screen', sources: ['05-workout-generator.png'] },
  {
    output: '07-live-activity.png',
    caption: 'storeLiveActivity',
    layout: 'store-live-activity',
    sources: [],
    liveActivity: { boardFamily: 'kilter' },
  },
  { output: '08-next-project.png', caption: 'climbs', layout: 'screen', sources: ['03-climbs.png'] },
];

// Legacy live captures and current wall/board captures are separate complete sets.
// Their numeric prefixes may overlap; recipes match exact filenames, never slots.
const ANDROID_LIVE_CAPTURES = ['09-live-queue.png', '10-live-climb.png', '11-live-climb-peer.png'] as const;
const ANDROID_WALL_CAPTURES = ['09-live-queue.png', '10-wall-status.png'] as const;
const MOONBOARD_CAPTURE = '08-moonboard-board-view.png';
const MORE_BOARD_CAPTURES = [
  '11-woods-board-view.png',
  '12-grasshopper-board-view.png',
  '13-moonboard-2024-view.png',
] as const;
const PROFILE_HISTORY_CAPTURES = ['14-logbook.png', '15-session-detail.png'] as const;
/** Keep old capture flows usable; the new opening requires the complete live capture set. */
export function resolveScreenshotRecipes(
  platform: 'ios' | 'android',
  device: string,
  captureNames: readonly string[],
  locale: CaptionLocale = 'en-US',
): readonly ScreenshotRecipe[] {
  const mapping = screenshotCaptions(platform, device);
  const legacyNames = Object.keys(mapping).sort();
  const actualNames = [...captureNames].sort();
  // Sorting copies ignores capture order while retaining duplicate-name rejection.
  const matches = (expected: readonly string[]) => [...expected].sort().join('\n') === actualNames.join('\n');
  if (
    platform === 'ios' &&
    device !== 'iphone-duo' &&
    device.startsWith('iphone-') &&
    matches(IOS_CAMPAIGN_CAPTURE_NAMES)
  ) {
    // These locales have no reviewed physical Live Activity capture yet. Show the
    // genuine localized session screen in that slot, keeping nine phone images.
    return locale === 'it' || locale === 'zh-CN'
      ? IOS_CAMPAIGN_RECIPES.map((recipe) =>
          recipe.liveActivity
            ? {
                output: '07-session-detail.png',
                caption: 'session',
                layout: 'screen',
                sources: ['04-session-detail.png'],
              }
            : recipe,
        )
      : IOS_CAMPAIGN_RECIPES;
  }
  // The iPad listing is its own campaign, not the phone set in landscape: the
  // wall kiosk leads, followed by the complete browse screen. The current
  // landscape UI has no trailing wall column to lift out of the capture.
  // It runs on the same six captures the sidebar flow already takes, so it needs
  // no board switching and no extra fixtures.
  //
  // Preserve the six-image iPad campaign. Board-family scenes are separate
  // isolated stories; adding a campaign frame requires an explicit recipe.
  if (platform === 'ios' && device.startsWith('ipad-') && matches(legacyNames)) {
    return [
      { output: '00-wall-kiosk.png', caption: 'storeBoards', layout: 'screen', sources: ['00-wall.png'] },
      // Keep the established output name while showing the genuine full list.
      { output: '01-wall-status.png', caption: 'climbs', layout: 'screen', sources: ['02-climbs.png'] },
      { output: '02-home.png', caption: 'home', layout: 'screen', sources: ['01-home.png'] },
      { output: '03-discover.png', caption: 'discover', layout: 'screen', sources: ['04-discover.png'] },
      {
        output: '04-workout-generator.png',
        caption: 'workout',
        layout: 'screen',
        sources: ['03-workout-generator.png'],
      },
      { output: '05-profile.png', caption: 'profile', layout: 'screen', sources: ['05-profile.png'] },
    ];
  }
  if (matches(legacyNames)) {
    return legacyNames.map((name) => ({ output: name, caption: mapping[name], layout: 'screen', sources: [name] }));
  }
  const liveNames = [...legacyNames, ...ANDROID_LIVE_CAPTURES];
  const wallNames = [...legacyNames, ...ANDROID_WALL_CAPTURES];
  const extendedNames = [...wallNames, MOONBOARD_CAPTURE, ...MORE_BOARD_CAPTURES];
  const hasProfileHistory = matches([...extendedNames, ...PROFILE_HISTORY_CAPTURES]);
  if (platform === 'android' && (matches(extendedNames) || hasProfileHistory)) {
    return [
      {
        output: '00-board-family.png',
        caption: 'boardFamily',
        layout: 'board-family',
        sources: ['00-tension-board-view.png', '01-kilter-board-view.png', MOONBOARD_CAPTURE],
      },
      { output: '01-more-boards.png', caption: 'moreBoards', layout: 'more-boards', sources: MORE_BOARD_CAPTURES },
      { output: '02-live-queue.png', caption: 'liveQueue', layout: 'screen', sources: ['09-live-queue.png'] },
      { output: '03-wall-status.png', caption: 'wallStatus', layout: 'wall-status', sources: ['10-wall-status.png'] },
      { output: '04-climbs.png', caption: 'climbs', layout: 'screen', sources: ['03-climbs.png'] },
      { output: '05-discover.png', caption: 'discover', layout: 'screen', sources: ['04-discover.png'] },
      {
        output: '06-workout-generator.png',
        caption: 'workout',
        layout: 'screen',
        sources: ['05-workout-generator.png'],
      },
      hasProfileHistory
        ? {
            output: '07-profile.png',
            caption: 'crossBoardLogbook',
            layout: 'cross-board-logbook',
            sources: ['14-logbook.png', '06-profile.png', '15-session-detail.png'],
          }
        : { output: '07-profile.png', caption: 'profile', layout: 'screen', sources: ['06-profile.png'] },
    ];
  }
  const hasWallStatus = matches(wallNames) || matches([...wallNames, MOONBOARD_CAPTURE]);
  if (platform === 'android' && (hasWallStatus || matches(liveNames) || matches([...liveNames, MOONBOARD_CAPTURE]))) {
    const boardSources = ['00-tension-board-view.png', '01-kilter-board-view.png'];
    if (captureNames.includes(MOONBOARD_CAPTURE)) {
      boardSources.push(MOONBOARD_CAPTURE);
    }
    return [
      { output: '00-board-family.png', caption: 'boardFamily', layout: 'board-family', sources: boardSources },
      { output: '01-live-queue.png', caption: 'liveQueue', layout: 'screen', sources: ['09-live-queue.png'] },
      hasWallStatus
        ? {
            output: '02-wall-status.png',
            caption: 'wallStatus',
            layout: 'wall-status',
            sources: ['10-wall-status.png'],
          }
        : {
            output: '02-live-climb.png',
            caption: 'liveClimb',
            layout: 'live-climb',
            sources: ['10-live-climb.png', '11-live-climb-peer.png'],
          },
      ...['03-climbs.png', '04-discover.png', '05-workout-generator.png', '06-profile.png', '07-board-sheet.png'].map(
        (name): ScreenshotRecipe => ({ output: name, caption: mapping[name], layout: 'screen', sources: [name] }),
      ),
    ];
  }
  throw new Error(
    `Incomplete or unknown screenshot set. Expected ${legacyNames.join(', ')}${platform === 'android' ? `; the wall-status set also requires ${ANDROID_WALL_CAPTURES.join(', ')}; the older live set requires ${ANDROID_LIVE_CAPTURES.join(', ')} (either optionally adds ${MOONBOARD_CAPTURE}); the extended board set requires all wall-status captures, ${MOONBOARD_CAPTURE}, and ${MORE_BOARD_CAPTURES.join(', ')}` : ''}; found ${actualNames.join(', ')}.`,
  );
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}

export function readCaptionCatalog(locale: CaptionLocale, root = PRESENTATION_ROOT): CaptionCatalog {
  const parsed: unknown = JSON.parse(readFileSync(join(root, `${locale}.json`), 'utf8'));
  if (!isRecord(parsed)) {
    throw new Error(`Invalid screenshot captions for ${locale}`);
  }
  const catalog = {} as CaptionCatalog;
  for (const captionId of CAPTION_IDS) {
    const caption = parsed[captionId];
    if (
      !isRecord(caption) ||
      typeof caption.headline !== 'string' ||
      !caption.headline.trim() ||
      typeof caption.description !== 'string' ||
      !caption.description.trim()
    ) {
      throw new Error(`Missing screenshot caption ${locale}.${captionId}`);
    }
    if (
      caption.emphasis !== undefined &&
      (typeof caption.emphasis !== 'string' || !caption.emphasis.trim() || !caption.headline.includes(caption.emphasis))
    ) {
      throw new Error(`Invalid screenshot emphasis ${locale}.${captionId}`);
    }
    catalog[captionId] = {
      headline: caption.headline,
      description: caption.description,
      ...(typeof caption.emphasis === 'string' ? { emphasis: caption.emphasis } : {}),
    };
  }
  return catalog;
}

export interface PresentedScreenshot {
  rawBytes: number;
  rawSha256: string;
  framedSha256: string;
  /** Composite provenance. rawBytes is the smallest source, so a blank peer cannot hide behind a detailed image. */
  sources?: Record<string, { rawBytes: number; rawSha256: string }>;
  boardLabels?: readonly string[];
  liveActivity?: {
    fixture: LiveActivityFixture;
    manifestSha256: string;
    outputCanvas: { width: number; height: number };
  };
}
export interface PresentationManifest {
  version: typeof PRESENTATION_VERSION;
  locale: CaptionLocale;
  files: Record<string, PresentedScreenshot>;
  cpp?: {
    target: string;
    manifestSha256: string;
    fixtureSha256?: string;
    storyCapture?: import('./cpp-story-provenance').CppStoryCapture;
  };
}

export function sha256Screenshot(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** JSON object order is not part of a composite's provenance. */
export function sha256ScreenshotSources(sources: NonNullable<PresentedScreenshot['sources']>): string {
  const orderedSources = Object.fromEntries(
    Object.keys(sources)
      .sort()
      .map((name) => [name, { rawBytes: sources[name].rawBytes, rawSha256: sources[name].rawSha256 }]),
  );
  return sha256Screenshot(Buffer.from(JSON.stringify(orderedSources)));
}

/** A sidecar belongs to exactly these PNG bytes; stale metadata must never weaken the content gate. */
export function readPresentationManifest(directory: string): PresentationManifest {
  const filename = join(directory, PRESENTATION_MANIFEST);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filename, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read screenshot presentation manifest: ${filename}`, { cause: error });
  }
  if (
    !isRecord(parsed) ||
    parsed.version !== PRESENTATION_VERSION ||
    !isRecord(parsed.files) ||
    !CAPTION_LOCALES.some((locale) => locale === parsed.locale)
  ) {
    throw new Error(`Invalid screenshot presentation manifest: ${filename}`);
  }
  const files: Record<string, PresentedScreenshot> = {};
  for (const [name, entry] of Object.entries(parsed.files)) {
    if (
      !/^[\w-]+\.png$/.test(name) ||
      !isRecord(entry) ||
      !Number.isSafeInteger(entry.rawBytes) ||
      Number(entry.rawBytes) <= 0 ||
      typeof entry.rawSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.rawSha256) ||
      typeof entry.framedSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.framedSha256)
    ) {
      throw new Error(`Invalid screenshot presentation entry: ${filename}: ${name}`);
    }
    const presented: PresentedScreenshot = {
      rawBytes: Number(entry.rawBytes),
      rawSha256: entry.rawSha256,
      framedSha256: entry.framedSha256,
    };
    if (entry.sources !== undefined) {
      if (!isRecord(entry.sources) || Object.keys(entry.sources).length < 2) {
        throw new Error(`Invalid screenshot sources: ${filename}: ${name}`);
      }
      presented.sources = {};
      for (const [sourceName, source] of Object.entries(entry.sources)) {
        if (
          !/^[\w-]+\.png$/.test(sourceName) ||
          !isRecord(source) ||
          !Number.isSafeInteger(source.rawBytes) ||
          Number(source.rawBytes) <= 0 ||
          typeof source.rawSha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(source.rawSha256)
        ) {
          throw new Error(`Invalid screenshot source: ${filename}: ${sourceName}`);
        }
        presented.sources[sourceName] = { rawBytes: Number(source.rawBytes), rawSha256: source.rawSha256 };
      }
      const canonicalHash = sha256ScreenshotSources(presented.sources);
      // Version 1 sidecars originally hashed sources in recipe insertion order.
      // Accept those existing hashes while all new writers use canonical order.
      const legacyHash = sha256Screenshot(Buffer.from(JSON.stringify(presented.sources)));
      if (
        presented.rawBytes !== Math.min(...Object.values(presented.sources).map((source) => source.rawBytes)) ||
        (presented.rawSha256 !== canonicalHash && presented.rawSha256 !== legacyHash)
      ) {
        throw new Error(`Composite source metadata does not match: ${filename}: ${name}`);
      }
    }
    const boardLabels = validateScreenshotBoardLabels(
      entry.boardLabels,
      'store-boards',
      Object.keys(presented.sources ?? {}).length,
    );
    if (boardLabels) {
      presented.boardLabels = boardLabels;
    }
    if (entry.liveActivity !== undefined) {
      const activity = entry.liveActivity;
      if (
        !isRecord(activity) ||
        !isRecord(activity.fixture) ||
        !['kilter', 'tension', 'moonboard'].includes(String(activity.fixture.boardFamily)) ||
        typeof activity.manifestSha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(activity.manifestSha256) ||
        !isRecord(activity.outputCanvas) ||
        !Number.isSafeInteger(activity.outputCanvas.width) ||
        !Number.isSafeInteger(activity.outputCanvas.height) ||
        Number(activity.outputCanvas.width) <= 0 ||
        Number(activity.outputCanvas.height) <= 0
      ) {
        throw new Error(`Invalid Live Activity presentation provenance: ${filename}: ${name}`);
      }
      const fixture = validateLiveActivityFixture(
        activity.fixture,
        activity.fixture.boardFamily as LiveActivityBoardFamily,
        parsed.locale as CaptionLocale,
      );
      if (fixture.sha256 !== presented.rawSha256 || presented.sources) {
        throw new Error(`Live Activity presentation source does not match: ${filename}: ${name}`);
      }
      presented.liveActivity = {
        fixture,
        manifestSha256: activity.manifestSha256,
        outputCanvas: { width: Number(activity.outputCanvas.width), height: Number(activity.outputCanvas.height) },
      };
    }
    files[name] = presented;
  }
  return { version: PRESENTATION_VERSION, locale: parsed.locale as CaptionLocale, files };
}

export function rawSizeForPresentedScreenshot(
  path: string,
  manifest: PresentationManifest = readPresentationManifest(dirname(path)),
): number {
  // Each command verifies each PNG once. A parsed sidecar alone cannot prove
  // the image still matches it; do not cache this check across file changes.
  const name = basename(path);
  const entry = manifest.files[name];
  if (!entry || sha256Screenshot(readFileSync(path)) !== entry.framedSha256) {
    throw new Error(`Screenshot does not match its presentation metadata: ${path}`);
  }
  return entry.rawBytes;
}
