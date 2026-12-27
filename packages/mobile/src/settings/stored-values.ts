// The shapes of the structured values some settings keep (`AppSettings` in
// ./types.ts). Every one is validated on read by the module that owns it.

/** What `offlineSprayWallArchiveV1` keeps per archived wall. */
export type RememberedSprayWallArchive = {
  archivedAt: string;
  replacedByWallUuid: string | null;
};

/** What `offlineOwnedSprayWallsV1` keeps: whose walls, and which ones were pinned. */
export type OwnedSprayWallPinLedger = {
  userId: string;
  wallUuids: string[];
};

/**
 * One entry of Discover's recent playlist searches (#8387): a query searched
 * again on tap, or a playlist or climber opened again on tap. Only what the
 * row draws is kept, so a tap never needs a request to show the row.
 */
export type StoredPlaylistSearchRecent =
  | { kind: 'query'; query: string }
  | { kind: 'playlist'; uuid: string; name: string; creatorName: string; color?: string | null; icon?: string | null }
  | { kind: 'climber'; userId: string; displayName: string; avatarUrl?: string | null };

/** One board's widened Discover scope in `discoverScopesV1`. Values are validated on read. */
export type StoredDiscoverScope = {
  /** `boardType:layoutId`. */
  boardKey: string;
  /** 'brand' or 'all'; the layout default is never stored. */
  width: string;
};

/** One remembered list sort in `playlistSortsV1`. Values are validated on read. */
export type StoredListSort = {
  listKey: string;
  sortBy: string;
  sortOrder: string;
};

/**
 * One account's answers to the "Share it?" card on its own private playlists
 * (`playlistPublishNudgeV1`). Values are validated on read.
 */
export type PlaylistPublishNudgeAccount = {
  userId: string;
  /** Playlists the card has shown on, newest last and capped. */
  shownPlaylistUuids: string[];
  /** "Not now" taps, across every playlist. Two and the card stops. */
  notNowCount: number;
};

/** The tab an ordinary launch opens on (Settings › Home, #6289). */
export type StartupScreen = 'climbs' | 'home';
