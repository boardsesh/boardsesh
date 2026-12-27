import type { SectionLayoutRecord } from '../lib/section-layout';
import type { FirstSticker } from '../lib/video-edit/first-sticker';

/** What a climber chose about videos, and what they were told about them once. */
export type VideoSettings = {
  /** The video editor's tabs. `null` while they match the defaults. ONLY through `editorTabsStore`. */
  videoEditorTabsV1: SectionLayoutRecord | null;
  /** The buttons beside a video posted here. `null` while they match the defaults. ONLY through `videoRailStore`. */
  videoRailButtonsV1: SectionLayoutRecord | null;
  /** All five speeds are always on a video posted here. Off, there is one button that opens them. */
  videoAllSpeeds: boolean;
  /** They were told once that a drag sideways moves through a video, or found it themselves. */
  videoDragHintSeen: boolean;
  /** The Logbook card's "Compare tries" row. Only offered in an app with the video player. */
  logbookCompareOfferShown: boolean;
  /** What is on a video before anything is added. Read through `sanitiseFirstSticker`. */
  videoFirstSticker: FirstSticker;
};
