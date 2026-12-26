import { and, eq, inArray, not, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbs } from '@boardsesh/db/schema';
import { mergeCatalogCharacteristicsSql, populateDenormalizedColumns } from '@boardsesh/db/queries';
import { CLIMB_CHARACTERISTICS, type AuroraBoardName } from '@boardsesh/shared-schema';
import { keepOneRowPerClimb, type ImportedClimbRow } from './imported-climb-rows';
import { BATCH_SIZE } from './json-import-tick-writes';
import { publishedInBoardsesh } from './published-climbs';

/**
 * ON CONFLICT policy for a climb the file has as a draft: the file overwrites the climb
 * saved earlier, unless the climber has published it in Boardsesh since. The condition is
 * part of the upsert, so a publish that lands while the import runs counts too.
 */
function importedDraftConflictPolicy() {
  return {
    setWhere: not(publishedInBoardsesh()),
    set: {
      name: sql`excluded.name`,
      setterUsername: sql`excluded.setter_username`,
      description: sql`excluded.description`,
      characteristics: mergeCatalogCharacteristicsSql(boardClimbs.characteristics, sql`excluded.characteristics`, [
        CLIMB_CHARACTERISTICS.NO_MATCH,
      ]),
      frames: sql`excluded.frames`,
      isDraft: sql`excluded.is_draft`,
      isListed: sql`excluded.is_listed`,
      edgeLeft: sql`excluded.edge_left`,
      edgeRight: sql`excluded.edge_right`,
      edgeBottom: sql`excluded.edge_bottom`,
      edgeTop: sql`excluded.edge_top`,
    },
  };
}

/**
 * ON CONFLICT policy for the published-placeholder batch. A uuid conflict can
 * only be a placeholder this same user imported before (generateClimbImportUuid
 * hashes userId+board+layout+name+createdAt), and the update makes the stored
 * row unlisted. That corrects the placeholders that older imports listed. The
 * setWhere makes sure of it: only a 'json-import-climb-' row owned by THIS user
 * is ever updated, so a real catalog climb can never be delisted even if a uuid
 * somehow collided. A climb the user has published in Boardsesh stays listed.
 * Exported for tests.
 */
export function importedPlaceholderConflictPolicy(userId: string) {
  return {
    setWhere: and(
      sql`${boardClimbs.uuid} LIKE 'json-import-climb-%'`,
      eq(boardClimbs.userId, userId),
      not(publishedInBoardsesh()),
    ),
    set: { isListed: sql`excluded.is_listed` },
  };
}

/**
 * Save the climbs of one file. A climb the climber has published in Boardsesh is left as
 * it is and counts as skipped.
 */
export async function saveImportedClimbs(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  boardType: AuroraBoardName,
  rowsInFile: readonly ImportedClimbRow[],
): Promise<{ imported: number; skipped: number }> {
  const climbRows = keepOneRowPerClimb(rowsInFile);
  // A climb the file has as a draft overwrites the one saved earlier, whichever row was kept.
  const draftUuids = new Set(rowsInFile.filter((row) => row.isDraft).map((row) => row.uuid));
  const rowsWithDraft = climbRows.filter((row) => draftUuids.has(row.uuid));
  const publishedOnlyRows = climbRows.filter((row) => !draftUuids.has(row.uuid));
  let imported = 0;

  if (climbRows.length > 0) {
    await db.transaction(async (tx) => {
      const writtenUuids: string[] = [];

      // Insert climbs with a draft in the file, with upsert (re-import updates them)
      for (let i = 0; i < rowsWithDraft.length; i += BATCH_SIZE) {
        const written = await tx
          .insert(boardClimbs)
          .values(rowsWithDraft.slice(i, i + BATCH_SIZE))
          .onConflictDoUpdate({ target: boardClimbs.uuid, ...importedDraftConflictPolicy() })
          .returning({ uuid: boardClimbs.uuid });
        writtenUuids.push(...written.map((row) => row.uuid));
        imported += written.length;
      }

      // Insert published placeholders. A uuid conflict is a placeholder this same
      // user imported before: unlist it instead of DO NOTHING, which would leave
      // the ones that older imports listed. See importedPlaceholderConflictPolicy
      // for which rows it may touch.
      for (let i = 0; i < publishedOnlyRows.length; i += BATCH_SIZE) {
        const batch = publishedOnlyRows.slice(i, i + BATCH_SIZE);
        // Count actual insertions: rows whose uuid already exists are re-imports
        // (updated in place), reported as skipped rather than imported. The
        // SELECT+INSERT pair is not atomic, so these counts are approximate
        // under concurrent same-user imports; data integrity is unaffected
        // (the upsert itself is conflict-safe).
        const preExisting = await tx
          .select({ uuid: boardClimbs.uuid })
          .from(boardClimbs)
          .where(
            inArray(
              boardClimbs.uuid,
              batch.map((row) => row.uuid),
            ),
          );
        const written = await tx
          .insert(boardClimbs)
          .values(batch)
          .onConflictDoUpdate({ target: boardClimbs.uuid, ...importedPlaceholderConflictPolicy(userId) })
          .returning({ uuid: boardClimbs.uuid });
        writtenUuids.push(...written.map((row) => row.uuid));
        imported += batch.length - preExisting.length;
      }

      // Populate denormalized required_set_ids and compatible_size_ids
      await populateDenormalizedColumns(tx, boardType, writtenUuids);
    });
  }

  return { imported, skipped: rowsInFile.length - imported };
}
