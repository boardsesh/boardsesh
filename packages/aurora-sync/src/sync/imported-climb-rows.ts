import type { boardClimbs } from '@boardsesh/db/schema';

export type ImportedClimbRow = typeof boardClimbs.$inferInsert;

/**
 * One row per climb, for a file that lists a climb twice: same name, layout and
 * creation time, so the same id (`generateClimbImportUuid`). Postgres refuses an
 * insert that has one id twice, and the file's other climbs would fail with it (#9205).
 *
 * A published row beats a draft. Otherwise the later row in the file stays.
 */
export function keepOneRowPerClimb(rows: readonly ImportedClimbRow[]): ImportedClimbRow[] {
  const rowsByUuid = new Map<string, ImportedClimbRow>();
  for (const row of rows) {
    const earlier = rowsByUuid.get(row.uuid);
    if (!earlier || earlier.isDraft || !row.isDraft) {
      rowsByUuid.set(row.uuid, row);
    }
  }
  return [...rowsByUuid.values()];
}
