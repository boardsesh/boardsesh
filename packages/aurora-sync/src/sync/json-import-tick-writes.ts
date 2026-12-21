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

// ---------------------------------------------------------------------------
// Cross-source dedup: fetch existing tick keys for this user + board
// ---------------------------------------------------------------------------

export async function getExistingTickKeys(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  boardType: AuroraBoardName,
): Promise<Set<string>> {
  const existing = await db
    .select({
      climbUuid: boardseshTicks.climbUuid,
      angle: boardseshTicks.angle,
      climbedAt: boardseshTicks.climbedAt,
    })
    .from(boardseshTicks)
    .where(and(eq(boardseshTicks.userId, userId), eq(boardseshTicks.boardType, boardType)));

  return new Set(
    existing.map((row) => {
      const normalized = normalizeTimestamp(row.climbedAt);
      return `${row.climbUuid}:${row.angle}:${normalized}`;
    }),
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
