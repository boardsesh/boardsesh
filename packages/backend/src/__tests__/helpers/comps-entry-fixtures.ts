import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { MyCompEntry } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { compMutations } from '../../graphql/resolvers/comps';
import { authCtx } from './comps-fixtures';
import type { LiveWorld } from './comps-live-fixtures';

/**
 * Climbers with accounts for the comp entry and logbook writer tests
 * (comps-entries.test.ts, comps-logbook-*.test.ts). Each joins as themselves.
 */

export const COMP_CLIMBERS = {
  ana: 'comp-climber-ana',
  ben: 'comp-climber-ben',
  cal: 'comp-climber-cal',
  dee: 'comp-climber-dee',
  eve: 'comp-climber-eve',
} as const;

export async function insertCompClimbers(): Promise<void> {
  await db
    .insert(dbSchema.users)
    .values(Object.values(COMP_CLIMBERS).map((id) => ({ id, email: `${id}@test.com`, name: id })))
    .onConflictDoNothing();
}

export function joinAs(
  userId: string,
  world: Pick<LiveWorld, 'categoryUuid' | 'divisionUuid'>,
  screenName: string,
  nameConsent = true,
): Promise<MyCompEntry> {
  return compMutations.joinComp(
    null,
    { input: { categoryUuid: world.categoryUuid, divisionUuid: world.divisionUuid, screenName, nameConsent } },
    authCtx(userId),
  );
}

/** The comp ticks in a climber's logbook, by status and count, oldest climb first. */
export async function compTicksOf(userId: string) {
  return db
    .select({
      uuid: dbSchema.boardseshTicks.uuid,
      climbUuid: dbSchema.boardseshTicks.climbUuid,
      status: dbSchema.boardseshTicks.status,
      attemptCount: dbSchema.boardseshTicks.attemptCount,
      angle: dbSchema.boardseshTicks.angle,
      isMirror: dbSchema.boardseshTicks.isMirror,
      boardId: dbSchema.boardseshTicks.boardId,
      boardType: dbSchema.boardseshTicks.boardType,
      origin: dbSchema.boardseshTicks.origin,
      climbedAt: dbSchema.boardseshTicks.climbedAt,
      sessionId: dbSchema.boardseshTicks.sessionId,
      comment: dbSchema.boardseshTicks.comment,
    })
    .from(dbSchema.boardseshTicks)
    .where(eq(dbSchema.boardseshTicks.userId, userId))
    .orderBy(dbSchema.boardseshTicks.climbedAt);
}

/** The climb uuid each rung of the world shows, by rung uuid. */
export async function rungClimbs(categoryUuid: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ uuid: dbSchema.compRungs.uuid, climbUuid: dbSchema.compRungs.climbUuid })
    .from(dbSchema.compRungs)
    .innerJoin(dbSchema.compCategories, eq(dbSchema.compCategories.id, dbSchema.compRungs.categoryId))
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return new Map(rows.map((row) => [row.uuid, row.climbUuid]));
}

/** When the server recorded each score event, by its id. */
export async function eventTimes(): Promise<Map<string, Date>> {
  const rows = await db
    .select({ id: dbSchema.compScoreEvents.id, recordedAt: dbSchema.compScoreEvents.recordedAt })
    .from(dbSchema.compScoreEvents);
  return new Map(rows.map((row) => [row.id, row.recordedAt]));
}
