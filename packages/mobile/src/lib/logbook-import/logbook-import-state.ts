// Which "Bring your logbook" card Home shows, and when the import list is
// worth asking about again. Pure: the hooks in use-logbook-imports.ts and the
// card feed it the server's rows and the clock.
import type { LogbookArrival, LogbookImportStatus } from '@boardsesh/graphql/operations';

/** While a copy is queued or running and the app is in the foreground, ask again this often. */
export const LOGBOOK_IMPORTS_POLL_MS = 45_000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A copy queued this long reads "Still in the queue", so the climber knows nothing is on them. */
export const LOGBOOK_IMPORT_STALE_MS = 24 * HOUR_MS;
/**
 * How long after a logbook first arrived it still gets its Home card. The
 * server's `finishedAt` is the first arrival and routine syncs never move it,
 * so a board linked long before this card existed never gets one.
 */
export const LOGBOOK_ARRIVAL_WINDOW_MS = 30 * DAY_MS;

/** Queued or copying: the states the server still moves on its own. */
export function isLogbookImportUnderWay(row: Pick<LogbookImportStatus, 'state'>): boolean {
  return row.state === 'QUEUED' || row.state === 'COPYING';
}

/**
 * The poll interval for the import list: on while any copy is under way, off
 * otherwise, so a climber with nothing copying costs one read per visit.
 * Background pauses come from react-query (`refetchIntervalInBackground` off).
 */
export function logbookImportsPollInterval(rows: readonly LogbookImportStatus[] | undefined): number | false {
  return rows?.some(isLogbookImportUnderWay) ? LOGBOOK_IMPORTS_POLL_MS : false;
}

function arrivedWithin(row: LogbookImportStatus, windowMs: number, nowMs: number): boolean {
  const finishedMs = Date.parse(row.finishedAt ?? '');
  return Number.isFinite(finishedMs) && nowMs - finishedMs <= windowMs;
}

function latestFirst(first: LogbookImportStatus, second: LogbookImportStatus): number {
  return (Date.parse(second.finishedAt ?? '') || 0) - (Date.parse(first.finishedAt ?? '') || 0);
}

/**
 * The brands whose arrival the card reads: finished copies with something in
 * them, first landed inside the window, replay not closed yet, latest landing
 * first. Empty while a copy is under way, so no arrival is read then.
 */
export function logbookArrivalCandidates(rows: readonly LogbookImportStatus[], nowMs: number): string[] {
  if (rows.some(isLogbookImportUnderWay)) {
    return [];
  }
  return rows
    .filter(
      (row) =>
        row.state === 'DONE' &&
        row.ticksAdded > 0 &&
        !row.arrivalSeenAt &&
        arrivedWithin(row, LOGBOOK_ARRIVAL_WINDOW_MS, nowMs),
    )
    .sort(latestFirst)
    .map((row) => row.boardType);
}

export type HomeLogbookCardState =
  | { kind: 'copying'; boardType: string; startedAt: string | null; stale: boolean }
  | { kind: 'done'; boardType: string; arrival: LogbookArrival };

/**
 * What the Home card shows. A copy under way wins (the most recent one); else
 * the latest landed logbook whose replay is unseen. `arrivals` maps a brand to
 * its arrival: `undefined` while it loads, `null` when the server has none.
 * A candidate still loading holds the card back rather than skipping to an
 * older one, so the card never swaps brands under the climber.
 */
export function selectHomeLogbookCard(
  rows: readonly LogbookImportStatus[],
  arrivals: ReadonlyMap<string, LogbookArrival | null | undefined>,
  nowMs: number,
): HomeLogbookCardState | null {
  // DONE stays DONE through routine syncs, so queued or copying is always a
  // first copy (or a re-link) the climber is waiting on.
  const copying = rows
    .filter(isLogbookImportUnderWay)
    .sort((first, second) => (Date.parse(second.startedAt ?? '') || 0) - (Date.parse(first.startedAt ?? '') || 0));
  const current = copying[0];
  if (current) {
    const startedMs = Date.parse(current.startedAt ?? '');
    return {
      kind: 'copying',
      boardType: current.boardType,
      startedAt: current.startedAt ?? null,
      stale: Number.isFinite(startedMs) && nowMs - startedMs >= LOGBOOK_IMPORT_STALE_MS,
    };
  }
  for (const boardType of logbookArrivalCandidates(rows, nowMs)) {
    const arrival = arrivals.get(boardType);
    if (arrival === undefined) {
      return null;
    }
    if (arrival && !arrival.seenAt && (arrival.sendCount > 0 || arrival.tickCount > 0)) {
      return { kind: 'done', boardType, arrival };
    }
  }
  return null;
}
