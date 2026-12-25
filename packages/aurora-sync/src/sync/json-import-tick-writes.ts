import { createHash } from 'crypto';
import { and, eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardseshTicks } from '@boardsesh/db/schema';
import type { AuroraBoardName } from '@boardsesh/shared-schema';
import { normalizeTimestamp } from './normalize-timestamp';

/** Rows per INSERT or UPDATE batch the Aurora JSON import sends. */
export const BATCH_SIZE = 100;

/** The progress events {@link batchInsertTicks} reports (a subset of `ImportProgressEvent`). */
type TickWriteProgress =
  | { type: 'progress'; step: 'ascents'; current: number; total: number }
  | { type: 'progress'; step: 'attempts'; current: number; total: number };

/**
 * The synthetic `aurora_id` for an imported tick.
 *
 * FROZEN: the inputs to this hash must not change. Every previously imported
 * tick carries the resulting id in `boardsesh_ticks.aurora_id`, where it is
 * both the ON CONFLICT arbiter for a re-import (see `batchInsertTicks`) and the
 * handle the live Aurora pull uses to claim placeholders (`aurora_id LIKE
 * 'json-import-%'`). Adding a field rewrites every id in place, which severs
 * the upsert channel that in-place corrections depend on — the #3390 quality
 * rescale and the #3301 attempt heal both reached existing rows through it —
 * and orphans rows whose stored climbed_at has since been moved by the live
 * pull. Changing this is a data-integrity event needing a migration and human
 * sign-off, not a refactor; `json-import.test.ts` pins the output to catch it.
 *
 * In particular, mirror is deliberately NOT part of the key (#3521): see the
 * dedup comment in `importJsonExportData` for why the natural key can't carry
 * it either.
 */
export function generateJsonImportAuroraId(
  userId: string,
  climbUuid: string,
  angle: number,
  climbedAt: string,
  type: 'ascents' | 'bids',
): string {
  const hash = createHash('sha256')
    .update(`${userId}:${climbUuid}:${angle}:${climbedAt}:${type}`)
    .digest('hex')
    .slice(0, 32);
  return `json-import-${hash}`;
}

// ---------------------------------------------------------------------------
// Cross-source dedup: fetch existing tick keys for this user + board
// ---------------------------------------------------------------------------

/** Two logs with the same key are one log. */
export const tickKey = (climbUuid: string, angle: number, climbedAt: string) => `${climbUuid}:${angle}:${climbedAt}`;

export type ExistingTickKeys = {
  /** The {@link tickKey} of every tick. */
  keys: Set<string>;
  /** Ids from earlier imports. A tick keeps its id when the climber changes the angle or time in Boardsesh. */
  auroraIds: Set<string>;
  climbUuids: Set<string>;
};

export async function getExistingTickKeys(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  boardType: AuroraBoardName,
): Promise<ExistingTickKeys> {
  const existing = await db
    .select({
      climbUuid: boardseshTicks.climbUuid,
      angle: boardseshTicks.angle,
      climbedAt: boardseshTicks.climbedAt,
      auroraId: boardseshTicks.auroraId,
    })
    .from(boardseshTicks)
    .where(and(eq(boardseshTicks.userId, userId), eq(boardseshTicks.boardType, boardType)));

  return {
    keys: new Set(existing.map((row) => tickKey(row.climbUuid, row.angle, normalizeTimestamp(row.climbedAt)))),
    auroraIds: new Set(existing.flatMap((row) => row.auroraId ?? [])),
    climbUuids: new Set(existing.map((row) => row.climbUuid)),
  };
}

/**
 * True when the climber has this log on the climb already, also if they changed its angle or time
 * in Boardsesh. An old import can have saved an attempt as a send (#3301), so both ids count.
 */
export function isLoggedOn(
  existing: ExistingTickKeys,
  userId: string,
  climbUuid: string,
  log: { angle: number; climbed_at: string },
): boolean {
  const climbedAt = normalizeTimestamp(log.climbed_at);
  return (
    existing.keys.has(tickKey(climbUuid, log.angle, climbedAt)) ||
    existing.auroraIds.has(generateJsonImportAuroraId(userId, climbUuid, log.angle, climbedAt, 'ascents')) ||
    existing.auroraIds.has(generateJsonImportAuroraId(userId, climbUuid, log.angle, climbedAt, 'bids'))
  );
}

// ---------------------------------------------------------------------------
// Batch insert helper
// ---------------------------------------------------------------------------

export async function batchInsertTicks(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  rows: (typeof boardseshTicks.$inferInsert)[],
  step: 'ascents' | 'attempts',
  fallbackTotal: number,
  onProgress?: (event: TickWriteProgress) => void,
): Promise<string[]> {
  if (rows.length === 0) {
    onProgress?.({ type: 'progress', step, current: fallbackTotal, total: fallbackTotal });
    return [];
  }

  const imported: string[] = [];
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);

    // The deterministic id still identifies the original export after a local
    // edit changes its angle or time. Never move an edited tick back on replay.
    const accepted = await db
      .insert(boardseshTicks)
      .values(batch)
      .onConflictDoNothing({ target: boardseshTicks.auroraId })
      .returning({ auroraId: boardseshTicks.auroraId });

    imported.push(...accepted.flatMap((row) => row.auroraId ?? []));
    onProgress?.({
      type: 'progress',
      step,
      current: Math.min(i + BATCH_SIZE, rows.length),
      total: rows.length,
    });
  }

  return imported;
}
