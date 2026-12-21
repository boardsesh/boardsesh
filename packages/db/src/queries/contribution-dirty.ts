import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, SubqueryWithSelection } from 'drizzle-orm/pg-core';
import { contributionDirty } from '../schema/app/contribution-points';

/**
 * The `contribution_dirty` outbox (#8409, plan 5.5): writers other than ticks
 * drop a key in their own transaction, and the contribution points worker
 * replans what the key names.
 *
 * Two kinds of key live in the outbox:
 * - **Group keys** (`climb:`, `sender:`, `climb-angle:`, `rater:`, `poster:`,
 *   `referral:`), defined by `@boardsesh/contribution-points`. A writer that
 *   already knows the group writes one directly.
 * - **Source keys**, defined here, name what changed and nothing more. The
 *   worker reads the facts behind one and expands it into group keys, so a
 *   writer never needs the group DAG's context (who sent the climb, who posted
 *   beta on it, which angles were rated):
 *   - `tick:<uuid>`: a tick's audience changed;
 *   - `climb-state:<board>:<climb>`: a climb was hidden, unhidden, put back in
 *     drafts or republished;
 *   - `beta:<board>:<climb>`: a beta row on the climb was added, removed,
 *     synced or changed audience.
 *
 * Every write bumps `seq`, so a key the worker is replanning right now
 * survives its conditional delete and is replanned again on the next run.
 * The source key shapes live here, not in the planner package, because the
 * Aurora sync writes them too and depends only on `@boardsesh/db`.
 */

/** The narrowest executor an outbox write needs: the backend's `db`, a transaction, or a sync's `DrizzleDb`. */
export type ContributionDirtyExecutor = Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'insert'>;

export type ContributionSourceKey =
  | { type: 'tick'; tickUuid: string }
  | { type: 'climb_state'; boardType: string; climbUuid: string }
  | { type: 'beta'; boardType: string; climbUuid: string };

const TICK_PREFIX = 'tick:';
const CLIMB_STATE_PREFIX = 'climb-state:';
const BETA_PREFIX = 'beta:';

export function contributionTickKey(tickUuid: string): string {
  return `${TICK_PREFIX}${tickUuid}`;
}

export function contributionClimbStateKey(boardType: string, climbUuid: string): string {
  return `${CLIMB_STATE_PREFIX}${boardType}:${climbUuid}`;
}

export function contributionBetaKey(boardType: string, climbUuid: string): string {
  return `${BETA_PREFIX}${boardType}:${climbUuid}`;
}

/** `contributionBetaKey` built in SQL, for an `INSERT … SELECT` over beta rows. */
export function contributionBetaKeySql(boardType: SQLWrapper, climbUuid: SQLWrapper): SQL<string> {
  return sql<string>`${BETA_PREFIX} || ${boardType} || ':' || ${climbUuid}`;
}

function parseClimbRef(rest: string): { boardType: string; climbUuid: string } | null {
  const [boardType, climbUuid, ...extra] = rest.split(':');
  return boardType && climbUuid && extra.length === 0 ? { boardType, climbUuid } : null;
}

/** Decode a source key. Null for a group key or anything malformed. */
export function parseContributionSourceKey(groupKey: string): ContributionSourceKey | null {
  if (groupKey.startsWith(TICK_PREFIX)) {
    const tickUuid = groupKey.slice(TICK_PREFIX.length);
    return tickUuid.length > 0 ? { type: 'tick', tickUuid } : null;
  }
  const prefix = [CLIMB_STATE_PREFIX, BETA_PREFIX].find((candidate) => groupKey.startsWith(candidate));
  const climb = prefix ? parseClimbRef(groupKey.slice(prefix.length)) : null;
  if (!climb) {
    return null;
  }
  return prefix === BETA_PREFIX ? { type: 'beta', ...climb } : { type: 'climb_state', ...climb };
}

/** The value every outbox write gives `seq`, so a key mid-replan survives the worker's delete. */
export const nextContributionDirtySeq = sql<number>`nextval(pg_get_serial_sequence('contribution_dirty', 'seq'))`;

/** Keys per upsert, well under Postgres's 65,535 bind parameters at two per key. */
const ENQUEUE_BATCH_SIZE = 1_000;

/**
 * Upsert outbox keys. Duplicates are fine; each key is written once and its
 * `seq` bumped. Large lists (a maintenance script's) go in batches.
 */
export async function enqueueContributionDirty(
  executor: ContributionDirtyExecutor,
  groupKeys: readonly string[],
  reason: string,
): Promise<void> {
  const unique = [...new Set(groupKeys)].sort();
  for (let start = 0; start < unique.length; start += ENQUEUE_BATCH_SIZE) {
    await executor
      .insert(contributionDirty)
      .values(unique.slice(start, start + ENQUEUE_BATCH_SIZE).map((groupKey) => ({ groupKey, reason })))
      .onConflictDoUpdate({
        target: contributionDirty.groupKey,
        set: { seq: nextContributionDirtySeq, reason: sql`excluded.reason` },
      });
  }
}

/** A subquery of distinct keys: `selectDistinct({ groupKey: <text>.as('group_key') })…as(name)`. */
export type ContributionDirtyKeys = SubqueryWithSelection<{ groupKey: SQL.Aliased<string> }, string>;

/**
 * Upsert the keys a subquery yields, in one `INSERT … SELECT`. The subquery
 * must be distinct: `seq` is drawn per row, and one statement may not upsert
 * the same key twice.
 */
export async function enqueueContributionDirtyKeys(
  executor: ContributionDirtyExecutor & Pick<PgDatabase<PgQueryResultHKT, Record<string, unknown>>, 'select'>,
  keys: ContributionDirtyKeys,
  reason: string,
): Promise<void> {
  await executor
    .insert(contributionDirty)
    .select(
      executor
        .select({
          groupKey: keys.groupKey,
          seq: sql<number>`${nextContributionDirtySeq}`.as('seq'),
          reason: sql<string>`${reason}::text`.as('reason'),
        })
        .from(keys),
    )
    .onConflictDoUpdate({
      target: contributionDirty.groupKey,
      set: { seq: nextContributionDirtySeq, reason: sql`excluded.reason` },
    });
}
