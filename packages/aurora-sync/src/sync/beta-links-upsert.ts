import { sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  conflictSetChangesRowSql,
  conflictSetEntries,
  contributionBetaKey,
  enqueueContributionDirty,
} from '@boardsesh/db/queries';
import type { AuroraBoardName } from '../api/types';
import type { BetaLink } from '../api/sync-api-types';
import { UNIFIED_TABLES } from '../db/table-select';
import { processBatches } from './batches';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Upsert Aurora's shared `beta_links` rows.
 *
 * Every listed Aurora video competes for a climb's first beta, ahead of a
 * Boardsesh climber's (#8409, `science-alignment.md` 2.2.3), on every member
 * of the canonical climb. So every climb whose rows this batch inserted or
 * changed (a listing toggle included) gets a `beta:` key in the contribution
 * points outbox, on the same transaction. A climber's video may sit on another
 * alias of the climb, which this role cannot see, so the key is written even
 * when the batch's climb holds Aurora rows only; the worker resolves the
 * canonical climb and finds nothing to move there. An identical re-send
 * changes no row and writes no key.
 */
export async function upsertBetaLinks(db: DrizzleDb, board: AuroraBoardName, data: BetaLink[]): Promise<void> {
  const betaLinksSchema = UNIFIED_TABLES.betaLinks;
  const betaLinkSet = {
    foreignUsername: sql`excluded.foreign_username`,
    angle: sql`excluded.angle`,
    thumbnail: sql`excluded.thumbnail`,
    isListed: sql`excluded.is_listed`,
    createdAt: sql`excluded.created_at`,
  } satisfies Partial<Record<keyof typeof betaLinksSchema.$inferInsert, SQL>>;
  const betaLinkGuardEntries = conflictSetEntries(betaLinksSchema, betaLinkSet);
  await processBatches(data, async (batch) => {
    const changed = await db
      .insert(betaLinksSchema)
      .values(
        batch.map((item) => ({
          boardType: board,
          climbUuid: item.climb_uuid,
          link: item.link,
          foreignUsername: item.foreign_username,
          angle: item.angle,
          thumbnail: item.thumbnail,
          isListed: item.is_listed,
          createdAt: item.created_at,
        })),
      )
      .onConflictDoUpdate({
        target: [betaLinksSchema.boardType, betaLinksSchema.climbUuid, betaLinksSchema.link],
        set: betaLinkSet,
        // Every SET value is excluded.*, so an identical re-send is skipped.
        setWhere: conflictSetChangesRowSql(betaLinkGuardEntries),
      })
      .returning({ climbUuid: betaLinksSchema.climbUuid });
    await enqueueChangedBetaClimbs(db, board, [...new Set(changed.map((row) => row.climbUuid))]);
  });
}

async function enqueueChangedBetaClimbs(db: DrizzleDb, board: AuroraBoardName, climbUuids: readonly string[]) {
  const keys = climbUuids.map((climbUuid) => contributionBetaKey(board, climbUuid));
  await enqueueContributionDirty(db, keys, 'aurora_beta');
}
