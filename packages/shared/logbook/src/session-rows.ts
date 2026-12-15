import { dedupeLogbookItems, logbookDayKey } from './day-rows';
import {
  groupLogbookParents,
  isParentComplete,
  localDayStartMs,
  parentTicks,
  statsFromSummary,
  statsFromTicks,
  type LogbookParentGroup,
  type LogbookParentHeader,
  type LogbookSessionItem,
  type LogbookSessionSummaryInput,
  type LogbookSessionTick,
  type ParentCompletenessContext,
} from './session-groups';
import { tickTimeMs } from './tick-fields';

/**
 * The Logbook's rows with sessions as parents (epic #8761, verdict §2). The
 * flag-off fallback is `buildLogbookListRows` (day dividers), which stays
 * unchanged. Both take the same date-ordered items, flat ticks or "Combine
 * repeats" units (`bucketRepeatUnits` keyed by `logbookParentKey`), so the
 * `logbook-grouping-kill` flag (flat feed) works under either. Call this only
 * on a date-ordered feed (`shouldShowLogbookDividers`); other sorts get no
 * headers.
 */
export type LogbookSessionListRow<
  T extends LogbookSessionItem = LogbookSessionItem,
  S extends LogbookSessionSummaryInput = LogbookSessionSummaryInput,
> =
  | {
      /** A session's pinned row (sticky under the bar). */
      type: 'session-header';
      key: string;
      header: LogbookParentHeader<S>;
    }
  | {
      /** A day group's pinned row: same component, not openable. */
      type: 'day-header';
      key: string;
      header: LogbookParentHeader<S>;
    }
  | {
      /**
       * The scrolling summary row under a pinned row (where, how long, what).
       * Only with no filter on, and only when the parent has more than one
       * tick: a 1-tick parent gets its pinned row alone. Day groups get one too
       * (stats from loaded rows, no social line); `header.kind` tells them apart.
       */
      type: 'session-summary';
      key: string;
      header: LogbookParentHeader<S>;
    }
  | {
      /** Wall anchor inside a parent spanning several walls, one per consecutive wall run. */
      type: 'subdivider';
      key: string;
      wallLabel: string;
    }
  | {
      type: 'entry';
      key: string;
      item: T;
      /** A header or subdivider above already names this row's wall, so the row can drop it. */
      wallCovered: boolean;
    };

export type LogbookSessionRowsOptions<S extends LogbookSessionSummaryInput> = {
  hasMore: boolean;
  /** Direction of the date-ordered feed. Default `desc`. */
  sortOrder?: 'asc' | 'desc';
  /** A filter or search is on: compact headers and "N of M" captions. */
  narrowed: boolean;
  /** Every loaded page's `sessions`, in page order. A later page's copy wins. */
  sessions: readonly S[];
  /**
   * Timestamp of the last loaded feed row, the paging boundary. Defaults to the
   * last item's `climbedAt`, right for the flat feed. With "Combine repeats"
   * pass the last loaded server group's latest tick: re-bucketed units can sit
   * older than the boundary and would mark a parent complete too early. So
   * when units are passed without it there is no default: while more pages
   * remain, every parent stays incomplete instead of showing a partial count.
   */
  loadedThroughAt?: string | null;
};

function earliestTimestamp(timestamps: readonly string[]): string {
  return timestamps.reduce((earliest, timestamp) =>
    tickTimeMs(timestamp) < tickTimeMs(earliest) ? timestamp : earliest,
  );
}

function latestTimestamp(timestamps: readonly string[]): string {
  return timestamps.reduce((latest, timestamp) => (tickTimeMs(timestamp) > tickTimeMs(latest) ? timestamp : latest));
}

function deriveHeader<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput>(
  group: LogbookParentGroup<T, S>,
  ticks: readonly LogbookSessionTick[],
  complete: boolean,
  narrowed: boolean,
  wallLabel: string | null,
): LogbookParentHeader<S> {
  const tickTimes = ticks.map((tick) => tick.climbedAt);
  const { summary, sessionId } = group;

  let dayKey: string;
  let startMs: number;
  let endMs: number | null;
  if (sessionId != null) {
    const startAt = summary?.firstTickAt ?? earliestTimestamp(tickTimes);
    dayKey = logbookDayKey(startAt);
    startMs = tickTimeMs(startAt);
    endMs = tickTimeMs(summary?.lastTickAt ?? latestTimestamp(tickTimes));
  } else {
    dayKey = group.parentKey.slice('day:'.length);
    startMs = localDayStartMs(tickTimes[0]);
    endMs = null;
  }

  const loadedStats = complete ? statsFromTicks(ticks) : null;
  const useServerTotals = summary != null && !narrowed;
  const filterCount =
    summary != null && narrowed
      ? {
          // Clamped: a summary from an older page must never read "13 of 12".
          matched: loadedStats ? Math.min(loadedStats.climbCount, summary.climbCount) : null,
          total: summary.climbCount,
        }
      : null;

  return {
    parentKey: group.parentKey,
    kind: sessionId != null ? 'session' : 'day',
    sessionId,
    summary,
    openable: sessionId != null,
    dayKey,
    startMs,
    endMs,
    complete,
    compact: narrowed,
    stats: useServerTotals ? statsFromSummary(summary) : loadedStats,
    statsScope: useServerTotals ? 'session' : 'loaded',
    filterCount,
    wallLabel,
  };
}

function pushParentRows<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput>(
  rows: LogbookSessionListRow<T, S>[],
  group: LogbookParentGroup<T, S>,
  complete: boolean,
  narrowed: boolean,
): void {
  // Wall context, as the day dividers do it. Items without a wall label count
  // as their own "wall" so a labelled/unlabelled mix still splits truthfully.
  // The summary's wall count settles it before every row has loaded: one wall
  // lets the header claim it early (a 300-tick session needn't wait 15 pages);
  // several means subdividers even if the loaded rows share one so far.
  const loadedWalls = new Set(group.items.map((item) => item.wall ?? ''));
  const serverWallCount = group.summary?.wallLabels.length ?? null;
  const mixed = loadedWalls.size > 1 || (serverWallCount ?? 0) > 1;
  const uniformWall = loadedWalls.size === 1 ? (group.items[0].wall ?? null) : null;
  const wallKnown = complete || serverWallCount === 1;
  const headerWall = !mixed && wallKnown ? uniformWall : null;

  const ticks = parentTicks(group.items);
  const header = deriveHeader(group, ticks, complete, narrowed, headerWall);
  rows.push({
    type: header.kind === 'session' ? 'session-header' : 'day-header',
    key: `header-${group.parentKey}`,
    header,
  });
  const tickCount = Math.max(group.summary?.tickCount ?? 0, ticks.length);
  if (!narrowed && tickCount > 1) {
    rows.push({ type: 'session-summary', key: `summary-${group.parentKey}`, header });
  }

  let segmentWall: string | null = null;
  let segmentIndex = 0;
  for (const item of group.items) {
    const itemWall = item.wall ?? '';
    if (mixed && itemWall !== segmentWall) {
      segmentWall = itemWall;
      // An unlabelled segment gets no (empty) anchor; its rows stay uncovered.
      if (itemWall !== '') {
        rows.push({ type: 'subdivider', key: `sub-${group.parentKey}-${segmentIndex}`, wallLabel: itemWall });
      }
      segmentIndex += 1;
    }
    const wallCovered = mixed ? item.wall != null : headerWall != null;
    rows.push({ type: 'entry', key: item.uuid, item, wallCovered });
  }
}

/** The flat feed's paging boundary is its last row. Units have no safe default (see `loadedThroughAt`). */
function defaultLoadedThroughAt(items: readonly LogbookSessionItem[]): string | null {
  if (items.length === 0 || items.some((item) => item.groupItems != null)) {
    return null;
  }
  return items[items.length - 1].climbedAt;
}

/**
 * Flatten date-ordered items into session-parented rows: parents in feed order
 * (newest first on the default sort), rows in feed order inside each parent.
 * Dedupes by uuid first, as offset pagination can repeat a row across pages.
 */
export function buildLogbookSessionRows<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput>(
  items: readonly T[],
  options: LogbookSessionRowsOptions<S>,
): LogbookSessionListRow<T, S>[] {
  const deduped = dedupeLogbookItems(items);
  const summariesById = new Map<string, S>();
  for (const summary of options.sessions) {
    summariesById.set(summary.sessionId, summary);
  }
  const context: ParentCompletenessContext = {
    hasMore: options.hasMore,
    sortOrder: options.sortOrder ?? 'desc',
    loadedThroughAt: options.loadedThroughAt ?? defaultLoadedThroughAt(deduped),
    itemCount: deduped.length,
  };
  const rows: LogbookSessionListRow<T, S>[] = [];
  for (const group of groupLogbookParents(deduped, summariesById)) {
    pushParentRows(rows, group, isParentComplete(group, context), options.narrowed);
  }
  return rows;
}

/** Indices of the pinned rows, for FlashList's `stickyHeaderIndices`. */
export function logbookStickyHeaderIndices(rows: readonly { type: string }[]): number[] {
  const indices: number[] = [];
  rows.forEach((row, index) => {
    if (row.type === 'session-header' || row.type === 'day-header') {
      indices.push(index);
    }
  });
  return indices;
}

/** The items the rows show, in the order they show them. */
export function logbookSessionEntries<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput>(
  rows: readonly LogbookSessionListRow<T, S>[],
): T[] {
  const entries: T[] = [];
  for (const row of rows) {
    if (row.type === 'entry') {
      entries.push(row.item);
    }
  }
  return entries;
}
