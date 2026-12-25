import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import { authSubjectCutoffs } from '@boardsesh/db/schema/auth';
import {
  boardClimbs,
  boardSessionQueues,
  boardSessionParticipants,
  boardSessions,
  esp32Controllers,
  resourceGrants,
  resourcePrivacy,
  userBoards,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { controllerMutations } from '../graphql/resolvers/controller/mutations';
import { controllerSubscriptions } from '../graphql/resolvers/controller/subscriptions';
import { assignControllersOnJoin } from '../graphql/resolvers/controller/access';
import { roomManager } from '../services/room-manager';
import { pubsub } from '../pubsub';
import { registerSessionController } from './helpers/controller-session';

const forbidden = { extensions: { code: 'FORBIDDEN' } };

async function fixture() {
  const sessionId = randomUUID();
  const key = await registerSessionController(sessionId);
  const { controllerId, controllerOwnerUserId: ownerId } = key;
  const human = { connectionId: randomUUID(), userId: ownerId, isAuthenticated: true };
  const session = eq(boardSessions.id, sessionId);
  const device = eq(esp32Controllers.id, controllerId);
  const board = eq(userBoards.ownerId, ownerId);
  return {
    sessionId,
    key,
    human,
    session,
    device,
    board,
    stream: () => controllerSubscriptions.controllerEvents.subscribe(undefined, { sessionId }, key),
    assign: () => controllerMutations.authorizeControllerForSession(undefined, { sessionId, controllerId }, human),
    navigate: () => controllerMutations.navigateQueue(undefined, { sessionId, direction: 'next' }, key),
    light: () => controllerMutations.setClimbFromLedPositions(undefined, { sessionId, frames: 'p1r12' }, key),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('controller session assignment', () => {
  it('requires a human assignment and does not overwrite it from an ineligible join', async () => {
    const { sessionId, human, session, device, stream, navigate, light } = await fixture();
    // The controller form stores hold sets in selection order.
    await db.update(esp32Controllers).set({ authorizedSessionId: null, setIds: '3, 2,1' }).where(device);
    await expect(stream().next()).rejects.toMatchObject(forbidden);
    await expect(navigate()).rejects.toMatchObject(forbidden);
    await expect(light()).rejects.toMatchObject(forbidden);
    await assignControllersOnJoin(human, sessionId);
    const events = stream();
    expect((await events.next()).value?.controllerEvents.__typename).toBe('ControllerQueueSync');
    await events.return();

    const [assigned] = await db.select().from(boardSessions).where(session);
    const other = randomUUID();
    await db.insert(boardSessions).values({ id: other, boardPath: assigned.boardPath, boardId: assigned.boardId });
    await assignControllersOnJoin(human, other);
    const [controller] = await db.select().from(esp32Controllers).where(device);
    expect(controller.authorizedSessionId).toBe(sessionId);
  });

  it.each([
    'ended',
    'end timestamp',
    'unbound',
    'deleted board',
    'transferred board',
    'shared board',
    'wrong layout',
    'wrong sets',
    'no participant',
    'private',
  ] as const)('denies both stale assignments and manual reauthorization after %s', async (change) => {
    const { sessionId, session, board, key, assign, navigate, light, stream } = await fixture();
    switch (change) {
      case 'ended':
        await db.update(boardSessions).set({ status: 'ended' }).where(session);
        break;
      case 'end timestamp':
        await db.update(boardSessions).set({ endedAt: new Date() }).where(session);
        break;
      case 'unbound':
        await db.update(boardSessions).set({ boardId: null }).where(session);
        break;
      case 'deleted board':
        await db.update(userBoards).set({ deletedAt: new Date() }).where(board);
        break;
      case 'transferred board':
        await db.update(userBoards).set({ ownerId: 'user-123', isPublic: true }).where(board);
        break;
      case 'shared board': {
        const [shared] = await db.update(userBoards).set({ ownerId: 'user-123' }).where(board).returning();
        await db.insert(resourcePrivacy).values({ kind: 'board', resourceId: shared.uuid, audience: 'invite_only' });
        await db
          .insert(resourceGrants)
          .values({ kind: 'board', resourceId: shared.uuid, userId: key.controllerOwnerUserId, status: 'approved' });
        break;
      }
      case 'wrong sets':
        await db.update(userBoards).set({ setIds: '1,2' }).where(board);
        break;
      case 'wrong layout':
        await db.update(userBoards).set({ layoutId: 99 }).where(board);
        break;
      case 'no participant':
        await db.delete(boardSessionParticipants).where(eq(boardSessionParticipants.sessionId, sessionId));
        break;
      case 'private':
        await db.update(boardSessions).set({ createdByUserId: 'user-123' }).where(session);
        await db.insert(resourcePrivacy).values({ kind: 'session', resourceId: sessionId, audience: 'only_me' });
        break;
    }
    const read = vi.spyOn(roomManager, 'getQueueState');
    await expect(assign()).rejects.toMatchObject(forbidden);
    await expect(navigate()).rejects.toMatchObject(forbidden);
    await expect(light()).rejects.toMatchObject(forbidden);
    await expect(stream().next()).rejects.toMatchObject(forbidden);
    expect(read).not.toHaveBeenCalled();
  });

  it('rechecks between the initial queue and its LED payload', async () => {
    const { device, stream } = await fixture();
    const events = stream();
    expect((await events.next()).value?.controllerEvents.__typename).toBe('ControllerQueueSync');
    await db.update(esp32Controllers).set({ authorizedSessionId: randomUUID() }).where(device);
    await expect(events.next()).rejects.toMatchObject(forbidden);
    expect((await events.next()).done).toBe(true);
  });

  it('stops an open feed and both writes when a session grant is revoked', async () => {
    const { session, sessionId, key, assign, stream, navigate, light } = await fixture();
    await db.update(boardSessions).set({ createdByUserId: 'user-123' }).where(session);
    await db.insert(resourcePrivacy).values({ kind: 'session', resourceId: sessionId, audience: 'invite_only' });
    await db.insert(resourceGrants).values({
      kind: 'session',
      resourceId: sessionId,
      userId: key.controllerOwnerUserId,
      status: 'approved',
    });
    await expect(assign()).resolves.toBe(true);
    const events = stream();
    expect((await events.next()).value?.controllerEvents.__typename).toBe('ControllerQueueSync');
    expect((await events.next()).value?.controllerEvents.__typename).toBe('LedUpdate');
    await db.update(resourceGrants).set({ status: 'revoked' }).where(eq(resourceGrants.resourceId, sessionId));
    const pending = events.next();
    pubsub.publishQueueEvent(sessionId, {
      __typename: 'QueueItemRemoved',
      sequence: 1,
      stateHash: 'after',
      uuid: 'item',
    });
    await expect(pending).rejects.toMatchObject(forbidden);
    expect((await events.next()).done).toBe(true);
    await expect(stream().next()).rejects.toMatchObject(forbidden);
    await expect(navigate()).rejects.toMatchObject(forbidden);
    await expect(light()).rejects.toMatchObject(forbidden);
  });

  it('hides other climbers’ private drafts and other layouts across queue, preview and current frames', async () => {
    const { sessionId, stream, navigate } = await fixture();
    const queue = ['Draft', 'Wrong layout', 'Visible'].map((name) => ({
      uuid: randomUUID(),
      climb: {
        uuid: randomUUID(),
        name,
        setter_username: 'tester',
        frames: 'p1r12',
        difficulty: 'V5',
        angle: 40,
        ascensionist_count: 0,
        quality_average: '0',
        stars: 0,
        difficulty_error: '',
        benchmark_difficulty: null,
      },
    }));
    queue[0].uuid = queue[0].climb.uuid;
    queue[1].uuid = queue[1].climb.uuid;
    await db.insert(boardClimbs).values(
      queue.map(({ climb }, index) => ({
        uuid: climb.uuid,
        name: climb.name,
        userId: 'user-123',
        boardType: 'kilter',
        layoutId: index === 1 ? 2 : 1,
        isDraft: index === 0,
        isListed: true,
      })),
    );
    await db.insert(boardSessionQueues).values({ sessionId, queue, currentClimbQueueItem: queue[0] });
    const events = stream();
    const sync = (await events.next()).value?.controllerEvents;
    expect(sync).toMatchObject({
      currentIndex: 0,
      queue: [
        { uuid: '', name: '', grade: '', climbUuid: '' },
        { uuid: '', name: '', grade: '', climbUuid: '' },
        { uuid: queue[2].uuid, name: 'Visible', grade: 'V5', climbUuid: queue[2].climb.uuid },
      ],
    });
    const led = (await events.next()).value?.controllerEvents;
    expect(led).toMatchObject({ commands: [], frames: '', navigation: { nextClimb: { name: '', grade: '' } } });
    expect(led).not.toHaveProperty('climbUuid');
    await expect(navigate()).resolves.toMatchObject({ uuid: '', climb: { uuid: '', name: '', frames: '' } });
    const changed = (await events.next()).value?.controllerEvents;
    expect(changed).toMatchObject({
      commands: [],
      frames: '',
      navigation: { currentIndex: 1, nextClimb: { name: 'Visible' } },
    });
    await events.return();
  });

  it('stops a controller when its owner is marked deleted before physical cleanup', async () => {
    const { key, stream, navigate } = await fixture();
    await db.insert(authSubjectCutoffs).values({
      userId: key.controllerOwnerUserId,
      generation: 1,
      revokedThrough: new Date(),
      deletedAt: new Date(),
      lastOperationId: randomUUID(),
    });
    await expect(stream().next()).rejects.toMatchObject(forbidden);
    await expect(navigate()).rejects.toMatchObject(forbidden);
  });

  it('rejects a revoked key for session reads, writes and device telemetry', async () => {
    const { key, sessionId, device, stream, navigate, light } = await fixture();
    await db.delete(esp32Controllers).where(device);
    await expect(stream().next()).rejects.toMatchObject(forbidden);
    await expect(navigate()).rejects.toMatchObject(forbidden);
    await expect(light()).rejects.toMatchObject(forbidden);
    await expect(controllerMutations.controllerHeartbeat(undefined, { sessionId }, key)).rejects.toThrow(
      'Controller authentication required',
    );
    await expect(controllerMutations.sendDeviceLogs(undefined, { input: { logs: [] } }, key)).rejects.toThrow(
      'Controller authentication required',
    );
  });
});
