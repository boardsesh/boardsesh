import type { TickOpinionIntent, TickReportingTimeInput } from '@boardsesh/shared-schema';
import type { LogbookEntry, TickStatus } from './logbook-keys';

// Keep raw tick values separate from field intent. An explicitly edited null
// withdraws an opinion. An untouched null leaves it alone.
export type SaveTickOptions = TickOpinionIntent & {
  /**
   * The log's id, for a caller that may have to save the same log again: the server answers a repeat
   * with the log it has. Left out, the log gets an id on its way there.
   */
  uuid?: string;
  /** Local-only. Preserve untouched decisions in the optimistic logbook. */
  priorOpinion?: LogbookEntry['currentOpinion'];
  privacy?: { audience: 'public' | 'followers' | 'only_me'; privacyRevision: number };
  climbUuid: string;
  angle: number;
  isMirror: boolean;
  status: TickStatus;
  attemptCount: number;
  quality?: number | null;
  difficulty?: number | null;
  isBenchmark: boolean;
  comment: string;
  climbedAt: string;
  reportingTime?: TickReportingTimeInput;
  sessionId?: string;
  layoutId?: number;
  /**
   * Immutable community send count from the climb snapshot that opened the
   * tick form. Mobile uses it to raise a first-send display floor even when no
   * live-stat selector is mounted on the saving surface. This is local-only and
   * is never sent in SaveTickInput.
   */
  baseAscensionistCount?: number;
  sizeId?: number;
  setIds?: string;
  /**
   * Specific board entity this tick is on, by uuid. When provided, takes
   * precedence over `(layoutId, sizeId, setIds)` resolution and lets ticks
   * attach to a board the climber doesn't own (e.g. a seeded gym board).
   */
  boardUuid?: string;
  // Resolved shared board id (from resolveBoardForSerial) for the BLE-connected
  // wall; used when no boardUuid is given.
  boardId?: number | null;
  videoUrl?: string;
};

/** Builds the optimistic logbook entry written on mutate, keyed by a temp uuid. */
export function buildOptimisticTickEntry(options: SaveTickOptions, tempUuid: string): LogbookEntry {
  return {
    uuid: tempUuid,
    climb_uuid: options.climbUuid,
    angle: options.angle,
    is_mirror: options.isMirror,
    tries: options.attemptCount,
    quality: options.quality ?? null,
    difficulty: options.difficulty ?? null,
    comment: options.comment,
    climbed_at: options.climbedAt,
    is_ascent: options.status === 'flash' || options.status === 'send',
    status: options.status,
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
  };
}

/**
 * Reconciles the server-saved entry into the accumulated logbook: replaces the
 * optimistic temp entry in place (de-duplicating if the real uuid was already
 * present), or prepends when there is no temp / the entry is new.
 */
export function applySavedTickToLogbook(
  existing: LogbookEntry[],
  savedEntry: LogbookEntry,
  tempUuid: string | undefined,
): LogbookEntry[] {
  if (!tempUuid) {
    return existing.some((entry) => entry.uuid === savedEntry.uuid) ? existing : [savedEntry, ...existing];
  }

  let replaced = false;
  const next = existing.map((entry) => {
    if (entry.uuid !== tempUuid) {
      return entry;
    }
    replaced = true;
    return savedEntry;
  });

  if (replaced) {
    const seen = new Set<string>();
    return next.filter((entry) => {
      if (seen.has(entry.uuid)) {
        return false;
      }
      seen.add(entry.uuid);
      return true;
    });
  }
  return existing.some((entry) => entry.uuid === savedEntry.uuid) ? existing : [savedEntry, ...existing];
}

/** Removes the optimistic temp entry on error. */
export function rollbackOptimisticTick(existing: LogbookEntry[], tempUuid: string): LogbookEntry[] {
  return existing.filter((entry) => entry.uuid !== tempUuid);
}
