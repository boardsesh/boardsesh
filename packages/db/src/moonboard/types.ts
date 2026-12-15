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

/**
 * Fixed codes for entries the import adjusted or left waiting, counted per run
 * over entries without a receipt. Counts only: no entry, climb or climber data.
 * - `attempt_rating_kept_separately`: an attempt's stars became the climber's rating of that climb and angle.
 * - `attempt_rating_already_rated`: an attempt's stars were not written: the climber already rated
 *   that climb and angle, or a newer entry's stars won.
 * - `attempt_count_from_label`: an explicit count contradicted its label; the label's count was used.
 * - `catalogue_gap`: no catalogue climb on that setup and angle yet; left without a receipt.
 * - `existing_tick_disagrees`: linked to the climber's own tick of the same kind, whose status and attempts were kept.
 * - `existing_tick_other_kind`: only the other kind (send vs attempt) was free that day; given its own tick.
 * - `repeated_entry_new_tick`: every matching tick was taken by another entry; given its own tick.
 * - `variant_note_skipped`: an entry on a method variant claimed or linked the climber's own tick, but the
 *   login may not run `moonboard_note_variant_tick`, so the tick's comment did not get the variant line.
 */
export const MOONBOARD_LOGBOOK_IMPORT_NOTES = [
  'attempt_rating_kept_separately',
  'attempt_rating_already_rated',
  'attempt_count_from_label',
  'catalogue_gap',
  'existing_tick_disagrees',
  'existing_tick_other_kind',
  'repeated_entry_new_tick',
  'variant_note_skipped',
] as const;
export type MoonBoardLogbookImportNote = (typeof MOONBOARD_LOGBOOK_IMPORT_NOTES)[number];
export type MoonBoardLogbookImportNotes = Record<MoonBoardLogbookImportNote, number>;

/** What the import found, handed to `beforeCommit` while its transaction is still open. */
export type MoonBoardLogbookImportOutcome = {
  /** See `MoonBoardLogbookImportResult.unresolvedProblemIds`; empty when every entry was placed. */
  unresolvedProblemIds: number[];
};

export type MoonBoardLogbookImportOptions = {
  dryRun?: boolean;
  /**
   * Import the entries the catalogue can place when others cannot be placed
   * yet. Without it such a snapshot throws `MoonBoardLogbookCatalogueGap` and
   * writes nothing. A caller that sets it must keep its job open while
   * `beforeCommit`'s `unresolvedProblemIds` is non-empty.
   */
  acceptsPartialImport?: boolean;
  /**
   * Fence the explicit request and settle its job inside this same transaction.
   * With `acceptsPartialImport`, a non-empty `unresolvedProblemIds` means some
   * entries are still waiting for the catalogue: keep the job open instead of
   * finishing it. Without it the list is always empty.
   */
  beforeCommit?: (tx: postgres.TransactionSql, outcome: MoonBoardLogbookImportOutcome) => Promise<void>;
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
  /** Entries the snapshot carried. */
  count: number;
  /** New ticks written for entries without a receipt. */
  inserted: number;
  /**
   * Entries matched to a tick the climber already logged on that climb, angle
   * and day, relabelled as imported. One that disagrees on status or attempts
   * keeps the climber's values (`notes.existing_tick_disagrees`).
   */
  claimed: number;
  /**
   * MoonBoard problem ids, unique and ascending, of entries left without a
   * receipt because the catalogue has no climb for them on that board setup and
   * angle yet; only possible with `acceptsPartialImport`. Empty means the
   * snapshot imported fully. A retry of the same
   * snapshot imports only entries without a receipt, so it picks these up once
   * the catalogue has them.
   */
  unresolvedProblemIds: number[];
  /** Every code in `MOONBOARD_LOGBOOK_IMPORT_NOTES`, zero when it did not occur. */
  notes: MoonBoardLogbookImportNotes;
  lists?: MoonBoardListImportResult;
};
