import { logbookDayKey, type LogbookDayItem } from './day-rows';
import { effectiveDifficulty, effectiveDifficultyName, parseTickTimeLocal, tickTimeMs } from './tick-fields';

/**
 * Session parents for the Logbook (epic #8761, verdict §2): every loaded tick
 * belongs to its session, or to its local day when it has none (no session, or
 * one the viewer may not open). This module groups the loaded ticks into those
 * parents and works out each parent's header numbers; `session-rows.ts` turns
 * the groups into list rows. Pure and platform-free.
 */

/**
 * The fields of the server's per-page session summary (`LogbookSession`,
 * verdict §3) that the row builder reads. Structural, so this package does not
 * wait on codegen: the generated type satisfies it, and the header row hands
 * the caller's full summary object back untouched for the view.
 */
export type LogbookSessionSummaryInput = {
  sessionId: string;
  /** Session timestamps, naive UTC like `climbed_at` or ISO with an offset. */
  firstTickAt: string;
  lastTickAt: string;
  /** Distinct climb + angle + mirror the viewer may read. */
  climbCount: number;
  tickCount: number;
  /** Send ticks, flashes included (flash ⊂ send). */
  totalSends: number;
  totalFlashes: number;
  hardestDifficulty?: number | null;
  hardestGrade?: string | null;
  /** Only its length is read (one wall or several); label text stays the caller's. */
  wallLabels: readonly string[];
};

/** A loaded tick: the day-row fields plus its session and climb identity. */
export type LogbookSessionTick = LogbookDayItem & {
  /** Null or absent: no session, or one the viewer may not open. */
  sessionId?: string | null;
  climbUuid: string;
  angle: number;
  isMirror?: boolean | null;
};

/** A list row's item: one tick, or a "Combine repeats" unit carrying its ticks. */
export type LogbookSessionItem = LogbookSessionTick & {
  groupItems?: readonly LogbookSessionTick[];
};

/** Header numbers. Climbs count distinct climb + angle + mirror, the server's unit. */
export type LogbookParentStats = {
  climbCount: number;
  tickCount: number;
  /** Flashes included (flash ⊂ send). */
  sendCount: number;
  flashCount: number;
  /** Hardest send (effective grade). */
  topDifficulty: number | null;
  topDifficultyName: string | null;
};

/**
 * One parent's header. The pinned row and the summary row share this object.
 *
 * Numbers follow the day dividers' honesty rule (feasibility §3):
 * - No filter, session with a summary: whole-session numbers from the server,
 *   available with the first page (`statsScope: 'session'`).
 * - Otherwise (a filter or search is on, a day group, or a summary is
 *   missing): numbers from the loaded rows, null until the parent is complete
 *   (`statsScope: 'loaded'`).
 * - A filter or search on makes the header `compact` (pinned row only), and a
 *   session with a summary gets `filterCount`: "3 of 12" climbs, where 3 is the
 *   distinct climbs among its loaded matching ticks and 12 the summary's
 *   `climbCount`. `matched` stays null until the session is complete, so the
 *   caption never shows a partial count.
 */
export type LogbookParentHeader<S extends LogbookSessionSummaryInput = LogbookSessionSummaryInput> = {
  /** `session:<id>` or `day:<YYYY-MM-DD>`; unique among a list's parents. */
  parentKey: string;
  kind: 'session' | 'day';
  sessionId: string | null;
  /** The caller's summary object for this session, when the pages carried one. */
  summary: S | null;
  /** Sessions open their detail; day groups are not openable (no chevron, no menu). */
  openable: boolean;
  /** Local calendar day the header is dated by: a session's local start, so one crossing midnight stays one group. */
  dayKey: string;
  /** Session: its first tick. Day group: local start of the day. */
  startMs: number;
  /** Session: its last tick, for the time range. Day group: null (date only). */
  endMs: number | null;
  /** Every row of this parent has loaded (see `isParentComplete`). */
  complete: boolean;
  compact: boolean;
  stats: LogbookParentStats | null;
  statsScope: 'session' | 'loaded';
  filterCount: { matched: number | null; total: number } | null;
  /** The wall every row shares, once that is known; null when mixed or unknown. */
  wallLabel: string | null;
};

/** A parent with its loaded items, in feed order. */
export type LogbookParentGroup<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput> = {
  parentKey: string;
  sessionId: string | null;
  summary: S | null;
  items: T[];
  /** Index of the group's last item in the deduped input, for the no-summary completeness fallback. */
  lastIndex: number;
};

/** The parent key a tick groups under. Pass it to `bucketRepeatUnits` for "Combine repeats". */
export function logbookParentKey(item: Pick<LogbookSessionTick, 'sessionId' | 'climbedAt'>): string {
  return item.sessionId ? `session:${item.sessionId}` : `day:${logbookDayKey(item.climbedAt)}`;
}

/**
 * Group items by parent with a Map, not by adjacent runs: two overlapping
 * sessions interleave in a date-ordered feed, and a run cut would print the
 * same header twice. Groups keep the order of their first item, which in a
 * date-ordered feed is their newest (DESC) or oldest (ASC) tick, so later
 * pages only append to a group and never move it. Items keep feed order.
 */
export function groupLogbookParents<T extends LogbookSessionItem, S extends LogbookSessionSummaryInput>(
  items: readonly T[],
  summariesById: ReadonlyMap<string, S>,
): LogbookParentGroup<T, S>[] {
  const groupsByKey = new Map<string, LogbookParentGroup<T, S>>();
  items.forEach((item, index) => {
    const parentKey = logbookParentKey(item);
    const group = groupsByKey.get(parentKey);
    if (group) {
      group.items.push(item);
      group.lastIndex = index;
      return;
    }
    const sessionId = item.sessionId || null;
    groupsByKey.set(parentKey, {
      parentKey,
      sessionId,
      summary: sessionId ? (summariesById.get(sessionId) ?? null) : null,
      items: [item],
      lastIndex: index,
    });
  });
  return Array.from(groupsByKey.values());
}

export type ParentCompletenessContext = {
  hasMore: boolean;
  sortOrder: 'asc' | 'desc';
  /** Timestamp of the last loaded feed row (the paging boundary). */
  loadedThroughAt: string | null;
  /** Number of deduped input items. */
  itemCount: number;
};

/**
 * Whether every row of a parent has loaded. The rule the day dividers use,
 * made safe for parents that interleave (all but the last case, which can
 * finish early when two sessions overlap; the server sends a summary for every
 * session on a page, so it is a fallback only):
 * - No more pages: complete.
 * - Session with a summary: the paging boundary is past its first tick (DESC)
 *   or its last tick (ASC). Strictly past, so a tie waits for the next page.
 * - Day group: the boundary sits on an earlier local day (DESC) or later (ASC).
 * - Session without a summary: some other parent's item loaded after its
 *   last one, the day dividers' "a later day has arrived" rule.
 */
export function isParentComplete(
  group: Pick<
    LogbookParentGroup<LogbookSessionItem, LogbookSessionSummaryInput>,
    'parentKey' | 'summary' | 'sessionId' | 'lastIndex'
  >,
  context: ParentCompletenessContext,
): boolean {
  if (!context.hasMore) {
    return true;
  }
  if (context.loadedThroughAt == null) {
    return false;
  }
  const descending = context.sortOrder === 'desc';
  if (group.summary) {
    const boundaryMs = tickTimeMs(context.loadedThroughAt);
    return descending
      ? boundaryMs < tickTimeMs(group.summary.firstTickAt)
      : boundaryMs > tickTimeMs(group.summary.lastTickAt);
  }
  if (group.sessionId == null) {
    const boundaryDay = logbookDayKey(context.loadedThroughAt);
    const groupDay = group.parentKey.slice('day:'.length);
    return descending ? boundaryDay < groupDay : boundaryDay > groupDay;
  }
  return group.lastIndex < context.itemCount - 1;
}

/** The ticks behind a parent's rows: a unit's own ticks in "Combine repeats", else the row itself. */
export function parentTicks(items: readonly LogbookSessionItem[]): LogbookSessionTick[] {
  const seenTickUuids = new Set<string>();
  const ticks: LogbookSessionTick[] = [];
  for (const item of items) {
    for (const tick of item.groupItems ?? [item]) {
      if (!seenTickUuids.has(tick.uuid)) {
        seenTickUuids.add(tick.uuid);
        ticks.push(tick);
      }
    }
  }
  return ticks;
}

/** Numbers from loaded ticks, in the same units as the server summary, so "Combine repeats" never changes them. */
export function statsFromTicks(ticks: readonly LogbookSessionTick[]): LogbookParentStats {
  const climbKeys = new Set<string>();
  let sendCount = 0;
  let flashCount = 0;
  let topDifficulty: number | null = null;
  let topDifficultyName: string | null = null;
  for (const tick of ticks) {
    climbKeys.add(`${tick.climbUuid}|${tick.angle}|${tick.isMirror === true}`);
    if (tick.status === 'attempt') {
      continue;
    }
    sendCount += 1;
    if (tick.status === 'flash') {
      flashCount += 1;
    }
    const difficulty = effectiveDifficulty(tick);
    if (difficulty != null && (topDifficulty == null || difficulty > topDifficulty)) {
      topDifficulty = difficulty;
      topDifficultyName = effectiveDifficultyName(tick);
    }
  }
  return {
    climbCount: climbKeys.size,
    tickCount: ticks.length,
    sendCount,
    flashCount,
    topDifficulty,
    topDifficultyName,
  };
}

/** Whole-session numbers from the server summary. */
export function statsFromSummary(summary: LogbookSessionSummaryInput): LogbookParentStats {
  return {
    climbCount: summary.climbCount,
    tickCount: summary.tickCount,
    sendCount: summary.totalSends,
    flashCount: summary.totalFlashes,
    topDifficulty: summary.hardestDifficulty ?? null,
    topDifficultyName: summary.hardestGrade ?? null,
  };
}

/** Local start of the day a timestamp falls on, in ms. */
export function localDayStartMs(timestamp: string): number {
  return parseTickTimeLocal(timestamp).startOf('day').valueOf();
}
