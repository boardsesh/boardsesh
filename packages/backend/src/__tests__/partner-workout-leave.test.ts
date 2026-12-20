import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import {
  appWorkouts,
  boardSessions,
  boardseshTicks,
  oauthClientWebhooks,
  partnerWebhookOutbox,
} from '@boardsesh/db/schema/app';
import { seedConnectedClimber, type PartnerRows } from '../auth/partner/__tests__/revocation-fixtures';
import type { PartnerDatabase } from '../auth/partner/tables';
import { db } from '../db/client';
import { sessionMutations } from '../graphql/resolvers/sessions/mutations';
import { encryptWebhookSecret } from '../services/partner-webhooks/crypto';
import { completeSessionAppWorkouts, lockSessionAppWorkouts } from '../services/public-api/workout-lifecycle';
import { buildWorkoutResults } from '../services/public-api/workout-results';

const room = vi.hoisted(() => ({ leaveSession: vi.fn(), getClient: vi.fn() }));
vi.mock('../services/room-manager', () => ({ roomManager: room }));
vi.mock('../graphql/context', () => ({ updateContext: vi.fn() }));
vi.mock('../pubsub/index', () => ({ pubsub: { publishSessionEvent: vi.fn() } }));

async function startWorkout(sessionId: string, climber: PartnerRows, startedAt: Date) {
  const externalRef = randomUUID();
  const title = 'Warmup';
  const [workout] = await db
    .insert(appWorkouts)
    .values({
      id: randomUUID(),
      userId: climber.climberId,
      clientId: climber.clientId,
      connectionId: climber.connectionId,
      connectionGeneration: 0,
      externalRef,
      title,
      spec: { title, externalRef, blocks: [{ type: 'freeClimbing', durationSeconds: 120 }] },
      sessionId,
      startedAt,
      status: 'started',
      expiresAt: new Date(Date.now() + 3600_000),
    })
    .returning();
  return workout;
}

async function crew() {
  const sessionId = randomUUID();
  const host = await seedConnectedClimber('host');
  const guest = await seedConnectedClimber('guest');
  const startedAt = new Date(Date.now() - 60_000);
  await db.insert(boardSessions).values({
    id: sessionId,
    boardPath: 'kilter/1/1/1/40',
    createdByUserId: host.climberId,
    startedAt,
    notes: 'Host only',
  });
  await db.insert(oauthClientWebhooks).values({
    clientId: guest.clientId,
    url: 'https://hooks.example.com/events',
    events: ['workout.completed'],
    secret: encryptWebhookSecret('fixture-secret', [{ version: 1, value: randomUUID() }]),
  });
  const hostWorkout = await startWorkout(sessionId, host, startedAt);
  // Even if attached within five seconds of the host starting, a guest did not create the session.
  const guestWorkout = await startWorkout(sessionId, guest, new Date(startedAt.getTime() + 3000));
  const context: ConnectionContext = {
    sessionId,
    connectionId: randomUUID(),
    userId: guest.climberId,
    isAuthenticated: true,
    transport: 'ws',
  };
  room.getClient.mockReturnValue(context);
  // Another connection can be a Live Activity. Only the guest's intentional Leave matters.
  room.leaveSession.mockResolvedValue({ sessionId, participantFullyLeft: false });
  return { sessionId, hostWorkout, guestWorkout, context };
}

async function loadWorkout(id: string) {
  const [row] = await db.select().from(appWorkouts).where(eq(appWorkouts.id, id));
  return row;
}

describe('guest workout on explicit Leave', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('completes only the guest and sends one webhook, before and after host End', async () => {
    const { sessionId, guestWorkout, hostWorkout, context } = await crew();
    const leave = () => sessionMutations.leaveSession(null, { finishGuestWorkoutIn: sessionId }, context);
    await leave();
    const finished = await loadWorkout(guestWorkout.id);
    expect(finished.status).toBe('completed');
    expect((await loadWorkout(hostWorkout.id)).status).toBe('started');
    expect(finished.completedAt).toBeInstanceOf(Date);
    const completed = finished.completedAt!;
    const started = guestWorkout.startedAt!;
    const insertTick = async (climbedAt: Date) => {
      const uuid = randomUUID();
      await db.insert(boardseshTicks).values({
        uuid,
        sessionId,
        userId: guestWorkout.userId,
        status: 'send',
        boardType: 'kilter',
        climbUuid: randomUUID(),
        angle: 40,
        climbedAt: climbedAt.toISOString(),
      });
      return uuid;
    };
    await insertTick(new Date(started.getTime() - 1000));
    const offlineTick = await insertTick(new Date(started.getTime() + 1000));
    await insertTick(new Date(completed.getTime() + 1000));
    const read = () => buildWorkoutResults(db as unknown as PartnerDatabase, finished);
    const results = await read();
    expect(results?.session).toMatchObject({
      startedAt: started.toISOString(),
      endedAt: completed.toISOString(),
      notes: null,
      durationSeconds: Math.floor((completed.getTime() - started.getTime()) / 1000),
    });
    expect(results?.ticks.map((tick) => tick.id)).toEqual([offlineTick]);
    await leave();
    const endedAt = new Date(completed.getTime() + 600_000);
    await db.transaction(async (tx) => {
      const transaction = tx as unknown as PartnerDatabase;
      const remaining = await lockSessionAppWorkouts(transaction, sessionId);
      expect(remaining.map((row) => row.id)).toEqual([hostWorkout.id]);
      await tx.update(boardSessions).set({ status: 'ended', endedAt }).where(eq(boardSessions.id, sessionId));
      await completeSessionAppWorkouts(transaction, remaining, 'completed', endedAt);
    });
    expect(await read()).toEqual(results);
    expect((await loadWorkout(guestWorkout.id)).completedAt).toEqual(completed);
    const events = await db
      .select()
      .from(partnerWebhookOutbox)
      .where(eq(partnerWebhookOutbox.workoutId, guestWorkout.id));
    expect(events).toMatchObject([{ type: 'workout.completed', occurredAt: completed }]);
  });

  it('confirms a lost reply after detaching without completing a detached guest or leaving another room', async () => {
    const { sessionId, guestWorkout, context } = await crew();
    const detached = { ...context, sessionId: undefined };
    const args = { finishGuestWorkoutIn: sessionId };
    room.getClient.mockReturnValue({ ...context, sessionId: null });
    expect(await sessionMutations.leaveSession(null, args, detached)).toBe(false);
    expect((await loadWorkout(guestWorkout.id)).status).toBe('started');
    room.getClient.mockReturnValue(context);
    await sessionMutations.leaveSession(null, args, context);
    room.getClient.mockReturnValue({ ...context, sessionId: null });
    expect(await sessionMutations.leaveSession(null, args, detached)).toBe(true);
    expect(await sessionMutations.leaveSession(null, args, { ...detached, userId: randomUUID() })).toBe(false);
    expect(await sessionMutations.leaveSession(null, { finishGuestWorkoutIn: randomUUID() }, detached)).toBe(false);
    room.getClient.mockReturnValue({ ...context, sessionId: randomUUID() });
    expect(await sessionMutations.leaveSession(null, args, detached)).toBe(false);
    expect(room.leaveSession).toHaveBeenCalledTimes(1);
  });

  it('acknowledges a creator retry on the detached socket without ending their workout', async () => {
    const { sessionId, hostWorkout, guestWorkout, context } = await crew();
    const creator = { ...context, userId: hostWorkout.userId };
    const args = { finishGuestWorkoutIn: sessionId };
    room.getClient.mockReturnValue(creator);
    await sessionMutations.leaveSession(null, args, creator);
    const detached = { ...creator, sessionId: undefined };
    room.getClient.mockReturnValue({ ...creator, sessionId: null });
    expect(await sessionMutations.leaveSession(null, args, detached)).toBe(true);
    expect(await sessionMutations.leaveSession(null, { finishGuestWorkoutIn: randomUUID() }, detached)).toBe(false);
    room.getClient.mockReturnValue({ ...creator, sessionId: randomUUID() });
    expect(await sessionMutations.leaveSession(null, args, detached)).toBe(false);
    expect(room.leaveSession).toHaveBeenCalledTimes(1);
    expect((await loadWorkout(hostWorkout.id)).status).toBe('started');
    expect((await loadWorkout(guestWorkout.id)).status).toBe('started');
  });

  it('also completes a guest workout when the session has no creator', async () => {
    const { sessionId, guestWorkout, context } = await crew();
    await db.update(boardSessions).set({ createdByUserId: null }).where(eq(boardSessions.id, sessionId));
    await sessionMutations.leaveSession(null, { finishGuestWorkoutIn: sessionId }, context);
    expect((await loadWorkout(guestWorkout.id)).status).toBe('completed');
  });

  it('keeps ordinary leaves and a creator leaving another device from completing workouts', async () => {
    const { sessionId, guestWorkout, hostWorkout, context } = await crew();
    await sessionMutations.leaveSession(null, undefined, context);
    context.userId = hostWorkout.userId;
    await sessionMutations.leaveSession(null, { finishGuestWorkoutIn: sessionId }, context);
    expect((await loadWorkout(guestWorkout.id)).status).toBe('started');
    expect((await loadWorkout(hostWorkout.id)).status).toBe('started');
    expect(room.leaveSession).toHaveBeenCalledTimes(2);
  });

  it('refuses stale and unauthenticated requests before detaching a connection', async () => {
    const { sessionId, guestWorkout, context } = await crew();
    expect(await sessionMutations.leaveSession(null, { finishGuestWorkoutIn: randomUUID() }, context)).toBe(false);
    expect(
      await sessionMutations.leaveSession(
        null,
        { finishGuestWorkoutIn: sessionId },
        { ...context, isAuthenticated: false },
      ),
    ).toBe(false);
    expect(room.leaveSession).not.toHaveBeenCalled();
    expect((await loadWorkout(guestWorkout.id)).status).toBe('started');
  });
});
