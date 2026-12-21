import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { Comp, CompSetup, CompSummary } from '@boardsesh/shared-schema/generated';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { isGymCompsEnabled } from '../../../services/gym-comps-flag';
import { canAccessResourceWithoutLink, resourceAccessCondition } from '../../../services/privacy';
import { UUIDSchema } from '../../../validation/schemas';
import { applyRateLimit } from '../shared/helpers';
import { resolveCanonicalGymByUuid, userCanEditGym, viewerCanSeeGym } from '../social/gyms';
import { resolveCompRole } from './access';
import { resolveCompGym } from './comp-gym';
import { isPubliclyVisibleComp, loadPublicComp } from './public-view';
import { loadCompSetup } from './staff-view';

/**
 * Comp reads (docs/product/gym-comps.md). Each answers null or an empty list
 * while the `gym-comps` flag is off, and for anything the caller may not see,
 * so a comp's existence never leaks.
 */

const RATE_LIMIT_GYM_COMPS = 60;
const RATE_LIMIT_COMP_READ = 120;

/** Comps a gym's non-staff visitors may list. */
const LISTED_COMP_STATUSES = ['scheduled', 'live', 'finished'] as const;

function viewerIdOf(ctx: ConnectionContext): string | null {
  return ctx.isAuthenticated && ctx.userId ? ctx.userId : null;
}

/** A uuid argument, or null when it is not one (the read then answers "not found"). */
function parseUuid(value: unknown): string | null {
  const parsed = UUIDSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Whether a comp belongs to `gym` by `resolveCompGym`, the rule roles use too.
 * `gym` is a live canonical row, so a comp whose own gym it is needs no lookup.
 */
async function compBelongsToGym(comp: { gymId: number; boardId: number }, gym: { id: number }): Promise<boolean> {
  if (comp.gymId === gym.id) {
    return true;
  }
  return (await resolveCompGym(comp))?.id === gym.id;
}

async function keepCompsOfGym<Row extends { gymId: number; boardId: number }>(
  rows: Row[],
  gym: { id: number },
): Promise<Row[]> {
  const belongs = await Promise.all(rows.map((row) => compBelongsToGym(row, gym)));
  return rows.filter((_, index) => belongs[index]);
}

async function gymComps(_: unknown, args: { gymUuid: string }, ctx: ConnectionContext): Promise<CompSummary[]> {
  await applyRateLimit(ctx, RATE_LIMIT_GYM_COMPS, 'gymComps');
  const gymUuid = parseUuid(args.gymUuid);
  if (!gymUuid || !(await isGymCompsEnabled())) {
    return [];
  }
  const gym = await resolveCanonicalGymByUuid(gymUuid);
  const viewerId = viewerIdOf(ctx);
  if (!gym || !(await viewerCanSeeGym(gym, viewerId))) {
    return [];
  }
  const viewerIsHost = viewerId ? await userCanEditGym(gym, viewerId) : false;
  // Candidates, narrowed below to the comps that belong here (keepCompsOfGym):
  // the gym's own, those of gyms merged into it, and those on its boards, which
  // after a merge are the merged gym's (a merge moves boards, not comps).
  const mergedGyms = await db
    .select({ id: dbSchema.gyms.id })
    .from(dbSchema.gyms)
    .where(eq(dbSchema.gyms.mergedIntoGymId, gym.id));
  const compMayBeAtGym = or(
    eq(dbSchema.comps.gymId, gym.id),
    eq(dbSchema.userBoards.gymId, gym.id),
    mergedGyms.length > 0
      ? inArray(
          dbSchema.comps.gymId,
          mergedGyms.map((mergedGym) => mergedGym.id),
        )
      : undefined,
  );
  const staffRoles = new Map<number, dbSchema.CompStaffRow['role']>();
  if (viewerId && !viewerIsHost) {
    const staffRows = await db
      .select({
        compId: dbSchema.compStaff.compId,
        role: dbSchema.compStaff.role,
        gymId: dbSchema.comps.gymId,
        boardId: dbSchema.comps.boardId,
      })
      .from(dbSchema.compStaff)
      .innerJoin(dbSchema.comps, eq(dbSchema.comps.id, dbSchema.compStaff.compId))
      .innerJoin(dbSchema.userBoards, eq(dbSchema.userBoards.id, dbSchema.comps.boardId))
      .where(and(eq(dbSchema.compStaff.userId, viewerId), compMayBeAtGym));
    for (const row of await keepCompsOfGym(staffRows, gym)) {
      staffRoles.set(row.compId, row.role);
    }
  }

  const categoryCount = sql<number>`(
    SELECT count(*)::int FROM ${dbSchema.compCategories}
    WHERE ${dbSchema.compCategories.compId} = ${dbSchema.comps.id}
  )`;
  const rows = await db
    .select({
      id: dbSchema.comps.id,
      gymId: dbSchema.comps.gymId,
      boardId: dbSchema.comps.boardId,
      uuid: dbSchema.comps.uuid,
      name: dbSchema.comps.name,
      startsAt: dbSchema.comps.startsAt,
      status: dbSchema.comps.status,
      boardUuid: dbSchema.userBoards.uuid,
      boardName: dbSchema.userBoards.name,
      categoryCount,
    })
    .from(dbSchema.comps)
    .innerJoin(dbSchema.userBoards, eq(dbSchema.userBoards.id, dbSchema.comps.boardId))
    .where(
      and(
        compMayBeAtGym,
        viewerIsHost
          ? undefined
          : or(
              and(
                inArray(dbSchema.comps.status, [...LISTED_COMP_STATUSES]),
                resourceAccessCondition('board', dbSchema.userBoards.uuid, viewerId, { allowUnlistedLink: false }),
              ),
              // A judge also sees the comps they judge that visitors don't (a draft).
              staffRoles.size > 0 ? inArray(dbSchema.comps.id, [...staffRoles.keys()]) : undefined,
            ),
      ),
    )
    .orderBy(sql`${dbSchema.comps.startsAt} ASC NULLS LAST`, asc(dbSchema.comps.id));

  return (await keepCompsOfGym(rows, gym)).map((row) => ({
    uuid: row.uuid,
    boardUuid: row.boardUuid,
    boardName: row.boardName,
    name: row.name,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    status: row.status,
    categoryCount: row.categoryCount,
    viewerRole: viewerIsHost ? 'host' : (staffRoles.get(row.id) ?? null),
  }));
}

async function compSetup(_: unknown, args: { compUuid: string }, ctx: ConnectionContext): Promise<CompSetup | null> {
  await applyRateLimit(ctx, RATE_LIMIT_COMP_READ, 'compSetup:read');
  const compUuid = parseUuid(args.compUuid);
  const viewerId = viewerIdOf(ctx);
  if (!compUuid || !viewerId || !(await isGymCompsEnabled())) {
    return null;
  }
  const [comp] = await db.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1);
  if (!comp) {
    return null;
  }
  const role = await resolveCompRole(comp, viewerId);
  return role ? loadCompSetup(comp, role) : null;
}

async function comp(_: unknown, args: { compUuid: string }, ctx: ConnectionContext): Promise<Comp | null> {
  await applyRateLimit(ctx, RATE_LIMIT_COMP_READ, 'comp:read');
  const compUuid = parseUuid(args.compUuid);
  if (!compUuid || !(await isGymCompsEnabled())) {
    return null;
  }
  const [compRow] = await db.select().from(dbSchema.comps).where(eq(dbSchema.comps.uuid, compUuid)).limit(1);
  if (!compRow || !isPubliclyVisibleComp(compRow)) {
    return null;
  }
  const viewerId = viewerIdOf(ctx);
  const compGym = await resolveCompGym(compRow);
  if (!compGym || !(await viewerCanSeeGym(compGym, viewerId))) {
    return null;
  }
  const [board] = await db
    .select({ uuid: dbSchema.userBoards.uuid })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, compRow.boardId))
    .limit(1);
  if (!board || !(await canAccessResourceWithoutLink('board', board.uuid, viewerId))) {
    return null;
  }
  return loadPublicComp(compRow);
}

export const compQueries = { gymComps, compSetup, comp };
