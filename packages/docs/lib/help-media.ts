import { getStaticAssetObjectKey, STATIC_ASSET_ORIGIN } from '@boardsesh/static-assets';

export const HELP_SCREENSHOTS = [
  'discover',
  'playlist-detail',
  'live-sessions',
  'session-detail',
  'setters',
  'logbook',
  'board-sheet',
  'board-view',
  'climb-actions',
  'preview',
  'board-lighting',
  'drive-timed',
  'drive-open',
  'spray-editor-select',
  'spray-editor-draw',
  'spray-editor-corners',
  'comp-setup-list',
  'comp-roster',
  'comp-join',
  'comp-console',
  'comp-judge-pad',
  'comp-board-sheet',
] as const;
export type HelpShot = (typeof HELP_SCREENSHOTS)[number];

export const HELP_CLIPS = [
  'long-press-climb-actions',
  'swipe-row-queue-playlist',
  'remove-from-playlist',
  'logbook-swipe-edit-delete',
  'hold-filter-paint',
  'zone-filter-drag',
  'grade-range-tap',
  'preview-browsing',
  'wall-swipe-to-drive',
  'put-on-board-timed-drive',
  'start-playlist-queue',
] as const;
export type HelpClipName = (typeof HELP_CLIPS)[number];
export const HELP_WALKTHROUGHS = ['spray-walls-walkthrough', 'spray-holds-editor'] as const;
export type HelpWalkthroughName = (typeof HELP_WALKTHROUGHS)[number];

/** A missing immutable asset is a build error, never a broken public URL. */
export function resolveHelpAssetUrl(logicalPath: string): string {
  const objectKey = getStaticAssetObjectKey(logicalPath);
  if (!objectKey) {
    throw new Error(`Missing help asset: ${logicalPath}`);
  }
  return `${STATIC_ASSET_ORIGIN}/${objectKey}`;
}

export function helpVideoSources(name: HelpClipName | HelpWalkthroughName | `${HelpWalkthroughName}-landscape`) {
  return {
    webm: resolveHelpAssetUrl(`/videos/help/${name}.webm`),
    mp4: resolveHelpAssetUrl(`/videos/help/${name}.mp4`),
    poster: resolveHelpAssetUrl(`/images/help/clips/${name}.webp`),
  };
}
