import type postgres from 'postgres';

export type MoonLogRow = {
  entryId: string;
  problemId: number;
  setup: number;
  angle: number;
  climbedAt: string;
  status: 'flash' | 'send' | 'attempt';
  /** Buckets without an explicit count use minimum estimates: >3 => 4, project/fail => 1. */
  attemptCount: number;
  difficulty: number | null;
  quality: number | null;
  comment: string;
  isBenchmark: boolean;
};

export type MoonBoardLogbookImportOptions = {
  dryRun?: boolean;
  /** Fence the explicit request and complete its job inside this same transaction. */
  beforeCommit?: (tx: postgres.TransactionSql) => Promise<void>;
};

/** One problem saved in a MoonBoard list, in list order. */
export type MoonListItem = {
  listItemId: string;
  problemId: number;
  setup: number;
  configuration: number;
};

/** A MoonBoard list: the favourites list, or one of the climber's own lists. */
export type MoonList = {
  listId: string;
  /** Trimmed and cut to the playlist name limit. */
  name: string;
  description: string | null;
  isFavourites: boolean;
  items: MoonListItem[];
};

export type MoonBoardListImportResult = {
  /** Rows the snapshot carried, the empty-list rows included. */
  count: number;
  favouritesAdded: number;
  playlistsCreated: number;
  playlistItemsAdded: number;
  /** Items whose problem, board setup or angle matches no Boardsesh climb. */
  unmatched: number;
};

/** `lists` is present only when the snapshot carried lists. */
export type MoonBoardLogbookImportResult = {
  count: number;
  inserted: number;
  claimed: number;
  lists?: MoonBoardListImportResult;
};
