/**
 * `contribution_state.rebuild_cursor`: where a full rebuild (#8409, plan 5.4
 * "Cursor safety" and 5.8 "Backfill") stands. Stored as text:
 *
 * - `null`: no rebuild. The worker tails and replans as usual.
 * - `requested`: a rebuild is wanted and waits for an operator to start it
 *   (the first run of the worker asks for one this way, so the launch
 *   backfill runs only after the replica dry run). Ledger writes are held.
 * - `facts:<tick uuid>`: backfilling `contribution_tick_facts` from
 *   `boardsesh_ticks`, past the given tick. Ledger writes are held, because
 *   planning from partial facts would grant rows the rebuild takes back.
 * - `plan:<user id>`: replanning every climber's rows past the given user.
 *   The facts are whole again, so the tail replans its own changes as usual.
 * - `totals:<user id>`: recomputing `contribution_totals` from the live rows.
 *
 * An empty position starts the phase from the beginning.
 */

export type RebuildPhase = 'facts' | 'plan' | 'totals';

export type RebuildCursor =
  | { state: 'idle' }
  | { state: 'requested' }
  | { state: 'running'; phase: RebuildPhase; after: string };

/** The stored value of a rebuild that is wanted but not started. */
export const REBUILD_REQUESTED = 'requested';

const PHASES: readonly RebuildPhase[] = ['facts', 'plan', 'totals'];

export function formatRebuildCursor(phase: RebuildPhase, after = ''): string {
  return `${phase}:${after}`;
}

/** Decode the stored value. Anything unreadable counts as `requested`: it never runs unattended. */
export function parseRebuildCursor(stored: string | null): RebuildCursor {
  if (stored === null) {
    return { state: 'idle' };
  }
  const separator = stored.indexOf(':');
  const phase = PHASES.find((candidate) => candidate === stored.slice(0, separator));
  return phase ? { state: 'running', phase, after: stored.slice(separator + 1) } : { state: 'requested' };
}

/**
 * True while the tail must write no ledger rows: a rebuild waits to start or
 * is still backfilling facts. During the plan and totals phases the facts are
 * whole, so the tail's replans are as right as the rebuild's.
 */
export function holdsLedgerWrites(stored: string | null): boolean {
  const cursor = parseRebuildCursor(stored);
  return cursor.state === 'requested' || (cursor.state === 'running' && cursor.phase === 'facts');
}
