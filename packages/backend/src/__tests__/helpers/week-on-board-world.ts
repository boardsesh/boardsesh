import { like, sql } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { QueryWeekOnBoardArgs, WeekOnBoardList } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { playlistQueries } from '../../graphql/resolvers/playlists/queries';

/** Boards, climbs and counts for the Trending and New lists. Every row starts with the prefix. */
export const PREFIX = 'week-on-board-';
export const VIEWER = `${PREFIX}viewer`;
export const FRIEND = `${PREFIX}friend`;
export const STRANGER = `${PREFIX}stranger`;
export const KILTER = { boardType: 'kilter', layoutId: 1 };

const DAY_MS = 24 * 60 * 60 * 1000;
export const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
export const uuidOf = (name: string) => `${PREFIX}${name}`;
export const namesOf = (list: Pick<WeekOnBoardList, 'climbs'>) =>
  list.climbs.map(({ climb }) => climb.uuid.slice(PREFIX.length));

export const signedIn = (userId: string) =>
  ({ connectionId: `conn-${userId}`, isAuthenticated: true, userId }) as unknown as ConnectionContext;
export const signedOut = { connectionId: 'conn-out', isAuthenticated: false } as unknown as ConnectionContext;

export async function clearWorld(): Promise<void> {
  await db.execute(sql`TRUNCATE board_climb_trending, board_climb_trending_runs, board_climb_ascent_days`);
  await db.delete(schema.contentPrivacy).where(like(schema.contentPrivacy.entityId, `${PREFIX}%`));
  await db.delete(schema.boardseshTicks).where(like(schema.boardseshTicks.uuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbGrades).where(like(schema.boardClimbGrades.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbStats).where(like(schema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(schema.boardClimbs).where(like(schema.boardClimbs.uuid, `${PREFIX}%`));
  await db.delete(schema.resourcePrivacy).where(like(schema.resourcePrivacy.resourceId, `${PREFIX}%`));
  await db.delete(schema.userBoards).where(like(schema.userBoards.uuid, `${PREFIX}%`));
  await db.delete(schema.users).where(like(schema.users.id, `${PREFIX}%`));
}

/** An empty world with three climbers, and the viewer's Kilter in it. */
export async function seedWorld(): Promise<string> {
  await clearWorld();
  await db
    .insert(schema.users)
    .values([VIEWER, FRIEND, STRANGER].map((id) => ({ id, email: `${id}@example.invalid`, name: id })));
  return addBoard('home', VIEWER, KILTER);
}

export async function addBoard(
  name: string,
  ownerId: string,
  board: { boardType: string; layoutId: number; sizeId?: number; setIds?: string },
): Promise<string> {
  const uuid = uuidOf(name);
  await db.insert(schema.userBoards).values({
    sizeId: 10,
    setIds: '1,20',
    ...board,
    uuid,
    slug: uuid,
    ownerId,
    name,
    angle: 40,
    isPublic: true,
  });
  return uuid;
}

type ClimbSeed = Partial<typeof schema.boardClimbs.$inferInsert> & {
  /** The grade it was set with. */
  grade?: number | null;
  /** A crowd grade to go by. */
  crowdGrade?: number;
  ascents?: number;
  statsAngle?: number;
};

export async function addClimb(name: string, seed: ClimbSeed = {}): Promise<string> {
  const { grade = 20, crowdGrade, ascents = 0, statsAngle = 40, ...climb } = seed;
  const uuid = uuidOf(name);
  const boardType = climb.boardType ?? 'kilter';
  await db.insert(schema.boardClimbs).values({
    uuid,
    boardType,
    layoutId: 1,
    name,
    frames: 'p1r1',
    isListed: true,
    isDraft: false,
    compatibleSizeIds: [7, 10],
    requiredSetIds: [1],
    publishedAt: daysAgo(400).toISOString(),
    ...climb,
  });
  await db.insert(schema.boardClimbStats).values({
    boardType,
    climbUuid: uuid,
    angle: statsAngle,
    displayDifficulty: grade,
    ascensionistCount: ascents,
    qualityAverage: 4,
  });
  if (crowdGrade !== undefined) {
    await db.insert(schema.boardClimbGrades).values({
      boardType,
      climbUuid: uuid,
      angle: statsAngle,
      localGrade: crowdGrade,
      confidence: 'confirmed',
      modelVersion: 'test',
      coeffVersion: 'test',
    });
  }
  return uuid;
}

/** The nightly job finished `hoursAgo`, with an unbroken record of `nights`. */
export async function finishTrendingRun({ boardType = 'kilter', hoursAgo = 1, nights = 30 } = {}): Promise<void> {
  const mark = {
    boardType,
    computedAt: new Date(Date.now() - hoursAgo * 3_600_000),
    dailySince: daysAgo(nights - 1)
      .toISOString()
      .slice(0, 10),
  };
  await db
    .insert(schema.boardClimbTrendingRuns)
    .values(mark)
    .onConflictDoUpdate({ target: schema.boardClimbTrendingRuns.boardType, set: mark });
}

/** A rising climb. `extra` climbers above the usual 2 decide its place. */
export async function addRising(
  name: string,
  extra: number,
  {
    windows = [7, 28],
    source = 'boardsesh' as 'app' | 'boardsesh',
    topAngle = 40,
    hoursAgo = 0,
    ...climb
  }: ClimbSeed & {
    windows?: number[];
    source?: 'app' | 'boardsesh';
    topAngle?: number;
    /** When the job stored it. */
    hoursAgo?: number;
  } = {},
): Promise<string> {
  const climbUuid = await addClimb(name, { statsAngle: topAngle, ...climb });
  await db.insert(schema.boardClimbTrending).values(
    windows.map((windowDays) => ({
      boardType: climb.boardType ?? 'kilter',
      layoutId: climb.layoutId ?? 1,
      windowDays,
      climbUuid,
      climbers: extra + 2,
      expected: 2,
      source,
      sends: extra,
      days: 3,
      topAngle,
      computedAt: new Date(Date.now() - hoursAgo * 3_600_000),
    })),
  );
  return climbUuid;
}

/** A climb set `days` ago with `ascents`. */
export const addNew = (name: string, ascents: number, { days = 5, ...climb }: ClimbSeed & { days?: number } = {}) =>
  addClimb(name, { ascents, publishedAt: daysAgo(days).toISOString(), ...climb });

/** Many climbs like `addNew` gives, in two statements. */
export async function addManyNew(names: string[], ascents: number): Promise<void> {
  const publishedAt = daysAgo(3).toISOString();
  const climb = { boardType: 'kilter', layoutId: 1, frames: 'p1r1', isListed: true, isDraft: false, publishedAt };
  await db
    .insert(schema.boardClimbs)
    .values(
      names.map((name) => ({ ...climb, uuid: uuidOf(name), name, compatibleSizeIds: [10], requiredSetIds: [1] })),
    );
  await db
    .insert(schema.boardClimbStats)
    .values(
      names.map((name) => ({ boardType: 'kilter', climbUuid: uuidOf(name), angle: 40, ascensionistCount: ascents })),
    );
}

let nextTick = 0;

export async function logClimb(
  climbUuid: string,
  userId: string,
  tick: Partial<typeof schema.boardseshTicks.$inferInsert> = {},
): Promise<string> {
  nextTick += 1;
  const uuid = uuidOf(`tick-${nextTick}`);
  await db.insert(schema.boardseshTicks).values({
    uuid,
    userId,
    boardType: 'kilter',
    climbUuid,
    angle: 40,
    status: 'send',
    climbedAt: daysAgo(1).toISOString(),
    ...tick,
  });
  return uuid;
}

/** A second uuid the climb had before two became one. */
export async function addAlias(name: string, canonicalUuid: string): Promise<string> {
  const aliasUuid = uuidOf(name);
  await db
    .insert(schema.boardClimbAliases)
    .values({ boardType: 'kilter', aliasUuid, canonicalUuid, source: 'week-on-board-test' });
  return aliasUuid;
}

/** Follows a board, as opposed to owning it. */
export const followBoard = (boardUuid: string) => db.insert(schema.boardFollows).values({ userId: VIEWER, boardUuid });

export const follow = (followingId: string) =>
  db.insert(schema.userFollows).values({ followerId: VIEWER, followingId });

export const weekOnBoard = (input: Partial<QueryWeekOnBoardArgs['input']> = {}, userId = VIEWER) =>
  playlistQueries.weekOnBoard(null, { input: { boardUuid: uuidOf('home'), limit: 20, ...input } }, signedIn(userId));

export const fullList = (
  type: 'RECOMMENDED_TRENDING' | 'RECOMMENDED_FRESH',
  input: { boardUuid?: string; page?: number; pageSize?: number } = {},
  ctx: ConnectionContext = signedIn(VIEWER),
) => playlistQueries.smartPlaylist(null, { input: { type, userId: VIEWER, boardUuid: uuidOf('home'), ...input } }, ctx);
