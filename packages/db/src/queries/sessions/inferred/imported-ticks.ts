import { isReconciliationBoundary } from '@boardsesh/session-inference';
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
  /** Windows the batch touched, after dropping those an earlier window already covered. */
  windows: number;
  /** Windows left as they were because reconciling them failed. Their ticks stay written. */
  failedWindows: number;
};

/**
 * One start per reconciliation window the given climb times fall in, ascending.
 *
 * A window is the run of a climber's ticks between two reconciliation boundaries
 * (a gap over eight hours that also crosses a UTC day, `isReconciliationBoundary`).
 * One reconcile call settles only the window around its start, so a batch needs one
 * call per window it touched; a call per tick would redo the same window once per
 * tick in it.
 *
 * Splitting the batch's own times at those boundaries never puts two windows in one
 * group: the climber's other ticks between two batch ticks only shorten the gaps, so
 * two batch ticks with no boundary between them share a window. The reverse can
 * happen (older ticks fill a gap the batch has), and the caller skips a start that an
 * earlier call already covered.
 */
export function importedTickWindowStarts(climbedAtMs: Iterable<number>): number[] {
  const ascending = [...new Set(climbedAtMs)].filter(Number.isFinite).sort((left, right) => left - right);
  const starts: number[] = [];
  let previous: number | null = null;
  for (const climbedAt of ascending) {
    if (previous === null || isReconciliationBoundary(previous, climbedAt)) {
      starts.push(climbedAt);
    }
    previous = climbedAt;
  }
  return starts;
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

/** Reconcile each window once, skipping starts an earlier window's runs reached. */
async function reconcileStarts(
  tx: ReconciliationTransaction,
  userId: string,
  starts: readonly number[],
  logger: InferredSessionLogger,
): Promise<void> {
  let coveredUntil = Number.NEGATIVE_INFINITY;
  for (const start of starts) {
    if (start <= coveredUntil) {
      continue;
    }
    const result = await reconcileInferredSessions(tx, userId, new Date(start), { logger });
    for (const run of result?.runs ?? []) {
      coveredUntil = Math.max(coveredUntil, run.lastTickAt);
    }
  }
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
  const starts = importedTickWindowStarts([...climbedAts].map(toEpochMs));
  if (starts.length === 0) {
    return { windows: 0, failedWindows: 0 };
  }
  const logger = options.logger ?? console;
  const scope: ReconcileScope = options.scope ?? ((work) => handle.transaction(work));

  try {
    await scope((tx) => reconcileStarts(tx, userId, starts, logger));
    return { windows: starts.length, failedWindows: 0 };
  } catch (error) {
    logger.warn(
      `[inferredSessions] grouping ${starts.length} imported window(s) for ${userId} failed; ` +
        `retrying one window at a time: ${describeError(error)}`,
    );
  }

  let failedWindows = 0;
  for (const start of starts) {
    for (let attempt = 1; attempt <= ANCHOR_RACE_ATTEMPTS; attempt++) {
      try {
        await scope((tx) => reconcileInferredSessions(tx, userId, new Date(start), { logger }));
        break;
      } catch (error) {
        if (isAnchorRace(error) && attempt < ANCHOR_RACE_ATTEMPTS) {
          continue;
        }
        failedWindows++;
        logger.warn(
          `[inferredSessions] left the imported window around ${new Date(start).toISOString()} ` +
            `ungrouped for ${userId}: ${describeError(error)}`,
        );
        break;
      }
    }
  }
  return { windows: starts.length, failedWindows };
}
