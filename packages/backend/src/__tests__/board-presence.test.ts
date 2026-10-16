import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vite-plus/test';
import Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { and, asc, count, countDistinct, desc, eq, inArray, isNull, like, min, or, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { getGradeColor } from '@boardsesh/board-constants';
import { MOONBOARD_LAYOUTS, MOONBOARD_SETS, MOONBOARD_SIZE } from '@boardsesh/board-config';
import type {
  ConnectionContext,
  BoardPresenceEvent,
  BoardClimbSet,
  BoardClimbCleared,
  BoardConnectionChanged,
  BoardStatsUpdated,
  BoardPresenceClimb,
  BoardPresenceStats,
  ClimbQueueItemInput,
} from '@boardsesh/shared-schema';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { pubsub } from '../pubsub';
import { BoardPresenceStore } from '../pubsub/board-presence-store';
import { redisClientManager } from '../redis/client';
import { roomManager } from '../services/room-manager';
import {
  boardPresenceMutations,
  reserveAndPersistBoardClimbEvent,
} from '../graphql/resolvers/board-presence/mutations';
import { boardPresenceQueries } from '../graphql/resolvers/board-presence/queries';
import { boardPresenceSubscriptions } from '../graphql/resolvers/board-presence/subscription';
import { socialBoardMutations, socialBoardQueries } from '../graphql/resolvers/social/boards';
import {
  allocateBoardPresenceSeq,
  claimSerialForBoard,
  findSelectedBoardForConnect,
  getBoardSeqFloor,
  type SelectedConnectBoard,
} from '../graphql/resolvers/board-presence/shared';
import { setCachedBoardPresenceStats } from '../graphql/resolvers/board-presence/stats';
import { buildTickBoardLockQuery, tickMutations } from '../graphql/resolvers/ticks/mutations';
import { seedAuroraCatalogFixtures } from './helpers/board-catalog-fixture';
import { logger } from '../utils/logger';
import { createBarrier, createValueBarrier, handleLater } from './helpers/concurrency';
import { lockBoardSerialWrite } from '../graphql/resolvers/board-serial-write-lock';

// Board presence is always-on (the BOARD_PRESENCE_ENABLED env gate and the
// PostHog flag were removed when the feature went GA), so the suite needs no
// flag setup.

const TEST_USER_ID = 'board-presence-test-user';
const SECOND_USER_ID = 'board-presence-second-user';
const SENDER_DISPLAY_NAME = 'Crusher Carla';
const SENDER_AVATAR_URL = 'https://example.com/carla.jpg';
const TEST_CLIMB_UUID = 'board-presence-test-climb-uuid';
const OTHER_TEST_CLIMB_UUID = 'board-presence-other-climb-uuid';
const BOARD_MEMBERSHIP_TTL_MS = 43_200_000;
const ALIAS_TEST_CLIMB_UUID = 'board-presence-alias-climb-uuid';
const MOONBOARD_2010_LAYOUT = MOONBOARD_LAYOUTS['moonboard-2010'];
const MOONBOARD_2016_LAYOUT = MOONBOARD_LAYOUTS['moonboard-2016'];

let cleanupBoardPresenceCatalogFixtures: () => Promise<void> = async () => {};

beforeAll(async () => {
  cleanupBoardPresenceCatalogFixtures = await seedAuroraCatalogFixtures([
    {
      boardType: 'kilter',
      productId: 2_100_412_900,
      layoutId: 1,
      sizeId: 10,
      setIds: [1, 2, 7, 8],
      associationIdBase: 2_100_413_000,
    },
    {
      boardType: 'kilter',
      productId: 2_100_412_900,
      layoutId: 2,
      sizeId: 20,
      setIds: [5, 6],
      associationIdBase: 2_100_413_010,
    },
    {
      boardType: 'kilter',
      productId: 2_100_412_900,
      layoutId: 3,
      sizeId: 30,
      setIds: [7, 8],
      associationIdBase: 2_100_413_020,
    },
    {
      boardType: 'tension',
      productId: 2_100_412_900,
      layoutId: 1,
      sizeId: 10,
      setIds: [1, 2],
      associationIdBase: 2_100_413_030,
    },
    // The one board that routes a negative angle (-5 slab), so the recent-senders
    // angle contract has something to accept there and reject on kilter.
    {
      boardType: 'grasshopper',
      productId: 2_100_412_900,
      layoutId: 1,
      sizeId: 10,
      setIds: [1, 2],
      associationIdBase: 2_100_413_040,
    },
  ]);
});

afterAll(async () => {
  await cleanupBoardPresenceCatalogFixtures();
});

async function waitForSessionBlockedBy(blockingPid: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [blockedSession] = await db.execute(sql`
      SELECT activity.pid
        FROM pg_stat_activity activity
       WHERE ${blockingPid} = ANY(pg_blocking_pids(activity.pid))
       LIMIT 1
    `);
    if (blockedSession) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for a PostgreSQL session blocked by pid ${blockingPid}`);
}

const RECENT_SENDER_TEST_USER_IDS = Array.from(
  { length: 6 },
  (_, index) => `board-presence-recent-sender-${index + 1}`,
);

function authCtx(overrides: Partial<ConnectionContext> = {}): ConnectionContext {
  return {
    connectionId: `conn-${Math.random().toString(36).slice(2)}`,
    isAuthenticated: true,
    userId: TEST_USER_ID,
    ...overrides,
  } as ConnectionContext;
}

function makeQueueItemInput(overrides: Partial<ClimbQueueItemInput['climb']> = {}): ClimbQueueItemInput {
  return {
    uuid: 'queue-item-uuid-1',
    climb: {
      uuid: TEST_CLIMB_UUID,
      setter_username: 'setter-bob',
      name: 'Real Catalog Climb',
      frames: 'p1145r12',
      angle: 40,
      ascensionist_count: 5,
      difficulty: 'V5',
      quality_average: '4.0',
      stars: 4,
      difficulty_error: '0',
      ...overrides,
    },
  };
}

async function seedUser(): Promise<void> {
  await db
    .insert(dbSchema.users)
    .values({
      id: TEST_USER_ID,
      email: 'carla@board-presence.test',
      name: 'Carla Fallback',
      image: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({ target: [dbSchema.users.id], set: { name: sql`excluded.name` } });
  await db
    .insert(dbSchema.users)
    .values({
      id: SECOND_USER_ID,
      email: 'second@board-presence.test',
      name: 'Second Sender',
      image: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({ target: [dbSchema.users.id], set: { name: sql`excluded.name` } });
  await db
    .insert(dbSchema.userProfiles)
    .values({ userId: TEST_USER_ID, displayName: SENDER_DISPLAY_NAME, avatarUrl: SENDER_AVATAR_URL })
    .onConflictDoUpdate({
      target: [dbSchema.userProfiles.userId],
      set: { displayName: sql`excluded.display_name`, avatarUrl: sql`excluded.avatar_url` },
    });
}

async function seedCatalogClimb(): Promise<void> {
  await db
    .insert(dbSchema.boardClimbs)
    .values({
      uuid: TEST_CLIMB_UUID,
      boardType: 'kilter',
      layoutId: 1,
      name: 'Real Catalog Climb',
      frames: 'p1145r12',
      angle: 40,
      isListed: true,
      isDraft: false,
    })
    .onConflictDoNothing({ target: [dbSchema.boardClimbs.uuid] });
  await db
    .insert(dbSchema.boardClimbs)
    .values({
      uuid: OTHER_TEST_CLIMB_UUID,
      boardType: 'kilter',
      layoutId: 1,
      name: 'Other Catalog Climb',
      frames: 'p9999r12',
      angle: 40,
      isListed: true,
      isDraft: false,
    })
    .onConflictDoNothing({ target: [dbSchema.boardClimbs.uuid] });
  await db
    .insert(dbSchema.boardDifficultyGrades)
    .values([
      { boardType: 'kilter', difficulty: 17, boulderName: 'V5', isListed: true },
      { boardType: 'kilter', difficulty: 18, boulderName: 'V6', isListed: true },
    ])
    .onConflictDoUpdate({
      target: [dbSchema.boardDifficultyGrades.boardType, dbSchema.boardDifficultyGrades.difficulty],
      set: { boulderName: sql`excluded.boulder_name` },
    });
  await db
    .insert(dbSchema.boardClimbStats)
    .values([
      {
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        displayDifficulty: 17,
        ascensionistCount: 10,
        difficultyAverage: 17,
        qualityAverage: 4,
      },
      {
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 45,
        displayDifficulty: 18,
        ascensionistCount: 10,
        difficultyAverage: 18,
        qualityAverage: 4,
      },
      {
        boardType: 'kilter',
        climbUuid: OTHER_TEST_CLIMB_UUID,
        angle: 40,
        displayDifficulty: 18,
        ascensionistCount: 5,
        difficultyAverage: 18,
        qualityAverage: 3,
      },
    ])
    .onConflictDoUpdate({
      target: [dbSchema.boardClimbStats.boardType, dbSchema.boardClimbStats.climbUuid, dbSchema.boardClimbStats.angle],
      set: { displayDifficulty: sql`excluded.display_difficulty` },
    });
  await db
    .insert(dbSchema.boardClimbAliases)
    .values({
      boardType: 'kilter',
      aliasUuid: ALIAS_TEST_CLIMB_UUID,
      canonicalUuid: TEST_CLIMB_UUID,
      source: 'board-presence-test',
    })
    .onConflictDoUpdate({
      target: [dbSchema.boardClimbAliases.boardType, dbSchema.boardClimbAliases.aliasUuid],
      set: { canonicalUuid: sql`excluded.canonical_uuid`, source: sql`excluded.source`, lastSeenAt: new Date() },
    });
}

async function cleanup(): Promise<void> {
  // setup.ts resets the in-memory limiter. Redis-backed cases also need to
  // retire only these fixture users' distributed buckets between tests.
  if (redisClientManager.isRedisConnected()) {
    const { publisher } = redisClientManager.getClients();
    for (const userId of [TEST_USER_ID, SECOND_USER_ID]) {
      let cursor = '0';
      do {
        const [nextCursor, bucketKeys] = await publisher.scan(cursor, 'MATCH', `ratelimit:${userId}:*`, 'COUNT', 100);
        cursor = nextCursor;
        if (bucketKeys.length > 0) await publisher.del(...bucketKeys);
      } while (cursor !== '0');
    }
  }
  await db
    .delete(dbSchema.boardseshTicks)
    .where(inArray(dbSchema.boardseshTicks.userId, [TEST_USER_ID, SECOND_USER_ID]));
  await db
    .delete(dbSchema.userBoards)
    .where(
      or(
        inArray(dbSchema.userBoards.ownerId, [TEST_USER_ID, SECOND_USER_ID]),
        and(
          eq(dbSchema.userBoards.ownerId, '00000000-0000-0000-0000-000000000000'),
          like(dbSchema.userBoards.slug, 'presence-%'),
        ),
      ),
    );
  // Gym rows minted by the selectedBoardUuid suite's synced-listing fixtures.
  await db.delete(dbSchema.gyms).where(like(dbSchema.gyms.slug, 'presence-selected-%'));
  await db
    .delete(dbSchema.boardClimbStats)
    .where(inArray(dbSchema.boardClimbStats.climbUuid, [TEST_CLIMB_UUID, OTHER_TEST_CLIMB_UUID]));
  await db
    .delete(dbSchema.boardClimbAliases)
    .where(
      or(
        inArray(dbSchema.boardClimbAliases.aliasUuid, [TEST_CLIMB_UUID, OTHER_TEST_CLIMB_UUID, ALIAS_TEST_CLIMB_UUID]),
        inArray(dbSchema.boardClimbAliases.canonicalUuid, [
          TEST_CLIMB_UUID,
          OTHER_TEST_CLIMB_UUID,
          ALIAS_TEST_CLIMB_UUID,
        ]),
      ),
    );
  await db
    .delete(dbSchema.boardClimbs)
    .where(inArray(dbSchema.boardClimbs.uuid, [TEST_CLIMB_UUID, OTHER_TEST_CLIMB_UUID]));
  await db.delete(dbSchema.userProfiles).where(eq(dbSchema.userProfiles.userId, TEST_USER_ID));
  await db
    .delete(dbSchema.users)
    .where(inArray(dbSchema.users.id, [TEST_USER_ID, SECOND_USER_ID, ...RECENT_SENDER_TEST_USER_IDS]));
}

// ============================================================
// Pubsub-level unit behaviour (no DB)
// ============================================================
describe('board-presence pubsub', () => {
  it('publish dispatches to local subscriber, unsubscribe stops delivery', async () => {
    const boardId = 'pubsub-board-1';
    const received: BoardPresenceEvent[] = [];
    const unsubscribe = await pubsub.subscribeBoardPresence(boardId, (event) => {
      received.push(event);
    });

    const climb: BoardPresenceClimb = {
      climbUuid: 'c1',
      sentAt: new Date().toISOString(),
      seq: 1,
    };
    pubsub.publishBoardPresenceEvent(boardId, { __typename: 'BoardClimbSet', climb });

    expect(received).toHaveLength(1);
    expect((received[0] as BoardClimbSet).climb.climbUuid).toBe('c1');

    unsubscribe();
    pubsub.publishBoardPresenceEvent(boardId, { __typename: 'BoardClimbCleared', clearedAt: 'x', seq: 2 });
    expect(received).toHaveLength(1);
  });

  it('nextBoardSeq is monotonic per board and independent across boards', async () => {
    const a = await pubsub.nextBoardSeq('seq-board-a');
    const b = await pubsub.nextBoardSeq('seq-board-a');
    const c = await pubsub.nextBoardSeq('seq-board-a');
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);

    // A different board has its own counter, unaffected by the first.
    const other = await pubsub.nextBoardSeq('seq-board-b');
    const otherNext = await pubsub.nextBoardSeq('seq-board-b');
    expect(otherNext).toBeGreaterThan(other);
  });

  it('uses the durable allocator as authority when the local candidate is stale', async () => {
    const candidates: number[] = [];
    const store = new BoardPresenceStore({
      isRedisAvailable: () => false,
      isRedisRequired: () => false,
      logger: { error: vi.fn(), warn: vi.fn() },
    });
    store.setBoardSeqAllocator(async (_boardId, candidate) => {
      candidates.push(candidate);
      return Math.max(candidate, 500);
    });

    expect(await store.nextBoardSeq('123')).toBe(500);
    expect(await store.nextBoardSeq('123')).toBe(501);
    expect(candidates).toEqual([1, 501]);
  });

  it('fails closed instead of publishing an unreserved local sequence', async () => {
    const store = new BoardPresenceStore({
      isRedisAvailable: () => false,
      isRedisRequired: () => false,
      logger: { error: vi.fn(), warn: vi.fn() },
    });
    store.setBoardSeqAllocator(async () => {
      throw new Error('database unavailable');
    });

    await expect(store.nextBoardSeq('123')).rejects.toThrow('database unavailable');
  });

  it('keeps the newest sanitized layer snapshot in local-only mode', async () => {
    const store = new BoardPresenceStore({
      isRedisAvailable: () => false,
      isRedisRequired: () => false,
      logger: { error: vi.fn(), warn: vi.fn() },
    });
    const current = {
      boardId: 123,
      layers: [
        {
          color: '#00FF00',
          remainingSeconds: 30,
          climbUuid: null,
          angle: null,
          geometryKnown: false,
          placementIds: [],
        },
      ],
      observedAt: new Date().toISOString(),
      stale: false,
      seq: 8,
    };

    expect(await store.commitBoardLayers('123', current, 'reporter-a', 'claim-a')).toMatchObject({
      snapshot: current,
      accepted: true,
    });
    expect(await store.getBoardLayers('123')).toEqual(current);
    expect(
      await store.commitBoardLayers(
        '123',
        {
          ...current,
          layers: [],
          observedAt: '2026-08-29T00:00:00.000Z',
          seq: 7,
        },
        'reporter-a',
        'claim-a',
      ),
    ).toMatchObject({ snapshot: current, accepted: false });
  });

  it('does not let an old reporter stale a newer local Quantum roster', async () => {
    const store = new BoardPresenceStore({
      isRedisAvailable: () => false,
      isRedisRequired: () => false,
      logger: { error: vi.fn(), warn: vi.fn() },
    });
    const oldSnapshot = {
      boardId: 123,
      layers: [],
      observedAt: new Date().toISOString(),
      stale: false,
      seq: 8,
    };
    const newSnapshot = { ...oldSnapshot, seq: 9 };
    await store.commitBoardLayers('123', oldSnapshot, 'shared-user', 'claim-a');
    await store.commitBoardLayers('123', newSnapshot, 'shared-user', 'claim-b');
    expect(await store.clearBoardWriterIf('123', 'shared-user', 'claim-a')).toBeNull();

    const staleAttempt = await store.markBoardLayersStaleIfOwned('123', 'claim-a', {
      ...oldSnapshot,
      stale: true,
      seq: 10,
    });

    expect(staleAttempt).toEqual({ snapshot: newSnapshot, changed: false });
    expect(await store.getBoardLayers('123')).toEqual(newSnapshot);
  });

  it('evicts expired local proof-of-presence stamps without a membership read', async () => {
    const boardId = `local-membership-${Math.random().toString(36).slice(2)}`;
    const userId = `user-${Math.random().toString(36).slice(2)}`;
    const localKey = `${boardId}:${userId}`;

    pubsub.resetLocalBoardMembershipForTest();
    vi.useFakeTimers();

    try {
      await pubsub.stampBoardMembership(boardId, userId);
      expect(pubsub.hasLocalBoardMembershipForTest(localKey)).toBe(true);

      await vi.advanceTimersByTimeAsync(BOARD_MEMBERSHIP_TTL_MS + 1);

      expect(pubsub.hasLocalBoardMembershipForTest(localKey)).toBe(false);
    } finally {
      pubsub.resetLocalBoardMembershipForTest();
      vi.useRealTimers();
    }
  });

  it('reschedules local proof-of-presence cleanup when an earlier expiry is added', async () => {
    const laterLocalKey = `local-membership-later-${Math.random().toString(36).slice(2)}`;
    const earlierLocalKey = `local-membership-earlier-${Math.random().toString(36).slice(2)}`;

    pubsub.resetLocalBoardMembershipForTest();
    vi.useFakeTimers();

    try {
      const currentTime = Date.now();
      pubsub.setLocalBoardMembershipForTest(laterLocalKey, currentTime + 1000);
      pubsub.setLocalBoardMembershipForTest(earlierLocalKey, currentTime + 100);

      await vi.advanceTimersByTimeAsync(101);

      expect(pubsub.hasLocalBoardMembershipForTest(earlierLocalKey)).toBe(false);
      expect(pubsub.hasLocalBoardMembershipForTest(laterLocalKey)).toBe(true);

      await vi.advanceTimersByTimeAsync(900);

      expect(pubsub.hasLocalBoardMembershipForTest(laterLocalKey)).toBe(false);
    } finally {
      pubsub.resetLocalBoardMembershipForTest();
      vi.useRealTimers();
    }
  });
});

// ============================================================
// FIFO history store/getRecent — exercised against a real Redis
// (the docker test harness runs redis on 6380). Skips gracefully if
// unreachable so the rest of the suite still runs.
// ============================================================
describe('board-presence FIFO history (Redis)', () => {
  let redisReachable = false;

  beforeAll(async () => {
    redisReachable = await ensureRedisConnectedForTest();
  });

  it('commits and reads the newest 50 climbs through the production store', async () => {
    if (!redisReachable) {
      console.warn('[board-presence] Redis unreachable — skipping FIFO history test');
      return;
    }
    const store = new BoardPresenceStore({
      isRedisAvailable: () => redisClientManager.isRedisConnected(),
      isRedisRequired: () => true,
      logger,
    });
    const boardId = `fifo-test-${Date.now()}`;
    const { publisher } = redisClientManager.getClients();
    try {
      // Two late commits arrive out of order; the production reader must sort them.
      for (const seq of [...Array.from({ length: 58 }, (_, index) => index + 1), 60, 59]) {
        const climb: BoardPresenceClimb = { climbUuid: `c${seq}`, sentAt: new Date().toISOString(), seq };
        const committed = await store.commitBoardClimb({
          boardId,
          emitterId: TEST_USER_ID,
          climb,
          climbUuid: climb.climbUuid,
          effectiveAngle: 40,
          mirrored: false,
          sessionId: null,
        });
        expect(committed.writerSlotOk).toBe(true);
      }
      const history = await store.getRecentBoardClimbs(boardId);
      expect(history).toHaveLength(50);
      expect(history.map((climb) => climb.seq)).toEqual(Array.from({ length: 50 }, (_, index) => 60 - index));
      expect(history[0].climbUuid).toBe('c60');
      expect(await publisher.ttl(`board:${boardId}:history`)).toBeGreaterThan(0);
    } finally {
      await publisher.del(`board:${boardId}:history`, `board:${boardId}:writer`, `board:${boardId}:lastReport`);
    }
  });
});

// ============================================================
// Resolver behaviour (DB-backed)
// ============================================================
describe('board-presence resolvers', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  describe('resolveBoardForSerial', () => {
    it('find-or-binds: creates a board on first sighting, returns the same board on a second call', async () => {
      const serial = `SER-${Date.now()}`;
      const first = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,1' },
        authCtx(),
      );
      expect(first.boardId).toBeGreaterThan(0);
      expect(first.boardType).toBe('kilter');
      expect(first.setIds).toBe('1,2');
      // Same defaults as createBoard: public with the exact location hidden.
      const [createdRow] = await db
        .select({ isPublic: dbSchema.userBoards.isPublic, hideLocation: dbSchema.userBoards.hideLocation })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.id, first.boardId));
      expect(createdRow).toEqual({ isPublic: true, hideLocation: true });

      // Second call (same serial) returns the already-bound shared board.
      const second = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx({ connectionId: 'conn-2' }),
      );
      expect(second.boardId).toBe(first.boardId);
    });

    it('converges case/whitespace variants of the same serial onto one board', async () => {
      const base = `case${Date.now().toString(36)}`;
      const first = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: base.toLowerCase(), boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );
      // A second phone whose BLE name differs only in case + surrounding
      // whitespace must NOT mint a duplicate board.
      const second = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: `  ${base.toUpperCase()}  `, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx({ connectionId: 'conn-2' }),
      );
      expect(second.boardId).toBe(first.boardId);
    });

    it("binds the serial onto the caller's existing config-matching board", async () => {
      // Pre-create a board for this config with NO serial.
      await db.insert(dbSchema.userBoards).values({
        uuid: `uuid-${Date.now()}`,
        slug: `slug-${Date.now()}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 7,
        sizeId: 11,
        setIds: '3,4',
        name: 'My Garage',
        serialNumber: null,
      });

      const serial = `BIND-${Date.now()}`;
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 7, sizeId: 11, setIds: '3,4' },
        authCtx(),
      );
      // A serial lookup returns the hardware label, not a home's identifying name.
      expect(resolved.boardName).toBe('Kilter Board');

      const [row] = await db
        .select({ serial_number: dbSchema.userBoards.serialNumber, name: dbSchema.userBoards.name })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.id, resolved.boardId));
      expect((row as { serial_number: string }).serial_number).toBe(serial);
      expect((row as { name: string }).name).toBe('My Garage');
    });

    it('normalizes setIds before binding a serial to an own config board', async () => {
      await db.insert(dbSchema.userBoards).values({
        uuid: `uuid-normalized-${Date.now()}`,
        slug: `slug-normalized-${Date.now()}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 17,
        sizeId: 21,
        setIds: '3,4',
        name: 'My Normalized Garage',
        serialNumber: null,
      });

      const serial = `NORM-${Date.now()}`;
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 17, sizeId: 21, setIds: '4,3' },
        authCtx(),
      );
      expect(resolved.boardName).toBe('Kilter Board');
      expect(resolved.setIds).toBe('3,4');

      const [row] = await db
        .select({ serial_number: dbSchema.userBoards.serialNumber })
        .from(dbSchema.userBoards)
        .where(
          and(
            eq(dbSchema.userBoards.ownerId, TEST_USER_ID),
            eq(dbSchema.userBoards.layoutId, 17),
            eq(dbSchema.userBoards.sizeId, 21),
          ),
        );
      expect((row as { serial_number: string }).serial_number).toBe(serial);
    });

    it('rejects rebinding an own config board that already has a different serial', async () => {
      const existingSerial = `BOUND-${Date.now()}`;
      await db.insert(dbSchema.userBoards).values({
        uuid: `uuid-bound-${Date.now()}`,
        slug: `slug-bound-${Date.now()}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 8,
        sizeId: 12,
        setIds: '5,6',
        name: 'My Garage',
        serialNumber: existingSerial,
      });

      await expect(
        boardPresenceMutations.resolveBoardForSerial(
          undefined,
          { serial: `NEW-${Date.now()}`, boardType: 'kilter', layoutId: 8, sizeId: 12, setIds: '5,6' },
          authCtx(),
        ),
      ).rejects.toMatchObject({
        extensions: { code: 'BOARD_SERIAL_ALREADY_BOUND' },
      });

      const [row] = await db
        .select({ serial_number: dbSchema.userBoards.serialNumber })
        .from(dbSchema.userBoards)
        .where(
          and(
            eq(dbSchema.userBoards.ownerId, TEST_USER_ID),
            eq(dbSchema.userBoards.layoutId, 8),
            eq(dbSchema.userBoards.sizeId, 12),
          ),
        );
      expect((row as { serial_number: string }).serial_number).toBe(existingSerial);
    });

    it('returns the first serial-bound board across callers instead of binding a second user board', async () => {
      const serial = `XCALL-${Date.now()}`;
      const first = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );
      await db.insert(dbSchema.userBoards).values({
        uuid: `uuid-second-${Date.now()}`,
        slug: `slug-second-${Date.now()}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Own Config',
        serialNumber: null,
      });

      const second = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx({ userId: SECOND_USER_ID }),
      );

      expect(second.boardId).toBe(first.boardId);
      const [secondOwnBoard] = await db
        .select({ serial_number: dbSchema.userBoards.serialNumber })
        .from(dbSchema.userBoards)
        .where(and(eq(dbSchema.userBoards.ownerId, SECOND_USER_ID), eq(dbSchema.userBoards.name, 'Own Config')));
      expect((secondOwnBoard as { serial_number: string | null }).serial_number).toBeNull();
    });

    it('resolves serial-less boards to a stable shared per-config board', async () => {
      const moonboard2010SetIds = MOONBOARD_SETS['moonboard-2010'].map(({ id }) => id);
      expect(moonboard2010SetIds).toHaveLength(1);
      const moonboard2010SetId = moonboard2010SetIds[0];
      if (moonboard2010SetId === undefined) throw new Error('MoonBoard 2010 must define one hold set');

      const first = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        {
          boardType: 'moonboard',
          layoutId: MOONBOARD_2010_LAYOUT.id,
          sizeId: MOONBOARD_SIZE.id,
          setIds: String(moonboard2010SetId),
        },
        authCtx(),
      );
      const second = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        {
          boardType: 'moonboard',
          layoutId: MOONBOARD_2010_LAYOUT.id,
          sizeId: MOONBOARD_SIZE.id,
          setIds: String(moonboard2010SetId),
        },
        authCtx({ userId: SECOND_USER_ID }),
      );

      expect(second.boardId).toBe(first.boardId);
      expect(first.boardType).toBe('moonboard');
      const [row] = await db
        .select({
          owner_id: dbSchema.userBoards.ownerId,
          serial_number: dbSchema.userBoards.serialNumber,
          is_unlisted: dbSchema.userBoards.isUnlisted,
        })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.id, first.boardId));
      expect((row as { owner_id: string }).owner_id).toBe('00000000-0000-0000-0000-000000000000');
      expect((row as { serial_number: string | null }).serial_number).toBeNull();
      expect((row as { is_unlisted: boolean }).is_unlisted).toBe(true);
    });

    it('converges concurrent serial-less config creates onto one normalized shared board', async () => {
      const moonboard2016SetIds = MOONBOARD_SETS['moonboard-2016'].map(({ id }) => id);
      expect(moonboard2016SetIds.length).toBeGreaterThanOrEqual(2);
      const [firstSetId, secondSetId] = moonboard2016SetIds;
      if (firstSetId === undefined || secondSetId === undefined) {
        throw new Error('MoonBoard 2016 must define at least two hold sets');
      }
      const submittedSetIds = [secondSetId, firstSetId].join(',');
      const normalizedSetIds = [firstSetId, secondSetId].sort((first, second) => first - second).join(',');
      const [first, second] = await Promise.all([
        boardPresenceMutations.resolveBoardForConfig(
          undefined,
          {
            boardType: 'moonboard',
            layoutId: MOONBOARD_2016_LAYOUT.id,
            sizeId: MOONBOARD_SIZE.id,
            setIds: submittedSetIds,
          },
          authCtx(),
        ),
        boardPresenceMutations.resolveBoardForConfig(
          undefined,
          {
            boardType: 'moonboard',
            layoutId: MOONBOARD_2016_LAYOUT.id,
            sizeId: MOONBOARD_SIZE.id,
            setIds: normalizedSetIds,
          },
          authCtx({ userId: SECOND_USER_ID }),
        ),
      ]);

      expect(second.boardId).toBe(first.boardId);
      expect(first.setIds).toBe(normalizedSetIds);
      expect(second.setIds).toBe(normalizedSetIds);

      const [row] = await db
        .select({ count: count(), set_ids: min(dbSchema.userBoards.setIds) })
        .from(dbSchema.userBoards)
        .where(
          and(
            eq(dbSchema.userBoards.ownerId, '00000000-0000-0000-0000-000000000000'),
            eq(dbSchema.userBoards.boardType, 'moonboard'),
            eq(dbSchema.userBoards.layoutId, MOONBOARD_2016_LAYOUT.id),
            eq(dbSchema.userBoards.sizeId, MOONBOARD_SIZE.id),
            isNull(dbSchema.userBoards.deletedAt),
          ),
        );
      expect(Number((row as { count: number }).count)).toBe(1);
      expect((row as { set_ids: string }).set_ids).toBe(normalizedSetIds);
    });

    it('rejects binding a second serial onto an already-bound board via the unique index', async () => {
      const serialA = `UNIQ-A-${Date.now()}`;
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: serialA, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );

      // Attempt to UPDATE a *different* board to the same serial — must fail the
      // unique partial index (serial → exactly one active board).
      await db.insert(dbSchema.userBoards).values({
        uuid: `uuid-other-${Date.now()}`,
        slug: `slug-other-${Date.now()}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 2,
        sizeId: 20,
        setIds: '5,6',
        name: 'Other Wall',
        serialNumber: null,
      });
      const [other] = await db
        .select({ id: dbSchema.userBoards.id })
        .from(dbSchema.userBoards)
        .where(and(eq(dbSchema.userBoards.ownerId, TEST_USER_ID), eq(dbSchema.userBoards.layoutId, 2)))
        .limit(1);
      const otherId = (other as { id: number }).id;

      await expect(
        db.update(dbSchema.userBoards).set({ serialNumber: serialA }).where(eq(dbSchema.userBoards.id, otherId)),
      ).rejects.toThrow();

      // The original board still owns the serial.
      const [orig] = await db
        .select({ serial_number: dbSchema.userBoards.serialNumber })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.id, resolved.boardId));
      expect((orig as { serial_number: string }).serial_number).toBe(serialA);
    });
  });

  describe('resolveBoardCandidatesForSerial + chooseBoardForSerial (serial disambiguation)', () => {
    async function insertBoard(opts: {
      ownerId: string;
      serial: string | null;
      layoutId: number;
      sizeId: number;
      setIds: string;
      name: string;
      isPublic?: boolean;
      locationName?: string | null;
    }): Promise<{ id: number; uuid: string }> {
      const uuid = `uuid-${Math.random().toString(36).slice(2)}`;
      const slug = `slug-${Math.random().toString(36).slice(2)}`;
      const [row] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: uuid,
          slug: slug,
          ownerId: opts.ownerId,
          boardType: 'kilter',
          layoutId: opts.layoutId,
          sizeId: opts.sizeId,
          setIds: opts.setIds,
          name: opts.name,
          serialNumber: opts.serial,
          isPublic: opts.isPublic ?? true,
          locationName: opts.locationName ?? null,
        })
        .returning({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid });
      return { id: Number((row as { id: number }).id), uuid: (row as { uuid: string }).uuid };
    }

    it('returns candidates when several boards share a serial, with private boards still listed but location redacted', async () => {
      const serial = `DUP-${Date.now()}`;
      const mine = await insertBoard({
        ownerId: TEST_USER_ID,
        serial,
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'My Wall',
        isPublic: true,
        locationName: 'My Garage',
      });
      const theirsPrivate = await insertBoard({
        ownerId: SECOND_USER_ID,
        serial,
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Their Wall',
        isPublic: false,
        locationName: 'Secret Spot',
      });

      const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );

      expect(result.board).toBeNull();
      expect(result.candidates).toHaveLength(2);
      const byId = new Map((result.candidates ?? []).map((candidate) => [candidate.boardId, candidate]));
      const mineCandidate = byId.get(mine.id)!;
      const theirsCandidate = byId.get(theirsPrivate.id)!;
      expect(mineCandidate.isOwnedByMe).toBe(true);
      expect(mineCandidate.locationName).toBe('My Garage');
      // A private board owned by someone else is still findable by serial...
      expect(theirsCandidate).toBeDefined();
      expect(theirsCandidate.isOwnedByMe).toBe(false);
      // ...but we don't leak its location.
      expect(theirsCandidate.locationName).toBeNull();
    });

    it('does not auto-pick the caller-owned board when another board shares the serial — it prompts', async () => {
      const serial = `OWN-${Date.now()}`;
      await insertBoard({ ownerId: TEST_USER_ID, serial, layoutId: 3, sizeId: 10, setIds: '1', name: 'Home' });
      await insertBoard({ ownerId: SECOND_USER_ID, serial, layoutId: 3, sizeId: 10, setIds: '1', name: 'Gym' });

      const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 3, sizeId: 10, setIds: '1' },
        authCtx(),
      );
      expect(result.board).toBeNull();
      expect(result.candidates).toHaveLength(2);
    });

    it('auto-resolves (no prompt) and remembers when exactly one board carries the serial', async () => {
      const serial = `ONE-${Date.now()}`;
      const only = await insertBoard({
        ownerId: SECOND_USER_ID,
        serial,
        layoutId: 4,
        sizeId: 10,
        setIds: '1',
        name: 'Only Wall',
      });

      const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 4, sizeId: 10, setIds: '1' },
        authCtx(),
      );
      expect(result.candidates).toBeNull();
      expect(result.board?.boardId).toBe(only.id);

      const [row] = await db
        .select({ board_uuid: dbSchema.userBoardSerials.boardUuid })
        .from(dbSchema.userBoardSerials)
        .where(
          and(eq(dbSchema.userBoardSerials.userId, TEST_USER_ID), eq(dbSchema.userBoardSerials.serialNumber, serial)),
        );
      expect((row as { board_uuid: string }).board_uuid).toBe(only.uuid);
    });

    it('chooseBoardForSerial remembers the pick so a later resolve no longer prompts', async () => {
      const serial = `PICK-${Date.now()}`;
      await insertBoard({ ownerId: TEST_USER_ID, serial, layoutId: 5, sizeId: 10, setIds: '1', name: 'Mine' });
      const theirs = await insertBoard({
        ownerId: SECOND_USER_ID,
        serial,
        layoutId: 5,
        sizeId: 10,
        setIds: '1',
        name: 'Theirs',
      });

      const ambiguous = await boardPresenceMutations.resolveBoardCandidatesForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 5, sizeId: 10, setIds: '1' },
        authCtx(),
      );
      expect(ambiguous.candidates).toHaveLength(2);

      const chosen = await boardPresenceMutations.chooseBoardForSerial(
        undefined,
        { boardId: theirs.id, serial },
        authCtx(),
      );
      expect(chosen.boardId).toBe(theirs.id);

      const after = await boardPresenceMutations.resolveBoardCandidatesForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 5, sizeId: 10, setIds: '1' },
        authCtx(),
      );
      expect(after.candidates).toBeNull();
      expect(after.board?.boardId).toBe(theirs.id);
    });

    it('chooseBoardForSerial rejects a board not linked to the serial', async () => {
      const serial = `BAD-${Date.now()}`;
      await insertBoard({ ownerId: SECOND_USER_ID, serial, layoutId: 6, sizeId: 10, setIds: '1', name: 'Real' });
      const unrelated = await insertBoard({
        ownerId: TEST_USER_ID,
        serial: null,
        layoutId: 6,
        sizeId: 11,
        setIds: '1',
        name: 'Unrelated',
      });

      await expect(
        boardPresenceMutations.chooseBoardForSerial(undefined, { boardId: unrelated.id, serial }, authCtx()),
      ).rejects.toMatchObject({ extensions: { code: 'NOT_FOUND' } });
    });

    it('legacy resolveBoardForSerial auto-picks the caller-owned board among duplicates', async () => {
      const serial = `LEGACY-${Date.now()}`;
      const mine = await insertBoard({
        ownerId: TEST_USER_ID,
        serial,
        layoutId: 7,
        sizeId: 10,
        setIds: '1',
        name: 'Mine Legacy',
      });
      await insertBoard({
        ownerId: SECOND_USER_ID,
        serial,
        layoutId: 7,
        sizeId: 10,
        setIds: '1',
        name: 'Theirs Legacy',
      });

      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 7, sizeId: 10, setIds: '1' },
        authCtx(),
      );
      expect(resolved.boardId).toBe(mine.id);
    });

    it('allows the same serial across two owners but blocks a second board for one owner', async () => {
      const serial = `CONSTRAINT-${Date.now()}`;
      await insertBoard({ ownerId: TEST_USER_ID, serial, layoutId: 8, sizeId: 10, setIds: '1', name: 'A' });
      // Different owner, same serial — allowed now that serials aren't globally unique.
      await insertBoard({ ownerId: SECOND_USER_ID, serial, layoutId: 8, sizeId: 10, setIds: '1', name: 'B' });
      // Same owner, second board, same serial — still rejected by the per-owner unique index.
      await expect(
        insertBoard({ ownerId: TEST_USER_ID, serial, layoutId: 9, sizeId: 10, setIds: '1', name: 'C' }),
      ).rejects.toThrow();
    });

    // The wrong-board bug: a gym's synced listing carries no serial, so the first
    // climber to connect minted a private duplicate that everyone afterwards
    // matched instead — while the map finder still pointed at the gym listing.
    describe('selectedBoardUuid (a picked board beats serial matching)', () => {
      const SYSTEM_OWNER_ID = '00000000-0000-0000-0000-000000000000';

      // Gym listings are owned by the system user. Other suites create it as a
      // side effect of resolveSharedBoardForConfig, but these tests insert
      // system-owned rows directly, so the FK target has to exist first.
      beforeEach(async () => {
        await db
          .insert(dbSchema.users)
          .values({
            id: SYSTEM_OWNER_ID,
            email: 'system@boardsesh.com',
            name: 'Boardsesh',
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .onConflictDoNothing({ target: [dbSchema.users.id] });
      });

      async function insertRealUuidBoard(opts: {
        ownerId: string;
        serial: string | null;
        layoutId: number;
        sizeId: number;
        setIds: string;
        name: string;
        isPublic?: boolean;
        gymId?: number | null;
      }): Promise<{ id: number; uuid: string }> {
        const uuid = uuidv4();
        const slug = `presence-selected-${Math.random().toString(36).slice(2)}`;
        const [row] = await db
          .insert(dbSchema.userBoards)
          .values({
            uuid: uuid,
            slug: slug,
            ownerId: opts.ownerId,
            boardType: 'kilter',
            layoutId: opts.layoutId,
            sizeId: opts.sizeId,
            setIds: opts.setIds,
            name: opts.name,
            serialNumber: opts.serial,
            isPublic: opts.isPublic ?? true,
            gymId: opts.gymId ?? null,
          })
          .returning({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid });
        return { id: Number((row as { id: number }).id), uuid: (row as { uuid: string }).uuid };
      }

      /** A synced gym listing: system-owned and linked to a gym row. */
      async function insertGymListing(opts: {
        serial: string | null;
        layoutId: number;
        sizeId: number;
        setIds: string;
        name: string;
      }): Promise<{ id: number; uuid: string }> {
        const [gymRow] = await db
          .insert(dbSchema.gyms)
          .values({
            uuid: uuidv4(),
            name: opts.name,
            slug: `presence-selected-${Math.random().toString(36).slice(2)}`,
            ownerId: SYSTEM_OWNER_ID,
            isPublic: true,
          })
          .returning({ id: dbSchema.gyms.id });
        return insertRealUuidBoard({
          ...opts,
          ownerId: SYSTEM_OWNER_ID,
          gymId: Number((gymRow as { id: number }).id),
        });
      }

      async function serialOf(boardId: number): Promise<string | null> {
        const [row] = await db
          .select({ serial_number: dbSchema.userBoards.serialNumber })
          .from(dbSchema.userBoards)
          .where(eq(dbSchema.userBoards.id, boardId));
        return (row as { serial_number: string | null }).serial_number;
      }

      /** The per-user (serial → board) link both the resolver and recordBoardSerial write. */
      async function linkedBoardUuid(serial: string): Promise<string | null> {
        const [row] = await db
          .select({ board_uuid: dbSchema.userBoardSerials.boardUuid })
          .from(dbSchema.userBoardSerials)
          .where(
            and(eq(dbSchema.userBoardSerials.userId, TEST_USER_ID), eq(dbSchema.userBoardSerials.serialNumber, serial)),
          );
        return (row as { board_uuid: string | null } | undefined)?.board_uuid ?? null;
      }

      async function rememberSerialLink(serial: string, boardUuid: string): Promise<void> {
        await db
          .insert(dbSchema.userBoardSerials)
          .values({
            userId: TEST_USER_ID,
            serialNumber: serial,
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2',
            boardUuid: boardUuid,
          })
          .onConflictDoUpdate({
            target: [
              dbSchema.userBoardSerials.userId,
              dbSchema.userBoardSerials.boardName,
              dbSchema.userBoardSerials.serialNumber,
            ],
            set: { boardUuid: sql`excluded.board_uuid` },
          });
      }

      it('keeps the connect on the picked gym board and claims the serial for it', async () => {
        const serial = `SEL-${Date.now()}`;
        // The duplicate an earlier climber minted, already carrying the serial.
        const clone = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Kilter Board',
        });
        // The gym's synced listing — right wall, no serial.
        const gymBoard = await insertGymListing({
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'The Gym - Kilter Board Original',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial,
            boardType: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2',
            selectedBoardUuid: gymBoard.uuid,
          },
          authCtx(),
        );

        expect(result.candidates).toBeNull();
        expect(result.board?.boardId).toBe(gymBoard.id);
        expect(result.board?.boardId).not.toBe(clone.id);
        // The claim is what stops the NEXT climber landing on the clone.
        expect(await serialOf(gymBoard.id)).toBe(serial);
      });

      it('remembers the picked board so a later connect without a selection stays on it', async () => {
        const serial = `SELMEM-${Date.now()}`;
        const clone = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 2,
          sizeId: 20,
          setIds: '5,6',
          name: 'Kilter Board',
        });
        const gymBoard = await insertGymListing({
          serial: null,
          layoutId: 2,
          sizeId: 20,
          setIds: '5,6',
          name: 'Gym Wall',
        });

        await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 2, sizeId: 20, setIds: '5,6', selectedBoardUuid: gymBoard.uuid },
          authCtx(),
        );

        // A background reconnect carries no selection; the remembered link must
        // hold the wall rather than falling back to the (now ambiguous) serial.
        const reconnect = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 2, sizeId: 20, setIds: '5,6' },
          authCtx(),
        );
        expect(reconnect.candidates).toBeNull();
        expect(reconnect.board?.boardId).toBe(gymBoard.id);
        expect(reconnect.board?.boardId).not.toBe(clone.id);
      });

      it('ignores a selection whose config does not match the connected controller', async () => {
        const serial = `SELMISMATCH-${Date.now()}`;
        const serialBoard = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 3,
          sizeId: 30,
          setIds: '7,8',
          name: 'Actual Wall',
        });
        // The user picked this on the map, then walked to a different wall.
        const staleSelection = await insertGymListing({
          serial: null,
          layoutId: 2,
          sizeId: 20,
          setIds: '5,6',
          name: 'Somewhere Else',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial,
            boardType: 'kilter',
            layoutId: 3,
            sizeId: 30,
            setIds: '7,8',
            selectedBoardUuid: staleSelection.uuid,
          },
          authCtx(),
        );

        expect(result.board?.boardId).toBe(serialBoard.id);
        expect(await serialOf(staleSelection.id)).toBeNull();
      });

      it('binds a picked board that already carries a different serial without rewriting it', async () => {
        const connectedSerial = `SELNEW-${Date.now()}`;
        const existingSerial = `SELOLD-${Date.now()}`;
        const picked = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: existingSerial,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,7',
          name: 'Recontrollered Wall',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial: connectedSerial,
            boardType: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,7',
            selectedBoardUuid: picked.uuid,
          },
          authCtx(),
        );

        expect(result.board?.boardId).toBe(picked.id);
        // A board that already has a serial keeps it: a swapped controller is the
        // owner's call to make, not something a connect should silently rewrite.
        expect(await serialOf(picked.id)).toBe(existingSerial);
      });

      // A personal board is usually the auto-named onboarding template, which
      // follows the climber between gyms — it can't say which wall they're at.
      it('routes a generic personal selection to the gym listing that owns the serial', async () => {
        const serial = `SELTEMPLATE-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,5',
          name: 'Real Gym Wall',
        });
        const template = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,5',
          name: 'Kilter Original 12×12 with kickboard',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,5', selectedBoardUuid: template.uuid },
          authCtx(),
        );

        expect(result.board?.boardId).toBe(gymBoard.id);
        // And the template must not absorb the gym's serial, or it would start
        // competing for it on every later climber's connect.
        expect(await serialOf(template.id)).toBeNull();
      });

      it('lets a personal selection take the serial when no gym listing claims it', async () => {
        const serial = `SELHOME-${Date.now()}`;
        const homeBoard = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,6',
          name: "Marco's Garage",
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,6', selectedBoardUuid: homeBoard.uuid },
          authCtx(),
        );

        expect(result.board?.boardId).toBe(homeBoard.id);
        expect(await serialOf(homeBoard.id)).toBe(serial);
      });

      it('prompts rather than guessing when a gym listing and the selection both carry the serial', async () => {
        const serial = `SELOWNSERIAL-${Date.now()}`;
        // Serials are reused across real gyms (10 in production, 4 km to
        // 7,400 km apart), so a serial alone cannot say which wall someone is
        // at. Falling through to the candidate list is what lets the client ask
        // instead of silently picking — the pick is then remembered per user.
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,7',
          name: 'Some Other Gym',
        });
        const mine = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,7',
          name: 'My Wall With That Serial',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,7', selectedBoardUuid: mine.uuid },
          authCtx(),
        );

        expect(result.board).toBeNull();
        expect((result.candidates ?? []).map((candidate) => candidate.boardId).sort()).toEqual(
          [gymBoard.id, mine.id].sort(),
        );
      });

      it('sends a picked gym listing to its own board once it carries the serial', async () => {
        // The steady state after a claim: the gym listing owns the serial, so
        // the serial path lands on exactly that board with no prompt.
        const serial = `SELGYMOWNS-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,11',
          name: 'Claimed Gym Wall',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,11', selectedBoardUuid: gymBoard.uuid },
          authCtx(),
        );

        expect(result.candidates).toBeNull();
        expect(result.board?.boardId).toBe(gymBoard.id);
      });

      it('ignores a same-serial gym listing that describes a different wall', async () => {
        // Nine production serials are carried by gym listings 4 km to 7,400 km
        // apart. A listing whose layout/size/sets don't match the controller in
        // front of this climber can't be the wall they're on, so it must not
        // outrank the local listing they picked — or that listing never learns
        // its serial and every climber there keeps falling through to the far
        // gym's board.
        const serial = `SELREUSED-${Date.now()}`;
        const foreignGymBoard = await insertGymListing({
          serial,
          layoutId: 2,
          sizeId: 20,
          setIds: '5,6',
          name: 'Gym 7,400 km Away',
        });
        const localGymBoard = await insertGymListing({
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,12',
          name: 'The Gym Round The Corner',
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial,
            boardType: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '2,12',
            selectedBoardUuid: localGymBoard.uuid,
          },
          authCtx(),
        );

        expect(result.candidates).toBeNull();
        expect(result.board?.boardId).toBe(localGymBoard.id);
        expect(result.board?.boardId).not.toBe(foreignGymBoard.id);
        expect(await serialOf(localGymBoard.id)).toBe(serial);
      });

      it('skips a remembered link that no longer carries the serial a gym listing now owns', async () => {
        // The pre-fix connect path wrote whatever board the route was showing,
        // which for ~200 climbers is the onboarding template. Honouring that
        // link once the gym's listing carries the serial pins them to the
        // template forever, with no prompt and no way out.
        const serial = `SELSTALELINK-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,13',
          name: 'Gym Wall That Owns The Serial',
        });
        const template = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,13',
          name: 'Kilter Original 12×12 with kickboard',
        });
        await rememberSerialLink(serial, template.uuid);

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,13' },
          authCtx(),
        );

        expect(result.candidates).toBeNull();
        expect(result.board?.boardId).toBe(gymBoard.id);
        expect(result.board?.boardId).not.toBe(template.id);
        // And the stale link is repointed, so the next connect is a direct hit.
        expect(await linkedBoardUuid(serial)).toBe(gymBoard.uuid);
      });

      it('prompts instead of honouring a stale remembered link when the serial is shared', async () => {
        const serial = `SELSTALESHARED-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,14',
          name: 'Gym Wall',
        });
        const clone = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,14',
          name: 'Kilter Board',
        });
        const template = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,14',
          name: 'Kilter Original 12×12 with kickboard',
        });
        await rememberSerialLink(serial, template.uuid);

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,14' },
          authCtx(),
        );

        expect(result.board).toBeNull();
        expect((result.candidates ?? []).map((candidate) => candidate.boardId).sort()).toEqual(
          [gymBoard.id, clone.id].sort(),
        );
      });

      it('keeps a freshly picked gym listing over a stale remembered link, with no prompt', async () => {
        const serial = `SELFRESHPICK-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,15',
          name: 'The Gym The Climber Picked',
        });
        // A second board carries the serial, so falling through would prompt.
        await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,15',
          name: 'Kilter Board',
        });
        const template = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,15',
          name: 'Kilter Original 12×12 with kickboard',
        });
        await rememberSerialLink(serial, template.uuid);

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,15', selectedBoardUuid: gymBoard.uuid },
          authCtx(),
        );

        // Picking that gym's wall on the map and plugging into a controller
        // carrying its serial says everything there is to say about which wall
        // this is — asking again would be the "keep the picked board" bug.
        expect(result.candidates).toBeNull();
        expect(result.board?.boardId).toBe(gymBoard.id);
        expect(await linkedBoardUuid(serial)).toBe(gymBoard.uuid);
      });

      it('recordBoardSerial fills the link but never overwrites what the resolver wrote', async () => {
        // Both fire on the same BLE connect and both write
        // user_board_serials.board_uuid: the recording knows only which board
        // the route was showing, the resolver knows which wall this is. The
        // resolver has to win in either arrival order.
        const serial = `SELRECORD-${Date.now()}`;
        const gymBoard = await insertGymListing({
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,16',
          name: 'Gym Wall The Climber Picked',
        });
        const template = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '2,16',
          name: 'Kilter Original 12×12 with kickboard',
        });
        const recordInput = {
          serialNumber: serial,
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '2,16',
          apiLevel: 3,
          boardUuid: template.uuid,
        };

        // Recording first: it establishes the link for a client that never
        // reaches the resolver...
        await socialBoardMutations.recordBoardSerial(null, { input: recordInput }, authCtx());
        expect(await linkedBoardUuid(serial)).toBe(template.uuid);

        // ...and the resolver still repoints it at the wall that was picked.
        const resolved = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '2,16', selectedBoardUuid: gymBoard.uuid },
          authCtx(),
        );
        expect(resolved.board?.boardId).toBe(gymBoard.id);
        expect(await linkedBoardUuid(serial)).toBe(gymBoard.uuid);

        // The other order — a late recording landing after the resolver — must
        // not drag the climber back onto the template.
        await socialBoardMutations.recordBoardSerial(null, { input: recordInput }, authCtx());
        expect(await linkedBoardUuid(serial)).toBe(gymBoard.uuid);
      });

      it('binds a stranger-owned public selection but never brands it with the serial', async () => {
        const serial = `SELSTRANGER-${Date.now()}`;
        const strangersBoard = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: "Someone Else's Wall",
          isPublic: true,
        });

        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial,
            boardType: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,8',
            selectedBoardUuid: strangersBoard.uuid,
          },
          authCtx(),
        );

        expect(result.board?.boardId).toBe(strangersBoard.id);
        // Stamping a serial here would redirect it for every climber who
        // connects afterwards, so only own/system boards may be claimed.
        expect(await serialOf(strangersBoard.id)).toBeNull();
      });

      it('binds a stranger-owned Unlisted selection picked by its uuid, without branding it', async () => {
        const serial = `SELUNLISTED-${Date.now()}`;
        const board = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,9',
          name: 'Link Only Wall',
          isPublic: false,
        });
        // Saved the way the current audience control saves Unlisted.
        await db.update(dbSchema.userBoards).set({ isUnlisted: true }).where(eq(dbSchema.userBoards.id, board.id));
        await db.insert(dbSchema.resourcePrivacy).values({
          kind: 'board',
          resourceId: board.uuid,
          ownerId: SECOND_USER_ID,
          audience: 'unlisted',
        });

        // The picked board's uuid is its link, so a climber who opened it can connect on it.
        const selected = await findSelectedBoardForConnect(TEST_USER_ID, board.uuid, {
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,9',
        });
        expect(selected?.id).toBe(board.id);
        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,9', selectedBoardUuid: board.uuid },
          authCtx(),
        );
        expect(result.board?.boardId).toBe(board.id);
        expect(await serialOf(board.id)).toBeNull();
      });

      it('rejects a legacy-public selection with a private override without remembering it', async () => {
        const serial = `SELPRIVATE-${Date.now()}`;
        const board = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: 'Private Override Wall',
          isPublic: true,
        });
        await db.insert(dbSchema.resourcePrivacy).values({
          kind: 'board',
          resourceId: board.uuid,
          ownerId: SECOND_USER_ID,
          audience: 'only_me',
        });
        try {
          expect(
            await findSelectedBoardForConnect(TEST_USER_ID, board.uuid, {
              boardType: 'kilter',
              layoutId: 1,
              sizeId: 10,
              setIds: '1,8',
            }),
          ).toBeUndefined();
          const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
            undefined,
            {
              serial,
              boardType: 'kilter',
              layoutId: 1,
              sizeId: 10,
              setIds: '1,8',
              selectedBoardUuid: board.uuid,
            },
            authCtx(),
          );
          expect(result.board?.boardId).not.toBe(board.id);
          expect(await serialOf(board.id)).toBeNull();
          expect(await linkedBoardUuid(serial)).not.toBe(board.uuid);
        } finally {
          await db
            .delete(dbSchema.resourcePrivacy)
            .where(
              and(eq(dbSchema.resourcePrivacy.kind, 'board'), eq(dbSchema.resourcePrivacy.resourceId, board.uuid)),
            );
        }
      });

      it('admits an approved account grant despite a private legacy board flag', async () => {
        const serial = `SELGRANT-${Date.now()}`;
        const board = await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: 'Invited Wall',
          isPublic: false,
        });
        await db.insert(dbSchema.resourcePrivacy).values({
          kind: 'board',
          resourceId: board.uuid,
          ownerId: SECOND_USER_ID,
          audience: 'invite_only',
        });
        await db.insert(dbSchema.resourceGrants).values({
          kind: 'board',
          resourceId: board.uuid,
          userId: TEST_USER_ID,
          status: 'approved',
        });
        try {
          const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
            undefined,
            {
              serial,
              boardType: 'kilter',
              layoutId: 1,
              sizeId: 10,
              setIds: '1,8',
              selectedBoardUuid: board.uuid,
            },
            authCtx(),
          );
          expect(result.board?.boardId).toBe(board.id);
          expect(await linkedBoardUuid(serial)).toBe(board.uuid);
          expect(await serialOf(board.id)).toBeNull();
        } finally {
          await db
            .delete(dbSchema.resourceGrants)
            .where(and(eq(dbSchema.resourceGrants.kind, 'board'), eq(dbSchema.resourceGrants.resourceId, board.uuid)));
          await db
            .delete(dbSchema.resourcePrivacy)
            .where(
              and(eq(dbSchema.resourcePrivacy.kind, 'board'), eq(dbSchema.resourcePrivacy.resourceId, board.uuid)),
            );
        }
      });

      it('remembers the selection after a duplicate serial claim rolls back its savepoint', async () => {
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
        const serial = `SELDUPE-${Date.now()}`;
        const original = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: 'Already Bound Wall',
        });
        const selected = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: 'Picked Wall',
        });
        const result = await boardPresenceMutations.resolveBoardCandidatesForSerial(
          undefined,
          {
            serial,
            boardType: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,8',
            selectedBoardUuid: selected.uuid,
          },
          authCtx(),
        );
        expect(result.board?.boardId).toBe(selected.id);
        expect(await linkedBoardUuid(serial)).toBe(selected.uuid);
        expect(await serialOf(selected.id)).toBeNull();
        expect(await serialOf(original.id)).toBe(serial);
        expect(warnSpy).toHaveBeenCalledWith('[board-presence] serial claim skipped, already bound elsewhere');
        expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(serial);
      });

      it('rechecks a gym serial claim committed while the selected connect waits', async () => {
        const serial = `SELWRITER-${Date.now()}`;
        const selected = await insertRealUuidBoard({
          ownerId: TEST_USER_ID,
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '1,8',
          name: 'Travelling Template',
        });
        const gym = await insertGymListing({
          serial: null,
          layoutId: 1,
          sizeId: 10,
          setIds: '8,1',
          name: 'Synced Wall',
        });
        const writerReady = createValueBarrier<number>();
        const releaseWriter = createBarrier();
        const writer = db.transaction(async (transaction) => {
          await transaction.execute(sql`SELECT id FROM user_boards WHERE id = ${gym.id} FOR UPDATE`);
          await lockBoardSerialWrite(transaction, serial);
          await transaction.execute(sql`UPDATE user_boards SET serial_number = ${serial} WHERE id = ${gym.id}`);
          const [session] = await transaction.execute(sql`SELECT pg_backend_pid() AS pid`);
          writerReady.release(Number((session as { pid: number }).pid));
          await releaseWriter.promise;
        });
        handleLater(writer);
        let connect: ReturnType<typeof boardPresenceMutations.resolveBoardCandidatesForSerial> | undefined;
        try {
          const writerPid = await writerReady.promise;
          connect = boardPresenceMutations.resolveBoardCandidatesForSerial(
            undefined,
            {
              serial,
              boardType: 'kilter',
              layoutId: 1,
              sizeId: 10,
              setIds: '1,8',
              advertisedBoardType: 'kilter',
              selectedBoardUuid: selected.uuid,
            },
            authCtx(),
          );
          handleLater(connect);
          await waitForSessionBlockedBy(writerPid);
          releaseWriter.release();
          await writer;
          expect((await connect).board?.boardId).toBe(gym.id);
          expect(await linkedBoardUuid(serial)).toBe(gym.uuid);
          expect(await serialOf(selected.id)).toBeNull();
        } finally {
          releaseWriter.release();
          await Promise.allSettled([writer, connect]);
        }
      });

      it.each(['mismatched', 'private'] as const)(
        'skips a locked %s selection without waiting for its row',
        async (invalidSelection) => {
          const serial = `SELINVALIDLOCK-${Date.now()}`;
          const selected = await insertRealUuidBoard({
            ownerId: SECOND_USER_ID,
            serial: null,
            layoutId: invalidSelection === 'mismatched' ? 2 : 1,
            sizeId: 10,
            setIds: '1,8',
            name: 'Invalid Picked Wall',
            isPublic: invalidSelection !== 'private',
          });
          const fallback = await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial,
            layoutId: 1,
            sizeId: 10,
            setIds: '1,8',
            name: 'Connected Wall',
          });
          const writerReady = createBarrier();
          const releaseWriter = createBarrier();
          const writer = db.transaction(async (transaction) => {
            await transaction.execute(sql`SELECT id FROM user_boards WHERE id = ${selected.id} FOR UPDATE`);
            writerReady.release();
            await releaseWriter.promise;
          });
          handleLater(writer);
          let connect: ReturnType<typeof boardPresenceMutations.resolveBoardCandidatesForSerial> | undefined;
          try {
            await writerReady.promise;
            let resolved: Awaited<ReturnType<typeof boardPresenceMutations.resolveBoardCandidatesForSerial>>;
            connect = boardPresenceMutations
              .resolveBoardCandidatesForSerial(
                undefined,
                {
                  serial,
                  boardType: 'kilter',
                  layoutId: 1,
                  sizeId: 10,
                  setIds: '1,8',
                  selectedBoardUuid: selected.uuid,
                },
                authCtx(),
              )
              .then((resolution) => {
                resolved = resolution;
                return resolution;
              });
            handleLater(connect);
            // The selected row stays locked until finally; only fallback may be locked.
            await vi.waitFor(() => expect(resolved?.board?.boardId).toBe(fallback.id), { timeout: 2_000 });
            expect(await linkedBoardUuid(serial)).toBe(fallback.uuid);
            expect(await serialOf(selected.id)).toBeNull();
          } finally {
            releaseWriter.release();
            await Promise.allSettled([writer, connect]);
          }
        },
      );

      it.each(['config', 'privacy'] as const)(
        'rechecks selected-board %s after waiting for its row lock',
        async (changedSelection) => {
          const serial = `SELCHANGEDLOCK-${Date.now()}`;
          const selected = await insertRealUuidBoard({
            ownerId: SECOND_USER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '1,8',
            name: 'Initially Valid Wall',
          });
          const fallback = await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial,
            layoutId: 1,
            sizeId: 10,
            setIds: '1,8',
            name: 'Connected Wall',
          });
          const writerReady = createValueBarrier<number>();
          const releaseWriter = createBarrier();
          const writer = db.transaction(async (transaction) => {
            await transaction.execute(sql`SELECT id FROM user_boards WHERE id = ${selected.id} FOR UPDATE`);
            const [session] = await transaction.execute(sql`SELECT pg_backend_pid() AS pid`);
            writerReady.release(Number((session as { pid: number }).pid));
            await releaseWriter.promise;
            await transaction
              .update(dbSchema.userBoards)
              .set(changedSelection === 'config' ? { setIds: '1,2' } : { isPublic: false })
              .where(eq(dbSchema.userBoards.id, selected.id));
          });
          handleLater(writer);
          let connect: ReturnType<typeof boardPresenceMutations.resolveBoardCandidatesForSerial> | undefined;
          try {
            const writerPid = await writerReady.promise;
            connect = boardPresenceMutations.resolveBoardCandidatesForSerial(
              undefined,
              {
                serial,
                boardType: 'kilter',
                layoutId: 1,
                sizeId: 10,
                setIds: '1,8',
                selectedBoardUuid: selected.uuid,
              },
              authCtx(),
            );
            handleLater(connect);
            await waitForSessionBlockedBy(writerPid);
            releaseWriter.release();
            await writer;
            expect((await connect).board?.boardId).toBe(fallback.id);
            expect(await linkedBoardUuid(serial)).toBe(fallback.uuid);
            expect(await serialOf(selected.id)).toBeNull();
          } finally {
            releaseWriter.release();
            await Promise.allSettled([writer, connect]);
          }
        },
      );

      it('legacy resolveBoardForSerial honours the selection too', async () => {
        const serial = `SELLEGACY-${Date.now()}`;
        await insertRealUuidBoard({
          ownerId: SECOND_USER_ID,
          serial,
          layoutId: 3,
          sizeId: 30,
          setIds: '7,8',
          name: 'Clone',
        });
        const gymBoard = await insertGymListing({
          serial: null,
          layoutId: 3,
          sizeId: 30,
          setIds: '7,8',
          name: 'Gym Listing',
        });

        const resolved = await boardPresenceMutations.resolveBoardForSerial(
          undefined,
          { serial, boardType: 'kilter', layoutId: 3, sizeId: 30, setIds: '7,8', selectedBoardUuid: gymBoard.uuid },
          authCtx(),
        );
        expect(resolved.boardId).toBe(gymBoard.id);
      });

      describe('claimSerialForBoard', () => {
        async function boardFor(id: number, uuid: string): Promise<SelectedConnectBoard> {
          const [row] = await db
            .select({
              owner_id: dbSchema.userBoards.ownerId,
              board_type: dbSchema.userBoards.boardType,
              layout_id: dbSchema.userBoards.layoutId,
              size_id: dbSchema.userBoards.sizeId,
              set_ids: dbSchema.userBoards.setIds,
              serial_number: dbSchema.userBoards.serialNumber,
              angle: dbSchema.userBoards.angle,
              name: dbSchema.userBoards.name,
              gym_id: dbSchema.userBoards.gymId,
            })
            .from(dbSchema.userBoards)
            .where(eq(dbSchema.userBoards.id, id));
          const board = row as {
            owner_id: string;
            board_type: string;
            layout_id: number;
            size_id: number;
            set_ids: string;
            serial_number: string | null;
            angle: number;
            name: string;
            gym_id: number | null;
          };
          return {
            id,
            uuid,
            ownerId: board.owner_id,
            name: board.name,
            boardType: board.board_type,
            layoutId: Number(board.layout_id),
            sizeId: Number(board.size_id),
            setIds: board.set_ids,
            serialNumber: board.serial_number,
            angle: Number(board.angle),
            gymId: board.gym_id === null ? null : Number(board.gym_id),
          };
        }

        it('reports the winner’s serial after losing the concurrent-claim race', async () => {
          const mine = `RACEMINE-${Date.now()}`;
          const theirs = `RACEWON-${Date.now()}`;
          const board = await insertRealUuidBoard({
            ownerId: SYSTEM_OWNER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,7',
            name: 'Contested Wall',
          });
          const stale = await boardFor(board.id, board.uuid);

          // Another connect claimed it between our read and our write. The
          // `serial_number IS NULL` predicate makes our UPDATE a no-op, and the
          // re-read is what stops us reporting a serial the board doesn't have.
          await db
            .update(dbSchema.userBoards)
            .set({ serialNumber: theirs })
            .where(eq(dbSchema.userBoards.id, board.id));

          const claimed = await claimSerialForBoard(stale, mine);
          expect(claimed.serialNumber).toBe(theirs);
          expect(await serialOf(board.id)).toBe(theirs);
        });

        it('stamps the serial and reports it when the claim wins', async () => {
          const serial = `RACEWIN-${Date.now()}`;
          const board = await insertRealUuidBoard({
            ownerId: SYSTEM_OWNER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,8',
            name: 'Free Wall',
          });

          const claimed = await claimSerialForBoard(await boardFor(board.id, board.uuid), serial);
          expect(claimed.serialNumber).toBe(serial);
          expect(await serialOf(board.id)).toBe(serial);
        });

        it('rolls back a serial claim with its caller transaction', async () => {
          const serial = `RACEROLLBACK-${Date.now()}`;
          const board = await insertRealUuidBoard({
            ownerId: SYSTEM_OWNER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,8',
            name: 'Transactional Wall',
          });
          const selected = await boardFor(board.id, board.uuid);
          const rollbackError = new Error('rollback serial claim');
          await expect(
            db.transaction(async (transaction) => {
              expect((await claimSerialForBoard(selected, serial, transaction)).serialNumber).toBe(serial);
              throw rollbackError;
            }),
          ).rejects.toBe(rollbackError);
          expect(await serialOf(board.id)).toBeNull();
        });

        it('rereads a losing claim through the caller transaction', async () => {
          const committedSerial = `RACECOMMITTED-${Date.now()}`;
          const transactionSerial = `RACEUNCOMMITTED-${Date.now()}`;
          const attemptedSerial = `RACEATTEMPTED-${Date.now()}`;
          const board = await insertRealUuidBoard({
            ownerId: SYSTEM_OWNER_ID,
            serial: committedSerial,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,8',
            name: 'Already Claimed Wall',
          });
          const selected = await boardFor(board.id, board.uuid);
          await db.transaction(async (transaction) => {
            await transaction
              .update(dbSchema.userBoards)
              .set({ serialNumber: transactionSerial })
              .where(eq(dbSchema.userBoards.id, board.id));
            const claimed = await claimSerialForBoard(selected, attemptedSerial, transaction);
            expect(claimed.serialNumber).toBe(transactionSerial);
          });
          expect(await serialOf(board.id)).toBe(transactionSerial);
        });

        it('keeps its caller transaction usable after a duplicate serial claim', async () => {
          const serial = `RACETXDUPE-${Date.now()}`;
          await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,9',
            name: 'Already Bound',
          });
          const board = await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,10',
            name: 'Second Wall',
          });
          const selected = await boardFor(board.id, board.uuid);
          await db.transaction(async (transaction) => {
            const claimed = await claimSerialForBoard(selected, serial, transaction);
            expect(claimed.serialNumber).toBeNull();
            const [updated] = await transaction
              .update(dbSchema.userBoards)
              .set({ name: 'Still Connected' })
              .where(eq(dbSchema.userBoards.id, board.id))
              .returning({ name: dbSchema.userBoards.name });
            expect(updated.name).toBe('Still Connected');
          });
          const [current] = await db
            .select({ name: dbSchema.userBoards.name, serialNumber: dbSchema.userBoards.serialNumber })
            .from(dbSchema.userBoards)
            .where(eq(dbSchema.userBoards.id, board.id));
          expect(current).toEqual({ name: 'Still Connected', serialNumber: null });
        });

        it('keeps the board bound when the owner already has that serial elsewhere', async () => {
          const serial = `RACEDUPE-${Date.now()}`;
          // The per-owner unique index rejects the stamp; binding must still work.
          await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,9',
            name: 'Already Bound',
          });
          const second = await insertRealUuidBoard({
            ownerId: TEST_USER_ID,
            serial: null,
            layoutId: 1,
            sizeId: 10,
            setIds: '2,10',
            name: 'Second Wall',
          });

          const claimed = await claimSerialForBoard(await boardFor(second.id, second.uuid), serial);
          expect(claimed.serialNumber).toBeNull();
          expect(claimed.id).toBe(second.id);
          expect(await serialOf(second.id)).toBeNull();
        });
      });
    });
  });

  describe('resolveBoardForUuid', () => {
    it('resolves the selected named board and stamps proof-of-presence', async () => {
      const boardUuid = uuidv4();
      const slug = `presence-uuid-${Date.now()}`;
      await db.insert(dbSchema.userBoards).values({
        uuid: boardUuid,
        slug: slug,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 4,
        sizeId: 12,
        setIds: '1,2',
        name: 'Named Wall',
        serialNumber: null,
        isPublic: false,
      });

      const resolved = await boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid }, authCtx());

      expect(resolved.boardName).toBe('Named Wall');
      expect(resolved.boardType).toBe('kilter');
      expect(resolved.layoutId).toBe(4);
      expect(await pubsub.hasBoardMembership(String(resolved.boardId), TEST_USER_ID)).toBe(true);
    });

    it('rejects a private board owned by another user', async () => {
      const boardUuid = uuidv4();
      const slug = `presence-private-${Date.now()}`;
      await db.insert(dbSchema.userBoards).values({
        uuid: boardUuid,
        slug: slug,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 4,
        sizeId: 12,
        setIds: '1,2',
        name: 'Private Wall',
        serialNumber: null,
        isPublic: false,
      });

      await expect(boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid }, authCtx())).rejects.toThrow(
        'Board not found',
      );
    });

    it('follows a merged uuid to the active canonical board', async () => {
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const suffix = Date.now().toString(36);
      await db.insert(dbSchema.userBoards).values({
        uuid: canonicalUuid,
        slug: `presence-merged-canonical-${suffix}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 5,
        sizeId: 12,
        setIds: '1,2',
        name: 'Canonical Wall',
        serialNumber: null,
        isPublic: true,
      });
      await db.insert(dbSchema.userBoards).values({
        uuid: loserUuid,
        slug: `presence-merged-loser-${suffix}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 5,
        sizeId: 12,
        setIds: '1,2',
        name: 'Old Wall',
        serialNumber: null,
        isPublic: false,
        deletedAt: new Date(),
        mergedIntoBoardUuid: canonicalUuid,
      });

      const resolved = await boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid: loserUuid }, authCtx());

      expect(resolved.boardName).toBe('Canonical Wall');
      const [canonical] = await db
        .select({ id: dbSchema.userBoards.id })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.uuid, canonicalUuid));
      expect(resolved.boardId).toBe(Number((canonical as { id: number }).id));
      expect(await pubsub.hasBoardMembership(String(resolved.boardId), TEST_USER_ID)).toBe(true);
    });

    it('checks privacy on the canonical board after following a tombstone', async () => {
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const suffix = Date.now().toString(36);
      await db.insert(dbSchema.userBoards).values({
        uuid: canonicalUuid,
        slug: `presence-private-canonical-${suffix}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 6,
        sizeId: 12,
        setIds: '1,2',
        name: 'Private Canonical',
        serialNumber: null,
        isPublic: false,
      });
      await db.insert(dbSchema.userBoards).values({
        uuid: loserUuid,
        slug: `presence-private-loser-${suffix}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 6,
        sizeId: 12,
        setIds: '1,2',
        name: 'Owned Old Wall',
        serialNumber: null,
        isPublic: true,
        deletedAt: new Date(),
        mergedIntoBoardUuid: canonicalUuid,
      });

      await expect(
        boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid: loserUuid }, authCtx()),
      ).rejects.toThrow('Board not found');
      await expect(
        boardPresenceMutations.resolveBoardForUuid(
          undefined,
          { boardUuid: loserUuid },
          authCtx({ isAuthenticated: false, userId: undefined }),
        ),
      ).rejects.toThrow('Board not found');

      const resolvedForOwner = await boardPresenceMutations.resolveBoardForUuid(
        undefined,
        { boardUuid: loserUuid },
        authCtx({ userId: SECOND_USER_ID }),
      );
      expect(resolvedForOwner.boardName).toBe('Private Canonical');
    });

    it('rejects a board uuid that does not exist', async () => {
      await expect(
        boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid: uuidv4() }, authCtx()),
      ).rejects.toThrow('Board not found');
    });
  });

  describe('allocateBoardPresenceSeq', () => {
    it('reserves above both the durable event floor and prior reservations without Redis', async () => {
      const boardUuid = uuidv4();
      const slug = `presence-seq-authority-${Date.now()}`;
      const [inserted] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: boardUuid,
          slug: slug,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 7,
          sizeId: 12,
          setIds: '1,2',
          name: 'Sequence Wall',
          serialNumber: null,
          isPublic: false,
          presenceSeq: 25,
        })
        .returning({ id: dbSchema.userBoards.id });
      const boardId = Number((inserted as { id: number }).id);
      await db.insert(dbSchema.boardClimbEvents).values({
        boardId: boardId,
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        seq: 40,
        confirmedAt: new Date().toISOString(),
      });

      expect(await allocateBoardPresenceSeq(boardId, 3)).toBe(41);
      expect(await allocateBoardPresenceSeq(boardId, 3)).toBe(42);

      const [row] = await db
        .select({ presence_seq: dbSchema.userBoards.presenceSeq })
        .from(dbSchema.userBoards)
        .where(eq(dbSchema.userBoards.id, boardId));
      expect(Number((row as { presence_seq: number }).presence_seq)).toBe(42);
    });

    it('fails closed for a merged-away board', async () => {
      const boardUuid = uuidv4();
      const slug = `presence-seq-deleted-${Date.now()}`;
      const [inserted] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: boardUuid,
          slug: slug,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 8,
          sizeId: 12,
          setIds: '1,2',
          name: 'Merged Sequence Wall',
          serialNumber: null,
          isPublic: false,
        })
        .returning({ id: dbSchema.userBoards.id });
      const boardId = Number((inserted as { id: number }).id);
      await db.update(dbSchema.userBoards).set({ deletedAt: new Date() }).where(eq(dbSchema.userBoards.id, boardId));

      await expect(allocateBoardPresenceSeq(boardId, 1)).rejects.toThrow('Board not found');
    });

    it('does not insert a durable event after a waiting board is tombstoned', async () => {
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const suffix = Date.now().toString(36);
      const [canonical] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: canonicalUuid,
          slug: `presence-seq-race-canonical-${suffix}`,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 9,
          sizeId: 12,
          setIds: '1,2',
          name: 'Sequence Survivor',
          serialNumber: null,
          isPublic: false,
        })
        .returning({ id: dbSchema.userBoards.id });
      const [loser] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: loserUuid,
          slug: `presence-seq-race-loser-${suffix}`,
          ownerId: SECOND_USER_ID,
          boardType: 'kilter',
          layoutId: 9,
          sizeId: 12,
          setIds: '1,2',
          name: 'Sequence Loser',
          serialNumber: null,
          isPublic: false,
        })
        .returning({ id: dbSchema.userBoards.id });
      const canonicalId = Number((canonical as { id: number }).id);
      const loserId = Number((loser as { id: number }).id);

      let confirmRowsLocked = () => {};
      const rowsLocked = new Promise<void>((resolve) => {
        confirmRowsLocked = () => resolve();
      });
      let allowMergeCommit = () => {};
      const mayCommit = new Promise<void>((resolve) => {
        allowMergeCommit = () => resolve();
      });
      const merge = db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM user_boards WHERE id IN (${canonicalId}, ${loserId}) FOR UPDATE`);
        confirmRowsLocked();
        await mayCommit;
        await tx.execute(sql`
          UPDATE user_boards
             SET deleted_at = now(), merged_into_board_uuid = ${canonicalUuid}
           WHERE id = ${loserId}
        `);
      });

      await rowsLocked;
      const persistenceResult = reserveAndPersistBoardClimbEvent(
        {
          boardId: loserId,
          boardType: 'kilter',
          climbUuid: TEST_CLIMB_UUID,
          angle: 40,
          userId: TEST_USER_ID,
          sessionId: null,
          frames: 'p1145r12',
          name: 'Real Catalog Climb',
          grade: 'V5',
          setter: 'setter-bob',
        },
        1,
      ).then(
        () => null,
        (error: unknown) => error,
      );
      // Let the allocator reach the row lock, then commit the tombstone. Its
      // UPDATE resumes against the now-deleted row and returns no reservation.
      await Promise.resolve();
      allowMergeCommit();
      await merge;
      const persistenceError = await persistenceResult;
      expect(persistenceError).toBeInstanceOf(GraphQLError);
      expect((persistenceError as Error).message).toBe('Board not found');

      const [eventCount] = await db
        .select({ count: count() })
        .from(dbSchema.boardClimbEvents)
        .where(eq(dbSchema.boardClimbEvents.boardId, loserId));
      expect(Number((eventCount as { count: number }).count)).toBe(0);
    });
  });

  describe('reportBoardClimb', () => {
    let serialCounter = 0;
    async function makeBoard(): Promise<number> {
      // BoardSerialSchema caps at 32 chars and forbids dots, so keep it short
      // and alphanumeric-with-hyphens.
      const serial = `RPT-${Date.now().toString(36)}-${serialCounter++}`;
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );
      return resolved.boardId;
    }

    it('derives display metadata and sender identity server-side without leaking the raw serial', async () => {
      const boardId = await makeBoard();
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => received.push(event));

      // A malicious client can send plausible but fake display fields. The
      // published payload must use catalog fields + server profile instead.
      const spoofedClimb = makeQueueItemInput({
        name: 'Fake Client Name',
        frames: 'fake-client-frames',
        setter_username: 'fake-setter',
        difficulty: 'V900',
      });
      const ok = await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: spoofedClimb, angle: 45 },
        authCtx(),
      );
      expect(ok).toBe(true);

      // The first send also hands off the connection holder, so the feed carries
      // a BoardConnectionChanged alongside the BoardClimbSet — assert on the
      // climb event specifically.
      const climbSets = received.filter((event): event is BoardClimbSet => event.__typename === 'BoardClimbSet');
      expect(climbSets).toHaveLength(1);
      const event = climbSets[0];
      expect(event.__typename).toBe('BoardClimbSet');
      expect(event.climb.sentByDisplayName).toBe(SENDER_DISPLAY_NAME);
      expect(event.climb.sentByAvatarUrl).toBe(SENDER_AVATAR_URL);
      expect(event.climb.sentByUserId).toBe(TEST_USER_ID);
      expect(event.climb.climbUuid).toBe(TEST_CLIMB_UUID);
      expect(event.climb.name).toBe('Real Catalog Climb');
      expect(event.climb.frames).toBe('p1145r12');
      expect(event.climb.setter).toBeNull();
      expect(event.climb.grade).toBe('V6');
      expect(event.climb.gradeColor).toBe(getGradeColor('V6'));
      expect(event.climb.angle).toBe(45);
      expect(event.climb.seq).toBeGreaterThan(0);
      expect(JSON.stringify(received)).not.toContain('Fake Client Name');
      unsubscribe();
    });

    it('keeps the raw serial out of resolved-board and board-presence payloads', async () => {
      const serial = `PRIV-${Date.now()}`;
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(resolved.boardId), (event) =>
        received.push(event),
      );

      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId: resolved.boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx(),
      );

      expect(JSON.stringify(resolved)).not.toContain(serial);
      expect(JSON.stringify(received)).not.toContain(serial);
      unsubscribe();
    });

    it('rejects an unknown climbUuid (not in the catalog)', async () => {
      const boardId = await makeBoard();
      const bogus = makeQueueItemInput({ uuid: 'does-not-exist-uuid' });
      await expect(
        boardPresenceMutations.reportBoardClimb(undefined, { boardId, climb: bogus, angle: 40 }, authCtx()),
      ).rejects.toThrow('Unknown climb');
    });

    it('rejects single-climb presence reports for Quantum Board', async () => {
      const [insertedBoard] = await db.execute(sql`
        INSERT INTO user_boards
          (uuid, slug, owner_id, board_type, layout_id, size_id, set_ids, name, serial_number, is_public)
        VALUES
          (${uuidv4()}, ${`presence-quantum-${Date.now()}`}, ${TEST_USER_ID}, 'quantum', 9101, 9201, '1',
           'Quantum Wall', null, true)
        RETURNING id
      `);
      const boardId = Number((insertedBoard as { id: number }).id);
      await pubsub.stampBoardMembership(String(boardId), TEST_USER_ID);
      const commitBoardClimb = vi.spyOn(pubsub, 'commitBoardClimb');

      await expect(
        boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx(),
        ),
      ).rejects.toMatchObject({
        message: 'Quantum Board presence must be reported with board layers',
        extensions: { code: 'BAD_USER_INPUT' },
      });
      expect(commitBoardClimb).not.toHaveBeenCalled();
    });

    it('accepts a negative board angle (Aurora boards support negative tilt) and publishes it verbatim', async () => {
      // reportBoardClimb fires on EVERY climb-light event from a connected/kiosk
      // board, so a negative-tilt board (e.g. -5°) must not error here. There's
      // no board_climb_stats row at -5° for TEST_CLIMB_UUID, so the grade join
      // simply misses (grade: null) rather than rejecting the report.
      const boardId = await makeBoard();
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => received.push(event));

      const ok = await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: -5 },
        authCtx(),
      );
      expect(ok).toBe(true);

      const climbSet = received.find((event): event is BoardClimbSet => event.__typename === 'BoardClimbSet');
      expect(climbSet).toBeDefined();
      expect(climbSet!.climb.angle).toBe(-5);
      expect(climbSet!.climb.grade).toBeNull();
      expect(climbSet!.climb.gradeColor).toBeNull();
      unsubscribe();
    });

    it('rejects angle -91 (outside the -90..90 board-tilt range) before touching the board', async () => {
      const boardId = await makeBoard();
      await expect(
        boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: -91 },
          authCtx(),
        ),
      ).rejects.toThrow();
    });

    it('accepts a negative climb.angle (ClimbInputSchema) as the fallback when no top-level angle is sent', async () => {
      // ReportBoardClimbInputSchema.climb extends ClimbInputSchema — this proves
      // ITS angle bound (not just BoardPresenceAngleSchema's) accepts negative
      // tilt: the top-level `angle` arg is omitted, so effectiveAngle falls back
      // to validatedClimb.climb.angle.
      const boardId = await makeBoard();
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => received.push(event));

      const ok = await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput({ angle: -5 }) },
        authCtx(),
      );
      expect(ok).toBe(true);

      const climbSet = received.find((event): event is BoardClimbSet => event.__typename === 'BoardClimbSet');
      expect(climbSet).toBeDefined();
      expect(climbSet!.climb.angle).toBe(-5);
      unsubscribe();
    });

    it('rejects a report from a user who never connected to the board (proof-of-presence)', async () => {
      // makeBoard() resolves as TEST_USER_ID, stamping that user's membership.
      // A different authenticated user who never connected must not be able to
      // inject onto this board's feed even if they guess the boardId.
      const boardId = await makeBoard();
      await expect(
        boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx({ userId: SECOND_USER_ID }),
        ),
      ).rejects.toThrow('Not connected to this board');
    });

    it('accepts an anonymous report once the anon emitter is a board member', async () => {
      // Board presence is auth-optional: an anonymous client binds an existing
      // shared board (stamping its conn:-keyed membership) and may then report.
      // Identity is null (no profile to derive from) — clients render a "?".
      const config = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' };
      // A logged-in user creates the shared feed first (anon can't mint boards).
      await boardPresenceMutations.resolveBoardForConfig(undefined, config, authCtx());
      const anonCtx = authCtx({ isAuthenticated: false, userId: undefined });
      const resolved = await boardPresenceMutations.resolveBoardForConfig(undefined, config, anonCtx);
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(resolved.boardId), (event) =>
        received.push(event),
      );

      const ok = await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId: resolved.boardId, climb: makeQueueItemInput(), angle: 40 },
        anonCtx,
      );
      expect(ok).toBe(true);

      const climbSet = received.find((event): event is BoardClimbSet => event.__typename === 'BoardClimbSet');
      expect(climbSet).toBeDefined();
      expect(climbSet!.climb.climbUuid).toBe(TEST_CLIMB_UUID);
      // Anonymous emitter → null attribution (no user profile, no profile link).
      expect(climbSet!.climb.sentByDisplayName).toBeNull();
      expect(climbSet!.climb.sentByAvatarUrl).toBeNull();
      expect(climbSet!.climb.sentByUserId).toBeNull();
      unsubscribe();
    });

    it('rejects an anonymous report when the anon emitter never resolved the board', async () => {
      // A different anon connection (no membership stamp) can't inject onto a
      // board it never resolved, even if it guesses the id.
      const boardId = await makeBoard();
      await expect(
        boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx({ isAuthenticated: false, userId: undefined }),
        ),
      ).rejects.toThrow('Not connected to this board');
    });

    it('enriches durable boardHistory rows with the sender profile and a profile-linkable user id', async () => {
      // board_climb_events stores only userId; the resolver joins users +
      // user_profiles so history rows carry the same identity (and the user id the
      // avatar links to) as the live feed, instead of the old null attribution.
      const boardId = await makeBoard();
      const seq = await pubsub.nextBoardSeq(String(boardId));
      await db.insert(dbSchema.boardClimbEvents).values({
        boardId,
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        userId: TEST_USER_ID,
        sessionId: null,
        seq,
        frames: 'p1145r12',
        name: 'Real Catalog Climb',
        grade: 'V6',
        setter: null,
        confirmedAt: new Date().toISOString(),
      });

      const history = await boardPresenceQueries.boardHistory(undefined, { boardId }, authCtx());
      const row = history.find((entry) => entry.seq === seq);

      expect(row).toBeDefined();
      expect(row!.sentByUserId).toBe(TEST_USER_ID);
      expect(row!.sentByDisplayName).toBe(SENDER_DISPLAY_NAME);
      expect(row!.sentByAvatarUrl).toBe(SENDER_AVATAR_URL);
      expect(row!.gradeColor).toBe(getGradeColor('V6'));
    });

    // The connection-holder hand-off broadcast is Redis-only (see the
    // "board-presence connection holder" describe at the end of the file, which
    // initialises pubsub Redis and asserts the BoardConnectionChanged payload).
    // In the local-only mode this describe runs in, holder events don't fire.
  });

  describe('boardClimbRecentSenders', () => {
    let serialCounter = 0;

    async function makeBoard(): Promise<number> {
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        {
          serial: `SENDERS-${Date.now().toString(36)}-${serialCounter++}`,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
        },
        authCtx(),
      );
      return resolved.boardId;
    }

    function tick({
      uuid,
      userId,
      boardId,
      climbUuid = TEST_CLIMB_UUID,
      angle = 40,
      status = 'send',
      climbedAt,
    }: {
      uuid: string;
      userId: string;
      boardId: number;
      climbUuid?: string;
      angle?: number;
      status?: 'flash' | 'send' | 'attempt';
      climbedAt: string;
    }): typeof dbSchema.boardseshTicks.$inferInsert {
      return {
        uuid,
        userId,
        boardId,
        boardType: 'kilter',
        climbUuid,
        angle,
        status,
        climbedAt,
      };
    }

    it('returns each latest successful sender newest-first across canonical and alias UUIDs', async () => {
      const boardId = await makeBoard();
      const otherBoard = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        { boardType: 'kilter', layoutId: 2, sizeId: 20, setIds: '5,6' },
        authCtx(),
      );
      const oldest = '2026-07-01T10:00:00.000Z';
      const secondLatest = '2026-07-02T10:00:00.000Z';
      const latest = '2026-07-03T10:00:00.000Z';
      const excludedLatest = '2026-07-04T10:00:00.000Z';

      await db.insert(dbSchema.boardseshTicks).values([
        tick({ uuid: `recent-old-${Date.now()}`, userId: TEST_USER_ID, boardId, climbedAt: oldest }),
        tick({
          uuid: `recent-alias-${Date.now()}`,
          userId: TEST_USER_ID,
          boardId,
          climbUuid: ALIAS_TEST_CLIMB_UUID,
          status: 'flash',
          climbedAt: latest,
        }),
        tick({ uuid: `recent-second-${Date.now()}`, userId: SECOND_USER_ID, boardId, climbedAt: secondLatest }),
        tick({
          uuid: `recent-attempt-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardId,
          status: 'attempt',
          climbedAt: excludedLatest,
        }),
        tick({
          uuid: `recent-other-angle-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardId,
          angle: 45,
          climbedAt: excludedLatest,
        }),
        tick({
          uuid: `recent-other-climb-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardId,
          climbUuid: OTHER_TEST_CLIMB_UUID,
          climbedAt: excludedLatest,
        }),
        tick({
          uuid: `recent-other-board-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardId: otherBoard.boardId,
          climbedAt: excludedLatest,
        }),
      ]);

      const senders = await boardPresenceQueries.boardClimbRecentSenders(
        undefined,
        { boardId, climbUuid: ALIAS_TEST_CLIMB_UUID, angle: 40 },
        authCtx(),
      );

      expect(senders).toEqual([
        {
          userId: TEST_USER_ID,
          displayName: SENDER_DISPLAY_NAME,
          avatarUrl: SENDER_AVATAR_URL,
          lastSentAt: latest,
        },
        {
          userId: SECOND_USER_ID,
          displayName: 'Second Sender',
          avatarUrl: null,
          lastSentAt: secondLatest,
        },
      ]);

      await expect(
        boardPresenceQueries.boardClimbRecentSenders(
          undefined,
          { boardId, climbUuid: TEST_CLIMB_UUID, angle: 40 },
          authCtx(),
        ),
      ).resolves.toEqual(senders);
    });

    it('caps the byline at the five latest distinct senders', async () => {
      const boardId = await makeBoard();
      await db.insert(dbSchema.users).values(
        RECENT_SENDER_TEST_USER_IDS.map((userId, index) => ({
          id: userId,
          email: `${userId}@example.test`,
          name: `Recent sender ${index + 1}`,
        })),
      );
      const ticks = RECENT_SENDER_TEST_USER_IDS.map((userId, index) =>
        tick({
          uuid: `recent-cap-${index}-${Date.now()}`,
          userId,
          boardId,
          climbedAt: new Date(Date.UTC(2026, 6, 1, index)).toISOString(),
        }),
      );
      await db.insert(dbSchema.boardseshTicks).values(ticks);

      const senders = await boardPresenceQueries.boardClimbRecentSenders(
        undefined,
        { boardId, climbUuid: TEST_CLIMB_UUID, angle: 40 },
        authCtx(),
      );

      expect(senders.map((sender) => sender.userId)).toEqual([...RECENT_SENDER_TEST_USER_IDS].reverse().slice(0, 5));
    });

    it('matches only the canonical UUID when a climb has no aliases', async () => {
      // The alias fan-out is an `inArray` over a subquery. When that subquery is
      // empty the OR must degrade to the canonical equality alone — not match
      // every row on the board.
      const boardId = await makeBoard();
      const climbedAt = '2026-07-05T10:00:00.000Z';

      await db.insert(dbSchema.boardseshTicks).values([
        tick({
          uuid: `no-alias-target-${Date.now()}`,
          userId: TEST_USER_ID,
          boardId,
          climbUuid: OTHER_TEST_CLIMB_UUID,
          climbedAt,
        }),
        tick({
          uuid: `no-alias-decoy-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardId,
          climbUuid: TEST_CLIMB_UUID,
          climbedAt,
        }),
      ]);

      const senders = await boardPresenceQueries.boardClimbRecentSenders(
        undefined,
        { boardId, climbUuid: OTHER_TEST_CLIMB_UUID, angle: 40 },
        authCtx(),
      );

      expect(senders.map((sender) => sender.userId)).toEqual([TEST_USER_ID]);
    });

    it('rejects a blank climb UUID before querying ticks', async () => {
      const boardId = await makeBoard();
      await expect(
        boardPresenceQueries.boardClimbRecentSenders(undefined, { boardId, climbUuid: '   ', angle: 40 }, authCtx()),
      ).rejects.toThrow('Climb UUID cannot be empty');
    });

    it('rejects every angle no tick could have been written at', async () => {
      // The args schema tracks SaveTickInputSchema: -5..90 plus the per-board
      // negative-tilt check. An angle outside that can never match a stored
      // tick, so it is a client bug and fails loudly instead of reading as a
      // quiet wall. `makeBoard` builds a kilter board, which routes no negative
      // angle at all — hence -5 is rejected here but accepted for grasshopper
      // in the case below.
      const boardId = await makeBoard();
      for (const angle of [91, -6, -5]) {
        await expect(
          boardPresenceQueries.boardClimbRecentSenders(
            undefined,
            { boardId, climbUuid: TEST_CLIMB_UUID, angle },
            authCtx(),
          ),
        ).rejects.toThrow('Invalid recent senders');
      }
    });

    it('accepts a negative board angle on the board that routes one', async () => {
      // Grasshopper's -5 slab is the one negative angle any board takes, and
      // its ticks carry that angle — clamping the schema to 0 would leave those
      // walls permanently without a byline.
      const grasshopper = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        { boardType: 'grasshopper', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );
      await expect(
        boardPresenceQueries.boardClimbRecentSenders(
          undefined,
          { boardId: grasshopper.boardId, climbUuid: TEST_CLIMB_UUID, angle: -5 },
          authCtx(),
        ),
      ).resolves.toEqual([]);
    });

    it('returns no senders for a valid angle nobody has ticked', async () => {
      // 90 is inside the write range, so this is a genuinely empty result, not
      // a rejection — the distinction the two cases above turn on.
      const boardId = await makeBoard();
      await expect(
        boardPresenceQueries.boardClimbRecentSenders(
          undefined,
          { boardId, climbUuid: TEST_CLIMB_UUID, angle: 90 },
          authCtx(),
        ),
      ).resolves.toEqual([]);
    });
  });

  describe('boardNowPlaying subscription', () => {
    it('eager-subscribes (awaits the channel) before the first reported climb is delivered', async () => {
      const boardId = await (async () => {
        const resolved = await boardPresenceMutations.resolveBoardForSerial(
          undefined,
          { serial: `SUB-${Date.now()}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
          authCtx(),
        );
        return resolved.boardId;
      })();

      // The managed iterator starts Redis setup on its first next() call.
      const iterator = boardPresenceSubscriptions.boardNowPlaying.subscribe(undefined, { boardId }, authCtx());

      // Prime the iterator: kick off the first next() (this runs up to the
      // first `yield`, establishing the subscription) then report a climb.
      const nextPromise = iterator.next();
      handleLater(nextPromise);
      // Give the eager subscribe a tick to settle.
      await new Promise((r) => setTimeout(r, 50));

      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 30 },
        authCtx(),
      );

      const result = await nextPromise;
      expect(result.done).toBe(false);
      const payload = result.value as { boardNowPlaying: BoardClimbSet };
      expect(payload.boardNowPlaying.__typename).toBe('BoardClimbSet');
      expect(payload.boardNowPlaying.climb.climbUuid).toBe(TEST_CLIMB_UUID);
      expect(payload.boardNowPlaying.climb.angle).toBe(30);

      await iterator.return?.(undefined);
    });
  });

  describe('saveTick board stamping', () => {
    function baseTickInput(overrides: Record<string, unknown> = {}) {
      return {
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        quality: null,
        difficulty: 17,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date().toISOString(),
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        ...overrides,
      };
    }

    async function createSecondUserSharedBoard(): Promise<number> {
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: `TICK-${Date.now()}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx({ userId: SECOND_USER_ID }),
      );
      return resolved.boardId;
    }

    async function createOwnConfigBoard(): Promise<number> {
      const slug = `own-config-${Date.now()}`;
      const [row] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: `uuid-${slug}`,
          slug: slug,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Own Config',
          serialNumber: null,
        })
        .returning({ id: dbSchema.userBoards.id });
      return Number((row as { id: number }).id);
    }

    async function latestTickBoardId(): Promise<number | null> {
      const [row] = await db
        .select({ board_id: dbSchema.boardseshTicks.boardId })
        .from(dbSchema.boardseshTicks)
        .where(eq(dbSchema.boardseshTicks.userId, TEST_USER_ID))
        .orderBy(desc(dbSchema.boardseshTicks.createdAt))
        .limit(1);
      return row ? Number((row as { board_id: number | null }).board_id) : null;
    }

    it('stamps a valid explicit presence boardId over the caller config board', async () => {
      const sharedBoardId = await createSecondUserSharedBoard();
      const ownBoardId = await createOwnConfigBoard();

      await tickMutations.saveTick(undefined, { input: baseTickInput({ boardId: sharedBoardId }) }, authCtx());

      expect(await latestTickBoardId()).toBe(sharedBoardId);
      expect(await latestTickBoardId()).not.toBe(ownBoardId);
    });

    it('falls back to config resolution for nonexistent or mismatched explicit boardIds', async () => {
      const ownBoardId = await createOwnConfigBoard();
      const tensionBoard = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        { boardType: 'tension', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );

      await tickMutations.saveTick(undefined, { input: baseTickInput({ boardId: 999_999_999 }) }, authCtx());
      expect(await latestTickBoardId()).toBe(ownBoardId);

      await db.delete(dbSchema.boardseshTicks).where(eq(dbSchema.boardseshTicks.userId, TEST_USER_ID));
      await tickMutations.saveTick(undefined, { input: baseTickInput({ boardId: tensionBoard.boardId }) }, authCtx());
      expect(await latestTickBoardId()).toBe(ownBoardId);
    });

    it('replays an offline tick with a merged boardUuid onto the surviving board', async () => {
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const tickUuid = uuidv4();
      const [canonical] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: canonicalUuid,
          slug: `tick-uuid-canonical-${suffix}`,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Tick UUID survivor',
          serialNumber: `TICK-UUID-${suffix}`,
          isPublic: true,
        })
        .returning({ id: dbSchema.userBoards.id });
      await db.insert(dbSchema.userBoards).values({
        uuid: loserUuid,
        slug: `tick-uuid-loser-${suffix}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Tick UUID loser',
        serialNumber: `TICK-UUID-${suffix}`,
        isPublic: false,
        deletedAt: new Date(),
        mergedIntoBoardUuid: canonicalUuid,
      });
      const canonicalId = Number((canonical as { id: number }).id);

      const saved = (await tickMutations.saveTick(
        undefined,
        { input: baseTickInput({ uuid: tickUuid, boardUuid: loserUuid }) },
        authCtx(),
      )) as { boardId: number | null };

      expect(saved.boardId).toBe(canonicalId);
      const [persistedTick] = await db
        .select({ board_id: dbSchema.boardseshTicks.boardId })
        .from(dbSchema.boardseshTicks)
        .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
      expect(Number((persistedTick as { board_id: number }).board_id)).toBe(canonicalId);
    });

    it('logs merged_into_unreadable_survivor when a merge lands on another owner board the climber cannot read', async () => {
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const tickUuid = uuidv4();
      await db.insert(dbSchema.userBoards).values({
        uuid: canonicalUuid,
        slug: `tick-unreadable-canonical-${suffix}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Tick unreadable survivor',
        serialNumber: `TICK-UNREADABLE-${suffix}`,
        isPublic: false,
      });
      await db.insert(dbSchema.resourcePrivacy).values({
        kind: 'board',
        resourceId: canonicalUuid,
        ownerId: SECOND_USER_ID,
        audience: 'invite_only',
      });
      await db.insert(dbSchema.userBoards).values({
        uuid: loserUuid,
        slug: `tick-unreadable-loser-${suffix}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Tick unreadable loser',
        serialNumber: `TICK-UNREADABLE-${suffix}`,
        isPublic: false,
        deletedAt: new Date(),
        mergedIntoBoardUuid: canonicalUuid,
      });
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      try {
        const saved = (await tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ uuid: tickUuid, boardUuid: loserUuid }) },
          authCtx(),
        )) as { boardId: number | null };

        expect(saved.boardId).toBeNull();
        const [persistedTick] = await db
          .select({ board_id: dbSchema.boardseshTicks.boardId })
          .from(dbSchema.boardseshTicks)
          .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
        expect((persistedTick as { board_id: number | null }).board_id).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith(
          '[saveTick] Board association became unavailable; saving tick without board association',
          expect.objectContaining({
            tickUuid,
            reason: 'merged_into_unreadable_survivor',
            boardAssociationSource: 'boardUuid',
          }),
        );
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('logs merged_survivor_does_not_fit when a merge lands on a readable board the climb no longer fits', async () => {
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const tickUuid = uuidv4();
      await db.insert(dbSchema.userBoards).values({
        uuid: canonicalUuid,
        slug: `tick-unfit-canonical-${suffix}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 2,
        sizeId: 10,
        setIds: '1,2',
        name: 'Tick unfit survivor',
        serialNumber: `TICK-UNFIT-${suffix}`,
        isPublic: true,
      });
      await db.insert(dbSchema.userBoards).values({
        uuid: loserUuid,
        slug: `tick-unfit-loser-${suffix}`,
        ownerId: TEST_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Tick unfit loser',
        serialNumber: `TICK-UNFIT-${suffix}`,
        isPublic: false,
        deletedAt: new Date(),
        mergedIntoBoardUuid: canonicalUuid,
      });
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      try {
        const saved = (await tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ uuid: tickUuid, boardUuid: loserUuid }) },
          authCtx(),
        )) as { boardId: number | null };

        expect(saved.boardId).toBeNull();
        const [persistedTick] = await db
          .select({ board_id: dbSchema.boardseshTicks.boardId })
          .from(dbSchema.boardseshTicks)
          .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
        expect((persistedTick as { board_id: number | null }).board_id).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith(
          '[saveTick] Board association became unavailable; saving tick without board association',
          expect.objectContaining({
            tickUuid,
            reason: 'merged_survivor_does_not_fit',
            boardAssociationSource: 'boardUuid',
          }),
        );
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('keeps an ordinary soft-deleted boardUuid unassociated without config fallback or warning', async () => {
      const ownBoardId = await createOwnConfigBoard();
      const staleBoardUuid = uuidv4();
      const tickUuid = uuidv4();
      await db.insert(dbSchema.userBoards).values({
        uuid: staleBoardUuid,
        slug: `tick-plain-deleted-${Date.now()}`,
        ownerId: SECOND_USER_ID,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
        name: 'Plain deleted tick board',
        isPublic: false,
        deletedAt: new Date(),
        mergedIntoBoardUuid: null,
      });
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);

      const saved = (await tickMutations.saveTick(
        undefined,
        { input: baseTickInput({ uuid: tickUuid, boardUuid: staleBoardUuid }) },
        authCtx(),
      )) as { boardId: number | null };

      expect(saved.boardId).toBeNull();
      expect(saved.boardId).not.toBe(ownBoardId);
      const [persistedTick] = await db
        .select({ board_id: dbSchema.boardseshTicks.boardId })
        .from(dbSchema.boardseshTicks)
        .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
      expect((persistedTick as { board_id: number | null }).board_id).toBeNull();
      expect(warnSpy).not.toHaveBeenCalledWith(
        '[saveTick] Board association became unavailable; saving tick without board association',
        expect.anything(),
      );
    });

    it('routes a tick that waited behind serial dedupe onto the surviving board', async () => {
      const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const serial = `TICK-MERGE-${suffix}`.toUpperCase();
      const canonicalUuid = uuidv4();
      const loserUuid = uuidv4();
      const tickUuid = uuidv4();
      const [canonical] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: canonicalUuid,
          slug: `tick-merge-canonical-${suffix}`,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Tick survivor',
          serialNumber: serial,
          isPublic: true,
        })
        .returning({ id: dbSchema.userBoards.id });
      const [loser] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: loserUuid,
          slug: `tick-merge-loser-${suffix}`,
          ownerId: SECOND_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Tick loser',
          serialNumber: serial,
          isPublic: true,
        })
        .returning({ id: dbSchema.userBoards.id });
      const canonicalId = Number((canonical as { id: number }).id);
      const loserId = Number((loser as { id: number }).id);
      const mergeReady = createValueBarrier<number>();
      const releaseMerge = createBarrier();
      let mergePromise: Promise<void> | undefined;
      let savePromise: ReturnType<typeof tickMutations.saveTick> | undefined;

      try {
        mergePromise = db.transaction(async (transaction) => {
          const [session] = await transaction.execute(sql`SELECT pg_backend_pid() AS pid`);
          await transaction.execute(sql`
            SELECT id
              FROM user_boards
             WHERE id IN (${canonicalId}, ${loserId})
             ORDER BY id
             FOR UPDATE
          `);
          // Match the maintenance ordering: the one-time repoint happens before
          // the loser is tombstoned. A save that only relies on its FK lock can
          // otherwise resume after commit and miss this UPDATE forever.
          await transaction.execute(sql`
            UPDATE boardsesh_ticks SET board_id = ${canonicalId} WHERE board_id = ${loserId}
          `);
          await transaction.execute(sql`
            UPDATE user_boards
               SET deleted_at = now(), merged_into_board_uuid = ${canonicalUuid}
             WHERE id = ${loserId}
          `);
          mergeReady.release(Number((session as { pid: number }).pid));
          await releaseMerge.promise;
        });
        handleLater(mergePromise);
        const mergePid = await mergeReady.promise;

        savePromise = tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ uuid: tickUuid, boardId: loserId }) },
          authCtx(),
        );
        handleLater(savePromise);
        await waitForSessionBlockedBy(mergePid);

        releaseMerge.release();
        await mergePromise;
        const saved = (await savePromise) as { boardId: number | null };
        expect(saved.boardId).toBe(canonicalId);

        const [lateTick] = await db
          .select({ board_id: dbSchema.boardseshTicks.boardId })
          .from(dbSchema.boardseshTicks)
          .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
        expect(Number((lateTick as { board_id: number }).board_id)).toBe(canonicalId);
      } finally {
        releaseMerge.release();
        await Promise.allSettled([mergePromise, savePromise]);
      }
    });

    it('keeps a tick when its explicit board is deleted while canonicalisation waits', async () => {
      const boardId = await createSecondUserSharedBoard();
      const tickUuid = uuidv4();
      const deleteReady = createValueBarrier<number>();
      const releaseDelete = createBarrier();
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      let deletePromise: Promise<void> | undefined;
      let savePromise: ReturnType<typeof tickMutations.saveTick> | undefined;

      try {
        deletePromise = db.transaction(async (transaction) => {
          const [session] = await transaction.execute(sql`SELECT pg_backend_pid() AS pid`);
          await transaction.execute(sql`SELECT id FROM user_boards WHERE id = ${boardId} FOR UPDATE`);
          deleteReady.release(Number((session as { pid: number }).pid));
          await releaseDelete.promise;
          await transaction.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${boardId}`);
        });
        handleLater(deletePromise);
        const deletePid = await deleteReady.promise;

        savePromise = tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ uuid: tickUuid, boardId }) },
          authCtx(),
        );
        handleLater(savePromise);
        await waitForSessionBlockedBy(deletePid);

        releaseDelete.release();
        await deletePromise;

        const saved = (await savePromise) as { boardId: number | null };
        expect(saved.boardId).toBeNull();

        const [persistedTick] = await db
          .select({ board_id: dbSchema.boardseshTicks.boardId })
          .from(dbSchema.boardseshTicks)
          .where(eq(dbSchema.boardseshTicks.uuid, tickUuid));
        expect((persistedTick as { board_id: number | null }).board_id).toBeNull();
        expect(warnSpy).toHaveBeenCalledWith(
          '[saveTick] Board association became unavailable; saving tick without board association',
          expect.objectContaining({
            tickUuid,
            userId: TEST_USER_ID,
            requestedBoardId: boardId,
            reason: 'canonical_missing',
            boardAssociationSource: 'explicitBoardId',
          }),
        );
      } finally {
        releaseDelete.release();
        await Promise.allSettled([deletePromise, savePromise]);
        warnSpy.mockRestore();
      }
    });

    type ExplainPlanNode = {
      'Relation Name'?: string;
      Alias?: string;
      'Index Name'?: string;
      Filter?: string;
      'Index Cond'?: string;
      'Recheck Cond'?: string;
      Plans?: ExplainPlanNode[];
    };

    const flattenPlan = (node: ExplainPlanNode): ExplainPlanNode[] => [
      node,
      ...(node.Plans ?? []).flatMap(flattenPlan),
    ];

    // True when every scan of the candidate `active_board` side keeps the
    // active-row predicate, either through a partial index that requires
    // `deleted_at IS NULL` (passed in, read from pg_index) or through a
    // scan-level condition that carries it.
    const activeBoardScansKeepActiveRowPredicate = (
      root: ExplainPlanNode,
      activeRowPartialIndexes: ReadonlySet<string>,
    ): boolean => {
      const nodes = flattenPlan(root);
      const activeBoardScans = nodes.filter(
        (node) => node['Relation Name'] === 'user_boards' && node.Alias === 'active_board',
      );
      if (activeBoardScans.length === 0) return false;
      return activeBoardScans.every((scan) => {
        const usesPartialIndex = flattenPlan(scan).some(
          (node) => node['Index Name'] !== undefined && activeRowPartialIndexes.has(node['Index Name']),
        );
        const carriesPredicate = [scan.Filter, scan['Index Cond'], scan['Recheck Cond']].some((condition) =>
          condition?.includes('deleted_at IS NULL'),
        );
        return usesPartialIndex || carriesPredicate;
      });
    };

    it('keeps the active-row predicate on the serial-cluster candidate scan', async () => {
      const sharedBoardId = await createSecondUserSharedBoard();
      // Every partial index on user_boards that implies the active-row
      // predicate. Read from the catalog so a new or renamed index cannot
      // leave the allow-list stale.
      const partialIndexRows = await db.execute(sql`
        SELECT c.relname AS index_name
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = 'user_boards'::regclass
          AND pg_get_expr(i.indpred, i.indrelid) LIKE '%deleted_at IS NULL%'
      `);
      const activeRowPartialIndexes = new Set(
        (partialIndexRows as unknown as Array<{ index_name: string }>).map((row) => row.index_name),
      );
      expect(activeRowPartialIndexes.size).toBeGreaterThan(0);
      const planRows = await db.transaction(async (transaction) => {
        // Tiny test tables naturally favor a sequential scan. Disabling it
        // keeps the plan on index paths so the active-row predicate shows up.
        await transaction.execute(sql`SET LOCAL enable_seqscan = off`);
        return transaction.execute(sql`EXPLAIN (FORMAT JSON, COSTS OFF) ${buildTickBoardLockQuery(sharedBoardId)}`);
      });
      const rawPlan = (planRows[0] as { 'QUERY PLAN': unknown })['QUERY PLAN'];
      const parsedPlan = (typeof rawPlan === 'string' ? JSON.parse(rawPlan) : rawPlan) as Array<{
        Plan: ExplainPlanNode;
      }>;

      // Asserts what the query does, not which index the planner picks (#6704).
      // With seq scans off, a full user_boards_pkey scan with a Filter costs
      // about the same as a partial-index probe on tables this small, so the
      // choice flips between runs (#4166 hit the same thing). Either plan keeps
      // `active_board.deleted_at IS NULL` as a restriction on the candidate
      // scan. Drop that condition from the query and neither path carries it.
      //
      // The serial nonblank conditions deliberately have no assertion of their
      // own: the same two strings appear in the plan for the `requested_board`
      // side of the join, so a `toContain` on them passes even with the
      // candidate side's copy removed.
      expect(activeBoardScansKeepActiveRowPredicate(parsedPlan[0].Plan, activeRowPartialIndexes)).toBe(true);
    });

    it('recognises the active-row predicate in the plan shapes the planner flips between', () => {
      const activeBoardScan = (fields: ExplainPlanNode): ExplainPlanNode => ({
        'Relation Name': 'user_boards',
        Alias: 'active_board',
        ...fields,
      });
      const partialIndexes = new Set([
        'user_boards_serial_idx',
        'user_boards_owner_config_idx',
        'user_boards_owner_owned_idx',
        'user_boards_public_idx',
        'user_boards_unique_slug',
        'user_boards_gym_filter_idx',
      ]);
      const underNestedLoop = (scan: ExplainPlanNode): ExplainPlanNode => ({ Plans: [{ Plans: [scan] }] });

      // The plan that failed CI in #6704: full pkey scan carrying a Filter.
      expect(
        activeBoardScansKeepActiveRowPredicate(
          underNestedLoop(
            activeBoardScan({
              'Index Name': 'user_boards_pkey',
              Filter: "((serial_number IS NOT NULL) AND (deleted_at IS NULL) AND (serial_number <> ''::text))",
            }),
          ),
          partialIndexes,
        ),
      ).toBe(true);
      expect(
        activeBoardScansKeepActiveRowPredicate(
          underNestedLoop(
            activeBoardScan({
              'Index Name': 'user_boards_serial_idx',
              'Index Cond': '(serial_number = requested_board.serial_number)',
            }),
          ),
          partialIndexes,
        ),
      ).toBe(true);
      expect(
        activeBoardScansKeepActiveRowPredicate(
          underNestedLoop(
            activeBoardScan({
              Plans: [{ 'Index Name': 'user_boards_owner_config_idx' }],
            }),
          ),
          partialIndexes,
        ),
      ).toBe(true);
      // Partial indexes the planner can pick that imply the predicate: the scan
      // Filter drops it, which is correct on `active_board`.
      for (const indexName of ['user_boards_gym_filter_idx', 'user_boards_owner_owned_idx']) {
        expect(
          activeBoardScansKeepActiveRowPredicate(
            underNestedLoop(
              activeBoardScan({
                'Index Name': indexName,
                Filter: "((serial_number IS NOT NULL) AND (serial_number <> ''::text))",
              }),
            ),
            partialIndexes,
          ),
        ).toBe(true);
      }
      // Predicate dropped: a pkey scan whose Filter lacks deleted_at.
      expect(
        activeBoardScansKeepActiveRowPredicate(
          underNestedLoop(
            activeBoardScan({
              'Index Name': 'user_boards_pkey',
              Filter: "((serial_number IS NOT NULL) AND (serial_number <> ''::text))",
            }),
          ),
          partialIndexes,
        ),
      ).toBe(false);
      expect(
        activeBoardScansKeepActiveRowPredicate(underNestedLoop({ 'Relation Name': 'climbs' }), partialIndexes),
      ).toBe(false);
    });

    it('pushes a BoardStatsUpdated event that excludes attempts, resolves grades, and equals the cold fetch', async () => {
      const sharedBoardId = await createSecondUserSharedBoard();

      // A second climber's ATTEMPT on a different (never-sent) climb, at a
      // HARDER difficulty. It must count toward distinctClimbersCount but must
      // NOT inflate climbsSentCount or hardestGrade — that's the status FILTER.
      await db.insert(dbSchema.boardseshTicks).values({
        uuid: `presence-attempt-${Date.now()}`,
        userId: SECOND_USER_ID,
        boardType: 'kilter',
        climbUuid: OTHER_TEST_CLIMB_UUID,
        angle: 40,
        isMirror: false,
        status: 'attempt',
        attemptCount: 3,
        difficulty: 20,
        isBenchmark: false,
        comment: '',
        climbedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        boardId: sharedBoardId,
      });

      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(sharedBoardId), (event) => received.push(event));
      try {
        // TEST_USER logs a real SEND of TEST_CLIMB (difficulty 17 → V5). This
        // commits the tick and queues the debounced board-stats push.
        await tickMutations.saveTick(undefined, { input: baseTickInput({ boardId: sharedBoardId }) }, authCtx());

        // The push is debounced (~2s) then fire-and-forget — poll for it.
        const deadline = Date.now() + 6000;
        while (!received.some((event) => event.__typename === 'BoardStatsUpdated') && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }

        const statsEvent = received.find((event) => event.__typename === 'BoardStatsUpdated') as
          | BoardStatsUpdated
          | undefined;
        expect(statsEvent).toBeDefined();
        // Only the send counts; the attempt is filtered out.
        expect(statsEvent?.stats.climbsSentCount).toBe(1);
        // The attempting climber still counts toward distinct climbers.
        expect(statsEvent?.stats.distinctClimbersCount).toBe(2);
        // Hardest/top grade come from the SEND (V5), not the harder attempt.
        expect(statsEvent?.stats.hardestGrade).toBe('V5');
        expect(statsEvent?.stats.hardestSend).toMatchObject({
          climbUuid: TEST_CLIMB_UUID,
          name: 'Real Catalog Climb',
          grade: 'V5',
          sentByUserId: TEST_USER_ID,
          sentByDisplayName: SENDER_DISPLAY_NAME,
          sentByAvatarUrl: SENDER_AVATAR_URL,
        });
        expect(statsEvent?.stats.hardestSend?.sentAt).toMatch(/T.*Z$/);
        expect(statsEvent?.stats.topGrade).toBe('V5');
        expect(statsEvent?.stats.lastSentAt).not.toBeNull();
        expect(statsEvent?.seq).toBeGreaterThan(0);

        // The push payload must equal the on-demand query — both go through
        // computeBoardPresenceStats, so a future divergence fails here.
        const coldFetch = await boardPresenceQueries.boardPresenceStats(
          undefined,
          { boardId: sharedBoardId },
          authCtx(),
        );
        expect(statsEvent?.stats).toEqual(coldFetch);
      } finally {
        unsubscribe();
      }
    });

    it('collapses a burst of ticks on one board into a single stats push reflecting all of them', async () => {
      // Pins the debounce: concurrent/rapid ticks must not each fire their own
      // recompute+publish (which could pair a stale snapshot with a higher seq
      // and regress the tiles). One trailing push per board, reflecting all.
      const sharedBoardId = await createSecondUserSharedBoard();
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(sharedBoardId), (event) => received.push(event));
      try {
        await tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ boardId: sharedBoardId, climbUuid: TEST_CLIMB_UUID }) },
          authCtx(),
        );
        await tickMutations.saveTick(
          undefined,
          { input: baseTickInput({ boardId: sharedBoardId, climbUuid: OTHER_TEST_CLIMB_UUID, difficulty: 18 }) },
          authCtx(),
        );

        const deadline = Date.now() + 6000;
        while (!received.some((event) => event.__typename === 'BoardStatsUpdated') && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        // Give any (wrongly) second push time to arrive before asserting one.
        await new Promise((resolve) => setTimeout(resolve, 400));

        const statsEvents = received.filter((event) => event.__typename === 'BoardStatsUpdated');
        expect(statsEvents).toHaveLength(1);
        // The single push reflects BOTH sends, not just the first.
        expect((statsEvents[0] as BoardStatsUpdated).stats.climbsSentCount).toBe(2);
      } finally {
        unsubscribe();
      }
    });

    it('does NOT push board stats from reportBoardClimb (lit-but-not-logged must not move tick-derived stats)', async () => {
      const sharedBoardId = await createSecondUserSharedBoard();
      const received: BoardPresenceEvent[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(sharedBoardId), (event) => received.push(event));
      try {
        await boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId: sharedBoardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx({ userId: SECOND_USER_ID }),
        );

        // Give any (erroneous) debounced stats push time to fire.
        await new Promise((resolve) => setTimeout(resolve, 200));

        expect(received.some((event) => event.__typename === 'BoardClimbSet')).toBe(true);
        expect(received.some((event) => event.__typename === 'BoardStatsUpdated')).toBe(false);
        // No tick was written, so the durable stats stay at zero sends.
        const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId: sharedBoardId }, authCtx());
        expect(stats.climbsSentCount).toBe(0);
        expect(stats.hardestSend).toBeNull();
      } finally {
        unsubscribe();
      }
    });
  });

  describe('boardPresenceStats', () => {
    it('counts durable sends and climbers for only the requested board', async () => {
      const boardId = await (async () => {
        const resolved = await boardPresenceMutations.resolveBoardForSerial(
          undefined,
          { serial: `STATS-${Date.now()}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
          authCtx(),
        );
        return resolved.boardId;
      })();
      const otherBoard = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        { boardType: 'kilter', layoutId: 2, sizeId: 20, setIds: '5,6' },
        authCtx(),
      );

      const oldClimbedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      const recentClimbedAt = new Date().toISOString();
      await db.insert(dbSchema.boardseshTicks).values([
        {
          uuid: `tick-old-${Date.now()}`,
          userId: TEST_USER_ID,
          boardType: 'kilter',
          climbUuid: TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          difficulty: 17,
          isBenchmark: false,
          comment: '',
          climbedAt: oldClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: boardId,
        },
        {
          uuid: `tick-attempt-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardType: 'kilter',
          climbUuid: OTHER_TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'attempt',
          attemptCount: 2,
          difficulty: 18,
          isBenchmark: false,
          comment: '',
          climbedAt: recentClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: boardId,
        },
        {
          uuid: `tick-other-board-${Date.now()}`,
          userId: TEST_USER_ID,
          boardType: 'kilter',
          climbUuid: OTHER_TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          difficulty: 18,
          isBenchmark: false,
          comment: '',
          climbedAt: recentClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: otherBoard.boardId,
        },
      ]);

      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
      expect(stats.climbsSentCount).toBe(1);
      expect(stats.distinctClimbersCount).toBe(2);
      expect(stats.hardestGrade).toBe('V5');
      expect(stats.hardestSend).toMatchObject({
        climbUuid: TEST_CLIMB_UUID,
        name: 'Real Catalog Climb',
        grade: 'V5',
        sentByUserId: TEST_USER_ID,
        sentByDisplayName: SENDER_DISPLAY_NAME,
        sentByAvatarUrl: SENDER_AVATAR_URL,
        sentAt: new Date(oldClimbedAt).toISOString(),
      });
      expect(stats.topGrade).toBe('V5');
      expect(stats.lastSentAt).not.toBeNull();
      // ISO 8601 normalised.
      expect(stats.lastSentAt).toMatch(/T.*Z$/);
    });

    it('uses the first send when multiple climbers share the hardest grade', async () => {
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: `TIE-${Date.now()}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );

      const firstHardestClimbedAt = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
      const laterHardestClimbedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      await db.insert(dbSchema.boardseshTicks).values([
        {
          uuid: `tick-first-hardest-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardType: 'kilter',
          climbUuid: OTHER_TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          difficulty: 18,
          isBenchmark: false,
          comment: '',
          climbedAt: firstHardestClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: resolved.boardId,
        },
        {
          uuid: `tick-later-hardest-${Date.now()}`,
          userId: TEST_USER_ID,
          boardType: 'kilter',
          climbUuid: TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'flash',
          attemptCount: 1,
          difficulty: 18,
          isBenchmark: false,
          comment: '',
          climbedAt: laterHardestClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: resolved.boardId,
        },
      ]);

      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId: resolved.boardId }, authCtx());
      expect(stats.hardestGrade).toBe('V6');
      expect(stats.hardestSend).toMatchObject({
        climbUuid: OTHER_TEST_CLIMB_UUID,
        name: 'Other Catalog Climb',
        grade: 'V6',
        sentByUserId: SECOND_USER_ID,
        sentByDisplayName: 'Second Sender',
        sentByAvatarUrl: null,
        sentAt: new Date(firstHardestClimbedAt).toISOString(),
      });
    });

    it('resolves aliased climb UUIDs before hardest-send name and consensus grade joins', async () => {
      const resolved = await boardPresenceMutations.resolveBoardForSerial(
        undefined,
        { serial: `ALIAS-${Date.now()}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
        authCtx(),
      );

      const climbedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      await db.insert(dbSchema.boardseshTicks).values({
        uuid: `tick-alias-hardest-${Date.now()}`,
        userId: TEST_USER_ID,
        boardType: 'kilter',
        climbUuid: ALIAS_TEST_CLIMB_UUID,
        angle: 40,
        isMirror: false,
        status: 'send',
        attemptCount: 1,
        difficulty: null,
        isBenchmark: false,
        comment: '',
        climbedAt: climbedAt,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        boardId: resolved.boardId,
      });

      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId: resolved.boardId }, authCtx());
      expect(stats.climbsSentCount).toBe(1);
      expect(stats.hardestGrade).toBe('V5');
      expect(stats.topGrade).toBe('V5');
      expect(stats.hardestSend).toMatchObject({
        climbUuid: TEST_CLIMB_UUID,
        name: 'Real Catalog Climb',
        grade: 'V5',
        sentByUserId: TEST_USER_ID,
        sentByDisplayName: SENDER_DISPLAY_NAME,
        sentByAvatarUrl: SENDER_AVATAR_URL,
        sentAt: new Date(climbedAt).toISOString(),
      });
    });

    it('returns zeroes for a board with no ticks', async () => {
      const resolved = await boardPresenceMutations.resolveBoardForConfig(
        undefined,
        { boardType: 'kilter', layoutId: 3, sizeId: 30, setIds: '7,8' },
        authCtx(),
      );
      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId: resolved.boardId }, authCtx());
      expect(stats.climbsSentCount).toBe(0);
      expect(stats.distinctClimbersCount).toBe(0);
      expect(stats.hardestGrade).toBeNull();
      expect(stats.hardestSend).toBeNull();
      expect(stats.topGrade).toBeNull();
      expect(stats.lastSentAt).toBeNull();
    });

    it('rejects stats for a missing board instead of querying arbitrary ids', async () => {
      await expect(boardPresenceQueries.boardPresenceStats(undefined, { boardId: 999_999 }, authCtx())).rejects.toThrow(
        'Board not found',
      );
    });
  });
});

// ============================================================
// Durable history + 60s dwell gate (Redis + DB)
// ============================================================
describe('board-presence durable history (board_climb_events)', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanup();
  });

  async function resolveBoardId(serial: string): Promise<number> {
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      authCtx(),
    );
    return resolved.boardId;
  }

  async function countEvents(boardId: number): Promise<number> {
    const [row] = await db
      .select({ count: count() })
      .from(dbSchema.boardClimbEvents)
      .where(eq(dbSchema.boardClimbEvents.boardId, boardId));
    return Number((row as { count: number }).count);
  }

  it('does not persist a send before the 60s dwell gate, but still accepts the live report', async () => {
    const boardId = await resolveBoardId(`DWELL-A-${Date.now()}`);
    // First-seen = now → < 60s dwell → no durable persist.
    vi.spyOn(pubsub, 'getBoardReportGate').mockResolvedValue({
      isMember: true,
      firstSeenMs: Date.now(),
      lastReport: null,
      currentWriter: null,
    });
    const accepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(accepted).toBe(true);
    expect(await countEvents(boardId)).toBe(0);
  });

  it('drops a send when first-seen is unknown (fail-closed)', async () => {
    const boardId = await resolveBoardId(`DWELL-C-${Date.now()}`);
    vi.spyOn(pubsub, 'getBoardReportGate').mockResolvedValue({
      isMember: true,
      firstSeenMs: null,
      lastReport: null,
      currentWriter: null,
    });
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(await countEvents(boardId)).toBe(0);
  });

  it('persists once the member has >= 60s of presence, and boardHistory returns it', async () => {
    const boardId = await resolveBoardId(`DWELL-B-${Date.now()}`);
    // Simulate sustained presence: first-seen 2 minutes ago → dwell met.
    vi.spyOn(pubsub, 'getBoardReportGate').mockResolvedValue({
      isMember: true,
      firstSeenMs: Date.now() - 120_000,
      lastReport: null,
      currentWriter: null,
    });

    const accepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(accepted).toBe(true);
    expect(await countEvents(boardId)).toBe(1);

    const history = await boardPresenceQueries.boardHistory(undefined, { boardId }, authCtx());
    expect(history).toHaveLength(1);
    expect(history[0].climbUuid).toBe(TEST_CLIMB_UUID);
    expect(history[0].name).toBe('Real Catalog Climb');
    expect(history[0].sentAt).toBeTruthy();
  });

  it('keyset-paginates by seq with no repeats or skips when sends share a confirmedAt', async () => {
    const boardId = await resolveBoardId(`PAGE-${Date.now()}`);
    // Five rows at the SAME confirmed_at second with distinct monotonic seq —
    // exactly the case a confirmedAt-only cursor would repeat or skip across
    // pages.
    const sameTs = new Date().toISOString();
    for (const seq of [10, 11, 12, 13, 14]) {
      await db.insert(dbSchema.boardClimbEvents).values({
        boardId: boardId,
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        seq: seq,
        confirmedAt: sameTs,
      });
    }

    const page1 = await boardPresenceQueries.boardHistory(undefined, { boardId, limit: 3 }, authCtx());
    expect(page1.map((row) => row.seq)).toEqual([14, 13, 12]);

    const cursor = String(page1[page1.length - 1].seq);
    const page2 = await boardPresenceQueries.boardHistory(undefined, { boardId, limit: 3, before: cursor }, authCtx());
    expect(page2.map((row) => row.seq)).toEqual([11, 10]);

    // Every row appears exactly once across the two pages.
    const seen = [...page1, ...page2].map((row) => row.seq);
    expect(seen).toEqual([14, 13, 12, 11, 10]);
    expect(new Set(seen).size).toBe(5);
  });

  it('rejects a malformed history cursor with a BAD_USER_INPUT GraphQLError, not a leaked DB error', async () => {
    const boardId = await resolveBoardId(`BADCUR-${Date.now()}`);
    // Capture the throw so we can assert the *extension code* — that's what
    // graphql-js serialises into errors[].extensions.code over the wire, so
    // confirming it here confirms BAD_USER_INPUT (not a raw Postgres error)
    // reaches the client.
    const error = await boardPresenceQueries
      .boardHistory(undefined, { boardId, before: 'not-a-cursor' }, authCtx())
      .then(
        () => null,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(GraphQLError);
    expect((error as GraphQLError).extensions?.code).toBe('BAD_USER_INPUT');
  });

  it('applies the same seven-day window to legacy sequence pages and recent cached history', async () => {
    const boardId = await resolveBoardId(`WINDOW-${Date.now()}`);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-24T12:00:00.123Z'));
    for (const [seq, confirmedAt, source] of [
      [1, '2026-11-17 12:00:00.123000', 'boardsesh'],
      [2, '2026-11-17 12:00:00.123001', 'boardsesh'],
      [3, '2026-11-17 12:00:00.122999', 'boardsesh'],
      [4, '2026-11-24 11:00:00', 'kilter'],
      [5, '2026-01-01 12:00:00', 'boardsesh'],
    ] as const) {
      await db
        .insert(dbSchema.boardClimbEvents)
        .values({ boardId, boardType: 'kilter', climbUuid: TEST_CLIMB_UUID, angle: 40, seq, confirmedAt, source });
    }
    const first = await boardPresenceQueries.boardHistory(undefined, { boardId, limit: 1 }, authCtx());
    expect(first.map((entry) => entry.seq)).toEqual([2]);
    expect(
      (await boardPresenceQueries.boardHistory(undefined, { boardId, before: '2' }, authCtx())).map(
        (entry) => entry.seq,
      ),
    ).toEqual([1]);
    expect(await boardPresenceQueries.boardHistory(undefined, { boardId, before: '1' }, authCtx())).toEqual([]);
    const recent = { climbUuid: TEST_CLIMB_UUID, seq: 2, sentAt: '2026-11-17T12:00:00.123001Z' };
    const expired = { ...recent, seq: 3, sentAt: '2026-11-17T12:00:00.122999Z' };
    vi.spyOn(pubsub, 'getRecentBoardClimbs').mockResolvedValue([expired, recent]);
    expect(
      (await boardPresenceQueries.boardRecentClimbs(undefined, { boardId }, authCtx())).map((entry) => entry.seq),
    ).toEqual([2]);
    clock.mockReturnValue(Date.parse('2026-11-24T12:00:00.124Z'));
    expect(await boardPresenceQueries.boardHistory(undefined, { boardId, before: '2' }, authCtx())).toEqual([]);
    expect(await boardPresenceQueries.boardRecentClimbs(undefined, { boardId }, authCtx())).toEqual([]);
    expect(await countEvents(boardId)).toBe(5);
  });

  it('treats a whitespace-only cursor as no cursor (first page), never a silently empty page', async () => {
    const boardId = await resolveBoardId(`WS-${Date.now()}`);
    for (const seq of [1, 2]) {
      await db.insert(dbSchema.boardClimbEvents).values({
        boardId: boardId,
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        seq: seq,
        confirmedAt: new Date().toISOString(),
      });
    }
    // Number(' ') is 0, so without the trim guard this returned an empty page.
    const page = await boardPresenceQueries.boardHistory(undefined, { boardId, before: '   ' }, authCtx());
    expect(page.map((row) => row.seq)).toEqual([2, 1]);
  });
});

// ============================================================
// Connection holder ("who's connected" / "writing to the wall")
// Appended at the END so it never perturbs the timing-sensitive concurrent
// config-create test earlier in the file.
// ============================================================
describe('board-presence connection holder', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  let holderSerialCounter = 0;
  async function makeHolderBoard(ctx: ConnectionContext = authCtx()): Promise<number> {
    const serial = `HOLD-${Date.now().toString(36)}-${holderSerialCounter++}`;
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      ctx,
    );
    return resolved.boardId;
  }

  it('reportBoardDisconnect returns false (no throw) for a valid but unheld board', async () => {
    // No holder set → atomic compare-and-delete is a no-op; the mutation must
    // resolve false, not error.
    const result = await boardPresenceMutations.reportBoardDisconnect(undefined, { boardId: 999_999_999 }, authCtx());
    expect(result).toBe(false);
  });

  // Anonymous read-access gate (pure DB reachability check — no Redis needed).
  describe('anonymous read access', () => {
    const anon = () => authCtx({ isAuthenticated: false, userId: undefined });

    async function makePrivateBoard(): Promise<number> {
      const slug = `private-${Date.now().toString(36)}-${holderSerialCounter++}`;
      const [row] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: `uuid-${slug}`,
          slug,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Private Wall',
          serialNumber: null,
          isPublic: false,
        })
        .returning({ id: dbSchema.userBoards.id });
      return Number(row.id);
    }

    it("hides a private board's live feed from anonymous viewers but not logged-in ones", async () => {
      const boardId = await makePrivateBoard();

      await expect(boardPresenceQueries.boardConnection(undefined, { boardId }, anon())).rejects.toThrow(
        'Board not found',
      );
      await expect(boardPresenceQueries.boardRecentClimbs(undefined, { boardId }, anon())).rejects.toThrow(
        'Board not found',
      );
      await expect(
        boardPresenceSubscriptions.boardNowPlaying.subscribe(undefined, { boardId }, anon()).next(),
      ).rejects.toThrow('Board not found');

      // A logged-in viewer still reads it (the feed is membership-free for them).
      await expect(boardPresenceQueries.boardConnection(undefined, { boardId }, authCtx())).resolves.toBeNull();
    });

    async function makeOtherOwnersBoard(
      name: string,
      flags: { isPublic: boolean; isUnlisted?: boolean },
    ): Promise<{ id: number; uuid: string }> {
      const slug = `${name.toLowerCase().replace(/[^a-z]+/g, '-')}-${Date.now().toString(36)}-${holderSerialCounter++}`;
      const [row] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: uuidv4(),
          slug,
          ownerId: SECOND_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name,
          serialNumber: null,
          isPublic: flags.isPublic,
          isUnlisted: flags.isUnlisted ?? false,
        })
        .returning({ id: dbSchema.userBoards.id, uuid: dbSchema.userBoards.uuid });
      return { id: Number(row.id), uuid: row.uuid };
    }

    /** The audience control's write: a policy row, with the legacy booleans projected from it. */
    async function chooseAudience(boardUuid: string, audience: 'unlisted' | 'invite_only'): Promise<void> {
      await db.insert(dbSchema.resourcePrivacy).values({
        kind: 'board',
        resourceId: boardUuid,
        ownerId: SECOND_USER_ID,
        audience,
        locationAudience: 'only_me',
      });
      await db
        .update(dbSchema.userBoards)
        .set({ isPublic: false, isUnlisted: audience === 'unlisted', hideLocation: true })
        .where(eq(dbSchema.userBoards.uuid, boardUuid));
    }

    it.each([
      ['legacy booleans', false],
      ['current audience control', true],
    ] as const)(
      "serves an unlisted board's live feed (%s) only to a caller presenting its uuid, never for the id alone",
      async (_shape, viaAudienceControl) => {
        const board = await makeOtherOwnersBoard('Unlisted Wall', { isPublic: true, isUnlisted: true });
        if (viaAudienceControl) await chooseAudience(board.uuid, 'unlisted');
        const boardId = board.id;

        // The numeric id is a sequential bigserial: holding it is not holding the link.
        for (const ctx of [anon(), authCtx()]) {
          await expect(boardPresenceQueries.boardConnection(undefined, { boardId }, ctx)).rejects.toThrow(
            'Board not found',
          );
          await expect(boardPresenceQueries.boardRecentClimbs(undefined, { boardId }, ctx)).rejects.toThrow(
            'Board not found',
          );
          await expect(
            boardPresenceSubscriptions.boardNowPlaying.subscribe(undefined, { boardId }, ctx).next(),
          ).rejects.toThrow('Board not found');
        }

        // The uuid is the link, and anonymous resolution by it binds the feed.
        const resolved = await boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid: board.uuid }, anon());
        expect(resolved.boardId).toBe(boardId);
        for (const ctx of [anon(), authCtx()]) {
          await expect(
            boardPresenceQueries.boardConnection(undefined, { boardId, boardUuid: board.uuid }, ctx),
          ).resolves.toBeNull();
          await expect(
            boardPresenceQueries.boardRecentClimbs(undefined, { boardId, boardUuid: board.uuid }, ctx),
          ).resolves.toEqual([]);
        }
      },
    );

    it('keeps an invite-only board closed to a signed-in stranger, even with its uuid, and open to a grantee', async () => {
      const board = await makeOtherOwnersBoard('Invite Wall', { isPublic: false });
      await chooseAudience(board.uuid, 'invite_only');
      const boardId = board.id;

      await expect(
        boardPresenceQueries.boardConnection(undefined, { boardId, boardUuid: board.uuid }, authCtx()),
      ).rejects.toThrow('Board not found');
      await expect(
        boardPresenceMutations.resolveBoardForUuid(undefined, { boardUuid: board.uuid }, authCtx()),
      ).rejects.toThrow('Board not found');

      await db
        .insert(dbSchema.resourceGrants)
        .values({ kind: 'board', resourceId: board.uuid, userId: TEST_USER_ID, status: 'approved' });
      await expect(boardPresenceQueries.boardConnection(undefined, { boardId }, authCtx())).resolves.toBeNull();
      const resolved = await boardPresenceMutations.resolveBoardForUuid(
        undefined,
        { boardUuid: board.uuid },
        authCtx(),
      );
      expect(resolved.boardId).toBe(boardId);
    });

    it("keeps a legacy private (only-me) board's live feed from everyone but its owner", async () => {
      const board = await makeOtherOwnersBoard('Only Me Wall', { isPublic: false });
      await expect(
        boardPresenceQueries.boardConnection(undefined, { boardId: board.id, boardUuid: board.uuid }, authCtx()),
      ).rejects.toThrow('Board not found');
      await expect(
        boardPresenceQueries.boardConnection(undefined, { boardId: board.id }, authCtx({ userId: SECOND_USER_ID })),
      ).resolves.toBeNull();
    });

    it('lets anonymous viewers read a shared system per-config board', async () => {
      const config = { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' };
      // A logged-in user creates the shared feed; anon may then read it.
      const resolved = await boardPresenceMutations.resolveBoardForConfig(undefined, config, authCtx());
      await expect(
        boardPresenceQueries.boardConnection(undefined, { boardId: resolved.boardId }, anon()),
      ).resolves.toBeNull();
      await expect(
        boardPresenceQueries.boardRecentClimbs(undefined, { boardId: resolved.boardId }, anon()),
      ).resolves.toEqual([]);
    });

    it('refuses to mint a shared board for an anonymous caller (bind-only)', async () => {
      // Anon can't create-on-miss; a brand-new config has no board to bind.
      await expect(
        boardPresenceMutations.resolveBoardForConfig(
          undefined,
          { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '7,8' },
          anon(),
        ),
      ).rejects.toThrow('Board not found');
    });

    it("lets anonymous viewers read a public board's durable history and stats (kiosk path)", async () => {
      // Serial-resolved boards default to isPublic = true.
      const boardId = await makeHolderBoard();
      await db.insert(dbSchema.boardClimbEvents).values({
        boardId: boardId,
        boardType: 'kilter',
        climbUuid: TEST_CLIMB_UUID,
        angle: 40,
        seq: 1,
        confirmedAt: new Date().toISOString(),
      });

      const history = await boardPresenceQueries.boardHistory(undefined, { boardId }, anon());
      expect(history.map((row) => row.climbUuid)).toEqual([TEST_CLIMB_UUID]);

      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, anon());
      expect(stats.climbsSentCount).toBe(0);
      expect(stats.distinctClimbersCount).toBe(0);

      await expect(
        boardPresenceQueries.boardClimbRecentSenders(
          undefined,
          { boardId, climbUuid: TEST_CLIMB_UUID, angle: 40 },
          anon(),
        ),
      ).resolves.toEqual([]);
    });

    it("masks a private board's history and stats as NOT_FOUND for anonymous viewers, identical to a missing board", async () => {
      const boardId = await makePrivateBoard();
      const missingBoardId = 999_999_999;

      for (const query of [
        (id: number) => boardPresenceQueries.boardHistory(undefined, { boardId: id }, anon()),
        (id: number) => boardPresenceQueries.boardPresenceStats(undefined, { boardId: id }, anon()),
        (id: number) =>
          boardPresenceQueries.boardClimbRecentSenders(
            undefined,
            { boardId: id, climbUuid: TEST_CLIMB_UUID, angle: 40 },
            anon(),
          ),
      ]) {
        const privateError = await query(boardId).then(
          () => null,
          (caught: unknown) => caught,
        );
        const missingError = await query(missingBoardId).then(
          () => null,
          (caught: unknown) => caught,
        );

        // A private board (masked) and a genuinely missing board must be
        // indistinguishable on the wire: identical message AND identical
        // extensions.code — otherwise an anonymous caller can use the error
        // shape as an existence oracle.
        expect(privateError).toBeInstanceOf(GraphQLError);
        expect(missingError).toBeInstanceOf(GraphQLError);
        expect((privateError as GraphQLError).message).toBe('Board not found');
        expect((missingError as GraphQLError).message).toBe('Board not found');
        expect((privateError as GraphQLError).extensions?.code).toBe('NOT_FOUND');
        expect((missingError as GraphQLError).extensions?.code).toBe('NOT_FOUND');
      }
    });

    it("keeps authenticated access to the caller's own private board's history and stats", async () => {
      const boardId = await makePrivateBoard();

      await expect(boardPresenceQueries.boardHistory(undefined, { boardId }, authCtx())).resolves.toEqual([]);
      const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
      expect(stats.climbsSentCount).toBe(0);
      await expect(
        boardPresenceQueries.boardClimbRecentSenders(
          undefined,
          { boardId, climbUuid: TEST_CLIMB_UUID, angle: 40 },
          authCtx(),
        ),
      ).resolves.toEqual([]);
    });
  });

  describe('boardLeaderboard anon gate + day period', () => {
    const anon = () => authCtx({ isAuthenticated: false, userId: undefined });
    let leaderboardSlugCounter = 0;

    async function makeLeaderboardBoard(isPublic: boolean): Promise<{ boardId: number; boardUuid: string }> {
      const boardUuid = uuidv4();
      const slug = `lb-${Date.now().toString(36)}-${leaderboardSlugCounter++}`;
      const [row] = await db
        .insert(dbSchema.userBoards)
        .values({
          uuid: boardUuid,
          slug,
          ownerId: TEST_USER_ID,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,2',
          name: 'Leaderboard Wall',
          serialNumber: null,
          isPublic,
        })
        .returning({ id: dbSchema.userBoards.id });
      return { boardId: Number(row.id), boardUuid };
    }

    it("scopes the 'day' period to the last 24h (labelled Today) and works anonymously on a public board", async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      const recentClimbedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const staleClimbedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      await db.insert(dbSchema.boardseshTicks).values([
        {
          uuid: `tick-day-recent-${Date.now()}`,
          userId: TEST_USER_ID,
          boardType: 'kilter',
          climbUuid: TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          difficulty: 17,
          isBenchmark: false,
          comment: '',
          climbedAt: recentClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: boardId,
        },
        {
          uuid: `tick-day-stale-${Date.now()}`,
          userId: SECOND_USER_ID,
          boardType: 'kilter',
          climbUuid: OTHER_TEST_CLIMB_UUID,
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          difficulty: 18,
          isBenchmark: false,
          comment: '',
          climbedAt: staleClimbedAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          boardId: boardId,
        },
      ]);

      const dayBoard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, period: 'day' } },
        anon(),
      );
      expect(dayBoard.periodLabel).toBe('Today');
      expect(dayBoard.totalCount).toBe(1);
      expect(dayBoard.entries.map((entry) => entry.userId)).toEqual([TEST_USER_ID]);

      // The default all-time window still sees both senders.
      const allTime = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, anon());
      expect(allTime.totalCount).toBe(2);
    });

    it("masks a private board's leaderboard as NOT_FOUND for anonymous callers, identical to a missing board, but still serves its owner", async () => {
      const { boardUuid } = await makeLeaderboardBoard(false);
      const missingBoardUuid = uuidv4();

      const privateError = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, anon()).then(
        () => null,
        (caught: unknown) => caught,
      );
      const missingError = await socialBoardQueries
        .boardLeaderboard(undefined, { input: { boardUuid: missingBoardUuid } }, anon())
        .then(
          () => null,
          (caught: unknown) => caught,
        );

      // A private board (masked) and a genuinely missing board must be
      // indistinguishable on the wire: identical message AND identical
      // extensions.code — otherwise an anonymous caller can use the error
      // shape as an existence oracle.
      expect(privateError).toBeInstanceOf(GraphQLError);
      expect(missingError).toBeInstanceOf(GraphQLError);
      expect((privateError as GraphQLError).message).toBe('Board not found');
      expect((missingError as GraphQLError).message).toBe('Board not found');
      expect((privateError as GraphQLError).extensions?.code).toBe('NOT_FOUND');
      expect((missingError as GraphQLError).extensions?.code).toBe('NOT_FOUND');

      const owned = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(owned.entries).toEqual([]);
      expect(owned.totalCount).toBe(0);
    });

    // --- consent, internal accounts, distinct counting and tied ranks ---

    async function setVisibility(userId: string, values: { leaderboard?: string; gymScreen?: string }): Promise<void> {
      await db.execute(sql`
        INSERT INTO user_profiles (user_id, leaderboard_visibility, gym_screen_visibility)
        VALUES (${userId}, ${values.leaderboard ?? 'public'}, ${values.gymScreen ?? 'public'})
        ON CONFLICT (user_id) DO UPDATE
          SET leaderboard_visibility = EXCLUDED.leaderboard_visibility,
              gym_screen_visibility = EXCLUDED.gym_screen_visibility
      `);
    }

    /** One send per (user, climb) on the given board, all inside every window. */
    async function seedSends(boardId: number, rows: { userId: string; climbUuid: string }[]): Promise<void> {
      let sequence = 0;
      for (const row of rows) {
        await db.execute(sql`
          INSERT INTO boardsesh_ticks
            (uuid, user_id, board_type, climb_uuid, angle, is_mirror, status, attempt_count,
             difficulty, is_benchmark, comment, climbed_at, created_at, updated_at, board_id)
          VALUES
            (${`tick-vis-${Date.now()}-${sequence++}`}, ${row.userId}, 'kilter', ${row.climbUuid}, 40, false,
             'send', 1, 17, false, '', now(), now(), now(), ${boardId})
        `);
      }
    }

    afterEach(async () => {
      // Visibility and is_internal would otherwise leak between tests in this
      // block. Both default to the permissive value, so a leaked 'off' silently
      // empties a later leaderboard and reads as a ranking bug.
      await setVisibility(TEST_USER_ID, {});
      await setVisibility(SECOND_USER_ID, {});
      await db.execute(sql`UPDATE users SET is_internal = false WHERE id IN (${TEST_USER_ID}, ${SECOND_USER_ID})`);
    });

    it("drops an 'off' climber from the entries AND the denominator, so nobody else's rank shifts", async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: SECOND_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);

      const beforeOptOut = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(beforeOptOut.totalCount).toBe(2);

      await setVisibility(SECOND_USER_ID, { leaderboard: 'off' });

      const afterOptOut = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(afterOptOut.entries.map((entry) => entry.userId)).toEqual([TEST_USER_ID]);
      // Filtered inside the ranking query, not stripped from the page: were the
      // opted-out climber merely hidden, totalCount would still read 2 and the
      // UI would promise a row it can never show.
      expect(afterOptOut.totalCount).toBe(1);
    });

    it('keeps an anonymous climber ranked and counted but strips their name, avatar and real user id', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [{ userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID }]);
      await setVisibility(TEST_USER_ID, { leaderboard: 'anonymous' });

      const board = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());

      expect(board.totalCount).toBe(1);
      const [entry] = board.entries;
      expect(entry.isAnonymous).toBe(true);
      expect(entry.rank).toBe(1);
      expect(entry.totalSends).toBe(1);
      expect(entry.userDisplayName).toBeNull();
      expect(entry.userAvatarUrl).toBeNull();
      // The whole point: a real user id resolves to a profile page, so handing
      // one out beside isAnonymous would leak the name that was just withheld.
      expect(entry.userId).not.toBe(TEST_USER_ID);
      expect(entry.userId?.startsWith('anon:')).toBe(true);

      // Stable across calls, or the kiosk's cross-board merge and client-side
      // React keys break for every anonymous climber.
      const again = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(again.entries[0].userId).toBe(entry.userId);
    });

    it('reads gym_screen_visibility for the gymScreen surface, so a climber can be named in-app but not on the gym wall', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [{ userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID }]);
      await setVisibility(TEST_USER_ID, { leaderboard: 'public', gymScreen: 'anonymous' });

      const inApp = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface: 'app' } },
        authCtx(),
      );
      expect(inApp.entries[0].isAnonymous).toBe(false);
      expect(inApp.entries[0].userDisplayName).toBe(SENDER_DISPLAY_NAME);

      const onWall = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface: 'gymScreen' } },
        authCtx(),
      );
      expect(onWall.entries[0].isAnonymous).toBe(true);
      expect(onWall.entries[0].userDisplayName).toBeNull();

      // Omitting `surface` must fall back to the in-app column, never the
      // gym-screen one — a forgetful caller should under-publish, not over-.
      const defaulted = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(defaulted.entries[0].isAnonymous).toBe(false);
    });

    it.each([
      ['public', 'public', 'public'],
      ['public', 'anonymous', 'anonymous'],
      ['public', 'off', 'off'],
      ['anonymous', 'public', 'anonymous'],
      ['anonymous', 'anonymous', 'anonymous'],
      ['anonymous', 'off', 'off'],
      ['off', 'public', 'off'],
      ['off', 'anonymous', 'off'],
      ['off', 'off', 'off'],
    ])('applies the app ceiling to gym rankings: %s + %s => %s', async (app, gym, expected) => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [{ userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID }]);
      await setVisibility(TEST_USER_ID, { leaderboard: app, gymScreen: gym });
      const leaderboard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface: 'gymScreen' } },
        authCtx({ isAuthenticated: false, userId: undefined }),
      );
      if (expected === 'off') {
        expect(leaderboard.totalCount).toBe(0);
        expect(leaderboard.entries).toEqual([]);
      } else {
        expect(leaderboard.totalCount).toBe(1);
        expect(leaderboard.entries[0].isAnonymous).toBe(expected === 'anonymous');
        expect(leaderboard.entries[0].userDisplayName).toBe(expected === 'anonymous' ? null : SENDER_DISPLAY_NAME);
      }
    });

    it.each(['app', 'gymScreen'])('keeps foreign-board anonymity under public %s ranking consent', async (surface) => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [{ userId: SECOND_USER_ID, climbUuid: TEST_CLIMB_UUID }]);
      await setVisibility(SECOND_USER_ID, {});
      await db.execute(
        sql`UPDATE user_profiles SET anonymous_on_foreign_boards = true WHERE user_id = ${SECOND_USER_ID}`,
      );
      const leaderboard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface } },
        authCtx(),
      );
      expect(leaderboard.totalCount).toBe(1);
      expect(leaderboard.entries[0]).toMatchObject({
        userId: null,
        userDisplayName: null,
        userAvatarUrl: null,
        isAnonymous: true,
        totalSends: 1,
      });
    });

    it('uses the same ranking consent for the rolling three-hour session window', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: SECOND_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);
      await db.execute(
        sql`UPDATE boardsesh_ticks SET climbed_at = NOW() - INTERVAL '181 minutes' WHERE user_id = ${SECOND_USER_ID}`,
      );
      await setVisibility(TEST_USER_ID, { gymScreen: 'anonymous' });
      const leaderboard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface: 'gymScreen', period: 'session' } },
        authCtx({ isAuthenticated: false, userId: undefined }),
      );
      expect(leaderboard.totalCount).toBe(1);
      expect(leaderboard.entries[0]).toMatchObject({ isAnonymous: true, userDisplayName: null, totalSends: 1 });
      await setVisibility(TEST_USER_ID, { gymScreen: 'off' });
      const optedOut = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid, surface: 'gymScreen', period: 'session' } },
        authCtx({ isAuthenticated: false, userId: undefined }),
      );
      expect(optedOut.totalCount).toBe(0);
      expect(optedOut.entries).toEqual([]);
    });

    it('does not expose a pseudonym when current profile privacy denies identity', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [{ userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID }]);
      await setVisibility(TEST_USER_ID, { leaderboard: 'anonymous' });
      await db.execute(
        sql`UPDATE user_profiles SET is_private = true, privacy_revision = 0 WHERE user_id = ${TEST_USER_ID}`,
      );
      await db.execute(sql`
        INSERT INTO content_privacy (entity_type, entity_id, owner_id, audience, public_consent_revision)
        SELECT 'tick', uuid, user_id, 'public', 0 FROM boardsesh_ticks WHERE user_id = ${TEST_USER_ID}
      `);

      const leaderboard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid } },
        authCtx({ userId: SECOND_USER_ID }),
      );
      expect(leaderboard.totalCount).toBe(1);
      expect(leaderboard.entries).toHaveLength(1);
      expect(leaderboard.entries[0]).toMatchObject({
        userId: null,
        userDisplayName: null,
        userAvatarUrl: null,
        isAnonymous: true,
      });
    });

    it('filters private ticks before ranking and the population denominator', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: SECOND_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);
      await db.execute(sql`
        INSERT INTO content_privacy (entity_type, entity_id, owner_id, audience)
        SELECT 'tick', uuid, user_id, 'only_me' FROM boardsesh_ticks WHERE user_id = ${TEST_USER_ID}
      `);

      const leaderboard = await socialBoardQueries.boardLeaderboard(
        undefined,
        { input: { boardUuid } },
        authCtx({ userId: SECOND_USER_ID }),
      );
      expect(leaderboard.totalCount).toBe(1);
      expect(leaderboard.entries).toHaveLength(1);
      expect(leaderboard.entries[0]).toMatchObject({ userId: SECOND_USER_ID, rank: 1 });
    });

    it('excludes internal accounts entirely', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: SECOND_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);
      await db.execute(sql`UPDATE users SET is_internal = true WHERE id = ${SECOND_USER_ID}`);

      const board = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(board.entries.map((entry) => entry.userId)).toEqual([TEST_USER_ID]);
      expect(board.totalCount).toBe(1);
    });

    it('counts distinct climbs, so re-logging the same climb does not climb the ranking', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      // Three ticks, two of them the same climb → two distinct climbs.
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: TEST_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);

      const board = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(board.entries[0].totalSends).toBe(2);
    });

    it('gives tied climbers the SAME rank rather than ordering them arbitrarily', async () => {
      const { boardId, boardUuid } = await makeLeaderboardBoard(true);
      await seedSends(boardId, [
        { userId: TEST_USER_ID, climbUuid: TEST_CLIMB_UUID },
        { userId: SECOND_USER_ID, climbUuid: OTHER_TEST_CLIMB_UUID },
      ]);

      const board = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(board.entries).toHaveLength(2);
      expect(board.entries.map((entry) => entry.totalSends)).toEqual([1, 1]);
      expect(board.entries.map((entry) => entry.rank)).toEqual([1, 1]);

      // And the in-tie order is stable across refetches, so rows do not shuffle
      // under a reader between polls.
      const again = await socialBoardQueries.boardLeaderboard(undefined, { input: { boardUuid } }, authCtx());
      expect(again.entries.map((entry) => entry.userId)).toEqual(board.entries.map((entry) => entry.userId));
    });
  });

  // Per-connection backstop bookkeeping is pure in-memory roomManager state, so
  // these run without Redis.
  describe('crash backstop bookkeeping', () => {
    it('records the holding connection and is a safe no-op when nothing was held', async () => {
      const connectionId = `conn-backstop-${Date.now()}`;
      await roomManager.registerClient(connectionId);
      try {
        expect(roomManager.noteBoardWriter(connectionId, 4242, TEST_USER_ID)).toBe(true);
        expect(roomManager.getClient(connectionId)?.boardWriterEmitter).toEqual({
          boardId: 4242,
          emitterId: TEST_USER_ID,
          layerClaimToken: undefined,
        });
      } finally {
        await roomManager.removeClient(connectionId);
      }

      const emptyConnectionId = `conn-backstop-empty-${Date.now()}`;
      await roomManager.registerClient(emptyConnectionId);
      try {
        // A close with no recorded hold must not throw or broadcast, and its
        // synchronous marker must reject a late post-close writer note.
        await expect(roomManager.clearBoardWriterForConnection(emptyConnectionId)).resolves.toBeUndefined();
        expect(roomManager.noteBoardWriter(emptyConnectionId, 4242, TEST_USER_ID)).toBe(false);
        expect(roomManager.getClient(emptyConnectionId)?.boardWriterEmitter).toBeUndefined();
      } finally {
        await roomManager.removeClient(emptyConnectionId);
      }
    });
  });

  // The holder lives in Redis (the commitBoardClimb writer take and
  // clearBoardWriterIf are Redis-only). pubsub connects only when REDIS_URL is
  // configured (CI sets it); skip cleanly otherwise, mirroring the
  // FIFO-history test above.
  describe('holder state + hand-off (Redis)', () => {
    let redisOn = false;
    beforeAll(async () => {
      await pubsub.initialize().catch(() => {});
      redisOn = pubsub.isRedisConnected();
      if (!redisOn) {
        console.warn('[board-presence] pubsub Redis unavailable — skipping holder integration tests');
      }
    });

    afterAll(async () => {
      if (redisOn) await redisClientManager.disconnect().catch(() => {});
    });

    it('rechecks the socket claim after a durable reservation and sequences a successful release', async () => {
      if (!redisOn) return;
      const boardKey = String(await makeHolderBoard(authCtx()));
      const store = new BoardPresenceStore({
        isRedisAvailable: () => true,
        isRedisRequired: () => true,
        logger: { error: vi.fn(), warn: vi.fn() },
      });
      const snapshot = {
        boardId: Number(boardKey),
        seq: 1,
        layers: [],
        stale: false,
        observedAt: new Date().toISOString(),
      };
      await store.commitBoardLayers(boardKey, snapshot, TEST_USER_ID, 'old-socket');
      const allocator = vi.fn(async () => {
        await store.commitBoardLayers(boardKey, { ...snapshot, seq: 2 }, TEST_USER_ID, 'new-socket');
        return 50;
      });
      store.setBoardSeqAllocator(allocator);
      await expect(store.clearBoardWriterIf(boardKey, SECOND_USER_ID, 'other-socket')).resolves.toBeNull();
      expect(allocator).not.toHaveBeenCalled();
      await expect(store.clearBoardWriterIf(boardKey, TEST_USER_ID, 'old-socket')).resolves.toBeNull();
      await expect(store.getBoardWriter(boardKey)).resolves.toBe(TEST_USER_ID);
      allocator.mockImplementationOnce(async () => {
        // The same socket refreshed after disconnect reserved its durable sequence.
        await store.commitBoardLayers(boardKey, { ...snapshot, seq: 52 }, TEST_USER_ID, 'new-socket');
        return 51;
      });
      await expect(store.clearBoardWriterIf(boardKey, TEST_USER_ID, 'new-socket')).resolves.toBeNull();
      await expect(store.getBoardWriter(boardKey)).resolves.toBe(TEST_USER_ID);
      allocator.mockResolvedValueOnce(53);
      await expect(store.clearBoardWriterIf(boardKey, TEST_USER_ID, 'new-socket')).resolves.toBe(53);
      await expect(store.getBoardWriter(boardKey)).resolves.toBeNull();
      await expect(redisClientManager.getClients().publisher.get(`board:${boardKey}:seq`)).resolves.toBe('53');
    });

    it('allocates exactly one Redis disconnect sequence for two simultaneous releases', async () => {
      if (!redisOn) return;
      const boardKey = String(await makeHolderBoard(authCtx()));
      const store = new BoardPresenceStore({
        isRedisAvailable: () => true,
        isRedisRequired: () => true,
        logger: { error: vi.fn(), warn: vi.fn() },
      });
      const seq = await store.nextBoardSeq(boardKey);
      const emptyRoster = {
        boardId: Number(boardKey),
        seq,
        layers: [],
        stale: false,
        observedAt: new Date().toISOString(),
      };
      await expect(store.commitBoardLayers(boardKey, emptyRoster, TEST_USER_ID, 'socket')).resolves.toMatchObject({
        accepted: true,
        snapshot: { layers: [] },
      });
      await expect(store.commitBoardLayers(boardKey, emptyRoster, TEST_USER_ID, 'socket')).resolves.toMatchObject({
        accepted: false,
        snapshot: { layers: [] },
      });
      const unidentifiedLayer = {
        color: '#00FF00',
        remainingSeconds: 120,
        climbUuid: null,
        angle: null,
        geometryKnown: false,
        placementIds: [],
      };
      const latestSeq = await store.nextBoardSeq(boardKey);
      const occupiedRoster = { ...emptyRoster, seq: latestSeq, layers: [unidentifiedLayer] };
      for (const accepted of [true, false]) {
        await expect(store.commitBoardLayers(boardKey, occupiedRoster, TEST_USER_ID, 'socket')).resolves.toMatchObject({
          accepted,
          snapshot: { layers: [{ geometryKnown: false, placementIds: [] }] },
        });
      }
      const results = await Promise.all([
        store.clearBoardWriterIf(boardKey, TEST_USER_ID, 'socket'),
        store.clearBoardWriterIf(boardKey, TEST_USER_ID, 'socket'),
      ]);
      expect(results).toContain(latestSeq + 1);
      expect(results).toContain(null);
      expect(await store.nextBoardSeq(boardKey)).toBe(latestSeq + 2);
    });

    it('hands off to a new emitter and dedups same-emitter repeats', async () => {
      if (!redisOn) return;
      const boardId = await makeHolderBoard(authCtx());
      await pubsub.stampBoardMembership(String(boardId), SECOND_USER_ID);

      const changes: BoardConnectionChanged[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => {
        if (event.__typename === 'BoardConnectionChanged') changes.push(event);
      });

      // First send takes the free board → one hand-off.
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx(),
      );
      // Same emitter again → no re-broadcast.
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx(),
      );
      expect(changes).toHaveLength(1);
      // The broadcast carries the server-derived holder identity.
      expect(changes[0].holder?.userId).toBe(TEST_USER_ID);
      expect(changes[0].holder?.displayName).toBe(SENDER_DISPLAY_NAME);
      expect(changes[0].holder?.lastSentAt).toBeTruthy();
      expect(await pubsub.getBoardWriter(String(boardId))).toBe(TEST_USER_ID);

      // A different emitter takes over (always-take) → second hand-off.
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx({ userId: SECOND_USER_ID }),
      );
      expect(changes).toHaveLength(2);
      expect(changes[1].holder?.userId).toBe(SECOND_USER_ID);
      expect(await pubsub.getBoardWriter(String(boardId))).toBe(SECOND_USER_ID);

      unsubscribe();
    });

    it('boardConnection reflects the current holder, null once cleared', async () => {
      if (!redisOn) return;
      const boardId = await makeHolderBoard(authCtx());
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx(),
      );

      const holder = await boardPresenceQueries.boardConnection(undefined, { boardId }, authCtx());
      expect(holder?.userId).toBe(TEST_USER_ID);
      // The newest climb was sent by this holder, so their display identity is
      // adopted from it (rather than nulled as it would be for a mismatched sender).
      expect(holder?.displayName).toBe(SENDER_DISPLAY_NAME);

      expect(await boardPresenceMutations.reportBoardDisconnect(undefined, { boardId }, authCtx())).toBe(true);
      expect(await boardPresenceQueries.boardConnection(undefined, { boardId }, authCtx())).toBeNull();
    });

    it('reportBoardDisconnect only clears when the caller still holds the board', async () => {
      if (!redisOn) return;
      const boardId = await makeHolderBoard(authCtx());
      await pubsub.stampBoardMembership(String(boardId), SECOND_USER_ID);
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 40 },
        authCtx(),
      );

      // A non-holder's disconnect is a no-op (atomic compare-and-delete).
      expect(
        await boardPresenceMutations.reportBoardDisconnect(undefined, { boardId }, authCtx({ userId: SECOND_USER_ID })),
      ).toBe(false);
      expect(await pubsub.getBoardWriter(String(boardId))).toBe(TEST_USER_ID);

      // The holder's disconnect frees it and broadcasts holder: null.
      const changes: BoardConnectionChanged[] = [];
      const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => {
        if (event.__typename === 'BoardConnectionChanged') changes.push(event);
      });
      expect(await boardPresenceMutations.reportBoardDisconnect(undefined, { boardId }, authCtx())).toBe(true);
      expect(await pubsub.getBoardWriter(String(boardId))).toBeNull();
      expect(changes).toHaveLength(1);
      expect(changes[0].holder).toBeNull();
      unsubscribe();
    });

    it('crash backstop frees the wall on the holder connection drop, not another connection', async () => {
      if (!redisOn) return;
      const boardId = await makeHolderBoard(authCtx());
      const holderConnectionId = `conn-holder-${Date.now()}`;
      const otherConnectionId = `conn-other-${Date.now()}`;
      await roomManager.registerClient(holderConnectionId, undefined, TEST_USER_ID);
      await roomManager.registerClient(otherConnectionId, undefined, TEST_USER_ID);
      try {
        // Report from the holder connection so noteBoardWriter records the hold.
        await boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx({ connectionId: holderConnectionId }),
        );
        expect(await pubsub.getBoardWriter(String(boardId))).toBe(TEST_USER_ID);

        // A non-holder connection dropping does nothing.
        await roomManager.clearBoardWriterForConnection(otherConnectionId);
        expect(await pubsub.getBoardWriter(String(boardId))).toBe(TEST_USER_ID);

        // The holder connection dropping frees the wall + broadcasts holder: null.
        const changes: BoardConnectionChanged[] = [];
        const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => {
          if (event.__typename === 'BoardConnectionChanged') changes.push(event);
        });
        await roomManager.clearBoardWriterForConnection(holderConnectionId);
        expect(await pubsub.getBoardWriter(String(boardId))).toBeNull();
        expect(changes).toHaveLength(1);
        expect(changes[0].holder).toBeNull();
        unsubscribe();
      } finally {
        await roomManager.removeClient(holderConnectionId);
        await roomManager.removeClient(otherConnectionId);
      }
    });

    describe('reportBoardClear — "Turn off all lights" (#7015)', () => {
      async function boardLitByHolder(): Promise<number> {
        const boardId = await makeHolderBoard(authCtx());
        await boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx(),
        );
        return boardId;
      }

      async function collectPresenceEvents(boardId: number): Promise<{
        events: BoardPresenceEvent[];
        unsubscribe: () => void;
      }> {
        const events: BoardPresenceEvent[] = [];
        const unsubscribe = await pubsub.subscribeBoardPresence(String(boardId), (event) => {
          events.push(event);
        });
        return { events, unsubscribe };
      }

      it("tells every viewer the holder's wall went dark, naming the climb, and keeps history and the holder", async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        const history = await pubsub.getRecentBoardClimbs(String(boardId));
        // A set that commits between the clear's seq and its history read is
        // numbered after the clear; the clear must name the climb below its own seq.
        vi.spyOn(pubsub, 'getRecentBoardClimbs').mockResolvedValueOnce([
          { ...history[0], climbUuid: OTHER_TEST_CLIMB_UUID, seq: history[0].seq + 1000 },
          {
            ...history[0],
            climbUuid: OTHER_TEST_CLIMB_UUID,
            source: 'future-provider',
          } as unknown as BoardPresenceClimb,
          { ...history[0], climbUuid: OTHER_TEST_CLIMB_UUID, source: 'aurora', angle: null },
          { ...history[0], climbUuid: OTHER_TEST_CLIMB_UUID, source: 'kilter' },
          ...history,
        ]);
        const { events, unsubscribe } = await collectPresenceEvents(boardId);
        try {
          expect(await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx())).toBe(true);
          const cleared = events.filter(
            (event): event is BoardClimbCleared => event.__typename === 'BoardClimbCleared',
          );
          expect(cleared).toHaveLength(1);
          expect(cleared[0].climbUuid).toBe(TEST_CLIMB_UUID);
          const [lit] = await pubsub.getRecentBoardClimbs(String(boardId));
          expect(cleared[0].seq).toBeGreaterThan(lit.seq);
          // History keeps the send, and the phone is still connected.
          expect(lit.climbUuid).toBe(TEST_CLIMB_UUID);
          expect(await pubsub.getBoardWriter(String(boardId))).toBe(TEST_USER_ID);
          expect(events.some((event) => event.__typename === 'BoardConnectionChanged')).toBe(false);
          // Kept for a week, like the history it masks, not the 12 h membership window.
          const { publisher } = redisClientManager.getClients();
          expect(await publisher.ttl(`board:${boardId}:cleared`)).toBeGreaterThan(BOARD_MEMBERSHIP_TTL_MS / 1000);
        } finally {
          unsubscribe();
        }
      });

      it('refuses a clear from a member while someone else holds the board', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        await pubsub.stampBoardMembership(String(boardId), SECOND_USER_ID);
        const { events, unsubscribe } = await collectPresenceEvents(boardId);
        try {
          expect(
            await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx({ userId: SECOND_USER_ID })),
          ).toBe(false);
          expect(events).toHaveLength(0);
          expect(await pubsub.getActiveBoardClear(String(boardId))).toBeNull();
        } finally {
          unsubscribe();
        }
      });

      it('accepts a member clear on a free board (the crash backstop freed it while BLE stayed up)', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        const { publisher } = redisClientManager.getClients();
        await publisher.del(`board:${boardId}:writer`);
        expect(await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx())).toBe(true);
        expect(await pubsub.getActiveBoardClear(String(boardId))).toEqual(
          expect.objectContaining({ climbUuid: TEST_CLIMB_UUID }),
        );
      });

      it('rejects a clear from a caller that never connected to the board', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        await expect(
          boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx({ userId: SECOND_USER_ID })),
        ).rejects.toThrow('Not connected to this board');
      });

      it('publishes a fresh set when the same climb is re-lit inside the dedup window', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx());
        const { events, unsubscribe } = await collectPresenceEvents(boardId);
        try {
          await boardPresenceMutations.reportBoardClimb(
            undefined,
            { boardId, climb: makeQueueItemInput(), angle: 40 },
            authCtx(),
          );
          expect(events.filter((event) => event.__typename === 'BoardClimbSet')).toHaveLength(1);
          // The relit climb supersedes the clear for late joiners.
          expect(await pubsub.getActiveBoardClear(String(boardId))).toBeNull();
        } finally {
          unsubscribe();
        }
      });

      it('replays the clear to a late subscriber, and stops once a climb is lit again', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx());

        const lateJoiner = boardPresenceSubscriptions.boardNowPlaying.subscribe(undefined, { boardId }, authCtx());
        const replayed = await lateJoiner.next();
        expect(replayed.done).toBe(false);
        const replayedEvent = (replayed.value as { boardNowPlaying: BoardPresenceEvent }).boardNowPlaying;
        expect(replayedEvent).toEqual(
          expect.objectContaining({ __typename: 'BoardClimbCleared', climbUuid: TEST_CLIMB_UUID }),
        );
        await lateJoiner.return?.(undefined);

        await boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput({ uuid: OTHER_TEST_CLIMB_UUID }), angle: 40 },
          authCtx(),
        );
        const afterRelight = boardPresenceSubscriptions.boardNowPlaying.subscribe(undefined, { boardId }, authCtx());
        const firstEvent = afterRelight.next();
        handleLater(firstEvent);
        await new Promise((resolve) => setTimeout(resolve, 50));
        // Nothing was replayed: the first event is the next live one.
        await boardPresenceMutations.reportBoardClimb(
          undefined,
          { boardId, climb: makeQueueItemInput(), angle: 40 },
          authCtx(),
        );
        const live = await firstEvent;
        expect((live.value as { boardNowPlaying: BoardPresenceEvent }).boardNowPlaying.__typename).toBe(
          'BoardClimbSet',
        );
        await afterRelight.return?.(undefined);
      });

      it('keeps the newer of two racing clears', async () => {
        if (!redisOn) return;
        // The store alone: a fresh key, so no earlier run's clear can outrank these seqs.
        const boardId = `clear-race-${uuidv4()}`;
        const { publisher } = redisClientManager.getClients();
        await publisher.set(`board:${boardId}:seq`, 90, 'EX', 60);
        try {
          expect(await pubsub.commitBoardClear(boardId, { seq: 90, clearedAt: 'newer', climbUuid: null })).toBe(true);
          expect(await pubsub.commitBoardClear(boardId, { seq: 80, clearedAt: 'older', climbUuid: null })).toBe(false);
          expect(await pubsub.getActiveBoardClear(boardId)).toEqual({ seq: 90, clearedAt: 'newer', climbUuid: null });
        } finally {
          await publisher.del(`board:${boardId}:seq`, `board:${boardId}:cleared`);
        }
      });

      it('treats a clear as stale once the seq counter went back below it', async () => {
        if (!redisOn) return;
        const boardId = `clear-stale-${uuidv4()}`;
        const { publisher } = redisClientManager.getClients();
        try {
          await pubsub.commitBoardClear(boardId, { seq: 50, clearedAt: 'cleared', climbUuid: null });
          // The counter expired first (it is set a few ms earlier) or was reseeded.
          expect(await pubsub.getActiveBoardClear(boardId)).toBeNull();
          await publisher.set(`board:${boardId}:seq`, 12, 'EX', 60);
          expect(await pubsub.getActiveBoardClear(boardId)).toBeNull();
          await publisher.set(`board:${boardId}:seq`, 50, 'EX', 60);
          expect(await pubsub.getActiveBoardClear(boardId)).toEqual(expect.objectContaining({ seq: 50 }));
        } finally {
          await publisher.del(`board:${boardId}:seq`, `board:${boardId}:cleared`);
        }
      });

      it('does not let a set that loses the race to a clear leave its dedup marker behind', async () => {
        if (!redisOn) return;
        const boardId = `clear-marker-${uuidv4()}`;
        const { publisher } = redisClientManager.getClients();
        const commitSet = (seq: number) =>
          pubsub.commitBoardClimb({
            boardId,
            emitterId: TEST_USER_ID,
            climb: { climbUuid: TEST_CLIMB_UUID, sentAt: new Date().toISOString(), seq },
            climbUuid: TEST_CLIMB_UUID,
            effectiveAngle: 40,
            mirrored: false,
            sessionId: null,
          });
        try {
          await pubsub.commitBoardClear(boardId, { seq: 20, clearedAt: 'cleared', climbUuid: null });
          // A set numbered before the clear, whose pipeline runs after it.
          await commitSet(19);
          expect(await publisher.get(`board:${boardId}:lastReport`)).toBeNull();
          // A set numbered after the clear keeps its retry dedup.
          await commitSet(21);
          expect(await publisher.get(`board:${boardId}:lastReport`)).not.toBeNull();
        } finally {
          await publisher.del(
            `board:${boardId}:cleared`,
            `board:${boardId}:lastReport`,
            `board:${boardId}:history`,
            `board:${boardId}:writer`,
          );
        }
      });

      it('hides the discovery preview once the holder turned the lights off', async () => {
        if (!redisOn) return;
        const boardId = await boardLitByHolder();
        expect(await pubsub.getBoardDiscoveryClimb(String(boardId))).toEqual(
          expect.objectContaining({ uuid: TEST_CLIMB_UUID }),
        );
        await boardPresenceMutations.reportBoardClear(undefined, { boardId }, authCtx());
        expect(await pubsub.getBoardDiscoveryClimb(String(boardId))).toBeNull();
      });
    });
  });
});

// ============================================================
// PR A perf work: pipelined commit (A1), write-side idempotency (A2), seq
// continuity across dormancy (A3), stats cache (A4). Appended at the END —
// never disturb the timing-racy concurrent-config-create test earlier in the
// file (the only permitted mid-file edit was retargeting the three dwell-gate
// spies above from getBoardMembershipFirstSeen to getBoardReportGate).
//
// These describes reconnect `redisClientManager` directly rather than via
// `pubsub.initialize()`: that call is a one-time no-op once the "holder state
// + hand-off" describe above already initialized pubsub, and that describe's
// own afterAll disconnects redisClientManager — so exercising the real Redis
// paths again here needs an explicit reconnect.
// ============================================================

async function ensureRedisConnectedForTest(): Promise<boolean> {
  if (redisClientManager.isRedisConnected()) return true;
  try {
    return await redisClientManager.connect();
  } catch {
    return false;
  }
}

/**
 * Overwrites the NX-guarded first-seen stamp that resolveBoardForSerial /
 * stampBoardMembership already wrote, so the *real* getBoardReportGate
 * pipeline reads a "dwell met" value below — exercising the production read
 * path end-to-end instead of mocking around it.
 */
async function stampSustainedFirstSeen(redis: Redis, boardId: number, userId: string, msAgo = 120_000): Promise<void> {
  await redis.set(`presence:board:${boardId}:user:${userId}`, String(Date.now() - msAgo), 'EX', 43_200);
}

describe('board-presence pipelined commit (Redis)', () => {
  let redisOn = false;
  let testRedis: Redis | null = null;
  const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';

  beforeAll(async () => {
    redisOn = await ensureRedisConnectedForTest();
    if (!redisOn) {
      console.warn('[board-presence] Redis unavailable — skipping pipelined-commit tests');
      return;
    }
    testRedis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await testRedis.connect();
  });

  afterAll(async () => {
    if (testRedis) await testRedis.quit().catch(() => {});
  });

  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  let pipelineSerialCounter = 0;
  async function makePipelineBoard(ctx: ConnectionContext = authCtx()): Promise<number> {
    const serial = `PIPE-${Date.now().toString(36)}-${pipelineSerialCounter++}`;
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      ctx,
    );
    return resolved.boardId;
  }

  it('one report populates the history list and the writer key, both with a live TTL', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makePipelineBoard();

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );

    const historyKey = `board:${boardId}:history`;
    const writerKey = `board:${boardId}:writer`;
    const [historyEntries, writerValue, historyTtl, writerTtl] = await Promise.all([
      testRedis.lrange(historyKey, 0, -1),
      testRedis.get(writerKey),
      testRedis.pttl(historyKey),
      testRedis.pttl(writerKey),
    ]);

    expect(historyEntries).toHaveLength(1);
    expect((JSON.parse(historyEntries[0]) as BoardPresenceClimb).climbUuid).toBe(TEST_CLIMB_UUID);
    expect(writerValue).toBe(TEST_USER_ID);
    expect(historyTtl).toBeGreaterThan(0);
    expect(writerTtl).toBeGreaterThan(0);
  });
});

describe('board-presence write-side idempotency (Redis)', () => {
  let redisOn = false;
  let testRedis: Redis | null = null;
  const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';

  beforeAll(async () => {
    redisOn = await ensureRedisConnectedForTest();
    if (!redisOn) {
      console.warn('[board-presence] Redis unavailable — skipping write-side idempotency tests');
      return;
    }
    testRedis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await testRedis.connect();
  });

  afterAll(async () => {
    if (testRedis) await testRedis.quit().catch(() => {});
  });

  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  let idemSerialCounter = 0;
  async function makeIdemBoard(ctx: ConnectionContext = authCtx()): Promise<number> {
    const serial = `IDEM-${Date.now().toString(36)}-${idemSerialCounter++}`;
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      ctx,
    );
    return resolved.boardId;
  }

  async function countEvents(boardId: number): Promise<number> {
    const [row] = await db
      .select({ count: count() })
      .from(dbSchema.boardClimbEvents)
      .where(eq(dbSchema.boardClimbEvents.boardId, boardId));
    return Number((row as { count: number }).count);
  }

  // These tests verify through directly-observable state (the Redis FIFO
  // history list, the writer key, and durable Postgres rows) rather than by
  // subscribing to pubsub.subscribeBoardPresence: this file's earlier "holder
  // state + hand-off (Redis)" describe already disconnected redisClientManager
  // in its own afterAll (a describe we may not touch), which leaves pubsub's
  // internal Redis *subscriber* connection permanently closed for the rest of
  // this file — a test-harness artifact of reconnecting the publisher-side
  // client directly, not a production concern (ioredis reconnects live
  // clients automatically; only the test teardown calls `.quit()`). Every
  // write path exercised below (INCR/SET/EVAL/pipelines) goes through the
  // publisher client, which IS healthy after `ensureRedisConnectedForTest`.

  it('collapses an exact retry (same user/climb/angle) into a no-op: one history entry, one durable row, seq consumed once', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();
    await stampSustainedFirstSeen(testRedis, boardId, TEST_USER_ID);

    const firstAccepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    const seqAfterFirst = await testRedis.get(`board:${boardId}:seq`);

    const secondAccepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    const seqAfterSecond = await testRedis.get(`board:${boardId}:seq`);

    expect(firstAccepted).toBe(true);
    expect(secondAccepted).toBe(true);
    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history).toHaveLength(1);
    expect(await countEvents(boardId)).toBe(1);
    // The dedup path returns before allocating a seq, so the counter is unchanged.
    expect(seqAfterSecond).toBe(seqAfterFirst);
  });

  it('does not suppress a different climb, angle, or user (and a user change still hands off the writer)', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();
    await pubsub.stampBoardMembership(String(boardId), SECOND_USER_ID);
    const writerKey = `board:${boardId}:writer`;

    expect(await testRedis.get(writerKey)).toBeNull();

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(await testRedis.get(writerKey)).toBe(TEST_USER_ID);

    // Different climb, same user/angle.
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput({ uuid: OTHER_TEST_CLIMB_UUID }), angle: 40 },
      authCtx(),
    );
    // Different angle, back to the first climb.
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 45 },
      authCtx(),
    );
    // Different user, same climb/angle as the previous send — a hand-off.
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 45 },
      authCtx({ userId: SECOND_USER_ID }),
    );

    // None of the four sends were deduped — one FIFO entry each.
    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history).toHaveLength(4);
    expect(await testRedis.get(writerKey)).toBe(SECOND_USER_ID);
  });

  it('does not suppress a flip of the same climb, and records the orientation on the presence climb (#5238)', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput({ mirrored: false }), angle: 40 },
      authCtx(),
    );
    // Same user, climb and angle, inside the 10 s dedup window, but flipped on
    // the wall. That is a real wall change, not a retry.
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput({ mirrored: true }), angle: 40 },
      authCtx(),
    );
    // An exact retry of the flipped send is still a no-op.
    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput({ mirrored: true }), angle: 40 },
      authCtx(),
    );

    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history).toHaveLength(2);
    const [newest, oldest] = history.map((entry) => JSON.parse(entry) as BoardPresenceClimb);
    expect(newest.mirrored).toBe(true);
    expect(oldest.mirrored).toBe(false);
  });

  it('accepts a flip back to the first orientation inside the dedup window (#5238)', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();

    // Each accepted send overwrites the dedup marker, so flipping back to the
    // first orientation is compared against the flipped send, not the first one.
    for (const mirrored of [false, true, false]) {
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput({ mirrored }), angle: 40 },
        authCtx(),
      );
    }

    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history.map((entry) => (JSON.parse(entry) as BoardPresenceClimb).mirrored)).toEqual([false, true, false]);
  });

  it('stores an unknown orientation as null when an older reporter leaves mirrored out', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );

    const [entry] = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect((JSON.parse(entry) as BoardPresenceClimb).mirrored).toBeNull();
  });

  it('re-accepts a retry once the dedup window has expired', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeIdemBoard();

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    // Force the dedup marker to expire immediately instead of waiting out the real 10s window.
    await testRedis.pexpire(`board:${boardId}:lastReport`, 1);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const secondAccepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );

    expect(secondAccepted).toBe(true);
    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history).toHaveLength(2);
  });

  it('falls through (re-takes the writer) when the wall was freed between the send and its retry', async () => {
    if (!redisOn || !testRedis) return;
    // The canonical A2 retry cause is a socket drop right after the send — and
    // that same drop fires the WS-close backstop, which DELETEs the writer key
    // and broadcasts holder:null while the 10s lastReport marker survives. The
    // retry must NOT short-circuit then: it has to re-take the writer (and so
    // re-broadcast the hand-off), or every watcher shows the wall free while
    // this emitter holds it. The accepted cost is a duplicate history/durable
    // row with a fresh seq — holder correctness over row dedup.
    const boardId = await makeIdemBoard();
    await stampSustainedFirstSeen(testRedis, boardId, TEST_USER_ID);
    const writerKey = `board:${boardId}:writer`;

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(await testRedis.get(writerKey)).toBe(TEST_USER_ID);
    expect(await countEvents(boardId)).toBe(1);

    // Simulate the WS-close backstop: the writer key is cleared, lastReport isn't.
    await testRedis.del(writerKey);
    expect(await testRedis.get(`board:${boardId}:lastReport`)).not.toBeNull();

    // Identical retry, well inside the dedup window.
    const retryAccepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(retryAccepted).toBe(true);

    // The retry fell through the dedup: writer re-taken, and a second
    // history entry + durable row with a fresh, higher seq landed.
    expect(await testRedis.get(writerKey)).toBe(TEST_USER_ID);
    const history = await testRedis.lrange(`board:${boardId}:history`, 0, -1);
    expect(history).toHaveLength(2);
    expect(await countEvents(boardId)).toBe(2);
    const [durableRow] = await db
      .select({ distinct_seqs: countDistinct(dbSchema.boardClimbEvents.seq) })
      .from(dbSchema.boardClimbEvents)
      .where(eq(dbSchema.boardClimbEvents.boardId, boardId));
    expect(Number((durableRow as { distinct_seqs: number }).distinct_seqs)).toBe(2);
  });
});

describe('board-presence seq continuity across dormancy (Redis)', () => {
  let redisOn = false;
  let testRedis: Redis | null = null;
  const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';

  beforeAll(async () => {
    redisOn = await ensureRedisConnectedForTest();
    if (!redisOn) {
      console.warn('[board-presence] Redis unavailable — skipping seq continuity tests');
      return;
    }
    testRedis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await testRedis.connect();
    pubsub.setBoardSeqAllocator(allocateBoardPresenceSeq);
  });

  afterAll(async () => {
    // Restore DB-free defaults so later test files in the same worker never
    // inherit an allocator/floor provider that hits Postgres.
    pubsub.setBoardSeqAllocator(null);
    pubsub.setBoardSeqFloorProvider(async () => 0);
    if (testRedis) await testRedis.quit().catch(() => {});
  });

  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  let seqSerialCounter = 0;
  async function makeSeqBoard(ctx: ConnectionContext = authCtx()): Promise<number> {
    const serial = `SEQCONT-${Date.now().toString(36)}-${seqSerialCounter++}`;
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      ctx,
    );
    return resolved.boardId;
  }

  async function durableSeqs(boardId: number): Promise<number[]> {
    const rows = await db
      .select({ seq: dbSchema.boardClimbEvents.seq })
      .from(dbSchema.boardClimbEvents)
      .where(eq(dbSchema.boardClimbEvents.boardId, boardId))
      .orderBy(asc(dbSchema.boardClimbEvents.seq));
    return rows.map((row) => Number((row as { seq: number }).seq));
  }

  it('reseeds past the durable floor after the Redis seq counter is lost, keeping boardHistory newest-first intact', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeSeqBoard();
    await stampSustainedFirstSeen(testRedis, boardId, TEST_USER_ID);

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    const [firstSeq] = await durableSeqs(boardId);
    expect(firstSeq).toBeGreaterThan(0);

    // Simulate dormancy: the Redis seq key expired/was evicted, but the
    // durable Postgres row from the first send is still there.
    await testRedis.del(`board:${boardId}:seq`);

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput({ uuid: OTHER_TEST_CLIMB_UUID }), angle: 40 },
      authCtx(),
    );

    const seqs = await durableSeqs(boardId);
    expect(seqs).toHaveLength(2);
    expect(seqs[1]).toBeGreaterThan(firstSeq);

    const history = await boardPresenceQueries.boardHistory(undefined, { boardId }, authCtx());
    expect(history.map((row) => row.seq)).toEqual([seqs[1], seqs[0]]);
  });

  it('starts a brand-new board at seq 1 even right after a DEL with no durable rows', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeSeqBoard();
    await testRedis.del(`board:${boardId}:seq`); // no-op: the board never sent, so this key never existed
    expect(await pubsub.nextBoardSeq(String(boardId))).toBe(1);
  });

  it('keeps reservations monotonic after Redis loss when no climb was persisted', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeSeqBoard();
    const first = await pubsub.nextBoardSeq(String(boardId));
    const second = await pubsub.nextBoardSeq(String(boardId));
    expect(second).toBeGreaterThan(first);
    expect(await durableSeqs(boardId)).toEqual([]);

    await testRedis.del(`board:${boardId}:seq`);
    expect(await pubsub.nextBoardSeq(String(boardId))).toBeGreaterThan(second);
  });

  it('allocates distinct seqs above the durable floor under concurrent reports issued right after a reset', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeSeqBoard();
    await stampSustainedFirstSeen(testRedis, boardId, TEST_USER_ID);
    await pubsub.stampBoardMembership(String(boardId), SECOND_USER_ID);
    // Both concurrent senders below need the durable dwell gate satisfied, or
    // the under-dwell one's send is correctly accepted live but skipped
    // durably — which would make the "3 durable rows" assertion below fail
    // for a reason unrelated to seq continuity.
    await stampSustainedFirstSeen(testRedis, boardId, SECOND_USER_ID);

    await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    const [priorSeq] = await durableSeqs(boardId);

    await testRedis.del(`board:${boardId}:seq`);

    const [firstAccepted, secondAccepted] = await Promise.all([
      boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput({ uuid: OTHER_TEST_CLIMB_UUID }), angle: 40 },
        authCtx(),
      ),
      boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeQueueItemInput(), angle: 45 },
        authCtx({ userId: SECOND_USER_ID }),
      ),
    ]);
    expect(firstAccepted).toBe(true);
    expect(secondAccepted).toBe(true);

    const seqs = await durableSeqs(boardId);
    expect(seqs).toHaveLength(3);
    const [, second, third] = seqs;
    expect(second).toBeGreaterThan(priorSeq);
    expect(third).toBeGreaterThan(priorSeq);
    expect(second).not.toBe(third);
  });

  it('the Lua allocator (allocateBoardSeqAtLeast) advances monotonically above a given floor', async () => {
    if (!redisOn) return;
    const boardId = `lua-floor-test-${Date.now()}`;
    const first = await pubsub.allocateBoardSeqAtLeast(boardId, 500);
    const second = await pubsub.allocateBoardSeqAtLeast(boardId, 500);
    expect(first).toBe(501);
    expect(second).toBe(502);
  });

  it('memoizes the floor check: one provider call while the counter grows, re-consulted after a counter loss', async () => {
    if (!redisOn || !testRedis) return;
    let providerCalls = 0;
    pubsub.setBoardSeqAllocator(null);
    pubsub.setBoardSeqFloorProvider(async () => {
      providerCalls += 1;
      return 0;
    });
    try {
      const syntheticBoardId = `memo-${Date.now().toString(36)}`;
      expect(await pubsub.nextBoardSeq(syntheticBoardId)).toBe(1);
      expect(providerCalls).toBe(1);

      // Early-life growth: each fresh INCR is strictly ahead of the
      // watermark, so the Postgres floor lookup is not repeated.
      await pubsub.nextBoardSeq(syntheticBoardId);
      await pubsub.nextBoardSeq(syntheticBoardId);
      expect(providerCalls).toBe(1);

      // Counter loss while the process is up: INCR restarts at 1, which is
      // NOT ahead of the watermark — the floor must be re-consulted (this is
      // the hole a naive floor-value memo would leave open).
      await testRedis.del(`board:${syntheticBoardId}:seq`);
      await pubsub.nextBoardSeq(syntheticBoardId);
      expect(providerCalls).toBe(2);
    } finally {
      // Restore this describe's real provider for any later Redis-gated test.
      pubsub.setBoardSeqFloorProvider(getBoardSeqFloor);
      pubsub.setBoardSeqAllocator(allocateBoardPresenceSeq);
    }
  });

  it('keeps retrying a failed floor consultation past the reseed threshold, then jumps the floor once it recovers', async () => {
    if (!redisOn || !testRedis) return;
    // The hazard: a fresh counter (post-dormancy) on a board whose durable
    // floor is high, while the floor lookup fails transiently for the whole
    // <= threshold window. Without a sticky retry, the counter would cross
    // the threshold still below the floor and never consult Postgres again —
    // clients holding pre-reset high seqs would treat every later event as
    // stale and the live wall would freeze forever.
    let providerHealthy = false;
    let providerCalls = 0;
    pubsub.setBoardSeqAllocator(null);
    pubsub.setBoardSeqFloorProvider(async () => {
      providerCalls += 1;
      if (!providerHealthy) throw new Error('simulated transient Postgres blip');
      return 500;
    });
    try {
      // Fresh synthetic board = the post-counter-loss state (INCR from 1).
      const syntheticBoardId = `sticky-${Date.now().toString(36)}`;
      const allocatedDuringOutage: number[] = [];
      for (let sendIndex = 0; sendIndex < 55; sendIndex++) {
        allocatedDuringOutage.push(await pubsub.nextBoardSeq(syntheticBoardId));
      }
      // Every allocation degraded to the raw INCR (still below the floor)...
      expect(allocatedDuringOutage[54]).toBe(55);
      // ...and calls 51..55 prove the retry is sticky: without the pending
      // flag the consultation would have stopped at the 50 threshold.
      expect(providerCalls).toBe(55);

      // Postgres recovers: the very next allocation consults the floor and
      // jumps past it.
      providerHealthy = true;
      expect(await pubsub.nextBoardSeq(syntheticBoardId)).toBe(501);

      // The pending flag is cleared by the success: subsequent allocations
      // (now far past the threshold) skip the consultation again.
      const callsAfterRecovery = providerCalls;
      expect(await pubsub.nextBoardSeq(syntheticBoardId)).toBe(502);
      expect(providerCalls).toBe(callsAfterRecovery);
    } finally {
      pubsub.setBoardSeqFloorProvider(getBoardSeqFloor);
      pubsub.setBoardSeqAllocator(allocateBoardPresenceSeq);
    }
  });
});

describe('board-presence stats cache (Redis)', () => {
  let redisOn = false;
  let testRedis: Redis | null = null;
  const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';

  beforeAll(async () => {
    redisOn = await ensureRedisConnectedForTest();
    if (!redisOn) {
      console.warn('[board-presence] Redis unavailable — skipping stats cache tests');
      return;
    }
    testRedis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await testRedis.connect();
  });

  afterAll(async () => {
    if (testRedis) await testRedis.quit().catch(() => {});
  });

  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  function statsCacheKey(boardId: number): string {
    return `boardsesh:board-stats:v1:${boardId}`;
  }

  let statsSerialCounter = 0;
  async function makeStatsBoard(): Promise<number> {
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      {
        serial: `STATSCACHE-${Date.now().toString(36)}-${statsSerialCounter++}`,
        boardType: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: '1,2',
      },
      authCtx(),
    );
    return resolved.boardId;
  }

  async function insertSendTick(boardId: number, climbUuid: string, difficulty: number): Promise<void> {
    await db.insert(dbSchema.boardseshTicks).values({
      uuid: uuidv4(),
      userId: TEST_USER_ID,
      boardType: 'kilter',
      climbUuid: climbUuid,
      angle: 40,
      isMirror: false,
      status: 'send',
      attemptCount: 1,
      difficulty: difficulty,
      isBenchmark: false,
      comment: '',
      climbedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      boardId: boardId,
    });
  }

  // saveTick's explicit-boardId fast path only attaches boardId when the
  // FULL config matches the board (see saveTick's configMatches check in
  // ticks/mutations.ts) — layoutId/sizeId/setIds must mirror makeStatsBoard's
  // config below, or saveTick silently drops boardId (warns "config
  // mismatch") and queueBoardStatsPublish never fires.
  function baseSaveTickInput(boardId: number) {
    return {
      boardType: 'kilter',
      climbUuid: TEST_CLIMB_UUID,
      angle: 40,
      isMirror: false,
      status: 'send',
      attemptCount: 1,
      quality: null,
      difficulty: 17,
      isBenchmark: false,
      comment: '',
      climbedAt: new Date().toISOString(),
      boardId,
      layoutId: 1,
      sizeId: 10,
      setIds: '1,2',
    };
  }

  /**
   * Wait for the read path's fire-and-forget cache SET to land.
   *
   * `boardPresenceStats` returns before its Redis write resolves, so a fixed
   * sleep is a bet on how loaded the machine is — a 50ms one lost that bet on a
   * full-suite CI shard and made the two cases below fail as "the cache missed".
   * Poll for the key instead, so the wait costs a couple of milliseconds when
   * things are quick and still holds up when they are not.
   */
  async function waitForCachedStats(
    testRedisClient: Redis,
    boardId: number,
    timeoutMs = 10_000,
  ): Promise<string | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const cachedRaw = await testRedisClient.get(statsCacheKey(boardId));
      if (cachedRaw !== null) return cachedRaw;
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  it('populates the cache on a miss and serves the same snapshot on a subsequent read', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();
    await insertSendTick(boardId, TEST_CLIMB_UUID, 17);

    expect(await testRedis.get(statsCacheKey(boardId))).toBeNull();

    const first = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
    expect(first.climbsSentCount).toBe(1);

    const cachedRaw = await waitForCachedStats(testRedis, boardId);
    expect(cachedRaw).not.toBeNull();
    expect(JSON.parse(cachedRaw!)).toEqual(first);
  });

  it('serves the cached snapshot even after a fresh tick lands directly in Postgres', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();
    await insertSendTick(boardId, TEST_CLIMB_UUID, 17);

    const first = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
    expect(first.climbsSentCount).toBe(1);
    // The second read below only exercises the cache once this landed; without
    // the wait it silently becomes a second cold query and asserts nothing.
    expect(await waitForCachedStats(testRedis, boardId)).not.toBeNull();

    // A second send lands straight in Postgres, bypassing saveTick (and so
    // never calling queueBoardStatsPublish) — the query must still serve the
    // cached snapshot rather than recomputing.
    await insertSendTick(boardId, OTHER_TEST_CLIMB_UUID, 18);
    const second = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
    expect(second).toEqual(first);
    expect(second.climbsSentCount).toBe(1);
  });

  // Polls the Redis cache key directly (never the rate-limited GraphQL
  // query) so a several-second debounce wait can't trip applyRateLimit.
  async function pollCacheUntil(
    testRedisClient: Redis,
    boardId: number,
    predicate: (stats: BoardPresenceStats) => boolean,
    timeoutMs = 6000,
  ): Promise<BoardPresenceStats | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const cachedRaw = await testRedisClient.get(statsCacheKey(boardId));
      if (cachedRaw) {
        const stats = JSON.parse(cachedRaw) as BoardPresenceStats;
        if (predicate(stats)) return stats;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
  }

  it('saveTick refreshes the cache after the debounce window, matching a cold query', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();

    await tickMutations.saveTick(undefined, { input: baseSaveTickInput(boardId) }, authCtx());

    // publishBoardStats sets the cache to the exact snapshot it also pushes
    // as BoardStatsUpdated (see stats.ts), so a matching cache entry proves
    // the debounced publish landed.
    const cached = await pollCacheUntil(testRedis, boardId, (stats) => stats.climbsSentCount === 1);
    expect(cached).not.toBeNull();

    const queried = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
    expect(queried).toEqual(cached);
  });

  it('deleteTick refreshes the cache after the debounce window', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();

    const saved = (await tickMutations.saveTick(undefined, { input: baseSaveTickInput(boardId) }, authCtx())) as {
      uuid: string;
    };

    const afterSave = await pollCacheUntil(testRedis, boardId, (stats) => stats.climbsSentCount === 1);
    expect(afterSave).not.toBeNull();

    await tickMutations.deleteTick(undefined, { uuid: saved.uuid }, authCtx());

    const afterDelete = await pollCacheUntil(testRedis, boardId, (stats) => stats.climbsSentCount === 0);
    expect(afterDelete).not.toBeNull();
  });

  it('updateTick refreshes the cache after the debounce window (attempt -> send)', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();

    // Log an ATTEMPT: counts toward distinct climbers but not sends.
    const saved = (await tickMutations.saveTick(
      undefined,
      { input: { ...baseSaveTickInput(boardId), status: 'attempt', attemptCount: 2 } },
      authCtx(),
    )) as { uuid: string };

    const afterSave = await pollCacheUntil(
      testRedis,
      boardId,
      (stats) => stats.distinctClimbersCount === 1 && stats.climbsSentCount === 0,
    );
    expect(afterSave).not.toBeNull();

    // The motivating edit: flipping attempt -> send must refresh the wall's
    // live tiles + cache (pre-existing staleness this PR fixes).
    await tickMutations.updateTick(undefined, { uuid: saved.uuid, input: { status: 'send' } }, authCtx());

    const afterUpdate = await pollCacheUntil(testRedis, boardId, (stats) => stats.climbsSentCount === 1);
    expect(afterUpdate).not.toBeNull();
  });

  it('a late query-miss cache write (SET NX) never rolls back a fresher publish-path snapshot', async () => {
    if (!redisOn || !testRedis) return;
    const boardId = await makeStatsBoard();
    const emptyStats: BoardPresenceStats = {
      climbsSentCount: 0,
      distinctClimbersCount: 0,
      hardestGrade: null,
      hardestSend: null,
      topGrade: null,
      lastSentAt: null,
    };
    const staleSnapshot: BoardPresenceStats = { ...emptyStats, climbsSentCount: 4 };
    const freshSnapshot: BoardPresenceStats = { ...emptyStats, climbsSentCount: 5 };
    const readCache = async () => JSON.parse((await testRedis!.get(statsCacheKey(boardId)))!) as BoardPresenceStats;
    const flushFireAndForget = () => new Promise((resolve) => setTimeout(resolve, 50));

    // True miss: the query-path NX write populates the key.
    setCachedBoardPresenceStats(boardId, staleSnapshot, { onlyIfAbsent: true });
    await flushFireAndForget();
    expect(await readCache()).toEqual(staleSnapshot);

    // The authoritative publish-path write (plain SET) overwrites it...
    setCachedBoardPresenceStats(boardId, freshSnapshot);
    await flushFireAndForget();
    expect(await readCache()).toEqual(freshSnapshot);

    // ...and a late query-miss write that lost the race (computed before the
    // publish, landing after it) is a no-op instead of a rollback.
    setCachedBoardPresenceStats(boardId, staleSnapshot, { onlyIfAbsent: true });
    await flushFireAndForget();
    expect(await readCache()).toEqual(freshSnapshot);
  });

  it('still computes stats correctly when Redis is unavailable (cache is best-effort)', async () => {
    const boardId = await makeStatsBoard();
    await insertSendTick(boardId, TEST_CLIMB_UUID, 17);

    vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(false);
    const stats = await boardPresenceQueries.boardPresenceStats(undefined, { boardId }, authCtx());
    expect(stats.climbsSentCount).toBe(1);
  });
});

// ============================================================
// commitBoardClimb degraded path: a failed / unavailable writer slot must
// never fabricate a hand-off broadcast (the writerSlotOk gate). Appended at
// the END of the file (see the ordering note above).
// ============================================================
describe('board-presence commit degradation', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
    await seedCatalogClimb();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
  });

  it('commitBoardClimb reports writerSlotOk=false (previousWriter is a fabrication) when Redis is unavailable', async () => {
    vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(false);
    const result = await pubsub.commitBoardClimb({
      boardId: '999999',
      emitterId: 'emitter-degraded',
      climb: { climbUuid: 'climb-degraded', sentAt: new Date().toISOString(), seq: 1 },
      climbUuid: 'climb-degraded',
      effectiveAngle: 40,
      mirrored: false,
      sessionId: null,
    });
    expect(result).toEqual({
      previousWriter: null,
      writerSlotOk: false,
      sessionBindingChanged: false,
      sessionBoardChanged: false,
    });
  });

  it('reportBoardClimb publishes the climb but no hand-off when the writer slot did not verifiably execute', async () => {
    const resolved = await boardPresenceMutations.resolveBoardForSerial(
      undefined,
      { serial: `DEGR-${Date.now().toString(36)}`, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2' },
      authCtx(),
    );
    const boardId = resolved.boardId;

    // Simulate the failing-pipeline seam: previousWriter: null is a
    // fabrication and writerSlotOk says so. The resolver must still accept
    // the report and publish BoardClimbSet, but must NOT infer a free->held
    // hand-off from the fabricated null.
    vi.spyOn(pubsub, 'commitBoardClimb').mockResolvedValue({
      previousWriter: null,
      writerSlotOk: false,
      sessionBindingChanged: false,
      sessionBoardChanged: false,
    });
    const publishSpy = vi.spyOn(pubsub, 'publishBoardPresenceEvent');

    const accepted = await boardPresenceMutations.reportBoardClimb(
      undefined,
      { boardId, climb: makeQueueItemInput(), angle: 40 },
      authCtx(),
    );
    expect(accepted).toBe(true);

    const publishedTypenames = publishSpy.mock.calls.map(([, event]) => event.__typename);
    expect(publishedTypenames).toContain('BoardClimbSet');
    expect(publishedTypenames).not.toContain('BoardConnectionChanged');
  });
});
