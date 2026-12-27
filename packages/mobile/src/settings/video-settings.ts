import type { SectionLayoutRecord } from '../lib/section-layout';
import type { LastSticker } from '../lib/video-edit/last-sticker';

/** What a climber chose about videos, and what they were told about them once. */
export type VideoSettings = {
  /** The buttons beside a video posted here. `null` while they match the defaults. ONLY through `videoRailStore`. */
  videoRailButtonsV1: SectionLayoutRecord | null;
  /** All five speeds are always on a video posted here. Off, there is one button that opens them. */
  videoAllSpeeds: boolean;
  /** They were told once that a drag sideways moves through a video, or found it themselves. */
  videoDragHintSeen: boolean;
  /** The Logbook card's "Compare tries" row. Only offered in an app with the video player. */
  logbookCompareOfferShown: boolean;
  /** What was on their last video for Instagram, so the next one opens with it. Read through `sanitiseLastSticker`. */
  videoLastSticker: LastSticker;
  /** They shared a video to Instagram before, so the reminder about others in it has been there. */
  videoSharedToInstagram: boolean;
};
