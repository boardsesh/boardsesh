import { createHash } from 'crypto';
import type { boardClimbs } from '@boardsesh/db/schema';

export type ImportedClimbRow = typeof boardClimbs.$inferInsert;

const IMPORTED_CLIMB_ID_PREFIX = 'json-import-climb-';

export const isImportedClimbId = (uuid: string) => uuid.startsWith(IMPORTED_CLIMB_ID_PREFIX);

/** Generate a deterministic UUID for an imported draft climb. */
export function generateClimbImportUuid(
  userId: string,
  boardType: string,
  layoutId: number,
  name: string,
  createdAt: string,
): string {
  const hash = createHash('sha256')
    .update(`${userId}:${boardType}:${layoutId}:${name}:${createdAt}`)
    .digest('hex')
    .slice(0, 32);
  return `${IMPORTED_CLIMB_ID_PREFIX}${hash}`;
}

/**
 * True for a climb from this climber's own import that ranks as a draft when a new log or
 * circuit in the file looks for its name, whoever has sent it. It still does once they publish
 * it in Boardsesh, so publishing doesn't change where new logs go. A copy that an old import
 * listed by mistake ranks as a listed climb until an import unlists it.
 */
export function ranksAsOwnDraft(
  climb: {
    uuid: string;
    userId: string | null;
    isDraft: boolean | null;
    isListed: boolean | null;
    publishedInBoardsesh?: boolean;
  },
  userId?: string,
): boolean {
  const isListedCopy = climb.isDraft !== true && climb.isListed === true && climb.publishedInBoardsesh !== true;
  return userId != null && climb.userId === userId && isImportedClimbId(climb.uuid) && !isListedCopy;
}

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
