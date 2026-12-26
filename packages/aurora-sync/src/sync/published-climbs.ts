import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbs } from '@boardsesh/db/schema';
import type { AuroraBoardName } from '@boardsesh/shared-schema';
import { generateClimbImportUuid, isImportedClimbId } from './imported-climb-rows';

/**
 * True for a climb an import saved and the climber then published in Boardsesh, also
 * when it is hidden or unlisted by now. Other climbers may have logged it, so an
 * import leaves the whole row alone (#9236).
 *
 * `updateClimb` is the only thing that publishes such a climb, and it writes the time of
 * that moment. A `published_at` equal to `created_at` comes from migration 0074, which
 * filled it in for every climb an import had saved as published. Nobody published those
 * in Boardsesh.
 */
export function publishedInBoardsesh(): SQL<boolean> {
  return sql<boolean>`(${boardClimbs.publishedAt} IS NOT NULL AND ${boardClimbs.publishedAt} IS DISTINCT FROM ${boardClimbs.createdAt})`;
}

/**
 * The climber's imported climbs that have another name in Boardsesh than in the file: those
 * published in Boardsesh, and drafts in `climbsInUse`. Logs and circuits find a climb by its
 * name in the file, and usually arrive in a later request than the climbs. The climb's id was
 * made from that name, so it shows which of `namesInFile` is this climb. `nameInFile` is
 * undefined when none of them is.
 */
export async function findRenamedClimbs(
  db: PgDatabase<PgQueryResultHKT, Record<string, unknown>>,
  userId: string,
  boardType: AuroraBoardName,
  namesInFile: readonly string[],
  climbsInUse: ReadonlySet<string>,
) {
  const importedClimbs = await db
    .select({
      uuid: boardClimbs.uuid,
      name: boardClimbs.name,
      layoutId: boardClimbs.layoutId,
      createdAt: boardClimbs.createdAt,
      isListed: boardClimbs.isListed,
      isDraft: boardClimbs.isDraft,
      userId: boardClimbs.userId,
      publishedInBoardsesh: publishedInBoardsesh(),
    })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.userId, userId),
        eq(boardClimbs.boardType, boardType),
        sql`${boardClimbs.uuid} LIKE 'json-import-climb-%'`,
        or(publishedInBoardsesh(), inArray(boardClimbs.uuid, [...climbsInUse].filter(isImportedClimbId))),
      ),
    );

  return importedClimbs.flatMap((climb) => {
    const idWasMadeFrom = (name: string) =>
      generateClimbImportUuid(userId, boardType, climb.layoutId, name, climb.createdAt ?? '') === climb.uuid;
    if (climb.name && idWasMadeFrom(climb.name)) {
      return [];
    }
    return [{ nameInFile: namesInFile.find(idWasMadeFrom), climb }];
  });
}
