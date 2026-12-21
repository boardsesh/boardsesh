import { and, asc, eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { MyCompEntry } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { isGymCompsEnabled } from '../../../services/gym-comps-flag';
import { UUIDSchema } from '../../../validation/schemas';
import { applyRateLimit } from '../shared/helpers';

const RATE_LIMIT_MY_COMP_ENTRIES = 120;

/**
 * `myCompEntries` (docs/product/gym-comps.md, "Joining a comp"): the signed-in
 * caller's own entries in one comp, so the app can show "you are in". Empty for
 * a signed-out caller, an unknown comp, or while the `gym-comps` flag is off.
 *
 * No visibility check beyond the caller's own rows: an entry is linked to an
 * account only by joining a comp the climber could see or by scanning a code a
 * judge handed them, so the answer tells them nothing they did not know.
 */
async function myCompEntries(_: unknown, args: { compUuid: unknown }, ctx: ConnectionContext): Promise<MyCompEntry[]> {
  await applyRateLimit(ctx, RATE_LIMIT_MY_COMP_ENTRIES, 'myCompEntries');
  const parsed = UUIDSchema.safeParse(args.compUuid);
  const viewerId = ctx.isAuthenticated && ctx.userId ? ctx.userId : null;
  if (!parsed.success || !viewerId || !(await isGymCompsEnabled())) {
    return [];
  }
  const rows = await db
    .select({
      compUuid: dbSchema.comps.uuid,
      categoryUuid: dbSchema.compCategories.uuid,
      entrantUuid: dbSchema.compEntrants.uuid,
      divisionUuid: dbSchema.compDivisions.uuid,
      screenName: dbSchema.compEntrants.screenName,
      nameConsent: dbSchema.compEntrants.nameConsent,
      runningOrder: dbSchema.compEntrants.runningOrder,
      status: dbSchema.compEntrants.status,
    })
    .from(dbSchema.compEntrants)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compEntrants.categoryId))
    .innerJoin(dbSchema.comps, eq(dbSchema.comps.id, dbSchema.compCategories.compId))
    .innerJoin(dbSchema.compDivisions, eq(dbSchema.compDivisions.id, dbSchema.compEntrants.divisionId))
    .where(and(eq(dbSchema.comps.uuid, parsed.data), eq(dbSchema.compEntrants.userId, viewerId)))
    .orderBy(asc(dbSchema.compCategories.position), asc(dbSchema.compCategories.id));
  return rows;
}

export const compEntryQueries = { myCompEntries };
