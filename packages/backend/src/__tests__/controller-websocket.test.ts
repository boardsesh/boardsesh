import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vite-plus/test';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createClient } from 'graphql-ws';
import { WebSocket } from 'ws';
import { eq } from 'drizzle-orm';
import {
  boardClimbs,
  boardSessionQueues,
  boardSessions,
  esp32Controllers,
  gyms,
  resourceGrants,
  resourcePrivacy,
  sprayWalls,
  sprayWallVersions,
  sprayWallHolds,
  userBoards,
  userFollows,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import * as auth from '../middleware/auth';
import { setupWebSocketServer } from '../websocket/setup';
import { pubsub } from '../pubsub';
import * as preview from '../services/controller-preview';
import { roomManager } from '../services/room-manager';
import { registerSessionController, seedControllerSession } from './helpers/controller-session';

// graphql-ws checks GraphQLError by instanceof. Use its Node module in Vite too.
vi.mock('graphql', async () => {
  const { createRequire } = await import('node:module');
  return createRequire(import.meta.url)('graphql') as typeof import('graphql');
});

vi.mock('../storage/s3', async (original) => ({
  ...(await original<typeof import('../storage/s3')>()),
  isS3Configured: () => true,
  presignGetObject: async () => ({ url: 'https://example.invalid/photo', expiresAt: new Date().toISOString() }),
  getS3ObjectMetadataStrict: async () => null,
}));

const http = createServer();
let server: ReturnType<typeof setupWebSocketServer>;
let url: string;

beforeAll(async () => {
  server = setupWebSocketServer(http);
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', resolve);
  });
  const address = http.address();
  if (!address || typeof address === 'string') {
    throw new Error('Missing test server port');
  }
  url = `ws://127.0.0.1:${address.port}/graphql`;
});

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  if (!server) {
    return;
  }
  clearInterval(server.pingInterval);
  for (const socket of server.wss.clients) {
    socket.terminate();
  }
  await new Promise<void>((resolve) => server.wss.close(() => resolve()));
  await new Promise<void>((resolve) => http.close(() => resolve()));
});

function device(controllerApiKey: string, authToken?: string) {
  const client = createClient({
    url,
    webSocketImpl: WebSocket,
    retryAttempts: 0,
    lazyCloseTimeout: 1000,
    connectionParams: { controllerApiKey, authToken },
  });
  onTestFinished(async () => {
    await client.dispose();
  });
  return (query: string, variables: Record<string, unknown> = {}) => client.iterate({ query, variables }).next();
}

const events = `subscription ($sessionId: ID!) {
  controllerEvents(sessionId: $sessionId) {
    __typename
    ... on ControllerQueueSync { queue { uuid climbUuid name grade } currentIndex }
    ... on LedUpdate { climbUuid climbName frames }
  }
}`;
const navigate = `mutation ($sessionId: ID!) {
  navigateQueue(sessionId: $sessionId, direction: "next") { uuid climb { uuid name } }
}`;
const recent = `query ($boardId: Int!, $boardUuid: ID) {
  boardRecentClimbs(boardId: $boardId, boardUuid: $boardUuid) { climbUuid name frames seq }
}`;
const live = `subscription ($boardId: Int!, $boardUuid: ID) {
  boardNowPlaying(boardId: $boardId, boardUuid: $boardUuid) {
    __typename
    ... on BoardClimbSet { climb { climbUuid name grade frames angle mirrored seq sentAt } }
    ... on BoardClimbCleared { clearedAt seq climbUuid }
  }
}`;
const forbidden = { extensions: { code: 'FORBIDDEN' } };

describe('controller-only GraphQL sockets', () => {
  it('refuses another account’s invite-only queue and leaves the retained queue untouched', async () => {
    const assigned = randomUUID();
    const key = await registerSessionController(assigned);
    const run = device(key.controllerApiKey);
    const sessionId = randomUUID();
    await seedControllerSession(sessionId, 'user-123');
    await db.insert(resourcePrivacy).values({
      kind: 'session',
      resourceId: sessionId,
      audience: 'invite_only',
      ownerId: 'user-123',
    });
    const queue = ['First', 'Next'].map((name) => ({
      uuid: randomUUID(),
      climb: {
        uuid: randomUUID(),
        name,
        frames: 'p1r12',
        angle: 40,
        setter_username: 'tester',
        difficulty: 'V2',
        ascensionist_count: 0,
        quality_average: '3',
        stars: 3,
        difficulty_error: '0',
        benchmark_difficulty: null,
      },
    }));
    await db.insert(boardSessionQueues).values({ sessionId, queue, currentClimbQueueItem: queue[0] });
    const stored = () => db.select().from(boardSessionQueues).where(eq(boardSessionQueues.sessionId, sessionId));
    const before = await stored();
    const read = vi.spyOn(roomManager, 'getQueueState');
    const publish = vi.spyOn(pubsub, 'publishQueueEvent');
    const led =
      'mutation ($sessionId: ID!) { setClimbFromLedPositions(sessionId: $sessionId, frames: "p1r12") { matched } }';
    for (const ended of [false, true]) {
      if (ended) {
        await db
          .update(boardSessions)
          .set({ status: 'ended', endedAt: new Date() })
          .where(eq(boardSessions.id, sessionId));
      }
      await expect(run(events, { sessionId })).rejects.toMatchObject([forbidden]);
      for (const mutation of [navigate, led]) {
        const result = await run(mutation, { sessionId });
        expect(result.value?.errors).toMatchObject([forbidden]);
      }
      expect(await stored()).toEqual(before);
    }
    expect(read).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    const [registration] = await db.select().from(esp32Controllers).where(eq(esp32Controllers.id, key.controllerId));
    expect(registration.authorizedSessionId).toBe(assigned);
  });

  it('asks a device to retry if registration storage is unavailable at connect', async () => {
    vi.spyOn(auth, 'validateControllerApiKey').mockResolvedValueOnce('unavailable');
    await expect(device('wall-device')('{ controllerBoards { uuid } }')).rejects.toMatchObject({ code: 1013 });
  });

  it('rejects unrelated roots and personal fields before executing any aliases or fragments', async () => {
    const sessionId = randomUUID();
    const key = await registerSessionController(sessionId);
    const run = device(key.controllerApiKey);
    const read = vi.spyOn(roomManager, 'getQueueState');
    for (const query of [
      '{ controllerBoards { uuid } ...Other } fragment Other on Query { alias: myControllers { id } }',
      '{ ... on Query { controllerBoards: __schema { queryType { name } } } }',
      'subscription { queueUpdates(sessionId: "other") { __typename } }',
      'mutation { controllerHeartbeat(sessionId: "other") ... on Mutation { leaveSession } }',
      'mutation ($sessionId: ID!) { navigateQueue(sessionId: $sessionId, direction: "next") { ...Person } } fragment Person on ClimbQueueItem { addedByUser { id } }',
      '{ sprayWall(uuid: "wall") { board { latitude } } }',
    ]) {
      await expect(run(query, { sessionId })).rejects.toMatchObject([forbidden]);
    }
    expect(read).not.toHaveBeenCalled();
    const [registration] = await db.select().from(esp32Controllers).where(eq(esp32Controllers.id, key.controllerId));
    expect(registration.lastSeenAt).toBeNull();
    await expect(device('unknown')(recent, { boardId: 1 })).rejects.toMatchObject([
      { extensions: { code: 'UNAUTHENTICATED' } },
    ]);
    await expect(device(key.controllerApiKey, 'user-token')('{ controllerBoards { uuid } }')).rejects.toMatchObject({
      code: 4403,
    });
  });

  it('only returns owned hardware in a gym the controller owner manages', async () => {
    const key = await registerSessionController(randomUUID());
    const ownerId = key.controllerOwnerUserId;
    const [gym] = await db
      .insert(gyms)
      .values({
        uuid: randomUUID(),
        name: 'Test gym',
        slug: `controller-${randomUUID()}`,
        ownerId,
      })
      .returning();
    onTestFinished(async () => {
      await db.delete(gyms).where(eq(gyms.id, gym.id));
    });
    const [owned] = await db
      .update(userBoards)
      .set({
        gymId: gym.id,
        layoutId: 8,
        sizeId: 25,
        setIds: '26,27,28,29',
        serialNumber: 'QA-KILTER-01',
      })
      .where(eq(userBoards.ownerId, ownerId))
      .returning();
    const other = await seedControllerSession(randomUUID(), 'user-123');
    await db
      .update(userBoards)
      .set({ gymId: gym.id, serialNumber: 'QA-OTHER-01', isPublic: true })
      .where(eq(userBoards.id, other.boardId));
    const art = vi.spyOn(preview, 'getControllerPreview').mockResolvedValue({
      image: Buffer.from('jpeg'),
      geometry: Buffer.from('geometry'),
      width: 237,
      height: 330,
      positionCount: 499,
      imageSha256: 'a'.repeat(64),
      geometrySha256: 'b'.repeat(64),
    });
    const run = device(key.controllerApiKey);
    const manifest = await run(
      'query ($gymRef: String!) { controllerGymManifest(gymRef: $gymRef) { boards { uuid serialNumber } } }',
      { gymRef: gym.slug },
    );
    expect(manifest.value?.errors).toBeUndefined();
    expect(manifest.value?.data).toEqual({
      controllerGymManifest: { boards: [{ uuid: owned.uuid, serialNumber: owned.serialNumber }] },
    });
    expect(art).toHaveBeenCalledTimes(1);
    // A public board can be watched without disclosing its hardware.
    expect((await run(recent, other)).value?.data).toEqual({ boardRecentClimbs: [] });
    const picker = await run('{ controllerBoards { uuid } }');
    expect(picker.value?.data).toEqual({ controllerBoards: [{ uuid: owned.uuid }] });
  });

  it('keeps projector setup, published geometry, backfill and live clear on an owned private spray wall', async () => {
    const sessionId = randomUUID();
    const key = await registerSessionController(sessionId);
    const ownerId = key.controllerOwnerUserId;
    const [board] = await db
      .update(userBoards)
      .set({ boardType: 'spray', layoutId: 920001, sizeId: 920001, hasLeds: false, isPublic: false })
      .where(eq(userBoards.ownerId, ownerId))
      .returning();
    const [wall] = await db.insert(sprayWalls).values({ boardUuid: board.uuid, layoutId: board.layoutId }).returning();
    onTestFinished(async () => {
      await db.delete(sprayWalls).where(eq(sprayWalls.id, wall.id));
    });
    const [version] = await db
      .insert(sprayWallVersions)
      .values({
        wallId: wall.id,
        versionNumber: 1,
        status: 'published',
        photoKey: 'wall.jpg',
        photoWidth: 900,
        photoHeight: 1200,
      })
      .returning();
    await db.update(sprayWalls).set({ currentVersionId: version.id }).where(eq(sprayWalls.id, wall.id));
    await db
      .insert(sprayWallHolds)
      .values({ wallId: wall.id, holdId: 7, installedVersionId: version.id, cx: 45, cy: 57, r: 15 });
    const run = device(key.controllerApiKey);
    const variables = { boardId: board.id, boardUuid: board.uuid };
    const boards = await run(
      '{ ...Setup } fragment Setup on Query { walls: controllerBoards { boardId uuid boardType } }',
    );
    expect(boards.value?.data).toEqual({ walls: [{ boardId: board.id, uuid: board.uuid, boardType: 'spray' }] });
    const holds = `query ($uuid: ID!) {
      sprayWallRenderData(uuid: $uuid) {
        versionNumber boardWidth boardHeight homography
        holds { id cx cy r outline } photo { url width height expiresAt }
      }
    }`;
    const drawing = await run(holds, { uuid: board.uuid });
    expect(drawing.value?.errors).toBeUndefined();
    expect(drawing.value?.data).toMatchObject({
      sprayWallRenderData: {
        versionNumber: 1,
        holds: [{ id: 7, cx: 45, cy: 57 }],
        photo: { width: 900, height: 1200 },
      },
    });
    expect((await run(recent, variables)).value?.data).toEqual({ boardRecentClimbs: [] });
    vi.spyOn(pubsub, 'getActiveBoardClear').mockResolvedValue({
      seq: 2,
      clearedAt: new Date().toISOString(),
      climbUuid: null,
    });
    expect((await run(live, variables)).value?.data).toMatchObject({
      boardNowPlaying: { __typename: 'BoardClimbCleared', seq: 2 },
    });

    const display = { climbUuid: randomUUID(), name: 'Shared line', frames: 'p7r1', seq: 1 };
    await db.insert(boardClimbs).values({
      uuid: display.climbUuid,
      name: display.name,
      frames: display.frames,
      boardType: 'spray',
      layoutId: board.layoutId,
      userId: 'user-123',
      isListed: true,
      isDraft: false,
    });
    onTestFinished(async () => {
      await db.delete(boardClimbs).where(eq(boardClimbs.uuid, display.climbUuid));
    });
    vi.spyOn(pubsub, 'getRecentBoardClimbs').mockResolvedValue([{ ...display, sentAt: new Date().toISOString() }]);
    const monitor = async () => {
      expect((await run(holds, { uuid: board.uuid })).value?.data).toMatchObject({
        sprayWallRenderData: { holds: [{ id: 7, cx: 45, cy: 57 }] },
      });
      expect((await run(recent, { boardId: board.id })).value?.data).toEqual({ boardRecentClimbs: [display] });
      expect((await run(live, variables)).value?.data).toMatchObject({
        boardNowPlaying: { __typename: 'BoardClimbCleared', seq: 2 },
      });
      await expect(run(events, { sessionId })).rejects.toMatchObject([forbidden]);
      expect((await run(navigate, { sessionId })).value?.errors).toMatchObject([forbidden]);
    };
    const denied = async () => {
      expect((await run('{ controllerBoards { uuid } }')).value?.data).toEqual({ controllerBoards: [] });
      expect((await run(holds, { uuid: board.uuid })).value?.data).toEqual({ sprayWallRenderData: null });
      expect((await run(recent, variables)).value?.errors).toMatchObject([{ extensions: { code: 'NOT_FOUND' } }]);
      await expect(run(live, variables)).rejects.toMatchObject([{ extensions: { code: 'NOT_FOUND' } }]);
    };
    // The wall changes hands. Monitor by ID while public, then require an
    // approved share even when the device retained the exact wall UUID.
    await db.update(userBoards).set({ ownerId: 'user-123', isPublic: true }).where(eq(userBoards.id, board.id));
    await monitor();
    await db.insert(resourcePrivacy).values({ kind: 'board', resourceId: board.uuid, audience: 'unlisted' });
    await denied();
    await db.insert(userFollows).values({ followerId: ownerId, followingId: 'user-123' });
    await db.update(resourcePrivacy).set({ audience: 'followers' }).where(eq(resourcePrivacy.resourceId, board.uuid));
    await denied();
    await db
      .insert(resourceGrants)
      .values({ kind: 'board', resourceId: board.uuid, userId: ownerId, status: 'pending' });
    await db.update(resourcePrivacy).set({ audience: 'invite_only' }).where(eq(resourcePrivacy.resourceId, board.uuid));
    await denied();
    await db.update(resourceGrants).set({ status: 'approved' }).where(eq(resourceGrants.resourceId, board.uuid));
    await monitor();
    expect((await run('{ controllerBoards { uuid } }')).value?.data).toEqual({
      controllerBoards: [{ uuid: board.uuid }],
    });
    await db.update(resourcePrivacy).set({ audience: 'only_me' }).where(eq(resourcePrivacy.resourceId, board.uuid));
    await denied();
    await db.update(resourcePrivacy).set({ audience: 'public' }).where(eq(resourcePrivacy.resourceId, board.uuid));
    await db.update(resourceGrants).set({ status: 'revoked' }).where(eq(resourceGrants.resourceId, board.uuid));
    await denied();
  });
});
