import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vite-plus/test';
import Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import type {
  BoardPresenceClimb,
  BoardQueuePreview,
  ClimbQueueItem,
  ClimbQueueItemInput,
  ConnectionContext,
  QueueEvent,
  QueueState,
} from '@boardsesh/shared-schema';
import { db } from '../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { pubsub } from '../pubsub';
import { redisClientManager } from '../redis/client';
import {
  BOARD_QUEUE_PREVIEW_UP_NEXT_CAP,
  buildBoardQueuePreview,
  getBoardQueuePreviewSnapshot,
  publishBoardQueuePreviewForSession,
  publishBoardQueuePreviewTombstoneForBoard,
  publishBoardQueuePreviewTombstoneForSession,
  registerBoardQueuePreviewHook,
  toBoardQueuePreviewItem,
} from '../services/board-queue-preview';
import {
  boardQueuePreviewQueries,
  boardQueuePreviewSubscriptions,
} from '../graphql/resolvers/board-presence/queue-preview';
import { boardPresenceMutations } from '../graphql/resolvers/board-presence/mutations';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { roomManager } from '../services/room-manager';
import { socialBoardMutations } from '../graphql/resolvers/social/boards';
import { userMutations } from '../graphql/resolvers/users/mutations';
import { sessionEditMutations } from '../graphql/resolvers/social/session-mutations';
import * as boardQueuePreviewService from '../services/board-queue-preview';
import { createBarrier } from './helpers/concurrency';
import { mergeDuplicateBoards } from '../services/merge-duplicate-boards';
import { boardRepairStateHash } from '../services/board-repair-state';
import { notifyResourcePrivacyChanged } from '../services/board-session-privacy';

const TEST_USER_ID = 'board-queue-preview-test-user';
const TEST_BOARD_PATH = 'queue-preview-test/1/10/1,2/40';
// Secret markers that must NEVER appear in a redacted preview payload.
const SECRET_USER_ID = 'super-secret-user-id';
const SECRET_USERNAME = 'Secret Climber Name';
const SECRET_AVATAR_URL = 'https://example.com/secret-avatar.jpg';

function authCtx(overrides: Partial<ConnectionContext> = {}): ConnectionContext {
  return {
    connectionId: `conn-${Math.random().toString(36).slice(2)}`,
    isAuthenticated: true,
    userId: TEST_USER_ID,
    ...overrides,
  } as ConnectionContext;
}

const anonCtx = () => authCtx({ isAuthenticated: false, userId: undefined });

function makeQueueItem(n: number, overrides: Partial<ClimbQueueItem> = {}): ClimbQueueItem {
  return {
    uuid: `queue-item-${n}`,
    climb: {
      uuid: `climb-${n}`,
      setter_username: `setter-${n}`,
      name: `Climb ${n}`,
      frames: `p${n}r12`,
      angle: 40,
      ascensionist_count: 3,
      difficulty: 'V5',
      quality_average: '4.0',
      stars: 4,
      difficulty_error: '0',
      benchmark_difficulty: null,
    },
    // User-identifying fields the redaction must strip.
    addedBy: SECRET_USER_ID,
    addedByUser: { id: SECRET_USER_ID, username: SECRET_USERNAME, avatarUrl: SECRET_AVATAR_URL },
    tickedBy: [SECRET_USER_ID],
    ...overrides,
  };
}

function makeQueueState(queue: ClimbQueueItem[], currentClimbQueueItem: ClimbQueueItem | null): QueueState {
  return { queue, currentClimbQueueItem, sequence: 1, stateHash: 'hash' };
}

function makePresenceClimb(): BoardPresenceClimb {
  return { climbUuid: 'presence-climb', sentAt: new Date().toISOString(), seq: 1 };
}

function makeQueueEvent(item: ClimbQueueItem): QueueEvent {
  return { __typename: 'QueueItemAdded', sequence: 1, stateHash: 'hash', item };
}

let boardSlugCounter = 0;
/**
 * Insert a board and return both keys: the numeric id the preview channel is
 * keyed by, and the (real, schema-valid) uuid the social board mutations take.
 */
async function makeBoardRow({
  isPublic,
  isUnlisted = false,
  ownerId = TEST_USER_ID,
}: {
  isPublic: boolean;
  isUnlisted?: boolean;
  ownerId?: string;
}): Promise<{ id: number; uuid: string }> {
  const slug = `qp-board-${Date.now().toString(36)}-${boardSlugCounter++}`;
  const boardUuid = uuidv4();
  const [row] = await db
    .insert(dbSchema.userBoards)
    .values({
      uuid: boardUuid,
      slug,
      ownerId,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,2',
      name: 'Queue Preview Wall',
      serialNumber: null,
      isPublic,
      isUnlisted,
    })
    .returning({ id: dbSchema.userBoards.id });
  return { id: Number(row.id), uuid: boardUuid };
}

async function makeBoard(options: { isPublic: boolean; isUnlisted?: boolean; ownerId?: string }): Promise<number> {
  const { id } = await makeBoardRow(options);
  return id;
}

async function makeSession({
  boardId,
  isPublic,
  status = 'active',
  lastActivity = new Date(),
  createdByUserId,
}: {
  boardId: number | null;
  isPublic: boolean;
  status?: string;
  lastActivity?: Date;
  createdByUserId?: string;
}): Promise<string> {
  const sessionId = uuidv4();
  await db.insert(dbSchema.boardSessions).values({
    id: sessionId,
    boardPath: TEST_BOARD_PATH,
    status,
    isPublic,
    boardId,
    lastActivity,
    createdByUserId,
  });
  return sessionId;
}

async function seedQueueState(
  sessionId: string,
  queue: ClimbQueueItem[],
  currentClimbQueueItem: ClimbQueueItem | null,
): Promise<void> {
  await db.insert(dbSchema.boardSessionQueues).values({
    sessionId,
    queue,
    currentClimbQueueItem,
    version: 1,
    sequence: 1,
  });
}

/** Bind session↔board the way reportBoardClimb does (local-mode maps here). */
async function bindSessionToBoard(sessionId: string, boardId: number): Promise<void> {
  await pubsub.commitBoardClimb({
    boardId: String(boardId),
    emitterId: TEST_USER_ID,
    climb: makePresenceClimb(),
    climbUuid: 'presence-climb',
    effectiveAngle: 40,
    mirrored: false,
    sessionId,
  });
}

async function seedUser(): Promise<void> {
  await db.execute(sql`
    INSERT INTO users (id, email, name, image, created_at, updated_at)
    VALUES (${TEST_USER_ID}, 'kiosk@board-queue-preview.test', 'Kiosk Tester', null, now(), now())
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
  `);
}

/** The system board owner (`shared.ts#ensureSystemBoardOwner` equivalent for tests). */
async function seedSystemBoardOwner(): Promise<void> {
  await db.execute(sql`
    INSERT INTO users (id, email, name, created_at, updated_at)
    VALUES (${SYSTEM_BOARD_OWNER_ID}, 'system@boardsesh.com', 'Boardsesh', now(), now())
    ON CONFLICT DO NOTHING
  `);
}

async function cleanup(): Promise<void> {
  // board_session_queues cascades from board_sessions.
  await db.execute(sql`DELETE FROM board_sessions WHERE board_path = ${TEST_BOARD_PATH}`);
  // Slug-scoped so it also covers system-owned boards created by makeBoard
  // (the shared system user row itself is left in place).
  await db.execute(sql`DELETE FROM user_boards WHERE owner_id = ${TEST_USER_ID} OR slug LIKE 'qp-board-%'`);
  await db.execute(sql`DELETE FROM users WHERE id = ${TEST_USER_ID}`);
}

/** A public board with a public, active, queue-seeded session bound to it. */
async function makePreviewableSession(): Promise<{ boardId: number; boardUuid: string; sessionId: string }> {
  const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: true });
  const sessionId = await makeSession({ boardId, isPublic: true });
  const queue = [makeQueueItem(1), makeQueueItem(2)];
  await seedQueueState(sessionId, queue, queue[0]);
  await bindSessionToBoard(sessionId, boardId);
  return { boardId, boardUuid, sessionId };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll until `condition` holds (for fire-and-forget publishes). */
async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('waitFor timed out');
    }
    await sleep(10);
  }
}

// ============================================================
// Redaction (pure — no DB, no Redis)
// ============================================================
describe('board-queue-preview redaction', () => {
  const ALLOWED_ITEM_KEYS = ['angle', 'climbUuid', 'frames', 'grade', 'gradeColor', 'name', 'queueItemUuid', 'setter'];

  it('exposes ONLY climb-catalog fields on preview items — no user-identifying keys', () => {
    const item = toBoardQueuePreviewItem(makeQueueItem(1));

    expect(Object.keys(item).sort()).toEqual(ALLOWED_ITEM_KEYS);
    expect(item).toEqual({
      queueItemUuid: 'queue-item-1',
      climbUuid: 'climb-1',
      name: 'Climb 1',
      grade: 'V5',
      gradeColor: null,
      frames: 'p1r12',
      angle: 40,
      setter: 'setter-1',
    });
  });

  it('never leaks addedBy/addedByUser/tickedBy or their values anywhere in the preview', () => {
    const queue = [makeQueueItem(1), makeQueueItem(2), makeQueueItem(3)];
    const preview = buildBoardQueuePreview(42, makeQueueState(queue, queue[0]));

    const serialized = JSON.stringify(preview);
    expect(serialized).not.toContain('addedBy');
    expect(serialized).not.toContain('addedByUser');
    expect(serialized).not.toContain('tickedBy');
    expect(serialized).not.toContain('avatarUrl');
    expect(serialized).not.toContain(SECRET_USER_ID);
    expect(serialized).not.toContain(SECRET_USERNAME);
    expect(serialized).not.toContain(SECRET_AVATAR_URL);

    for (const previewItem of [preview.current!, ...preview.upNext]) {
      expect(Object.keys(previewItem).sort()).toEqual(ALLOWED_ITEM_KEYS);
    }
  });

  it('slices upNext to the items after the current one and reports the uncapped queueLength', () => {
    const queue = Array.from({ length: 15 }, (_, index) => makeQueueItem(index));
    const preview = buildBoardQueuePreview(42, makeQueueState(queue, queue[2]));

    expect(preview.boardId).toBe(42);
    expect(preview.current?.queueItemUuid).toBe('queue-item-2');
    expect(preview.upNext).toHaveLength(BOARD_QUEUE_PREVIEW_UP_NEXT_CAP);
    expect(preview.upNext[0].queueItemUuid).toBe('queue-item-3');
    expect(preview.upNext[BOARD_QUEUE_PREVIEW_UP_NEXT_CAP - 1].queueItemUuid).toBe(
      `queue-item-${2 + BOARD_QUEUE_PREVIEW_UP_NEXT_CAP}`,
    );
    expect(preview.queueLength).toBe(15);
    expect(Date.parse(preview.updatedAt)).not.toBeNaN();
  });

  it('starts upNext at the queue head when there is no current item (or it is not in the queue)', () => {
    const queue = [makeQueueItem(1), makeQueueItem(2)];

    const noCurrent = buildBoardQueuePreview(42, makeQueueState(queue, null));
    expect(noCurrent.current).toBeNull();
    expect(noCurrent.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-1', 'queue-item-2']);

    const detachedCurrent = buildBoardQueuePreview(42, makeQueueState(queue, makeQueueItem(99)));
    expect(detachedCurrent.current?.queueItemUuid).toBe('queue-item-99');
    expect(detachedCurrent.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-1', 'queue-item-2']);
  });

  it('starts upNext at the History / Up next line when nothing is current (F3)', () => {
    // After the current climb is removed, History stays History on the kiosk.
    const queue = [makeQueueItem(1), makeQueueItem(2), makeQueueItem(3)];

    const noCurrent = buildBoardQueuePreview(42, { ...makeQueueState(queue, null), historyCount: 1 });
    expect(noCurrent.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2', 'queue-item-3']);

    // An orphan current climb (a room written before F3) reads as nothing current.
    const orphan = buildBoardQueuePreview(42, { ...makeQueueState(queue, makeQueueItem(99)), historyCount: 2 });
    expect(orphan.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-3']);

    // With a climb current the line is derived from it; a stale historyCount is ignored.
    const withCurrent = buildBoardQueuePreview(42, { ...makeQueueState(queue, queue[0]), historyCount: 2 });
    expect(withCurrent.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2', 'queue-item-3']);
  });
});

// ============================================================
// Binding (local / Redis-less fallback maps) + DB fallback
// ============================================================
describe('board-queue-preview binding', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('commitBoardClimb records the session↔board binding both ways (local fallback)', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true });

    await bindSessionToBoard(sessionId, boardId);

    expect(await pubsub.getSessionBoard(sessionId)).toBe(String(boardId));
    expect(await pubsub.getBoardSession(String(boardId))).toBe(sessionId);
  });

  it('falls back to the newest active public board_sessions row when no live binding exists', async () => {
    const boardId = await makeBoard({ isPublic: true });
    // Older public session, newer public session, and a newest-but-private one
    // (which must NOT be picked over the newest public session).
    const olderSessionId = await makeSession({
      boardId,
      isPublic: true,
      lastActivity: new Date(Date.now() - 60_000),
    });
    const newerSessionId = await makeSession({ boardId, isPublic: true, lastActivity: new Date() });
    await makeSession({ boardId, isPublic: false, lastActivity: new Date(Date.now() + 60_000) });

    const queue = [makeQueueItem(1), makeQueueItem(2)];
    await seedQueueState(newerSessionId, queue, queue[0]);
    await seedQueueState(olderSessionId, [makeQueueItem(9)], null);

    const preview = await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx());
    expect(preview).not.toBeNull();
    expect(preview!.current?.queueItemUuid).toBe('queue-item-1');
    expect(preview!.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
    expect(preview!.queueLength).toBe(2);
  });

  it('ended sessions are not previewable through the DB fallback', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true, status: 'ended' });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);

    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).toBeNull();
  });

  it('commitBoardClimb reports whether this send created or changed the reverse binding (local fallback)', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const firstSessionId = await makeSession({ boardId, isPublic: true });
    const secondSessionId = await makeSession({ boardId, isPublic: true });

    const commit = (sessionId: string | null) =>
      pubsub.commitBoardClimb({
        boardId: String(boardId),
        emitterId: TEST_USER_ID,
        climb: makePresenceClimb(),
        climbUuid: 'presence-climb',
        effectiveAngle: 40,
        mirrored: false,
        sessionId,
      });

    // First bind creates the binding…
    expect(await commit(firstSessionId)).toMatchObject({ sessionBindingChanged: true, sessionBoardChanged: true });
    // …a re-stamp of the same session is not a change…
    expect(await commit(firstSessionId)).toMatchObject({ sessionBindingChanged: false, sessionBoardChanged: false });
    // …a hand-off to another session is…
    expect(await commit(secondSessionId)).toMatchObject({ sessionBindingChanged: true, sessionBoardChanged: true });
    // …and a session-less (solo) report never is.
    expect(await commit(null)).toMatchObject({ sessionBindingChanged: false, sessionBoardChanged: false });
    // The first session moving to another wall changes its forward binding.
    const otherBoardId = await makeBoard({ isPublic: true });
    const moved = await pubsub.commitBoardClimb({
      boardId: String(otherBoardId),
      emitterId: TEST_USER_ID,
      climb: makePresenceClimb(),
      climbUuid: 'presence-climb',
      effectiveAngle: 40,
      mirrored: false,
      sessionId: firstSessionId,
    });
    expect(moved.sessionBoardChanged).toBe(true);
  });

  it('a stale binding to an ENDED session falls back to the newest active public session (wall hand-off)', async () => {
    const boardId = await makeBoard({ isPublic: true });
    // Session A binds the board, then ends. Bindings are TTL'd, never cleared
    // on session end, so the reverse key still points at A.
    const endedSessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(endedSessionId, [makeQueueItem(9)], null);
    await bindSessionToBoard(endedSessionId, boardId);
    await db
      .update(dbSchema.boardSessions)
      .set({ status: 'ended' })
      .where(eq(dbSchema.boardSessions.id, endedSessionId));
    // Session B starts on the same board but has not sent a climb yet (no
    // commitBoardClimb to re-stamp the binding).
    const nextSessionId = await makeSession({ boardId, isPublic: true });
    const queue = [makeQueueItem(1), makeQueueItem(2)];
    await seedQueueState(nextSessionId, queue, queue[0]);

    // A dead session holds no privacy claim on the wall — the stale binding
    // must not blank the kiosk until B's first send.
    const preview = await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx());
    expect(preview).not.toBeNull();
    expect(preview!.current?.queueItemUuid).toBe('queue-item-1');
    expect(preview!.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
    // The ended session's own queue never surfaces.
    expect(JSON.stringify(preview)).not.toContain('queue-item-9');
  });
});

// ============================================================
// Privacy gates
// ============================================================
describe('board-queue-preview privacy gates', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('ends a stranger\u2019s stream when a spray wall is hidden mid-stream, and keeps the owner\u2019s', async () => {
    // The producer's gate is viewer-independent and knows nothing of spray, so a
    // hidden PUBLIC wall still has its previews published to the channel. What
    // stops a stranger is the subscription's per-event `sprayStreamGate`, the
    // same one `boardNowPlaying` carries.
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: true });
    const layoutId = 900_000 + Math.floor(Math.random() * 90_000);
    await db.execute(sql`
      UPDATE user_boards SET board_type = 'spray', layout_id = ${layoutId}, size_id = ${layoutId}, set_ids = '1'
      WHERE id = ${boardId}
    `);
    await db.execute(sql`INSERT INTO spray_walls (board_uuid, layout_id) VALUES (${boardUuid}, ${layoutId})`);
    const boardKey = String(boardId);
    const preview = { boardId, current: null, upNext: [] } as unknown as BoardQueuePreview;

    const owner = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, authCtx());
    const stranger = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(
      undefined,
      { boardId },
      authCtx({ userId: 'board-queue-preview-stranger' }),
    );
    try {
      // No session is bound, so there is no seed: each stream waits on the channel.
      let ownerNext = owner.next();
      let strangerNext = stranger.next();
      await waitFor(() => pubsub.getBoardQueuePreviewSubscriberCount(boardKey) === 2);

      // Before: a public wall, so both streams deliver.
      pubsub.publishBoardQueuePreview(boardKey, preview);
      expect((await ownerNext).done).toBe(false);
      expect((await strangerNext).done).toBe(false);

      await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE layout_id = ${layoutId}`);

      ownerNext = owner.next();
      strangerNext = stranger.next();
      pubsub.publishBoardQueuePreview(boardKey, preview);
      // Clear a previously rendered queue before ending the stranger's stream.
      // The owner's stream carries on.
      expect((await strangerNext).value?.boardQueuePreview).toMatchObject({
        current: null,
        upNext: [],
        queueLength: 0,
      });
      expect((await stranger.next()).done).toBe(true);
      const ownerResult = await ownerNext;
      expect(ownerResult.done).toBe(false);
      expect((ownerResult.value as { boardQueuePreview: BoardQueuePreview }).boardQueuePreview.boardId).toBe(boardId);
    } finally {
      await owner.return?.(undefined);
      await stranger.return?.(undefined);
      // `spray_walls.board_uuid` is ON DELETE RESTRICT, so the wall goes first.
      await db.execute(sql`DELETE FROM spray_walls WHERE layout_id = ${layoutId}`);
    }
  });

  it('does not yield a seed computed after the spray wall was hidden, except to its owner', async () => {
    // The seed lookup is async; a hide landing while it runs must not leak one
    // post-hide snapshot to a stranger. The spy hides the wall inside the lookup.
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: true });
    const layoutId = 900_000 + Math.floor(Math.random() * 90_000);
    await db.execute(sql`
      UPDATE user_boards SET board_type = 'spray', layout_id = ${layoutId}, size_id = ${layoutId}, set_ids = '1'
      WHERE id = ${boardId}
    `);
    await db.execute(sql`INSERT INTO spray_walls (board_uuid, layout_id) VALUES (${boardUuid}, ${layoutId})`);
    const preview = { boardId, current: null, upNext: [] } as unknown as BoardQueuePreview;
    const seedLookup = vi
      .spyOn(boardQueuePreviewService, 'getBoardQueuePreviewSnapshot')
      .mockImplementation(async () => {
        await db.execute(sql`UPDATE spray_walls SET hidden_at = now() WHERE layout_id = ${layoutId}`);
        return preview;
      });

    const stranger = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(
      undefined,
      { boardId },
      authCtx({ userId: 'board-queue-preview-stranger' }),
    );
    const owner = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, authCtx());
    try {
      expect((await stranger.next()).done).toBe(true);
      const ownerSeed = await owner.next();
      expect(ownerSeed.done).toBe(false);
      expect((ownerSeed.value as { boardQueuePreview: BoardQueuePreview }).boardQueuePreview.boardId).toBe(boardId);
    } finally {
      seedLookup.mockRestore();
      await owner.return?.(undefined);
      await stranger.return?.(undefined);
      await db.execute(sql`DELETE FROM spray_walls WHERE layout_id = ${layoutId}`);
    }
  });

  it('public board + public session → data flows to an anonymous viewer', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true });
    const queue = [makeQueueItem(1), makeQueueItem(2), makeQueueItem(3)];
    await seedQueueState(sessionId, queue, queue[0]);
    await bindSessionToBoard(sessionId, boardId);

    const preview = await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx());
    expect(preview).not.toBeNull();
    expect(preview!.boardId).toBe(boardId);
    expect(preview!.current?.climbUuid).toBe('climb-1');
    expect(preview!.upNext).toHaveLength(2);
    expect(JSON.stringify(preview)).not.toContain(SECRET_USER_ID);
  });

  it('redacts drafts in both current and upcoming live producer items, and shows published climbs', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true });
    const queue = [makeQueueItem(91001), makeQueueItem(91002), makeQueueItem(91004)];
    await db.insert(dbSchema.boardClimbs).values(
      queue.map((item, index) => ({
        uuid: item.climb.uuid,
        boardType: 'kilter',
        layoutId: 1,
        userId: TEST_USER_ID,
        name: item.climb.name,
        // The last one is published: public whoever set it.
        isDraft: index < 2,
        isListed: index === 2,
      })),
    );
    await seedQueueState(sessionId, queue, queue[0]);
    await bindSessionToBoard(sessionId, boardId);
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));
    try {
      await publishBoardQueuePreviewForSession(sessionId);
      expect(received).toHaveLength(1);
      expect(received[0].current).toMatchObject({
        climbUuid: queue[0].climb.uuid,
        name: null,
        frames: null,
        setter: null,
        grade: null,
      });
      expect(received[0].upNext[0]).toMatchObject({
        climbUuid: queue[1].climb.uuid,
        name: null,
        frames: null,
        setter: null,
        grade: null,
      });
      expect(received[0].upNext[1]).toMatchObject({ climbUuid: queue[2].climb.uuid, name: queue[2].climb.name });
    } finally {
      unsubscribe();
    }
  });

  it('withdraws copied metadata from events buffered before a climb was unlisted', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true });
    const current = makeQueueItem(91003);
    await db.insert(dbSchema.boardClimbs).values({
      uuid: current.climb.uuid,
      boardType: 'kilter',
      layoutId: 1,
      userId: TEST_USER_ID,
      name: current.climb.name,
      isDraft: false,
      isListed: true,
    });
    await seedQueueState(sessionId, [current], current);
    await bindSessionToBoard(sessionId, boardId);
    const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());
    try {
      const initial = await iterator.next();
      expect(initial.value?.boardQueuePreview.current?.name).toBe(current.climb.name);

      // Buffer a previously authorized payload while the generator is paused.
      pubsub.publishBoardQueuePreview(
        boardId.toString(),
        buildBoardQueuePreview(boardId, makeQueueState([current], current)),
      );
      await db
        .update(dbSchema.boardClimbs)
        .set({ isListed: false })
        .where(eq(dbSchema.boardClimbs.uuid, current.climb.uuid));
      const withdrawn = await iterator.next();
      expect(withdrawn.value?.boardQueuePreview.current?.name).toBeNull();
      expect(JSON.stringify(withdrawn.value)).not.toContain(current.climb.frames);
      expect(JSON.stringify(withdrawn.value)).not.toContain(current.climb.setter_username);
    } finally {
      await iterator.return?.(undefined);
    }
  });

  it('sends an empty snapshot when a session privacy change refreshes the kiosk, and ignores buffered public copies', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());
    try {
      const initial = await iterator.next();
      expect(initial.value?.boardQueuePreview.queueLength).toBe(2);
      await db.update(dbSchema.boardSessions).set({ isPublic: false }).where(eq(dbSchema.boardSessions.id, sessionId));
      // What updateResourcePrivacy and the share-link join run after their commit.
      await notifyResourcePrivacyChanged('session', sessionId);
      const withdrawn = await iterator.next();
      expect(withdrawn.value?.boardQueuePreview).toMatchObject({ current: null, upNext: [], queueLength: 0 });

      pubsub.publishBoardQueuePreview(String(boardId), initial.value!.boardQueuePreview);
      const staleEvent = await iterator.next();
      expect(staleEvent.value?.boardQueuePreview).toMatchObject({ current: null, upNext: [], queueLength: 0 });
    } finally {
      await iterator.return?.(undefined);
    }
  });

  it('is_public=false bound session → query returns null and the producer publishes nothing', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: false });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).toBeNull();

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));
    await publishBoardQueuePreviewForSession(sessionId);
    expect(received).toHaveLength(0);
    unsubscribe();
  });

  it('a live-bound session that fails the gates never falls through to the DB fallback', async () => {
    const boardId = await makeBoard({ isPublic: true });
    // An older public active session with a seeded queue exists in the DB…
    const olderPublicSessionId = await makeSession({
      boardId,
      isPublic: true,
      lastActivity: new Date(Date.now() - 60_000),
    });
    await seedQueueState(olderPublicSessionId, [makeQueueItem(1)], null);
    // …but the LIVE binding points at a private session that currently holds
    // the wall.
    const privateSessionId = await makeSession({ boardId, isPublic: false });
    await seedQueueState(privateSessionId, [makeQueueItem(2)], null);
    await bindSessionToBoard(privateSessionId, boardId);

    // A regression that fell through to the DB fallback would surface the
    // older public session's queue while the private session is on the wall —
    // the wrong session's queue, on a public display.
    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).toBeNull();
    expect(await getBoardQueuePreviewSnapshot(boardId)).toBeNull();
  });

  it('a live-bound session that has already ended yields null when no other active public session exists', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const endedSessionId = await makeSession({ boardId, isPublic: true, status: 'ended' });
    await seedQueueState(endedSessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(endedSessionId, boardId);

    // The stale binding falls through to the DB fallback (see the wall
    // hand-off test in the binding suite), which excludes ended sessions —
    // so with nothing else on the board the ended session's queue never
    // surfaces and the preview is null.
    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).toBeNull();
  });

  it('system-owned non-public shared boards pass the anon gate (system allowance branch)', async () => {
    await seedSystemBoardOwner();
    const boardId = await makeBoard({ isPublic: false, ownerId: SYSTEM_BOARD_OWNER_ID });
    const sessionId = await makeSession({ boardId, isPublic: true });
    const queue = [makeQueueItem(1), makeQueueItem(2)];
    await seedQueueState(sessionId, queue, queue[0]);
    await bindSessionToBoard(sessionId, boardId);

    // isPublic=false, but the system owner marks it a shared per-config feed —
    // anon-readable, so the preview flows (and the anon gate does not throw).
    const preview = await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx());
    expect(preview).not.toBeNull();
    expect(preview!.current?.climbUuid).toBe('climb-1');
    expect(JSON.stringify(preview)).not.toContain(SECRET_USER_ID);
  });

  it('private board → NOT_FOUND for anonymous viewers (query and subscription), null for logged-in', async () => {
    const boardId = await makeBoard({ isPublic: false });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    await expect(boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).rejects.toThrow(
      'Board not found',
    );

    const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());
    await expect(iterator.next()).rejects.toThrow('Board not found');
    await iterator.return?.(undefined);

    // Both preview gates are viewer-independent: a logged-in viewer of a
    // private board gets null (no preview exists), not the session's queue —
    // the producer would never publish for this board either.
    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, authCtx())).toBeNull();

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));
    await publishBoardQueuePreviewForSession(sessionId);
    expect(received).toHaveLength(0);
    unsubscribe();
  });

  it.each([
    ['legacy booleans', false],
    ['current audience control', true],
  ] as const)(
    'unlisted board (%s) → the preview streams only to anonymous viewers presenting its uuid',
    async (_shape, viaAudienceControl) => {
      const board = await makeBoardRow({ isPublic: true, isUnlisted: true });
      if (viaAudienceControl) {
        await db.insert(dbSchema.resourcePrivacy).values({
          kind: 'board',
          resourceId: board.uuid,
          ownerId: TEST_USER_ID,
          audience: 'unlisted',
          locationAudience: 'only_me',
        });
        await db
          .update(dbSchema.userBoards)
          .set({ isPublic: false, hideLocation: true })
          .where(eq(dbSchema.userBoards.uuid, board.uuid));
      }
      const boardId = board.id;
      const sessionId = await makeSession({ boardId, isPublic: true });
      const queue = [makeQueueItem(1), makeQueueItem(2)];
      await seedQueueState(sessionId, queue, queue[0]);
      await bindSessionToBoard(sessionId, boardId);

      // The numeric id is countable, so on its own it is not the board's link.
      await expect(boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).rejects.toThrow(
        'Board not found',
      );
      await expect(
        boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx()).next(),
      ).rejects.toThrow('Board not found');

      const preview = await boardQueuePreviewQueries.boardQueuePreview(
        undefined,
        { boardId, boardUuid: board.uuid },
        anonCtx(),
      );
      expect(preview?.current?.climbUuid).toBe('climb-1');
      expect(JSON.stringify(preview)).not.toContain(SECRET_USER_ID);

      const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(
        undefined,
        { boardId, boardUuid: board.uuid },
        anonCtx(),
      );
      const seed = await iterator.next();
      expect(seed.done).toBe(false);
      await iterator.return?.(undefined);
    },
  );

  it('returns null when no session is bound to the board at all', async () => {
    const boardId = await makeBoard({ isPublic: true });
    expect(await boardQueuePreviewQueries.boardQueuePreview(undefined, { boardId }, anonCtx())).toBeNull();
    expect(await getBoardQueuePreviewSnapshot(boardId)).toBeNull();
  });

  it('does not publish for a session whose board binding was superseded by another session', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const firstSessionId = await makeSession({ boardId, isPublic: true });
    const secondSessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(firstSessionId, [makeQueueItem(1)], null);
    await seedQueueState(secondSessionId, [makeQueueItem(2)], null);

    await bindSessionToBoard(firstSessionId, boardId);
    // The wall moves on: a send from the second session re-binds the board.
    await bindSessionToBoard(secondSessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    // The superseded session's producer path must not clobber the preview.
    await publishBoardQueuePreviewForSession(firstSessionId);
    expect(received).toHaveLength(0);

    await publishBoardQueuePreviewForSession(secondSessionId);
    expect(received).toHaveLength(1);
    expect(received[0].upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
    unsubscribe();
  });
});

// ============================================================
// Live producer: debounce + hook coexistence + subscription seed
// ============================================================
describe('board-queue-preview live producer', () => {
  const DEBOUNCE_MS = 25;

  beforeEach(async () => {
    await cleanup();
    await seedUser();
  });

  afterEach(async () => {
    await cleanup();
  });

  it('a burst of queue mutations triggers exactly one publish after the debounce', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const unregister = registerBoardQueuePreviewHook({ debounceMs: DEBOUNCE_MS });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(3)));
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(4)));
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(5)));

      await sleep(DEBOUNCE_MS * 6);

      expect(received).toHaveLength(1);
      expect(received[0].boardId).toBe(boardId);
      expect(received[0].current?.queueItemUuid).toBe('queue-item-1');
      expect(received[0].upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
      expect(JSON.stringify(received)).not.toContain(SECRET_USER_ID);
    } finally {
      unsubscribe();
      unregister();
    }
  });

  it('skips PlaybackStateChanged events entirely', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const unregister = registerBoardQueuePreviewHook({ debounceMs: DEBOUNCE_MS });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      pubsub.publishQueueEvent(sessionId, {
        __typename: 'PlaybackStateChanged',
        sequence: 1,
        climbUuid: 'climb-1',
        frameIndex: 0,
        isPlaying: true,
        speed: 1,
        paceMs: 500,
        anchorTimestamp: new Date().toISOString(),
        clientId: null,
      });

      await sleep(DEBOUNCE_MS * 6);
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
      unregister();
    }
  });

  it('coexists with another queue-event hook: both fire on one event', async () => {
    const { boardId, sessionId } = await makePreviewableSession();

    // Stand-in for the APNs hook wired in server.ts (same registration API).
    const apnsStyleHookCalls: Array<{ sessionId: string; typename: string }> = [];
    const removeApnsStyleHook = pubsub.addQueueEventHook((hookSessionId, event) => {
      apnsStyleHookCalls.push({ sessionId: hookSessionId, typename: event.__typename });
    });
    const unregister = registerBoardQueuePreviewHook({ debounceMs: DEBOUNCE_MS });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(3)));
      await sleep(DEBOUNCE_MS * 6);

      // Both hooks observed the same single event.
      expect(apnsStyleHookCalls).toEqual([{ sessionId, typename: 'QueueItemAdded' }]);
      expect(received).toHaveLength(1);

      // Removal is per-hook: dropping the APNs-style hook leaves the producer wired.
      removeApnsStyleHook();
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(4)));
      await sleep(DEBOUNCE_MS * 6);
      expect(apnsStyleHookCalls).toHaveLength(1);
      expect(received).toHaveLength(2);
    } finally {
      unsubscribe();
      unregister();
      removeApnsStyleHook();
    }
  });

  it('unregistering the producer cancels pending debounce timers (no publish after removal)', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const unregister = registerBoardQueuePreviewHook({ debounceMs: DEBOUNCE_MS });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(3)));
      unregister();
      await sleep(DEBOUNCE_MS * 6);
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
      unregister();
    }
  });

  it('subscription is seeded with the current snapshot, then streams producer publishes', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const unregister = registerBoardQueuePreviewHook({ debounceMs: DEBOUNCE_MS });
    const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());

    try {
      const seedResult = await iterator.next();
      expect(seedResult.done).toBe(false);
      const seed = (seedResult.value as { boardQueuePreview: BoardQueuePreview }).boardQueuePreview;
      expect(seed.boardId).toBe(boardId);
      expect(seed.current?.queueItemUuid).toBe('queue-item-1');
      expect(JSON.stringify(seed)).not.toContain(SECRET_USER_ID);

      const nextPromise = iterator.next();
      pubsub.publishQueueEvent(sessionId, makeQueueEvent(makeQueueItem(3)));
      const liveResult = await nextPromise;
      expect(liveResult.done).toBe(false);
      const live = (liveResult.value as { boardQueuePreview: BoardQueuePreview }).boardQueuePreview;
      expect(live.boardId).toBe(boardId);
      expect(live.upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
    } finally {
      await iterator.return?.(undefined);
      unregister();
    }
  });

  it('a disconnect while the seed is still being computed does not leak the channel subscription', async () => {
    const { boardId } = await makePreviewableSession();
    const boardKey = String(boardId);
    expect(pubsub.getBoardQueuePreviewSubscriberCount(boardKey)).toBe(0);
    const snapshot = await getBoardQueuePreviewSnapshot(boardId);
    const seedStarted = createBarrier();
    const finishSeed = createBarrier();
    const seedLookup = vi
      .spyOn(boardQueuePreviewService, 'getBoardQueuePreviewSnapshot')
      .mockImplementationOnce(async () => {
        seedStarted.release();
        await finishSeed.promise;
        return snapshot;
      });
    const iterator = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());
    try {
      const nextPromise = iterator.next();
      await seedStarted.promise;
      expect(pubsub.getBoardQueuePreviewSubscriberCount(boardKey)).toBe(1);

      // Disconnect must complete and unsubscribe before the blocked seed resolves.
      const returnResult = await iterator.return();
      expect(returnResult.done).toBe(true);
      expect((await nextPromise).done).toBe(true);
      expect(pubsub.getBoardQueuePreviewSubscriberCount(boardKey)).toBe(0);

      finishSeed.release();
      expect((await iterator.next()).done).toBe(true);
      expect(pubsub.getBoardQueuePreviewSubscriberCount(boardKey)).toBe(0);
    } finally {
      finishSeed.release();
      await iterator.return();
      seedLookup.mockRestore();
    }
  });
});

// ============================================================
// Tombstone: a session that stops being previewable clears public kiosks
// with an EMPTY snapshot (the producer only re-gates on queue events, so
// without this the last snapshot would linger indefinitely).
// ============================================================
describe('board-queue-preview tombstone', () => {
  beforeEach(async () => {
    await cleanup();
    await seedUser();
  });

  afterEach(async () => {
    await cleanup();
  });

  const EMPTY_PREVIEW_SHAPE = { current: null, upNext: [], queueLength: 0 };

  it('ending the bound session publishes an empty snapshot to the board channel', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // The same path the explicit endSession mutation takes.
      await roomManager.endSession(sessionId);

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
      expect(Date.parse(received[0].updatedAt)).not.toBeNaN();
    } finally {
      unsubscribe();
    }
  });

  it('a session flipping to private publishes an empty snapshot (contract for future is_public mutations)', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    // No mutation flips board_sessions.is_public today; simulate the flip and
    // exercise the tombstone call such a mutation must make.
    await db.update(dbSchema.boardSessions).set({ isPublic: false }).where(eq(dbSchema.boardSessions.id, sessionId));

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await publishBoardQueuePreviewTombstoneForSession(sessionId);

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone when a different session has since taken over the binding', async () => {
    const boardId = await makeBoard({ isPublic: true });
    const supersededSessionId = await makeSession({ boardId, isPublic: true });
    const currentSessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(currentSessionId, [makeQueueItem(1)], null);

    await bindSessionToBoard(supersededSessionId, boardId);
    // The wall moves on: the second session re-binds the board.
    await bindSessionToBoard(currentSessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // Ending the superseded session must NOT clobber the preview owned by
      // the session actually on the wall.
      await roomManager.endSession(supersededSessionId);
      expect(received).toHaveLength(0);

      // The current session's queue still previews normally afterwards.
      await publishBoardQueuePreviewForSession(currentSessionId);
      expect(received).toHaveLength(1);
      expect(received[0].upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-1']);
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone a session that is still publicly previewable (misplaced-call guard)', async () => {
    const { boardId, sessionId } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await publishBoardQueuePreviewTombstoneForSession(sessionId);
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone on a board that is not anon-readable', async () => {
    const boardId = await makeBoard({ isPublic: false });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // The producer never published for this private board, so there is
      // nothing to clear — and even an empty publish would leak "a session
      // just ended here" timing on the private board's channel.
      await roomManager.endSession(sessionId);
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('the board-level tombstone publishes an empty snapshot for a board with a bound session', async () => {
    const { boardId } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await publishBoardQueuePreviewTombstoneForBoard(boardId);

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('the board-level tombstone publishes even with no session binding (kiosks seeded from the DB fallback)', async () => {
    // The `board:{id}:session` binding is only a side effect of a climb
    // report, TTLs out after 12h and is process-local without Redis — but a
    // kiosk's snapshot can come from resolvePublicPreviewSessionForBoard's
    // durable fallback. Gating the tombstone on the binding would strand
    // exactly those kiosks on a stale queue.
    const boardId = await makeBoard({ isPublic: true });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await publishBoardQueuePreviewTombstoneForBoard(boardId);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('flipping private clears a kiosk whose snapshot came from the DB fallback (no binding)', async () => {
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    // Deliberately no bindSessionToBoard — the seed still finds this session
    // through the durable fallback, so the kiosk is showing a queue the flip
    // has to clear.
    expect(await getBoardQueuePreviewSnapshot(boardId)).not.toBeNull();

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isPublic: false } }, authCtx());

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone when a SYSTEM-owned board flips isPublic (still anon-readable)', async () => {
    await seedSystemBoardOwner();
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: true, ownerId: SYSTEM_BOARD_OWNER_ID });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // System boards stay anon-readable whatever isPublic says, so the
      // producer keeps publishing — blanking their kiosks would be a bug.
      await socialBoardMutations.updateBoard(
        null,
        { input: { boardUuid, isPublic: false } },
        authCtx({ userId: SYSTEM_BOARD_OWNER_ID }),
      );
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone when a soft-deleted board is restored and flipped private in one update', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    await db.update(dbSchema.userBoards).set({ deletedAt: new Date() }).where(eq(dbSchema.userBoards.id, boardId));

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // The board was already out of the anon-readable set, so this update is
      // not an anon-readable → not-anon-readable transition.
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isPublic: false } }, authCtx());
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('flipping the BOARD to private via updateBoard tombstones the kiosk', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isPublic: false } }, authCtx());

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('moving a policy-backed public board to Unlisted ends the streams of kiosks that hold only its id', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    await db.insert(dbSchema.resourcePrivacy).values({
      kind: 'board',
      resourceId: boardUuid,
      ownerId: TEST_USER_ID,
      audience: 'public',
      locationAudience: 'public',
    });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));
    const kiosk = boardQueuePreviewSubscriptions.boardQueuePreview.subscribe(undefined, { boardId }, anonCtx());

    try {
      expect((await kiosk.next()).value?.boardQueuePreview.queueLength).toBe(2);
      // Old edit screens resend every visibility boolean with a rename.
      await socialBoardMutations.updateBoard(
        null,
        { input: { boardUuid, name: 'Policy wall', isPublic: true, isUnlisted: false, hideLocation: false } },
        authCtx(),
      );
      expect(received).toHaveLength(0);

      // `isUnlisted` alone, without `isPublic: false`: the id-only kiosk loses the wall.
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isUnlisted: true } }, authCtx());
      expect(received).toEqual([expect.objectContaining({ boardId, ...EMPTY_PREVIEW_SHAPE })]);
      const cleared = await kiosk.next();
      expect(cleared.value?.boardQueuePreview).toMatchObject(EMPTY_PREVIEW_SHAPE);
      expect((await kiosk.next()).done).toBe(true);
    } finally {
      await kiosk.return?.(undefined);
      unsubscribe();
      await db.delete(dbSchema.resourcePrivacy).where(eq(dbSchema.resourcePrivacy.resourceId, boardUuid));
    }
  });

  it('moving a board with no privacy policy from Public to Unlisted tombstones its kiosks', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // The legacy booleans only: `isUnlisted` wins over the `isPublic` left set.
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isUnlisted: true } }, authCtx());
      expect(received).toEqual([expect.objectContaining({ boardId, ...EMPTY_PREVIEW_SHAPE })]);
    } finally {
      unsubscribe();
    }
  });

  it('making an Unlisted board private tombstones its kiosks', async () => {
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: false, isUnlisted: true });
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isUnlisted: false } }, authCtx());
      expect(received).toEqual([expect.objectContaining({ boardId, ...EMPTY_PREVIEW_SHAPE })]);
    } finally {
      unsubscribe();
    }
  });

  it('a visibility edit that read a stale row still refreshes kiosks when its locked write flips the session', async () => {
    const { id: boardId } = await makeBoardRow({ isPublic: true });
    const sessionId = await makeSession({ boardId, isPublic: false, createdByUserId: TEST_USER_ID });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));
    // A racing request makes the session public after this one read it as
    // private and before this one takes the row lock.
    const realTransaction = db.transaction.bind(db);
    const transaction = vi.spyOn(db, 'transaction').mockImplementationOnce(async (callback, config) => {
      await realTransaction((tx) =>
        tx.update(dbSchema.boardSessions).set({ isPublic: true }).where(eq(dbSchema.boardSessions.id, sessionId)),
      );
      return realTransaction(callback, config);
    });

    try {
      await sessionEditMutations.updateSession(null, { input: { sessionId, isPublic: false } }, authCtx());
      // The locked row was public, so this write flipped it back: kiosks must
      // drop the public queue the racing request may already have shown.
      expect(received).toEqual([expect.objectContaining({ boardId, ...EMPTY_PREVIEW_SHAPE })]);
    } finally {
      transaction.mockRestore();
      unsubscribe();
    }
  });

  it('deleting an account tombstones the kiosks of its Public and Unlisted boards, not its private ones', async () => {
    await seedSystemBoardOwner();
    const leaver = 'board-queue-preview-leaver';
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${leaver}, 'leaver@board-queue-preview.test', 'Leaver', now(), now())
      ON CONFLICT DO NOTHING
    `);
    const publicBoard = await makeBoard({ isPublic: true, ownerId: leaver });
    const unlistedBoard = await makeBoard({ isPublic: false, isUnlisted: true, ownerId: leaver });
    const privateBoard = await makeBoard({ isPublic: false, ownerId: leaver });
    // Unlisted by its policy row alone: both legacy booleans are false.
    const policyBoard = await makeBoardRow({ isPublic: false, ownerId: leaver });
    await db.insert(dbSchema.resourcePrivacy).values({
      kind: 'board',
      resourceId: policyBoard.uuid,
      ownerId: leaver,
      audience: 'unlisted',
    });
    const boardIds = [publicBoard, unlistedBoard, privateBoard, policyBoard.id];
    const received = new Map<number, BoardQueuePreview[]>(boardIds.map((boardId) => [boardId, []]));
    const unsubscribes = await Promise.all(
      boardIds.map((boardId) =>
        pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.get(boardId)!.push(preview)),
      ),
    );

    try {
      await userMutations.deleteAccount(null, { input: { removeSetterName: false } }, authCtx({ userId: leaver }));
      expect(received.get(publicBoard)).toEqual([
        expect.objectContaining({ boardId: publicBoard, ...EMPTY_PREVIEW_SHAPE }),
      ]);
      expect(received.get(unlistedBoard)).toEqual([
        expect.objectContaining({ boardId: unlistedBoard, ...EMPTY_PREVIEW_SHAPE }),
      ]);
      expect(received.get(policyBoard.id)).toEqual([
        expect.objectContaining({ boardId: policyBoard.id, ...EMPTY_PREVIEW_SHAPE }),
      ]);
      // A private board's channel never carried a snapshot.
      expect(received.get(privateBoard)).toEqual([]);
    } finally {
      for (const unsubscribe of unsubscribes) {
        unsubscribe();
      }
      // Account deletion hands the scrubbed boards to the system owner.
      for (const boardId of boardIds) {
        await db.delete(dbSchema.userBoards).where(eq(dbSchema.userBoards.id, boardId));
      }
      await db.delete(dbSchema.resourcePrivacy).where(eq(dbSchema.resourcePrivacy.resourceId, policyBoard.uuid));
      await db.execute(sql`DELETE FROM users WHERE id = ${leaver}`);
    }
  });

  it('an updateBoard that does not touch isPublic never tombstones', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, name: 'Renamed Wall' } }, authCtx());
      expect(received).toHaveLength(0);

      // Nor does re-asserting the board is public.
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isPublic: true } }, authCtx());
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('does not tombstone when a board that was already private is updated', async () => {
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: false });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // The channel never carried a snapshot — an empty publish here would
      // leak "something just changed" on a private board's channel.
      await socialBoardMutations.updateBoard(null, { input: { boardUuid, isPublic: false } }, authCtx());
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('soft-deleting a public board tombstones the kiosk', async () => {
    const { boardId, boardUuid } = await makePreviewableSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.deleteBoard(null, { boardUuid }, authCtx());

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });

  it('soft-deleting a private board publishes nothing', async () => {
    const { id: boardId, uuid: boardUuid } = await makeBoardRow({ isPublic: false });
    const sessionId = await makeSession({ boardId, isPublic: true });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await socialBoardMutations.deleteBoard(null, { boardUuid }, authCtx());
      expect(received).toHaveLength(0);
    } finally {
      unsubscribe();
    }
  });

  it('the inactivity sweep tombstones an auto-ended bound session (sweep wiring, not just the helper)', async () => {
    const boardId = await makeBoard({ isPublic: true });
    // Stale enough for the sweep's 60-minute inactivity threshold.
    const sessionId = await makeSession({
      boardId,
      isPublic: true,
      lastActivity: new Date(Date.now() - 90 * 60 * 1000),
    });
    await seedQueueState(sessionId, [makeQueueItem(1)], null);
    await bindSessionToBoard(sessionId, boardId);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      await roomManager.runInactivitySweep();

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId, ...EMPTY_PREVIEW_SHAPE });
    } finally {
      unsubscribe();
    }
  });
});

// ============================================================
// First-bind kiosk seed: the reportBoardClimb that CREATES the binding also
// publishes the initial preview. The live producer only fires on queue
// events, so without this an always-on kiosk subscribed before anyone took
// the wall would stay blank until the next queue mutation.
// ============================================================
describe('board-queue-preview first-bind seed', () => {
  const BIND_CLIMB_UUID = 'queue-preview-bind-climb-uuid';
  const OTHER_BIND_CLIMB_UUID = 'queue-preview-bind-climb-uuid-2';

  function makeReportInput(climbUuid: string): ClimbQueueItemInput {
    return {
      uuid: `report-item-${climbUuid}`,
      climb: {
        uuid: climbUuid,
        setter_username: 'setter-bind',
        name: 'Bind Catalog Climb',
        frames: 'p1100r12',
        angle: 40,
        ascensionist_count: 1,
        difficulty: 'V5',
        quality_average: '4.0',
        stars: 4,
        difficulty_error: '0',
      },
    };
  }

  beforeEach(async () => {
    await cleanup();
    await seedUser();
    // Catalog rows for the reported climbs (reportBoardClimb rejects unknown
    // climbs); makeBoard creates kilter layout 1 boards.
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, angle, is_listed, is_draft)
      VALUES (${BIND_CLIMB_UUID}, 'kilter', 1, 'Bind Catalog Climb', 'p1100r12', 40, true, false),
             (${OTHER_BIND_CLIMB_UUID}, 'kilter', 1, 'Other Bind Catalog Climb', 'p1101r12', 40, true, false)
      ON CONFLICT (uuid) DO NOTHING
    `);
  });

  afterEach(async () => {
    await db.execute(sql`DELETE FROM board_climbs WHERE uuid IN (${BIND_CLIMB_UUID}, ${OTHER_BIND_CLIMB_UUID})`);
    await cleanup();
  });

  it('the first reportBoardClimb seeds subscribers with the current queue snapshot — no queue mutation needed', async () => {
    const boardId = await makeBoard({ isPublic: true });

    // A real party session with a queue, joined the way the WS path does —
    // ensureSessionRecordExists persists the board_sessions row (is_public
    // defaults true, status active) before joinSession returns.
    const sessionId = uuidv4();
    const connectionId = `conn-bind-${Date.now()}`;
    await roomManager.registerClient(connectionId, undefined, TEST_USER_ID);
    const queue = [makeQueueItem(1), makeQueueItem(2)];
    await roomManager.joinSession(connectionId, sessionId, TEST_BOARD_PATH, undefined, undefined, queue, queue[0]);
    await pubsub.stampBoardMembership(String(boardId), TEST_USER_ID);

    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(boardId), (preview) => received.push(preview));

    try {
      // No queue event has ever fired for this session — the wall report is
      // the FIRST thing binding it to the board.
      const ok = await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeReportInput(BIND_CLIMB_UUID), angle: 40 },
        authCtx({ connectionId }),
      );
      expect(ok).toBe(true);

      // The seed publish is fire-and-forget from the resolver.
      await waitFor(() => received.length === 1);
      expect(received[0].boardId).toBe(boardId);
      expect(received[0].current?.queueItemUuid).toBe('queue-item-1');
      expect(received[0].upNext.map((item) => item.queueItemUuid)).toEqual(['queue-item-2']);
      expect(received[0].queueLength).toBe(2);
      expect(JSON.stringify(received)).not.toContain(SECRET_USER_ID);

      // A later report from the SAME session re-stamps the binding unchanged
      // — no duplicate seed (queue events own subsequent publishes).
      await boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeReportInput(OTHER_BIND_CLIMB_UUID), angle: 40 },
        authCtx({ connectionId }),
      );
      await sleep(100);
      expect(received).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it('a report that moves the session to another wall tells connected peers to re-project names', async () => {
    const firstBoardId = await makeBoard({ isPublic: true });
    const secondBoardId = await makeBoard({ isPublic: true });
    const sessionId = uuidv4();
    const connectionId = `conn-wall-move-${Date.now()}`;
    await roomManager.registerClient(connectionId, undefined, TEST_USER_ID);
    await roomManager.joinSession(connectionId, sessionId, TEST_BOARD_PATH);
    await pubsub.stampBoardMembership(String(firstBoardId), TEST_USER_ID);
    await pubsub.stampBoardMembership(String(secondBoardId), TEST_USER_ID);
    const published = vi.spyOn(pubsub, 'publishSessionEvent');
    const wallMoves = () =>
      published.mock.calls.filter(
        ([publishedSessionId, event]) =>
          publishedSessionId === sessionId && event.__typename === 'SessionBoardPathChanged',
      );
    const report = (boardId: number, climbUuid: string) =>
      boardPresenceMutations.reportBoardClimb(
        undefined,
        { boardId, climb: makeReportInput(climbUuid), angle: 40 },
        authCtx({ connectionId }),
      );
    try {
      // The first lit climb puts the config-path session on a wall.
      await report(firstBoardId, BIND_CLIMB_UUID);
      await waitFor(() => wallMoves().length === 1);
      expect(wallMoves()[0][1]).toEqual({
        __typename: 'SessionBoardPathChanged',
        boardPath: TEST_BOARD_PATH,
        changedByParticipantId: null,
        wallChanged: true,
        pathUnchanged: true,
      });
      // Another climb on the same wall moves nothing.
      await report(firstBoardId, OTHER_BIND_CLIMB_UUID);
      await sleep(100);
      expect(wallMoves()).toHaveLength(1);
      // A climb lit on another wall does.
      await report(secondBoardId, BIND_CLIMB_UUID);
      await waitFor(() => wallMoves().length === 2);
    } finally {
      published.mockRestore();
    }
  });
});

// ============================================================
// Redis-backed binding (reverse key written in the commit pipeline).
// pubsub connects only when Redis is reachable (CI configures it); skip
// cleanly otherwise, mirroring board-presence.test.ts.
// ============================================================
describe('board-queue-preview after an explicit board merge', () => {
  beforeAll(async () => {
    await pubsub.initialize();
    if (process.env.REDIS_URL) {
      expect(pubsub.isRedisConnected()).toBe(true);
    }
  });
  beforeEach(async () => {
    await cleanup();
    await seedUser();
  });
  afterEach(async () => {
    await cleanup();
  });

  async function mergedSession(nullPrimary = false) {
    const original = await makeBoardRow({ isPublic: true });
    const canonical = await makeBoardRow({ isPublic: true });
    await db
      .insert(dbSchema.communityRoles)
      .values({ userId: TEST_USER_ID, role: 'admin', boardType: null, grantedBy: TEST_USER_ID });
    const [gym] = await db
      .insert(dbSchema.gyms)
      .values({ uuid: uuidv4(), slug: uuidv4(), ownerId: TEST_USER_ID, name: 'Preview merge gym' })
      .returning();
    await db
      .update(dbSchema.userBoards)
      .set({ gymId: gym.id })
      .where(sql`${dbSchema.userBoards.id} IN (${original.id}, ${canonical.id})`);
    const sessionId = await makeSession({ boardId: nullPrimary ? null : original.id, isPublic: true });
    const queue = [makeQueueItem(41)];
    await seedQueueState(sessionId, queue, queue[0]);
    await bindSessionToBoard(sessionId, original.id);
    const selected = await db
      .select()
      .from(dbSchema.userBoards)
      .where(sql`${dbSchema.userBoards.id} IN (${original.id}, ${canonical.id})`);
    await mergeDuplicateBoards(
      {
        gymUuid: gym.uuid,
        canonicalBoardUuid: canonical.uuid,
        duplicateBoardUuids: [original.uuid],
        reason: 'Confirmed duplicate public wall for preview regression.',
        expectedStates: selected.map((board) => ({
          boardUuid: board.uuid,
          stateHash: boardRepairStateHash(board, undefined),
        })),
      },
      authCtx(),
    );
    await sleep(100);
    return { original, canonical, sessionId };
  }

  it('inherits a Redis-only config-path session through an attested public merge, including queue updates and end', async () => {
    const { original, canonical, sessionId } = await mergedSession(true);
    const [session] = await db.select().from(dbSchema.boardSessions).where(eq(dbSchema.boardSessions.id, sessionId));
    expect(session.boardId).toBeNull();
    expect(
      await db.select().from(dbSchema.sessionBoards).where(eq(dbSchema.sessionBoards.sessionId, sessionId)),
    ).toEqual([]);
    expect((await getBoardQueuePreviewSnapshot(canonical.id))?.current?.queueItemUuid).toBe('queue-item-41');
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(canonical.id), (preview) =>
      received.push(preview),
    );
    try {
      await publishBoardQueuePreviewForSession(sessionId);
      await waitFor(() => received.length === 1);
      expect(received[0].current?.queueItemUuid).toBe('queue-item-41');
      expect(await pubsub.getSessionBoard(sessionId)).toBe(String(original.id));
      expect(await pubsub.getBoardSession(String(canonical.id))).toBeNull();
      await db
        .update(dbSchema.boardSessions)
        .set({ status: 'ended', endedAt: new Date() })
        .where(eq(dbSchema.boardSessions.id, sessionId));
      await publishBoardQueuePreviewTombstoneForSession(sessionId);
      await waitFor(() => received.length === 2);
      expect(received[1]).toMatchObject({ current: null, queueLength: 0 });
    } finally {
      unsubscribe();
    }
  });

  it('publishes later queue events on the active canonical board without rewriting Redis bindings', async () => {
    const { original, canonical, sessionId } = await mergedSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(canonical.id), (preview) =>
      received.push(preview),
    );
    try {
      await publishBoardQueuePreviewForSession(sessionId);
      await waitFor(() => received.length === 1);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        boardId: canonical.id,
        queueLength: 1,
        current: { queueItemUuid: 'queue-item-41' },
      });
      expect(await pubsub.getSessionBoard(sessionId)).toBe(String(original.id));
      expect(await pubsub.getBoardSession(String(canonical.id))).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it.each([false, true])(
    'does not let the merged source take over an incumbent canonical session: public=%s',
    async (isPublic) => {
      const { canonical, sessionId } = await mergedSession(true);
      const incumbent = await makeSession({ boardId: canonical.id, isPublic });
      const queue = [makeQueueItem(42)];
      await seedQueueState(incumbent, queue, queue[0]);
      await bindSessionToBoard(incumbent, canonical.id);
      const received: BoardQueuePreview[] = [];
      const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(canonical.id), (preview) =>
        received.push(preview),
      );
      try {
        await publishBoardQueuePreviewForSession(sessionId);
        expect(received).toHaveLength(0);
        await db
          .update(dbSchema.boardSessions)
          .set({ status: 'ended', endedAt: new Date() })
          .where(eq(dbSchema.boardSessions.id, sessionId));
        await publishBoardQueuePreviewTombstoneForSession(sessionId);
        await waitFor(() => received.length === 1);
        expect(received).toHaveLength(1);
        if (isPublic) {
          expect(received[0].current?.queueItemUuid).toBe('queue-item-42');
        } else {
          expect(received[0]).toMatchObject({ current: null, queueLength: 0 });
        }
      } finally {
        unsubscribe();
      }
    },
  );

  it('clears the canonical preview when the merged source session ends and no current session remains', async () => {
    const { canonical, sessionId } = await mergedSession();
    const received: BoardQueuePreview[] = [];
    const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(canonical.id), (preview) =>
      received.push(preview),
    );
    try {
      await db
        .update(dbSchema.boardSessions)
        .set({ status: 'ended', endedAt: new Date() })
        .where(eq(dbSchema.boardSessions.id, sessionId));
      await publishBoardQueuePreviewTombstoneForSession(sessionId);
      await waitFor(() => received.length === 1);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({ boardId: canonical.id, current: null, upNext: [], queueLength: 0 });
    } finally {
      unsubscribe();
    }
  });

  it.each([false, true])(
    'does not redirect a legacy private loser without public-only attestation: nullPrimary=%s',
    async (nullPrimary) => {
      const { original, canonical, sessionId } = await mergedSession(nullPrimary);
      await db.delete(dbSchema.boardModerationEvents).where(eq(dbSchema.boardModerationEvents.boardId, canonical.id));
      await db.update(dbSchema.userBoards).set({ isPublic: false }).where(eq(dbSchema.userBoards.id, original.id));
      if (nullPrimary) {
        expect(await getBoardQueuePreviewSnapshot(canonical.id)).toBeNull();
      }
      const publish = vi.spyOn(pubsub, 'publishBoardQueuePreview');
      try {
        await publishBoardQueuePreviewForSession(sessionId);
        await db
          .update(dbSchema.boardSessions)
          .set({ status: 'ended', endedAt: new Date() })
          .where(eq(dbSchema.boardSessions.id, sessionId));
        await publishBoardQueuePreviewTombstoneForSession(sessionId);
        expect(publish).not.toHaveBeenCalled();
      } finally {
        publish.mockRestore();
      }
    },
  );

  it('refuses inherited preview routing after an attested source receives an explicit privacy denial', async () => {
    const { original, canonical, sessionId } = await mergedSession(true);
    await db.insert(dbSchema.resourcePrivacy).values({
      kind: 'board',
      resourceId: original.uuid,
      ownerId: TEST_USER_ID,
      audience: 'only_me',
      locationAudience: 'only_me',
    });
    expect(await getBoardQueuePreviewSnapshot(canonical.id)).toBeNull();
    const publish = vi.spyOn(pubsub, 'publishBoardQueuePreview');
    try {
      await publishBoardQueuePreviewForSession(sessionId);
      await db
        .update(dbSchema.boardSessions)
        .set({ status: 'ended', endedAt: new Date() })
        .where(eq(dbSchema.boardSessions.id, sessionId));
      await publishBoardQueuePreviewTombstoneForSession(sessionId);
      expect(publish).not.toHaveBeenCalled();
    } finally {
      publish.mockRestore();
    }
  });

  it.each(['plain-delete', 'different-durable-board'] as const)(
    'does not redirect previews without matching merge and durable evidence: %s',
    async (kind) => {
      const { original, canonical, sessionId } = await mergedSession();
      if (kind === 'plain-delete') {
        await db
          .update(dbSchema.userBoards)
          .set({ mergedIntoBoardUuid: null })
          .where(eq(dbSchema.userBoards.id, original.id));
      } else {
        const otherBoardId = await makeBoard({ isPublic: true });
        await db
          .update(dbSchema.boardSessions)
          .set({ boardId: otherBoardId })
          .where(eq(dbSchema.boardSessions.id, sessionId));
      }
      const received: BoardQueuePreview[] = [];
      const unsubscribe = await pubsub.subscribeBoardQueuePreview(String(canonical.id), (preview) =>
        received.push(preview),
      );
      try {
        await publishBoardQueuePreviewForSession(sessionId);
        await db
          .update(dbSchema.boardSessions)
          .set({ status: 'ended', endedAt: new Date() })
          .where(eq(dbSchema.boardSessions.id, sessionId));
        await publishBoardQueuePreviewTombstoneForSession(sessionId);
        expect(received).toHaveLength(0);
      } finally {
        unsubscribe();
      }
    },
  );
});

describe('board-queue-preview Redis binding', () => {
  const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6380';
  let redisOn = false;
  let inspectionRedis: Redis | null = null;

  beforeAll(async () => {
    await pubsub.initialize().catch(() => {});
    redisOn = pubsub.isRedisConnected();
    if (!redisOn) {
      console.warn('[board-queue-preview] pubsub Redis unavailable — skipping Redis binding tests');
      return;
    }
    inspectionRedis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await inspectionRedis.connect();
    } catch {
      redisOn = false;
    }
  });

  afterAll(async () => {
    if (inspectionRedis) {
      await inspectionRedis.quit().catch(() => {});
    }
    if (pubsub.isRedisConnected()) {
      await redisClientManager.disconnect().catch(() => {});
    }
  });

  it('commitBoardClimb writes the reverse board→session key with a TTL in the same pipeline', async () => {
    if (!redisOn || !inspectionRedis) {
      return;
    }
    const boardId = `redis-binding-board-${Date.now()}`;
    const sessionId = `redis-binding-session-${Date.now()}`;

    const commit = (commitSessionId: string) =>
      pubsub.commitBoardClimb({
        boardId,
        emitterId: TEST_USER_ID,
        climb: makePresenceClimb(),
        climbUuid: 'presence-climb',
        effectiveAngle: 40,
        mirrored: false,
        sessionId: commitSessionId,
      });

    // SET..GET on the reverse key: the first commit observes "unbound" and
    // reports the binding as changed; a re-stamp of the same session doesn't.
    const firstCommit = await commit(sessionId);
    expect(firstCommit.sessionBindingChanged).toBe(true);
    expect(firstCommit.sessionBoardChanged).toBe(true);
    const restamp = await commit(sessionId);
    expect(restamp.sessionBindingChanged).toBe(false);
    expect(restamp.sessionBoardChanged).toBe(false);

    try {
      expect(await pubsub.getSessionBoard(sessionId)).toBe(boardId);
      expect(await pubsub.getBoardSession(boardId)).toBe(sessionId);

      // Both binding keys carry the proof-of-presence TTL (12h) so an idle
      // binding expires rather than leaking forever.
      const reverseTtl = await inspectionRedis.ttl(`board:${boardId}:session`);
      const forwardTtl = await inspectionRedis.ttl(`session:${sessionId}:board`);
      expect(reverseTtl).toBeGreaterThan(0);
      expect(reverseTtl).toBeLessThanOrEqual(43_200);
      expect(forwardTtl).toBeGreaterThan(0);
    } finally {
      await inspectionRedis.del(
        `board:${boardId}:session`,
        `session:${sessionId}:board`,
        `board:${boardId}:history`,
        `board:${boardId}:writer`,
        `board:${boardId}:lastReport`,
      );
    }
  });

  it('getBoardSession returns null for an unbound board', async () => {
    if (!redisOn) {
      return;
    }
    expect(await pubsub.getBoardSession(`never-bound-${Date.now()}`)).toBeNull();
  });
});
