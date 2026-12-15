// The Logbook's list rows from its loaded feed pages: the client-side regroup
// of the grouped feed, the date-ordered flat feed with dividers, and the plain
// flat feed. Pure, so the screen and a swipe track paging past the loaded rows
// (issue #6665) build the list the same way, in the same order.

import type {
  AscentFeedItem,
  GetUserAscentsFeedQueryResponse,
  GetUserGroupedAscentsFeedQueryResponse,
} from '@boardsesh/graphql/operations';
import {
  bucketRepeatUnits,
  buildLogbookListRows,
  dedupeLogbookItems,
  logbookDayKey,
  type LogbookListRow,
} from '@boardsesh/logbook';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';

/**
 * One list unit for both modes: in grouped (date-ordered) views it is the
 * group's best-outcome entry extended with the day's summed tries and the
 * sibling entries (for the chooser); in flat views the optional fields stay
 * absent and the unit is just the tick.
 */
export type LogbookGroupUnit = AscentFeedItem & {
  wall?: string;
  groupTries?: number;
  groupItems?: AscentFeedItem[];
};

export type LogbookRowsInput = {
  groupedMode: boolean;
  showDividers: boolean;
  groupedPages: readonly GetUserGroupedAscentsFeedQueryResponse[] | undefined;
  flatPages: readonly GetUserAscentsFeedQueryResponse[] | undefined;
  groupedHasMore: boolean;
  flatHasMore: boolean;
  hiddenTickUuids: ReadonlySet<string>;
};

// Wall label ("Alex's board") feeds the divider/subdivider context; board
// identity only — the angle stays on every row. Derivation needs the app's
// board metadata so it happens here, not in the shared builder.
const wallOf = (item: AscentFeedItem) => item.boardDisplayName ?? getLayoutDisplayName(item.boardType, item.layoutId);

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
}: LogbookRowsInput): LogbookListRow<LogbookGroupUnit>[] {
  if (groupedMode) {
    const groups = groupedPages?.flatMap((page) => page.userGroupedAscentsFeed.groups) ?? [];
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
  if (showDividers) {
    // Date-ASC custom sort: dividers without grouping (the grouped resolver
    // is DESC-only) — one row per tick, exactly as before grouping existed.
    const withWalls = items.map((item) => ({ ...item, wall: wallOf(item) }));
    return buildLogbookListRows(withWalls, { hasMore: flatHasMore });
  }
  return dedupeLogbookItems(items).map((item) => ({ type: 'entry', key: item.uuid, item, wallCovered: false }));
}

/** The ticks a logbook's rows show, in the order it shows them. */
export function logbookEntries(rows: LogbookListRow<LogbookGroupUnit>[]): LogbookGroupUnit[] {
  const entries: LogbookGroupUnit[] = [];
  for (const row of rows) {
    if (row.type === 'entry') {
      entries.push(row.item);
    }
  }
  return entries;
}
