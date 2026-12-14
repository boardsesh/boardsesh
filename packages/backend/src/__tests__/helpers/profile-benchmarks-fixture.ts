import { sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ProfileBenchmarks, ProfileBenchmarksInput } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { resetBenchmarkListsForTests } from '../../graphql/resolvers/ticks/profile-benchmarks/catalogue';
import { profileBenchmarksQueries } from '../../graphql/resolvers/ticks/profile-benchmarks/queries';

// Rows and calls shared by the profileBenchmarks resolver tests. Real rows in
// the worker database: the benchmark, listing and privacy rules are SQL.

type TickRow = typeof dbSchema.boardseshTicks.$inferInsert;
type ClimbRow = typeof dbSchema.boardClimbs.$inferInsert;

/** A signed-in reader, or none (an anonymous reader) for null. */
export function benchmarkViewerContext(viewerId: string | null): ConnectionContext | undefined {
  if (viewerId === null) {
    return undefined;
  }
  return {
    connectionId: `profile-benchmarks-${viewerId}`,
    isAuthenticated: true,
    userId: viewerId,
  } as ConnectionContext;
}

/** One answer, read fresh: the lists are cached per process, so each call starts from the rows. */
export function profileBenchmarksFor(
  userId: string,
  input: ProfileBenchmarksInput,
  viewerId: string | null,
): Promise<ProfileBenchmarks> {
  resetBenchmarkListsForTests();
  return profileBenchmarksQueries.profileBenchmarks(undefined, { userId, input }, benchmarkViewerContext(viewerId));
}

export async function insertBenchmarkUsers(...userIds: string[]): Promise<void> {
  await db.insert(dbSchema.users).values(userIds.map((id) => ({ id, email: `${id}@test.com`, name: id })));
}

/**
 * A listed, published Kilter climb with a stats row at each angle given. A
 * number marks it a benchmark there; 'NaN', 0 or null leave it unmarked.
 */
export async function insertBenchmarkClimb(
  uuid: string,
  marks: Record<number, number | 'NaN' | null>,
  overrides: Partial<ClimbRow> = {},
): Promise<void> {
  await db.insert(dbSchema.boardClimbs).values({
    uuid,
    boardType: 'kilter',
    layoutId: 1,
    name: `Climb ${uuid}`,
    isListed: true,
    isDraft: false,
    frames: `p1r12p2r13-${uuid}`,
    compatibleSizeIds: [10, 14],
    requiredSetIds: [1, 2],
    ...overrides,
  });
  const boardType = overrides.boardType ?? 'kilter';
  await db.insert(dbSchema.boardClimbStats).values(
    Object.entries(marks).map(([angle, mark]) => ({
      boardType,
      climbUuid: uuid,
      angle: Number(angle),
      displayDifficulty: 18,
      benchmarkDifficulty: mark === 'NaN' ? sql`'NaN'::double precision` : mark,
    })),
  );
}

/** A Kilter send at 40 degrees unless overridden. */
export async function insertBenchmarkTick(
  uuid: string,
  userId: string,
  climbUuid: string,
  overrides: Partial<TickRow> = {},
) {
  await db.insert(dbSchema.boardseshTicks).values({
    uuid,
    userId,
    climbUuid,
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    difficulty: 18,
    climbedAt: '2026-03-10 18:00:00',
    ...overrides,
  });
}

/** A wall a climber logs on. Returns its id. */
export async function insertBenchmarkWall(
  ownerId: string,
  overrides: Partial<typeof dbSchema.userBoards.$inferInsert> = {},
): Promise<number> {
  const uuid = `wall-${ownerId}-${overrides.sizeId ?? 10}-${overrides.setIds ?? '1,2'}`;
  const [wall] = await db
    .insert(dbSchema.userBoards)
    .values({
      uuid,
      slug: uuid,
      ownerId,
      name: 'Home wall',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,2',
      angle: 40,
      ...overrides,
    })
    .returning({ id: dbSchema.userBoards.id });
  return wall.id;
}
