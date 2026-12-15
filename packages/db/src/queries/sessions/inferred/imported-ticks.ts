import { isReconciliationBoundary } from '@boardsesh/session-inference';
import { acquireUserTickMutationLock } from '../../ticks/user-tick-mutation-lock';
import { inferredSessionsEnabled, reconcileInferredSessions, type InferredSessionLogger } from './reconcile';
import { parseClimbedAt } from './timestamps';
import type { ReconciliationTransaction } from './window-loader';

/**
 * How many times one window is retried after losing the anchor race. Two writers
 * reconciling the same unassigned run both try to mint its session; the loser reads
 * the winner's row on its next pass, so a second attempt is normally enough.
 */
const ANCHOR_RACE_ATTEMPTS = 3;

/** The unique partial index that settles concurrent reconciliation (schema/app/sessions.ts). */
const ANCHOR_INDEX = 'board_sessions_anchor_tick_idx';

/**
 * Opens the savepoint (inside a transaction) or the transaction (on a pool) that a
 * group of windows runs in, so a failure rolls back only that group. The default is
 * the handle's own `transaction()`: a savepoint when the importer passed its
 * transaction, a fresh transaction when it passed a pool.
 */
export type ReconcileScope = <T>(work: (tx: ReconciliationTransaction) => Promise<T>) => Promise<T>;

export type ImportedTickReconcileOptions = {
  logger?: InferredSessionLogger;
  scope?: ReconcileScope;
};

export type ImportedTickReconcileSummary = {
  /** Reconcile calls made: one per window the batch touched that no earlier call reached. */
  windows: number;
  /** Windows left as they were because reconciling them failed. Their ticks stay written. */
  failedWindows: number;
};

/**
 * The given climb times, ascending and without repeats, cut into groups wherever two
 * neighbours are a reconciliation boundary (a gap over eight hours that also crosses a
 * UTC day, `isReconciliationBoundary`).
 *
 * One reconcile call settles only the window around its time, so a batch needs one
 * call per window it touched; a call per tick would redo the same window once per
 * tick in it. Two times in different groups are never in one window. Two times in one
 * group usually are: the climber's other ticks only shorten the gaps between ticks the
 * batch wrote. That does not hold for a time the batch took a tick AWAY from (a
 * deleted tick, or a moved tick's old time): it can sit between two written ticks that
 * are now more than a boundary apart. So the caller reconciles a group's first time,
 * then any later time of the group that call did not reach.
 */
export function importedTickWindows(climbedAtMs: Iterable<number>): number[][] {
  const ascending = [...new Set(climbedAtMs)].filter(Number.isFinite).sort((left, right) => left - right);
  const groups: number[][] = [];
  let previous: number | null = null;
  for (const climbedAt of ascending) {
    if (previous === null || isReconciliationBoundary(previous, climbedAt)) {
      groups.push([]);
    }
    groups[groups.length - 1].push(climbedAt);
    previous = climbedAt;
  }
  return groups;
}

/** The first time of each group of {@link importedTickWindows}, ascending. */
export function importedTickWindowStarts(climbedAtMs: Iterable<number>): number[] {
  return importedTickWindows(climbedAtMs).map((group) => group[0]);
}

function errorChainField(error: unknown, field: 'code' | 'constraint' | 'constraint_name'): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const value = (current as Record<string, unknown>)[field];
    if (typeof value === 'string') {
      return value;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/** True when another writer minted the same inferred session first: retry, don't fail. */
export function isAnchorRace(error: unknown): boolean {
  const constraint = errorChainField(error, 'constraint_name') ?? errorChainField(error, 'constraint');
  return errorChainField(error, 'code') === '23505' && constraint === ANCHOR_INDEX;
}

/** The message, plus the driver's reason when drizzle wrapped it ("Failed query: …"). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  // First line only: drizzle appends the bound params on the next.
  const [summary] = error.message.split('\n');
  return error.cause instanceof Error ? `${summary}: ${error.cause.message}` : summary;
}

function toEpochMs(climbedAt: string | Date): number {
  if (climbedAt instanceof Date) {
    return climbedAt.getTime();
  }
  try {
    return parseClimbedAt(climbedAt).getTime();
  } catch {
    // A row the importer could not date wrote no usable climbed_at; skip it here.
    return Number.NaN;
  }
}

/** What one reconcile call settled. */
type WindowOutcome = {
  /** The latest tick of the stretch it decided around the asked time ({@link coveredUntilAfter}). */
  coveredUntil: number;
  /** The window was still clipped at the widest read, so nothing in it was changed. */
  truncated: boolean;
};

async function reconcileWindowAt(
  tx: ReconciliationTransaction,
  userId: string,
  climbedAt: number,
  logger: InferredSessionLogger,
): Promise<WindowOutcome> {
  const outcome: WindowOutcome = { coveredUntil: climbedAt, truncated: false };
  const result = await reconcileInferredSessions(tx, userId, new Date(climbedAt), {
    logger,
    onTruncatedWindow: () => {
      outcome.truncated = true;
    },
  });
  outcome.coveredUntil = coveredUntilAfter(climbedAt, result?.runs ?? []);
  return outcome;
}

/**
 * How far past `climbedAt` one reconcile call settled, given the runs it decided.
 *
 * The call's window is not one stretch of time: it also holds the far runs of any
 * inferred session it followed, which can sit days away with ticks in between that
 * it never loaded. Only the stretch around `climbedAt` counts. That stretch ends at
 * the first reconciliation boundary, because a run window is closed under
 * everything short of one: two of its ticks have every tick between them loaded too.
 */
export function coveredUntilAfter(
  climbedAt: number,
  runs: ReadonlyArray<{ firstTickAt: number; lastTickAt: number }>,
): number {
  let coveredUntil = climbedAt;
  for (const run of [...runs].sort((left, right) => left.firstTickAt - right.firstTickAt)) {
    if (run.lastTickAt <= coveredUntil) {
      continue;
    }
    if (isReconciliationBoundary(coveredUntil, run.firstTickAt)) {
      break;
    }
    coveredUntil = run.lastTickAt;
  }
  return coveredUntil;
}

/**
 * Walk the groups, reconciling each time no earlier call reached. `reconcileOne`
 * returns null for a window it gave up on. The rest of a group is skipped after a
 * failed or clipped window: its times are almost always that same window, and asking
 * again per tick would repeat the widest read (or the failure) once per tick.
 */
async function reconcileGroups(
  groups: readonly number[][],
  reconcileOne: (climbedAt: number) => Promise<WindowOutcome | null>,
): Promise<ImportedTickReconcileSummary> {
  let coveredUntil = Number.NEGATIVE_INFINITY;
  const summary: ImportedTickReconcileSummary = { windows: 0, failedWindows: 0 };
  for (const group of groups) {
    for (const climbedAt of group) {
      if (climbedAt <= coveredUntil) {
        continue;
      }
      summary.windows++;
      const outcome = await reconcileOne(climbedAt);
      if (outcome === null) {
        summary.failedWindows++;
        break;
      }
      coveredUntil = Math.max(coveredUntil, outcome.coveredUntil);
      if (outcome.truncated) {
        break;
      }
    }
  }
  return summary;
}

/**
 * Group the ticks an import just wrote into inferred sessions, once per window.
 *
 * Pass every `climbed_at` the batch inserted, the new and old value of every row it
 * moved, and the old value of every row it deleted. Rows it left alone need nothing.
 *
 * The happy path is one scope (one savepoint) around every window, so a large import
 * costs one subtransaction, not one per climbing day. If that scope fails, it is
 * rolled back and each window is replayed in its own scope, retrying a lost anchor
 * race up to {@link ANCHOR_RACE_ATTEMPTS} times; a window that still fails is logged
 * and left unassigned, never thrown, so the ticks the import wrote are kept. The next
 * write in that window, or the backfill, groups it.
 *
 * Inert, with no query issued, unless INFERRED_SESSIONS_ENABLED is `true`.
 */
export async function reconcileImportedTicks(
  handle: ReconciliationTransaction,
  userId: string,
  climbedAts: Iterable<string | Date>,
  options: ImportedTickReconcileOptions = {},
): Promise<ImportedTickReconcileSummary> {
  if (!inferredSessionsEnabled()) {
    return { windows: 0, failedWindows: 0 };
  }
  const groups = importedTickWindows([...climbedAts].map(toEpochMs));
  if (groups.length === 0) {
    return { windows: 0, failedWindows: 0 };
  }
  const logger = options.logger ?? console;
  const scope: ReconcileScope = options.scope ?? ((work) => handle.transaction(work));

  try {
    return await scope((tx) =>
      reconcileGroups(groups, (climbedAt) => reconcileWindowAt(tx, userId, climbedAt, logger)),
    );
  } catch (error) {
    logger.warn(
      `[inferredSessions] grouping ${groups.length} imported window(s) for ${userId} failed; ` +
        `retrying one window at a time: ${describeError(error)}`,
    );
  }

  return reconcileGroups(groups, async (climbedAt) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await scope((tx) => reconcileWindowAt(tx, userId, climbedAt, logger));
      } catch (error) {
        if (isAnchorRace(error) && attempt < ANCHOR_RACE_ATTEMPTS) {
          continue;
        }
        logger.warn(
          `[inferredSessions] left the imported window around ${new Date(climbedAt).toISOString()} ` +
            `ungrouped for ${userId}: ${describeError(error)}`,
        );
        return null;
      }
    }
  });
}

/**
 * {@link reconcileImportedTicks} for an importer whose inserts already committed outside
 * any transaction of its own (the MoonBoard CSV import). Each scope is a fresh
 * transaction that takes the per-user tick lock before it reads a tick, so the grouping
 * serialises with live saves, edits and other imports for this climber, in the same
 * order they use: user lock first, then rows. A live save that lands between the
 * inserts and this call is grouped here with them.
 */
export function reconcileCommittedImportedTicks(
  db: ReconciliationTransaction,
  userId: string,
  climbedAts: Iterable<string | Date>,
  options: Omit<ImportedTickReconcileOptions, 'scope'> = {},
): Promise<ImportedTickReconcileSummary> {
  return reconcileImportedTicks(db, userId, climbedAts, {
    ...options,
    scope: (work) =>
      db.transaction(async (tx) => {
        await acquireUserTickMutationLock(tx, userId);
        return work(tx);
      }),
  });
}
