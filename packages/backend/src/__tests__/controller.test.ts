import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';

// Pass-through by default; the F3 LED-path test stubs one match.
vi.mock('../db/queries/climbs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/queries/climbs')>();
  return {
    ...actual,
    matchClimbByFrames: vi.fn(actual.matchClimbByFrames),
    getClimbByUuid: vi.fn(actual.getClimbByUuid),
  };
});

import { db } from '../db/client';
import { matchClimbByFrames, getClimbByUuid } from '../db/queries/climbs';
import { createMockRedis } from './helpers/mock-redis';
import { esp32Controllers } from '@boardsesh/db/schema/app';
import { eq, sql } from 'drizzle-orm';
import { controllerMutations } from '../graphql/resolvers/controller/mutations';
import { controllerQueries } from '../graphql/resolvers/controller/queries';
import { controllerSubscriptions } from '../graphql/resolvers/controller/subscriptions';
import { pubsub } from '../pubsub';
import { roomManager } from '../services/room-manager';
import type { QueueState } from '../services/room-manager/types';
import { createBarrier, createValueBarrier } from './helpers/concurrency';
import type { ClimbQueueItem, ConnectionContext, ControllerEvent, QueueEvent } from '@boardsesh/shared-schema';

// Test user ID
const TEST_USER_ID = 'test-user-controller-tests';
const TEST_SESSION_ID = 'test-session-controller-tests';

// Helper to create a mock authenticated context
function createMockContext(overrides: Partial<ConnectionContext> = {}): ConnectionContext {
  return {
    connectionId: `conn-${Date.now()}`,
    isAuthenticated: true,
    userId: TEST_USER_ID,
    sessionId: undefined,
    ...overrides,
  };
}

// Helper to create a mock controller context (with API key auth)
function createControllerContext(
  controllerId: string,
  controllerApiKey: string,
  overrides: Partial<ConnectionContext> = {},
): ConnectionContext {
  return {
    connectionId: `conn-${Date.now()}`,
    isAuthenticated: false,
    userId: undefined,
    sessionId: undefined,
    controllerId,
    controllerApiKey,
    ...overrides,
  };
}

async function nextControllerEvent(
  iterator: AsyncIterator<{ controllerEvents: ControllerEvent }>,
): Promise<{ controllerEvents: ControllerEvent }> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('Timed out waiting for controller event')), 2000);
  });

  try {
    const result = await Promise.race([iterator.next(), timeout]);
    if (result.done) {
      throw new Error('Controller event stream ended unexpectedly');
    }
    return result.value;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

describe('Controller Mutations', () => {
  beforeEach(async () => {
    // Create test user if not exists (needed for FK constraint)
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${TEST_USER_ID}, 'test@controller.test', 'Test User', now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
    // Clean up test controllers
    await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = ${TEST_USER_ID}`);
  });

  afterEach(async () => {
    // Clean up test controllers
    await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = ${TEST_USER_ID}`);
    vi.restoreAllMocks();
  });

  describe('registerController', () => {
    it('should register a controller with a valid API key', async () => {
      const ctx = createMockContext();

      const result = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
            name: 'Test Controller',
          },
        },
        ctx,
      );

      expect(result.controllerId).toBeDefined();
      expect(result.apiKey).toBeDefined();
      expect(result.apiKey).toHaveLength(64); // 32 bytes hex = 64 chars

      // Verify controller was created in database
      const [controller] = await db.select().from(esp32Controllers).where(eq(esp32Controllers.id, result.controllerId));

      expect(controller).toBeDefined();
      expect(controller.userId).toBe(TEST_USER_ID);
      expect(controller.boardName).toBe('kilter');
      expect(controller.name).toBe('Test Controller');
    });

    it('should require authentication', async () => {
      const ctx = createMockContext({ isAuthenticated: false, userId: undefined });

      await expect(
        controllerMutations.registerController(
          undefined,
          {
            input: {
              boardName: 'kilter',
              layoutId: 1,
              sizeId: 10,
              setIds: '1,2,3',
            },
          },
          ctx,
        ),
      ).rejects.toThrow('Authentication required');
    });
  });

  describe('deleteController', () => {
    it('should delete a controller owned by the user', async () => {
      const ctx = createMockContext();

      // First register a controller
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );

      // Delete it
      const result = await controllerMutations.deleteController(
        undefined,
        { controllerId: registered.controllerId },
        ctx,
      );

      expect(result).toBe(true);

      // Verify controller was deleted
      const [controller] = await db
        .select()
        .from(esp32Controllers)
        .where(eq(esp32Controllers.id, registered.controllerId));

      expect(controller).toBeUndefined();
    });

    it('should not delete a controller owned by another user', async () => {
      // Create test users for this test
      await db.execute(sql`
        INSERT INTO users (id, email, name, created_at, updated_at)
        VALUES ('user-1', 'user1@test.com', 'User 1', now(), now())
        ON CONFLICT (id) DO NOTHING
      `);
      await db.execute(sql`
        INSERT INTO users (id, email, name, created_at, updated_at)
        VALUES ('user-2', 'user2@test.com', 'User 2', now(), now())
        ON CONFLICT (id) DO NOTHING
      `);

      const ctx1 = createMockContext({ userId: 'user-1' });
      const ctx2 = createMockContext({ userId: 'user-2' });

      // Register as user-1
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx1,
      );

      // Try to delete as user-2 (should not throw but won't delete)
      await controllerMutations.deleteController(undefined, { controllerId: registered.controllerId }, ctx2);

      // Verify controller still exists
      const [controller] = await db
        .select()
        .from(esp32Controllers)
        .where(eq(esp32Controllers.id, registered.controllerId));

      expect(controller).toBeDefined();

      // Cleanup
      await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = 'user-1'`);
    });
  });

  describe('authorizeControllerForSession', () => {
    it('should authorize a controller for a session', async () => {
      const ctx = createMockContext();

      // Register a controller
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );

      // Authorize for session
      const result = await controllerMutations.authorizeControllerForSession(
        undefined,
        { controllerId: registered.controllerId, sessionId: TEST_SESSION_ID },
        ctx,
      );

      expect(result).toBe(true);

      // Verify authorization
      const [controller] = await db
        .select()
        .from(esp32Controllers)
        .where(eq(esp32Controllers.id, registered.controllerId));

      expect(controller.authorizedSessionId).toBe(TEST_SESSION_ID);
    });

    it('should reject authorization from non-owner', async () => {
      // Create test users for this test
      await db.execute(sql`
        INSERT INTO users (id, email, name, created_at, updated_at)
        VALUES ('user-1', 'user1@test.com', 'User 1', now(), now())
        ON CONFLICT (id) DO NOTHING
      `);
      await db.execute(sql`
        INSERT INTO users (id, email, name, created_at, updated_at)
        VALUES ('user-2', 'user2@test.com', 'User 2', now(), now())
        ON CONFLICT (id) DO NOTHING
      `);

      const ctx1 = createMockContext({ userId: 'user-1' });
      const ctx2 = createMockContext({ userId: 'user-2' });

      // Register as user-1
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx1,
      );

      // Try to authorize as user-2
      await expect(
        controllerMutations.authorizeControllerForSession(
          undefined,
          { controllerId: registered.controllerId, sessionId: TEST_SESSION_ID },
          ctx2,
        ),
      ).rejects.toThrow('Controller not found or not owned by user');

      // Cleanup
      await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = 'user-1'`);
    });
  });

  describe('controllerHeartbeat', () => {
    it('should require controller authentication', async () => {
      const ctx = createMockContext(); // No controller auth

      await expect(
        controllerMutations.controllerHeartbeat(undefined, { sessionId: TEST_SESSION_ID }, ctx),
      ).rejects.toThrow('Controller authentication required');
    });

    it('should update lastSeenAt for authenticated controller', async () => {
      const ctx = createMockContext();

      // Register a controller
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );

      // Create controller context
      const controllerCtx = createControllerContext(registered.controllerId, registered.apiKey);

      const result = await controllerMutations.controllerHeartbeat(
        undefined,
        { sessionId: TEST_SESSION_ID },
        controllerCtx,
      );

      expect(result).toBe(true);

      // Verify lastSeenAt was updated
      const [controller] = await db
        .select()
        .from(esp32Controllers)
        .where(eq(esp32Controllers.id, registered.controllerId));

      expect(controller.lastSeenAt).toBeDefined();
    });
  });

  describe('setClimbFromLedPositions', () => {
    it('publishes raw frames for an unknown BLE climb so controllers can render a thumbnail', async () => {
      const ctx = createMockContext();
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );
      const publishSpy = vi.spyOn(pubsub, 'publishQueueEvent').mockImplementation(() => {});
      const controllerCtx = createControllerContext(registered.controllerId, registered.apiKey, {
        controllerMac: 'AA:BB:CC:DD:EE:FF',
      });
      const frames = 'p999991r42,p999992r43';

      const result = await controllerMutations.setClimbFromLedPositions(
        undefined,
        { sessionId: TEST_SESSION_ID, frames },
        controllerCtx,
      );

      expect(result.matched).toBe(false);
      expect(publishSpy).toHaveBeenCalledWith(
        TEST_SESSION_ID,
        expect.objectContaining({
          __typename: 'CurrentClimbChanged',
          item: null,
          frames,
          clientId: 'AA:BB:CC:DD:EE:FF',
        }),
      );
    });

    // F3 (#6666, docs/product/current-climb-outside-queue.md section 5): the climb on
    // the wall doesn't count toward the 500 cap, so an LED read with nothing
    // current and Up next full stores 501 entries and drops nothing.
    it('stores 501 entries when nothing is current and Up next holds 500 (inside the percent)', async () => {
      const previousPercent = process.env.QUEUE_NOW_SLOT_PERCENT;
      process.env.QUEUE_NOW_SLOT_PERCENT = '100';
      try {
        await roomManager.initialize(createMockRedis());
        const sessionId = `f3-led-${Date.now()}`;
        await roomManager.registerClient('f3-led-client');
        await roomManager.joinSession('f3-led-client', sessionId, '/kilter/1/10/1,2,3/40', 'User1');
        const makeItem = (index: number): ClimbQueueItem => ({
          uuid: `f3-led-item-${index}`,
          climb: {
            uuid: `f3-led-climb-${index}`,
            setter_username: 'Setter',
            name: `Climb ${index}`,
            frames: `p${index}r12`,
            angle: 40,
            ascensionist_count: 0,
            difficulty: 'V5',
            quality_average: '3',
            stars: 3,
            difficulty_error: '0',
            mirrored: false,
            benchmark_difficulty: null,
          },
          addedBy: TEST_USER_ID,
          tickedBy: [],
          suggested: false,
        });
        const upNext = Array.from({ length: 500 }, (_, index) => makeItem(index));
        await roomManager.updateQueueState(sessionId, upNext, null, undefined, 0);

        const registered = await controllerMutations.registerController(
          undefined,
          { input: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2,3' } },
          createMockContext(),
        );
        await controllerMutations.authorizeControllerForSession(
          undefined,
          { controllerId: registered.controllerId, sessionId },
          createMockContext(),
        );
        const readClimb = makeItem(9999).climb;
        vi.mocked(matchClimbByFrames).mockResolvedValueOnce({ uuid: readClimb.uuid, name: readClimb.name } as Awaited<
          ReturnType<typeof matchClimbByFrames>
        >);
        vi.mocked(getClimbByUuid).mockResolvedValueOnce(readClimb as Awaited<ReturnType<typeof getClimbByUuid>>);
        const publishSpy = vi.spyOn(pubsub, 'publishQueueEvent').mockImplementation(() => {});

        const result = await controllerMutations.setClimbFromLedPositions(
          undefined,
          { sessionId, frames: readClimb.frames },
          createControllerContext(registered.controllerId, registered.apiKey, { controllerMac: 'AA:BB:CC:DD:EE:FF' }),
        );

        expect(result.matched).toBe(true);
        const state = await roomManager.getQueueState(sessionId);
        expect(state.queue).toHaveLength(501);
        expect(state.currentClimbQueueItem?.climb.uuid).toBe(readClimb.uuid);
        expect(state.queue[0].uuid).toBe(state.currentClimbQueueItem?.uuid);
        expect(state.queue.slice(1).map((item) => item.uuid)).toEqual(upNext.map((item) => item.uuid));
        expect(state.historyCount).toBe(0);
        const typenames = publishSpy.mock.calls.map((call) => (call[1] as { __typename: string }).__typename);
        expect(typenames).toEqual(['FullSync', 'CurrentClimbChanged']);
      } finally {
        if (previousPercent === undefined) {
          delete process.env.QUEUE_NOW_SLOT_PERCENT;
        } else {
          process.env.QUEUE_NOW_SLOT_PERCENT = previousPercent;
        }
      }
    });
  });

  describe('controllerEvents subscription', () => {
    it.each(['current', 'full', 'clear'] as const)(
      'preserves %s LED state through queue overflow behind a blocked queue lookup',
      async (eventKind) => {
        const registered = await controllerMutations.registerController(
          undefined,
          { input: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2,3' } },
          createMockContext(),
        );
        const iterator = controllerSubscriptions.controllerEvents.subscribe(
          undefined,
          { sessionId: TEST_SESSION_ID },
          createControllerContext(registered.controllerId, registered.apiKey),
        );
        const lookupStarted = createBarrier();
        const finishLookup = createValueBarrier<QueueState>();
        const item: ClimbQueueItem = {
          uuid: 'protected-queue-item',
          climb: {
            uuid: 'protected-climb',
            setter_username: 'Setter',
            name: 'Protected climb',
            frames: 'p1r12',
            angle: 40,
            ascensionist_count: 0,
            difficulty: 'V5',
            quality_average: '3',
            stars: 3,
            difficulty_error: '0',
            mirrored: false,
            benchmark_difficulty: null,
          },
          addedBy: TEST_USER_ID,
          tickedBy: [],
          suggested: false,
        };
        const queueState: QueueState = {
          queue: [item],
          currentClimbQueueItem: eventKind === 'clear' ? null : item,
          sequence: 2,
          version: 1,
          stateHash: 'protected-state',
          stateHashOrdered: 'protected-ordered-state',
          historyCount: 0,
          currentChangedAt: null,
        };
        try {
          expect((await nextControllerEvent(iterator)).controllerEvents.__typename).toBe('ControllerQueueSync');
          expect((await nextControllerEvent(iterator)).controllerEvents.__typename).toBe('LedUpdate');
          vi.spyOn(roomManager, 'getQueueState')
            .mockImplementationOnce(() => {
              lookupStarted.release();
              return finishLookup.promise;
            })
            .mockResolvedValue(queueState);
          const pendingQueueSync = iterator.next();
          pubsub.publishQueueEvent(TEST_SESSION_ID, {
            __typename: 'QueueItemRemoved',
            sequence: 1,
            stateHash: 'before',
            uuid: 'old',
          });
          await lookupStarted.promise;

          const ledEvent: QueueEvent =
            eventKind === 'full'
              ? { __typename: 'FullSync', sequence: 2, state: queueState }
              : {
                  __typename: 'CurrentClimbChanged',
                  sequence: 2,
                  stateHash: 'protected-state',
                  item: eventKind === 'clear' ? null : item,
                  clientId: 'controller-peer',
                  correlationId: null,
                };
          pubsub.publishQueueEvent(TEST_SESSION_ID, ledEvent);
          for (let index = 0; index < 1005; index++) {
            pubsub.publishQueueEvent(TEST_SESSION_ID, {
              __typename: 'QueueItemRemoved',
              sequence: index + 3,
              stateHash: 'churn',
              uuid: `removed-${index}`,
            });
          }
          finishLookup.release(queueState);
          const queueSync = await pendingQueueSync;
          expect(queueSync.done).toBe(false);
          expect(queueSync.value?.controllerEvents.__typename).toBe('ControllerQueueSync');
          const { controllerEvents: ledUpdate } = await nextControllerEvent(iterator);
          expect(ledUpdate.__typename).toBe('LedUpdate');
          if (ledUpdate.__typename === 'LedUpdate') {
            expect(ledUpdate.frames).toBe(eventKind === 'clear' ? '' : 'p1r12');
            expect(ledUpdate.clientId).toBe(eventKind === 'full' ? null : 'controller-peer');
            if (eventKind === 'clear') {
              expect(ledUpdate.commands).toEqual([]);
            } else {
              expect(ledUpdate.climbUuid).toBe('protected-climb');
            }
          }
        } finally {
          finishLookup.release(queueState);
          await iterator.return();
        }
      },
    );

    it('sends flattened frames for unknown BLE climb thumbnails', async () => {
      const ctx = createMockContext();
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );
      const controllerCtx = createControllerContext(registered.controllerId, registered.apiKey);
      const stream = controllerSubscriptions.controllerEvents.subscribe(
        undefined,
        { sessionId: TEST_SESSION_ID },
        controllerCtx,
      );
      const iterator = stream[Symbol.asyncIterator]();

      try {
        expect((await nextControllerEvent(iterator)).controllerEvents.__typename).toBe('ControllerQueueSync');
        expect((await nextControllerEvent(iterator)).controllerEvents.__typename).toBe('LedUpdate');

        pubsub.publishQueueEvent(TEST_SESSION_ID, {
          __typename: 'CurrentClimbChanged',
          sequence: 1,
          stateHash: 'test-state-hash',
          item: null,
          // `,"` marks frame 1 as a delta on frame 0. A later frame without
          // the quote is an absolute snapshot instead (issue #3947).
          frames: 'p1r12,"p2r13',
          clientId: 'AA:BB:CC:DD:EE:FF',
          correlationId: null,
        });

        // Irrelevant playback bursts must not evict the pending LED update.
        for (let frameIndex = 0; frameIndex < 1005; frameIndex++) {
          pubsub.publishQueueEvent(TEST_SESSION_ID, {
            __typename: 'PlaybackStateChanged',
            sequence: 1,
            climbUuid: 'playing',
            frameIndex,
            isPlaying: true,
            speed: 1,
            paceMs: 1000,
            anchorTimestamp: new Date(0).toISOString(),
            clientId: 'peer',
          });
        }
        const update = await nextControllerEvent(iterator);
        expect(update.controllerEvents.__typename).toBe('LedUpdate');
        if (update.controllerEvents.__typename === 'LedUpdate') {
          expect(update.controllerEvents.frames).toBe('p1r42p2r43');
          expect(update.controllerEvents.climbName).toBe('Unknown Climb');
          expect(update.controllerEvents.clientId).toBe('AA:BB:CC:DD:EE:FF');
        }
        const idleRead = iterator.next();
        await iterator.return?.(undefined);
        expect((await idleRead).done).toBe(true);
      } finally {
        await iterator.return?.(undefined);
      }
    });
  });
});

describe('Controller Queries', () => {
  beforeEach(async () => {
    // Create test user if not exists (needed for FK constraint)
    await db.execute(sql`
      INSERT INTO users (id, email, name, created_at, updated_at)
      VALUES (${TEST_USER_ID}, 'test@controller.test', 'Test User', now(), now())
      ON CONFLICT (id) DO NOTHING
    `);
    // Clean up test controllers
    await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = ${TEST_USER_ID}`);
  });

  afterEach(async () => {
    // Clean up test controllers
    await db.execute(sql`DELETE FROM esp32_controllers WHERE user_id = ${TEST_USER_ID}`);
  });

  describe('myControllers', () => {
    it('should return empty array for user with no controllers', async () => {
      const ctx = createMockContext();

      const result = await controllerQueries.myControllers(undefined, undefined, ctx);

      expect(result).toEqual([]);
    });

    it('should return user controllers', async () => {
      const ctx = createMockContext();

      // Register two controllers
      await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
            name: 'Controller 1',
          },
        },
        ctx,
      );

      await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'tension',
            layoutId: 2,
            sizeId: 12,
            setIds: '4,5,6',
            name: 'Controller 2',
          },
        },
        ctx,
      );

      const result = await controllerQueries.myControllers(undefined, undefined, ctx);

      expect(result).toHaveLength(2);
      expect(
        result
          .map((controller) => controller.name ?? '')
          .sort((leftName, rightName) => leftName.localeCompare(rightName)),
      ).toEqual(['Controller 1', 'Controller 2']);
    });

    it('should require authentication', async () => {
      const ctx = createMockContext({ isAuthenticated: false, userId: undefined });

      await expect(controllerQueries.myControllers(undefined, undefined, ctx)).rejects.toThrow(
        'Authentication required',
      );
    });

    it('should show controller online status correctly', async () => {
      const ctx = createMockContext();

      // Register a controller
      const registered = await controllerMutations.registerController(
        undefined,
        {
          input: {
            boardName: 'kilter',
            layoutId: 1,
            sizeId: 10,
            setIds: '1,2,3',
          },
        },
        ctx,
      );

      // Initially not online (never seen)
      let result = await controllerQueries.myControllers(undefined, undefined, ctx);
      expect(result[0].isOnline).toBe(false);

      // Update lastSeenAt to now
      await db
        .update(esp32Controllers)
        .set({ lastSeenAt: new Date() })
        .where(eq(esp32Controllers.id, registered.controllerId));

      // Should now be online
      result = await controllerQueries.myControllers(undefined, undefined, ctx);
      expect(result[0].isOnline).toBe(true);

      // Update lastSeenAt to 2 minutes ago
      const twoMinutesAgo = new Date(Date.now() - 120000);
      await db
        .update(esp32Controllers)
        .set({ lastSeenAt: twoMinutesAgo })
        .where(eq(esp32Controllers.id, registered.controllerId));

      // Should be offline
      result = await controllerQueries.myControllers(undefined, undefined, ctx);
      expect(result[0].isOnline).toBe(false);
    });
  });
});
