import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ProfileSummary, ProfileSummaryInput } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { profileSummaryQueries } from '../../graphql/resolvers/ticks/profile-summary/queries';

// Rows and calls shared by the profileSummary resolver tests. Real rows in the
// worker database: the visibility rules are SQL, so a stub would only assert its
// own copy of them.

type TickRow = typeof dbSchema.boardseshTicks.$inferInsert;
type ClimbRow = typeof dbSchema.boardClimbs.$inferInsert;

/** A signed-in reader, or an anonymous one for null. */
export function viewerContext(viewerId: string | null): ConnectionContext | undefined {
  if (viewerId === null) {
    return undefined;
  }
  return { connectionId: `profile-summary-${viewerId}`, isAuthenticated: true, userId: viewerId } as ConnectionContext;
}

export function profileSummaryFor(
  userId: string,
  input: ProfileSummaryInput,
  viewerId: string | null,
): Promise<ProfileSummary> {
  return profileSummaryQueries.profileSummary(undefined, { userId, input }, viewerContext(viewerId));
}

export async function insertUsers(...userIds: string[]): Promise<void> {
  await db.insert(dbSchema.users).values(userIds.map((id) => ({ id, email: `${id}@test.com`, name: id })));
}

/** A published, listed Kilter climb on layout 1 unless overridden. */
export async function insertClimb(uuid: string, overrides: Partial<ClimbRow> = {}): Promise<void> {
  await db.insert(dbSchema.boardClimbs).values({
    uuid,
    boardType: 'kilter',
    layoutId: 1,
    name: `Climb ${uuid}`,
    isListed: true,
    isDraft: false,
    frames: `p1r12p2r13-${uuid}`,
    ...overrides,
  });
}

/** A graded Kilter send at 40 degrees unless overridden. */
export async function insertTick(uuid: string, userId: string, climbUuid: string, overrides: Partial<TickRow> = {}) {
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId,
    climbUuid,
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    difficulty: 20,
    climbedAt: '2026-03-10 18:00:00',
    ...overrides,
  });
}

export const ALL_TIME: ProfileSummaryInput = { period: 'allTime' };
