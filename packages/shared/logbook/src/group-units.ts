import { displayedAttemptCount } from './row-meta';

/**
 * Day-scoped repeat grouping: the logbook renders one row per (climb, day)
 * group, and these pure rules decide what that row shows. Agreed semantics
 * (PR #3350 thread): the BEST outcome of the day wins the row — its status
 * glyph, grade, stars, note and beta markers all come from that entry — and
 * the tries SUM across the day's entries. The row always shows that day's
 * tries; lifetime totals live in the climb's own logbook view.
 */

type GroupableStatus = 'flash' | 'send' | 'attempt';

/** The entry fields grouping reads; AscentFeedItem satisfies this. */
export type GroupableEntry = {
  uuid: string;
  status: GroupableStatus;
  climbedAt: string;
  attemptCount: number;
  /** The climber's own grade, when logged — richer entries win status ties. */
  difficulty?: number | null;
};

const STATUS_RANK: Record<GroupableStatus, number> = { flash: 3, send: 2, attempt: 1 };

/**
 * The entry that represents the group: best outcome first (flash > send >
 * attempt — a flash is the cleaner story than a later redpoint), latest
 * `climbedAt` breaking ties. Robust to input order even though the resolver
 * returns items newest-first.
 */
export function pickBestGroupEntry<T extends GroupableEntry>(items: readonly T[]): T {
  if (items.length === 0) {
    throw new Error('pickBestGroupEntry requires a non-empty group');
  }
  // Tie-breaks within a status rank: a GRADED entry beats an ungraded one
  // (an ungraded quick repeat must not demote the row to the crowd's grade),
  // then the latest wins. Stored naive timestamps share one format, so
  // lexicographic order is chronological — the same assumption the resolver's
  // ORDER BY makes.
  const richness = (entry: GroupableEntry) => (entry.difficulty != null ? 1 : 0);
  let best = items[0];
  for (const item of items.slice(1)) {
    const rankDelta = STATUS_RANK[item.status] - STATUS_RANK[best.status];
    const richnessDelta = richness(item) - richness(best);
    if (
      rankDelta > 0 ||
      (rankDelta === 0 && richnessDelta > 0) ||
      (rankDelta === 0 && richnessDelta === 0 && item.climbedAt > best.climbedAt)
    ) {
      best = item;
    }
  }
  return best;
}

/**
 * The day's total tries across the group's entries, flooring each at 1 the
 * same way a single row displays an imported 0-attempt tick.
 */
export function sumGroupTries(items: readonly GroupableEntry[]): number {
  return items.reduce((total, item) => total + displayedAttemptCount(item.attemptCount), 0);
}

/** The entry fields repeat bucketing reads on top of grouping's; AscentFeedItem satisfies this. */
export type RepeatableEntry = GroupableEntry & {
  climbUuid: string;
  angle: number;
  isMirror?: boolean | null;
};

/**
 * One "Combine repeats" row: the bucket's best entry (`pickBestGroupEntry`),
 * stamped with the bucket's LATEST `climbedAt` so ordering reads "when did I
 * last touch this", the bucket's summed tries, and every entry (for the
 * chooser).
 */
export type RepeatUnit<T extends RepeatableEntry> = T & {
  groupTries: number;
  groupItems: T[];
};

/**
 * Bucket ticks into "Combine repeats" rows keyed `parent | climb | angle |
 * mirror`, newest first. `parentKeyOf` names the row's parent: the local day
 * for day dividers, the session (or the local day for a tick without one) for
 * session headers. Angle splits the bucket so tries never sum across angles;
 * mirror splits it because a mirrored Tension/Decoy ascent is its own problem.
 * Grouping is by key in a Map, not by adjacent runs, so a bucket whose entries
 * are interleaved with another parent's still yields one row. Input is deduped
 * by uuid first: offset pagination can repeat a row across pages.
 */
export function bucketRepeatUnits<T extends RepeatableEntry>(
  items: readonly T[],
  parentKeyOf: (item: T) => string,
): RepeatUnit<T>[] {
  const itemsByBucketKey = new Map<string, T[]>();
  const seenTickUuids = new Set<string>();
  for (const item of items) {
    if (seenTickUuids.has(item.uuid)) {
      continue;
    }
    seenTickUuids.add(item.uuid);
    const bucketKey = `${parentKeyOf(item)}|${item.climbUuid}|${item.angle}|${item.isMirror === true}`;
    const bucket = itemsByBucketKey.get(bucketKey);
    if (bucket) {
      bucket.push(item);
    } else {
      itemsByBucketKey.set(bucketKey, [item]);
    }
  }
  const units: RepeatUnit<T>[] = Array.from(itemsByBucketKey.values()).map((bucketItems) => {
    const latestClimbedAt = bucketItems.reduce(
      (latest, item) => (item.climbedAt > latest ? item.climbedAt : latest),
      bucketItems[0].climbedAt,
    );
    return {
      ...pickBestGroupEntry(bucketItems),
      climbedAt: latestClimbedAt,
      groupTries: sumGroupTries(bucketItems),
      groupItems: bucketItems,
    };
  });
  // Stored naive timestamps share one format, so lexicographic order is
  // chronological (the resolver's ORDER BY makes the same assumption). The
  // sort is stable, so equal timestamps keep their feed order.
  units.sort((first, second) => {
    if (first.climbedAt === second.climbedAt) {
      return 0;
    }
    return first.climbedAt < second.climbedAt ? 1 : -1;
  });
  return units;
}
