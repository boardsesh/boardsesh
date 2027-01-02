import type { BoardName } from '@boardsesh/shared-schema';

export type ArchiveTick = {
  id: string;
  uuid: string;
  climbUuid: string;
  canonicalClimbUuid: string | null;
  climbName: string | null;
  status: 'flash' | 'send' | 'attempt';
  angle: number;
  attemptCount: number;
  quality: number | null;
  difficulty: number | null;
  difficultyName: string | null;
  comment: string | null;
  isMirror: boolean | null;
  isBenchmark: boolean | null;
  boardId: string | null;
  sessionId: string | null;
  origin: string;
  climbedAt: string;
  createdAt: string;
  updatedAt: string;
};
export type ArchiveFavorite = {
  id: string;
  climbUuid: string;
  canonicalClimbUuid: string | null;
  climbName: string | null;
  angle: number;
  createdAt: string;
  updatedAt: string;
};
/** One Climb later save, whether or not the climb has been sent since. */
export type ArchiveClimbLater = {
  id: string;
  climbUuid: string;
  canonicalClimbUuid: string | null;
  climbName: string | null;
  angle: number | null;
  isMirror: boolean;
  savedAt: string;
  createdAt: string;
  updatedAt: string;
};
export type ArchivePlaylistClimb = {
  id: string;
  climbUuid: string;
  canonicalClimbUuid: string | null;
  climbName: string | null;
  angle: number | null;
  position: number;
  addedAt: string;
  updatedAt: string;
};
export type ArchivePlaylist = {
  id: string;
  uuid: string;
  layoutId: number | null;
  name: string;
  color: string | null;
  icon: string | null;
  description: string | null;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
  climbs: ArchivePlaylistClimb[];
};
export type ArchiveClimb = {
  uuid: string;
  name: string | null;
  layoutId: number;
  frames: string | null;
  framesCount: number | null;
  framesPace: number | null;
  angle: number | null;
  createdAt: string | null;
  updatedAt: string;
  isDraft: boolean | null;
  isListed: boolean | null;
  description: string | null;
  characteristics: string[] | null;
};

/**
 * One spray wall the climber owns, with the training choice they made for it
 * (SW-20, #5471). `trainingConsentAt` is when "Help train hold finding" was last
 * switched on, or null while it is off.
 */
export type ArchiveSprayWall = {
  uuid: string;
  name: string;
  layoutId: number;
  createdAt: string;
  archivedAt: string | null;
  trainingConsentAt: string | null;
};

export type ArchiveDelivery = {
  deliveryId: string;
  tableName: string;
  operation: string;
  queuedAt: string | null;
  clientState: string | null;
  serverAcceptedAt: string | null;
  serverRejectedAt: string | null;
  reconciledReportedAt: string | null;
};

/** One video on a climb that the climber watched. The rest is null while analytics isn't allowed. */
type ArchiveVideoWatch = {
  videoId: string;
  climbUuid: string;
  angle: number;
  firstWatchedAt: string;
  lastWatchedAt: string;
  furthestMs: number | null;
  watchedMs: number | null;
  replays: number | null;
  slowedDown: boolean | null;
  openedClimb: boolean | null;
  putOnBoard: boolean | null;
};

export type ArchiveVideoWatches = {
  /** Which videos on climbs of this board they watched. */
  videoWatches: ArchiveVideoWatch[];
  /** How many they watched before those, that didn't fit. */
  videoWatchesLeftOut: number;
};

/** Personal climbing records, not a catalogue or an authentication backup. */
export type BoardseshUserDataArchive = {
  schemaVersion: 1;
  boardType: BoardName;
  period: string;
  exportedAt: string;
  user: { id: string; name: string | null; email: string | null; createdAt: string };
  /** Older snapshots predate saved board levels. */
  boardLevels?: {
    boardType: BoardName;
    layoutId: number;
    minDifficultyId: number;
    maxDifficultyId: number;
    updatedAt: string;
  }[];
  ticks: ArchiveTick[];
  favorites: ArchiveFavorite[];
  /** Absent from archives made before the database had Climb later. */
  climbLater?: ArchiveClimbLater[];
  playlists: ArchivePlaylist[];
  climbs: ArchiveClimb[];
  /** Spray exports only: the walls the climber owns. */
  sprayWalls?: ArchiveSprayWall[];
  /** Private operational evidence belongs in the owner's archive, never in aggregate analytics. */
  offlineWriteDelivery?: ArchiveDelivery[];
  /** What they watched is absent from archives made before the database kept that. */
} & Partial<ArchiveVideoWatches>;
