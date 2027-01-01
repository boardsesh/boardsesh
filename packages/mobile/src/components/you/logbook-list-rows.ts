// The Logbook's list rows from its loaded feed pages: the client-side regroup
// of the grouped feed, the date-ordered flat feed with dividers, and the plain
// flat feed. Pure, so the screen and a swipe track paging past the loaded rows
// (issue #6665) build the list the same way, in the same order.

import type {
  LogbookAscentFeedItem,
  LogbookAscentsFeedResponse,
  LogbookGroupedAscentsFeedResponse,
  LogbookSessionSummary,
} from '@boardsesh/graphql/operations';
import {
  bucketRepeatUnits,
  buildLogbookListRows,
  buildLogbookSessionRows,
  dedupeLogbookItems,
  logbookDayKey,
  logbookParentKey,
  type LogbookListRow,
  type LogbookSessionListRow,
} from '@boardsesh/logbook';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';

/**
 * One list unit for both modes: in grouped (date-ordered) views it is the
 * group's best-outcome entry extended with the day's summed tries and the
 * sibling entries (for the chooser); in flat views the optional fields stay
 * absent and the unit is just the tick.
 */
export type LogbookGroupUnit = LogbookAscentFeedItem & {
  wall?: string;
  groupTries?: number;
  groupItems?: LogbookAscentFeedItem[];
};

/** A Logbook list row: day dividers (flag off) or session parents (`logbook-sessions` on). Entries share one shape. */
export type LogbookScreenListRow =
  | LogbookListRow<LogbookGroupUnit>
  | LogbookSessionListRow<LogbookGroupUnit, LogbookSessionSummary>;

export type LogbookRowsInput = {
  groupedMode: boolean;
  showDividers: boolean;
  /** `logbook-sessions` on: session headers instead of day dividers on a date-ordered feed. */
  sessionMode: boolean;
  /** A filter or search is on: compact session headers with "3 of 12". */
  narrowed: boolean;
  /** Direction of the date-ordered flat feed (the grouped feed is newest first). */
  sortOrder: 'asc' | 'desc';
  groupedPages: readonly LogbookGroupedAscentsFeedResponse[] | undefined;
  flatPages: readonly LogbookAscentsFeedResponse[] | undefined;
  groupedHasMore: boolean;
  flatHasMore: boolean;
  hiddenTickUuids: ReadonlySet<string>;
};

// Wall label ("Alex's board") feeds the divider/subdivider context; board
// identity only — the angle stays on every row. Derivation needs the app's
// board metadata so it happens here, not in the shared builder.
const wallOf = (item: LogbookAscentFeedItem) =>
  item.boardDisplayName ?? getLayoutDisplayName(item.boardType, item.layoutId);

/**
 * The logbook's rows from the loaded feed pages. A plain function of the pages
 * so a swipe track paging past the loaded rows (issue #6665) reads the list in
 * exactly the order the screen shows it.
 */
export function buildLogbookRows({
  groupedMode,
  showDividers,
  groupedPages,
  flatPages,
  groupedHasMore,
  flatHasMore,
  hiddenTickUuids,
  sessionMode,
  narrowed,
  sortOrder,
}: LogbookRowsInput): LogbookScreenListRow[] {
  if (groupedMode) {
    const groups = groupedPages?.flatMap((page) => page.userGroupedAscentsFeed.groups) ?? [];
    if (sessionMode) {
      // "Combine repeats" inside a session: buckets keyed by the tick's
      // session (its local day when it has none), climb, angle and mirror.
      const visibleItems = groups.flatMap((group) => group.items).filter((item) => !hiddenTickUuids.has(item.uuid));
      const units: LogbookGroupUnit[] = bucketRepeatUnits(visibleItems, logbookParentKey).map((unit) => ({
        ...unit,
        wall: wallOf(unit),
      }));
      // The server can split a group across pages. Its latest tick still
      // determines the order relative to groups that have not loaded yet.
      const lastKey = groups.at(-1)?.key;
      const lastItems = groups.flatMap((group) => (group.key === lastKey ? group.items : []));
      return buildLogbookSessionRows(units, {
        hasMore: groupedHasMore,
        narrowed,
        // A page cached before the feeds carried sessions has none: its ticks fall into day groups.
        sessions: groupedPages?.flatMap((page) => page.userGroupedAscentsFeed.sessions ?? []) ?? [],
        loadedThroughAt: latestTickOf(lastItems),
      });
    }
    // RE-BUCKET the backend groups client-side by (climb, LOCAL day, angle):
    // the resolver cuts groups on the stored UTC calendar day, which
    // disagrees with the local-day dividers on any non-UTC device (an
    // evening session would split), and its key ignores angle, which would
    // sum tries across angles under one row — the exact honesty rules the
    // redesign set. Flattening items and regrouping fixes both without a
    // backend timezone parameter; item-level dedupe absorbs group overlap
    // from offset pagination. Mirror splits the bucket too: on Tension/Decoy
    // the mirrored ascent is its own problem.
    const visibleItems = groups.flatMap((group) => group.items).filter((item) => !hiddenTickUuids.has(item.uuid));
    const units: LogbookGroupUnit[] = bucketRepeatUnits(visibleItems, (item) => logbookDayKey(item.climbedAt)).map(
      (unit) => ({ ...unit, wall: wallOf(unit) }),
    );
    return buildLogbookListRows(units, { hasMore: groupedHasMore });
  }
  const items =
    flatPages?.flatMap((page) => page.userAscentsFeed.items).filter((item) => !hiddenTickUuids.has(item.uuid)) ?? [];
  if (showDividers && sessionMode) {
    const withWalls = items.map((item) => ({ ...item, wall: wallOf(item) }));
    return buildLogbookSessionRows(withWalls, {
      hasMore: flatHasMore,
      sortOrder,
      narrowed,
      sessions: flatPages?.flatMap((page) => page.userAscentsFeed.sessions ?? []) ?? [],
    });
  }
  if (showDividers) {
    // Date-ASC custom sort: dividers without grouping (the grouped resolver
    // is DESC-only) — one row per tick, exactly as before grouping existed.
    const withWalls = items.map((item) => ({ ...item, wall: wallOf(item) }));
    return buildLogbookListRows(withWalls, { hasMore: flatHasMore });
  }
  return dedupeLogbookItems(items).map((item) => ({ type: 'entry', key: item.uuid, item, wallCovered: false }));
}

function latestTickOf(items: readonly LogbookAscentFeedItem[]): string | null {
  let latest: string | null = null;
  for (const item of items) {
    if (latest == null || item.climbedAt > latest) {
      latest = item.climbedAt;
    }
  }
  return latest;
}

/** The ticks a logbook's rows show, in the order it shows them. */
export function logbookEntries(rows: readonly LogbookScreenListRow[]): LogbookGroupUnit[] {
  const entries: LogbookGroupUnit[] = [];
  for (const row of rows) {
    if (row.type === 'entry') {
      entries.push(row.item);
    }
  }
  return entries;
}
