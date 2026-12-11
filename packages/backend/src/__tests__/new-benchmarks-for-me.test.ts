/**
 * `newBenchmarksForMe` on the test Postgres: which marks reach a climber's Home
 * shelf (size, sets, angle, sends, baseline, cleared, age), how they are
 * ordered, and how boards that fit the same way collapse into one shelf.
 *
 * The fixture keeps the ledger consistent with `board_climb_stats` (every
 * uncleared mark has a real benchmark row), so a nightly run from another test
 * file diffing every board in parallel plans nothing for these rows. It stays
 * off Tension, which `new-benchmark-playlists.test.ts` runs a first night on.
 */
import { randomUUID } from 'node:crypto';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import {
  newBenchmarkCandidatesCacheKey,
  newBenchmarksForMe,
  resetNewBenchmarkGenerationsForTests,
} from '../graphql/resolvers/playlists/queries/new-benchmarks';

// Redis stands in as a plain map, so a test can warm the candidate cache and
// then change a climb behind it. Cleared before every test, as are the
// memoised ledger generations, so each test reads the fixture as it stands.
const candidateCache = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: async ({ key, load }: { key: string; load: () => Promise<unknown> }) => {
    if (!candidateCache.has(key)) candidateCache.set(key, await load());
    return candidateCache.get(key);
  },
}));

beforeEach(() => {
  vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'board-level-recommendations=false');
  candidateCache.clear();
  resetNewBenchmarkGenerationsForTests();
});

afterEach(() => vi.unstubAllEnvs());

const PREFIX = 'nb-for-me-';
const CLIMBER = `${PREFIX}climber`;
const GYM_OWNER = `${PREFIX}gym-owner`;
const KILTER_LAYOUT = 1;
const SMALL_SIZE = 7;
const BIG_SIZE = 10;
const MOON_LAYOUT = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

const climbUuid = (name: string) => `${PREFIX}${name}`;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

const viewer = (userId: string | null): ConnectionContext =>
  ({
    connectionId: `${PREFIX}${userId ?? 'anon'}-${randomUUID()}`,
    isAuthenticated: !!userId,
    userId,
  }) as ConnectionContext;

type MarkFixture = {
  name: string;
  boardType?: string;
  layoutId?: number;
  angle?: number;
  sizes?: number[];
  requiredSets?: number[];
  difficulty?: number;
  markedDaysAgo?: number;
  baseline?: boolean;
  cleared?: boolean;
};

const MARKS: MarkFixture[] = [
  { name: 'at-level', difficulty: 20, markedDaysAgo: 3 },
  { name: 'easy-newest', difficulty: 10, markedDaysAgo: 1 },
  { name: 'steep-at-level', difficulty: 20, markedDaysAgo: 2, angle: 50 },
  { name: 'big-board-only', sizes: [BIG_SIZE], markedDaysAgo: 1 },
  { name: 'needs-bolt-ons', requiredSets: [2], markedDaysAgo: 1 },
  { name: 'already-sent', difficulty: 20, markedDaysAgo: 1 },
  { name: 'baseline', markedDaysAgo: 1, baseline: true },
  { name: 'cleared', markedDaysAgo: 1, cleared: true },
  { name: 'too-old', markedDaysAgo: 45 },
  { name: 'moon-40', boardType: 'moonboard', layoutId: MOON_LAYOUT, sizes: [], markedDaysAgo: 2 },
  { name: 'moon-25', boardType: 'moonboard', layoutId: MOON_LAYOUT, sizes: [], angle: 25, markedDaysAgo: 1 },
];

async function insertBoard(values: {
  ownerId: string;
  name: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle?: number;
  isAngleAdjustable?: boolean;
}): Promise<string> {
  const uuid = `${PREFIX}${randomUUID()}`;
  await db.insert(dbSchema.userBoards).values({
    uuid,
    slug: uuid,
    isPublic: true,
    angle: 40,
    ...values,
  });
  return uuid;
}

async function clearFixture(): Promise<void> {
  await db.delete(dbSchema.boardClimbGrades).where(like(dbSchema.boardClimbGrades.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardBenchmarkMarks).where(like(dbSchema.boardBenchmarkMarks.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbStats).where(like(dbSchema.boardClimbStats.climbUuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardseshTicks).where(like(dbSchema.boardseshTicks.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.boardClimbs).where(like(dbSchema.boardClimbs.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.userBoardActivity).where(like(dbSchema.userBoardActivity.boardUuid, `${PREFIX}%`));
  await db.delete(dbSchema.resourcePrivacy).where(like(dbSchema.resourcePrivacy.resourceId, `${PREFIX}%`));
  await db.delete(dbSchema.boardFollows).where(like(dbSchema.boardFollows.boardUuid, `${PREFIX}%`));
  await db.delete(dbSchema.userBoards).where(like(dbSchema.userBoards.uuid, `${PREFIX}%`));
  await db.delete(dbSchema.users).where(like(dbSchema.users.id, `${PREFIX}%`));
}

let homeBoardUuid: string;
let twinBoardUuid: string;
let moonBoardUuid: string;

beforeAll(async () => {
  await clearFixture();
  await db.insert(dbSchema.users).values([CLIMBER, GYM_OWNER].map((id) => ({ id, email: `${id}@test.com`, name: id })));

  // Two Kilter boards that fit the same way (sets in another order, another
  // angle): one shelf. A MoonBoard at a gym the climber follows, fixed at 40°.
  homeBoardUuid = await insertBoard({
    ownerId: CLIMBER,
    name: 'Garage',
    boardType: 'kilter',
    layoutId: KILTER_LAYOUT,
    sizeId: SMALL_SIZE,
    setIds: '1,20',
  });
  twinBoardUuid = await insertBoard({
    ownerId: CLIMBER,
    name: 'Garage twin',
    boardType: 'kilter',
    layoutId: KILTER_LAYOUT,
    sizeId: SMALL_SIZE,
    setIds: '20,1',
    angle: 45,
  });
  moonBoardUuid = await insertBoard({
    ownerId: GYM_OWNER,
    name: 'Gym MoonBoard',
    boardType: 'moonboard',
    layoutId: MOON_LAYOUT,
    sizeId: 1,
    setIds: '',
    isAngleAdjustable: false,
  });
  await db.insert(dbSchema.boardFollows).values({ userId: CLIMBER, boardUuid: moonBoardUuid });
  // The garage was used last, so it leads the shelf and its 40° ranks first.
  await db
    .insert(dbSchema.userBoardActivity)
    .values({ userId: CLIMBER, boardUuid: homeBoardUuid, lastUsedAt: daysAgo(0.1) });

  // One transaction, so a parallel nightly diff sees the ledger and the stats
  // rows together or not at all.
  await db.transaction(async (transaction) => {
    for (const mark of MARKS) {
      const boardType = mark.boardType ?? 'kilter';
      const angle = mark.angle ?? 40;
      await transaction
        .insert(dbSchema.boardClimbs)
        .values({
          uuid: climbUuid(mark.name),
          boardType,
          layoutId: mark.layoutId ?? KILTER_LAYOUT,
          setterUsername: 'benchmark-setter',
          name: mark.name,
          frames: 'p1r1',
          framesCount: 1,
          isDraft: false,
          isListed: true,
          compatibleSizeIds: mark.sizes ?? [SMALL_SIZE, BIG_SIZE],
          requiredSetIds: mark.requiredSets ?? [1],
        })
        .onConflictDoNothing();
      // A real benchmark row for every mark still on the list, none for the cleared one.
      const benchmark = mark.cleared ? sql`NULL::double precision` : sql`20::double precision`;
      await transaction.execute(sql`
      INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, benchmark_difficulty, ascensionist_count)
      VALUES (${boardType}, ${climbUuid(mark.name)}, ${angle}, ${mark.difficulty ?? 15}, ${benchmark}, 10)
    `);
      await transaction.insert(dbSchema.boardBenchmarkMarks).values({
        boardType,
        climbUuid: climbUuid(mark.name),
        angle,
        kind: 'official',
        firstMarkedAt: daysAgo(mark.markedDaysAgo ?? 1),
        clearedAt: mark.cleared ? daysAgo(0.5) : null,
        isBaseline: mark.baseline ?? false,
      });
    }
  });

  // The climber's top send sets their grade band, and takes that climb off.
  await db.insert(dbSchema.boardseshTicks).values({
    uuid: `${PREFIX}tick-sent`,
    userId: CLIMBER,
    climbUuid: climbUuid('already-sent'),
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    difficulty: 20,
    climbedAt: daysAgo(1).toISOString(),
  });
});

afterAll(clearFixture);

const climbNames = (shelf: { climbs: Array<{ climb: { uuid: string } }> }) =>
  shelf.climbs.map((row) => row.climb.uuid.slice(PREFIX.length));

describe('newBenchmarksForMe', () => {
  it('keeps Kilter evidence out of MoonBoard ranking when board levels are enabled', async () => {
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'board-level-recommendations');
    await db.insert(dbSchema.boardClimbGrades).values({
      boardType: 'kilter',
      climbUuid: climbUuid('already-sent'),
      angle: 40,
      localGrade: 20,
      confidence: 'confirmed',
      modelVersion: 'board-level-test',
      coeffVersion: 'board-level-test',
    });
    try {
      const shelves = await newBenchmarksForMe(undefined, {}, viewer(CLIMBER));
      const kilter = shelves.find((shelf) => shelf.boards[0].boardType === 'kilter');
      const moon = shelves.find((shelf) => shelf.boards[0].boardType === 'moonboard');
      expect(kilter?.inGradeCount).toBe(2);
      expect(moon?.inGradeCount).toBe(0);
      expect(moon?.climbs.length).toBeGreaterThan(0);
    } finally {
      await db
        .delete(dbSchema.boardClimbGrades)
        .where(eq(dbSchema.boardClimbGrades.climbUuid, climbUuid('already-sent')));
    }
  });

  it('returns nothing to an anonymous caller', async () => {
    expect(await newBenchmarksForMe(undefined, {}, viewer(null))).toEqual([]);
  });

  it('collapses the two Kilter boards into one shelf of climbs that fit them, at-level first', async () => {
    const shelves = await newBenchmarksForMe(undefined, {}, viewer(CLIMBER));
    const kilter = shelves.find((shelf) => shelf.boards[0].boardType === 'kilter');
    expect(kilter).toBeDefined();
    expect(shelves.filter((shelf) => shelf.boards[0].boardType === 'kilter')).toHaveLength(1);
    expect(kilter!.boards.map((board) => board.uuid)).toEqual([homeBoardUuid, twinBoardUuid]);
    expect(kilter!.benchmarkTerm).toBe('verified');

    // At-level climbs lead (the board's own angle before 50°), then the newest
    // easy climb. A 12x12-only climb, a bolt-on climb, a sent climb, a
    // baseline mark, a cleared mark and a 45-day-old mark never show.
    expect(climbNames(kilter!)).toEqual(['at-level', 'steep-at-level', 'easy-newest']);
    expect(kilter!.climbs.map((row) => row.inGradeRange)).toEqual([true, true, false]);
    expect(kilter!.climbs.map((row) => row.angle)).toEqual([40, 50, 40]);
    expect(kilter!.climbs[1].climb.angle).toBe(50);
    expect(kilter!).toMatchObject({ totalNew: 3, inGradeCount: 2 });
    expect(Date.parse(kilter!.newestMarkedAt)).toBeGreaterThan(daysAgo(1.5).getTime());
  });

  it('gives a fixed-angle board only its own angle', async () => {
    const shelves = await newBenchmarksForMe(undefined, { boardUuid: moonBoardUuid }, viewer(CLIMBER));
    expect(shelves).toHaveLength(1);
    expect(shelves[0].boards.map((board) => board.uuid)).toEqual([moonBoardUuid]);
    expect(shelves[0].benchmarkTerm).toBe('benchmark');
    expect(climbNames(shelves[0])).toEqual(['moon-40']);
  });

  it('caps each shelf at perBoard and keeps the total', async () => {
    const [shelf] = await newBenchmarksForMe(undefined, { boardUuid: homeBoardUuid, perBoard: 1 }, viewer(CLIMBER));
    expect(climbNames(shelf)).toEqual(['at-level']);
    expect(shelf.totalNew).toBe(3);
  });

  it("ignores a board that is not the caller's", async () => {
    const stranger = `${PREFIX}stranger`;
    expect(await newBenchmarksForMe(undefined, { boardUuid: homeBoardUuid }, viewer(stranger))).toEqual([]);
  });
});

/** Flip one fixture climb's listing columns for the length of `run`. */
async function withClimb(
  name: string,
  values: Partial<{ isListed: boolean; isHidden: boolean; isDraft: boolean }>,
  run: () => Promise<void>,
): Promise<void> {
  await db
    .update(dbSchema.boardClimbs)
    .set(values)
    .where(eq(dbSchema.boardClimbs.uuid, climbUuid(name)));
  try {
    await run();
  } finally {
    await db
      .update(dbSchema.boardClimbs)
      .set({ isListed: true, isHidden: false, isDraft: false })
      .where(eq(dbSchema.boardClimbs.uuid, climbUuid(name)));
  }
}

const homeShelf = async () => {
  const [shelf] = await newBenchmarksForMe(undefined, { boardUuid: homeBoardUuid }, viewer(CLIMBER));
  return shelf;
};

describe('visibility is read on every request, past the cache', () => {
  it.each([
    ['hidden', { isHidden: true }],
    ['unlisted', { isListed: false }],
    ['a draft', { isDraft: true }],
  ] as const)('drops a climb that became %s while its fit is cached', async (_label, values) => {
    // Warm the cache with the climb on the shelf.
    expect(climbNames(await homeShelf())).toContain('at-level');
    expect(candidateCache.size).toBeGreaterThan(0);

    await withClimb('at-level', values, async () => {
      const shelf = await homeShelf();
      expect(climbNames(shelf)).toEqual(['steep-at-level', 'easy-newest']);
      // Counted the same way, so See all never promises a climb it cannot show.
      expect(shelf).toMatchObject({ totalNew: 2, inGradeCount: 1 });
    });
  });
});

describe('boards the climber cannot open', () => {
  it('returns nothing for a followed board whose owner made it Only me', async () => {
    const privateBoard = await insertBoard({
      ownerId: GYM_OWNER,
      name: 'Private garage',
      boardType: 'kilter',
      layoutId: KILTER_LAYOUT,
      sizeId: SMALL_SIZE,
      setIds: '1,20',
    });
    await db.insert(dbSchema.boardFollows).values({ userId: CLIMBER, boardUuid: privateBoard });
    // Readable while public: the follow gives it a shelf.
    expect(await newBenchmarksForMe(undefined, { boardUuid: privateBoard }, viewer(CLIMBER))).toHaveLength(1);

    // The owner takes it to Only me. The follow row stays; the access goes.
    await db.update(dbSchema.userBoards).set({ isPublic: false }).where(eq(dbSchema.userBoards.uuid, privateBoard));
    await db
      .insert(dbSchema.resourcePrivacy)
      .values({ kind: 'board', resourceId: privateBoard, audience: 'only_me', locationAudience: 'only_me' });
    expect(await newBenchmarksForMe(undefined, { boardUuid: privateBoard }, viewer(CLIMBER))).toEqual([]);
  });

  it('returns nothing for a spray wall, even one the climber owns', async () => {
    const sprayWall = await insertBoard({
      ownerId: CLIMBER,
      name: 'Spray wall',
      boardType: 'spray',
      layoutId: 9_000_001,
      sizeId: 1,
      setIds: '',
    });
    expect(await newBenchmarksForMe(undefined, { boardUuid: sprayWall }, viewer(CLIMBER))).toEqual([]);
    const crew = await newBenchmarksForMe(undefined, {}, viewer(CLIMBER));
    expect(crew.flatMap((shelf) => shelf.boards.map((board) => board.boardType))).not.toContain('spray');
  });
});

describe('the candidate cache key', () => {
  it('moves to a new generation when the ledger is written', async () => {
    const cachedKeys = async () => {
      candidateCache.clear();
      resetNewBenchmarkGenerationsForTests();
      await homeShelf();
      return [...candidateCache.keys()];
    };
    const before = await cachedKeys();
    expect(before).toHaveLength(1);
    expect(before[0]).toMatch(/^new-benchmarks:v2:\d+:kilter:/);

    // A clear, as the nightly diff writes it: cleared_at and updated_at.
    const later = new Date(Date.now() + 60_000);
    await db
      .update(dbSchema.boardBenchmarkMarks)
      .set({ updatedAt: later })
      .where(eq(dbSchema.boardBenchmarkMarks.climbUuid, climbUuid('cleared')));
    const after = await cachedKeys();
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(before[0]);
    expect(after[0]).toBe(
      newBenchmarkCandidatesCacheKey(before[0].split(':').slice(3).join(':'), String(later.getTime())),
    );
  });
});
