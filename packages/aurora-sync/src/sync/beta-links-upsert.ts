import { and, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  conflictSetChangesRowSql,
  conflictSetEntries,
  contributionBetaKeySql,
  enqueueContributionDirtyKeys,
} from '@boardsesh/db/queries';
import type { AuroraBoardName } from '../api/types';
import type { BetaLink } from '../api/sync-api-types';
import { UNIFIED_TABLES } from '../db/table-select';
import { processBatches } from './batches';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/**
 * Upsert Aurora's shared `beta_links` rows.
 *
 * An Aurora video can be a climb's first beta, ahead of a Boardsesh climber's
 * (#8409, plan 5.3). So every climb whose rows this batch inserted or changed,
 * and that also holds a row a climber posted, gets a `beta:` key in the
 * contribution points outbox, in one `INSERT … SELECT` on the same
 * transaction. A climb with Aurora rows only has no first-beta points to move,
 * and an identical re-send changes no row, so neither writes a key.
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
    await enqueueUserBetaClimbs(db, board, [...new Set(changed.map((row) => row.climbUuid))]);
  });
}

async function enqueueUserBetaClimbs(db: DrizzleDb, board: AuroraBoardName, climbUuids: readonly string[]) {
  if (climbUuids.length === 0) {
    return;
  }
  const betaLinksSchema = UNIFIED_TABLES.betaLinks;
  const climbsWithUserBeta = db
    .selectDistinct({
      groupKey: contributionBetaKeySql(betaLinksSchema.boardType, betaLinksSchema.climbUuid).as('group_key'),
    })
    .from(betaLinksSchema)
    .where(
      and(
        eq(betaLinksSchema.boardType, board),
        inArray(betaLinksSchema.climbUuid, [...climbUuids]),
        isNotNull(betaLinksSchema.createdByUserId),
      ),
    )
    .as('contribution_aurora_beta');
  await enqueueContributionDirtyKeys(db, climbsWithUserBeta, 'aurora_beta');
}
