import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { and, eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import * as dbSchema from '@boardsesh/db/schema';
import { reconcileImportedTicks } from '@boardsesh/db/queries/sessions/inferred';
import { db } from '../db/client';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { HOUR, MINUTE, inferredSessionClimber } from './helpers/inferred-session-climber';

vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => undefined),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

/**
 * Removing the tick that bridged two runs must regroup both halves.
 *
 * The evening half and the morning half sit on different UTC days, more than eight
 * hours apart, so the window around the removed tick holds only one of them. Before
 * the window loader followed a session's other ticks, the half outside that window
 * kept the old session id even after the other half claimed it.
 */

const USER_ID = 'inf-bridge-user';
const climber = inferredSessionClimber(USER_ID);
const context = { connectionId: 'inferred-bridge', isAuthenticated: true, userId: USER_ID };

// Evening half on 10 May, morning half on 11 May; each is seven hours from the bridge.
const EVENING = Date.UTC(2026, 4, 10, 19, 30);
const EVENING_TIMES = [EVENING, EVENING + 30 * MINUTE];
const BRIDGE_AT = EVENING + 30 * MINUTE + 7 * HOUR;
const MORNING_TIMES = [BRIDGE_AT + 7 * HOUR, BRIDGE_AT + 7 * HOUR + 30 * MINUTE];

type Half = 'evening' | 'morning';

/**
 * Seed one inferred session across both halves and the bridge. The half inserted
 * first holds the lowest tick id, so it holds the session's anchor.
 */
async function seedBridgedSession(anchorHalf: Half) {
  const insertHalf = async (times: number[]) => {
    const ids: number[] = [];
    for (const climbedAt of times) {
      ids.push(await climber.insertTick(climbedAt));
    }
    return ids;
  };
  const firstIds = await insertHalf(anchorHalf === 'evening' ? EVENING_TIMES : MORNING_TIMES);
  const bridgeId = await climber.insertTick(BRIDGE_AT);
  const secondIds = await insertHalf(anchorHalf === 'evening' ? MORNING_TIMES : EVENING_TIMES);
  await climber.reconcileAt(BRIDGE_AT);

  const [original] = await climber.sessions();
  expect(await climber.sessions()).toHaveLength(1);
  await db.insert(dbSchema.votes).values({ userId: USER_ID, entityType: 'session', entityId: original.id, value: 1 });
  await db.insert(dbSchema.comments).values({
    uuid: uuidv4(),
    userId: USER_ID,
    entityType: 'session',
    entityId: original.id,
    body: 'Strong evening',
  });

  const [bridge] = (await climber.ticks()).filter((tick) => Number(tick.id) === bridgeId);
  const evening = anchorHalf === 'evening' ? firstIds : secondIds;
  const morning = anchorHalf === 'evening' ? secondIds : firstIds;
  return { original, bridge, halves: { evening, morning } };
}

async function socialEntityIds(table: typeof dbSchema.votes | typeof dbSchema.comments): Promise<string[]> {
  const rows = await db
    .select({ entityId: table.entityId })
    .from(table)
    .where(and(eq(table.entityType, 'session'), eq(table.userId, USER_ID)));
  return rows.map((row) => row.entityId);
}

/** Both halves hold one session each; the anchor half keeps the original and its social rows. */
async function expectSplitKeepingAnchor(
  seeded: Awaited<ReturnType<typeof seedBridgedSession>>,
  anchorHalf: Half,
): Promise<string> {
  const otherHalf: Half = anchorHalf === 'evening' ? 'morning' : 'evening';
  const assignments = await climber.assignments();
  const anchorSessionIds = new Set(seeded.halves[anchorHalf].map((id) => assignments.get(id)));
  const otherSessionIds = new Set(seeded.halves[otherHalf].map((id) => assignments.get(id)));

  expect(anchorSessionIds).toEqual(new Set([seeded.original.id]));
  expect(otherSessionIds.size).toBe(1);
  const [splitSessionId] = [...otherSessionIds];
  expect(splitSessionId).not.toBeNull();
  expect(splitSessionId).not.toBe(seeded.original.id);

  const sessions = await climber.sessions();
  const kept = sessions.find((session) => session.id === seeded.original.id)!;
  const split = sessions.find((session) => session.id === splitSessionId)!;
  expect(kept.anchorTickId).toBe(seeded.original.anchorTickId);
  expect(split.origin).toBe('inferred');
  expect(split.anchorTickId).toBe(Math.min(...seeded.halves[otherHalf]));

  // Each session's span follows only the climbs it still holds.
  const anchorTimes = anchorHalf === 'evening' ? EVENING_TIMES : MORNING_TIMES;
  expect(kept.startedAt?.getTime()).toBe(anchorTimes[0]);
  expect(kept.endedAt?.getTime()).toBe(anchorTimes[1]);

  expect(await socialEntityIds(dbSchema.votes)).toEqual([seeded.original.id]);
  expect(await socialEntityIds(dbSchema.comments)).toEqual([seeded.original.id]);
  return splitSessionId!;
}

describe('removing the tick that bridged two runs', () => {
  beforeEach(async () => {
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
    await climber.cleanup();
    await climber.seed();
  });

  afterEach(() => {
    delete process.env.INFERRED_SESSIONS_ENABLED;
  });

  afterAll(async () => {
    await climber.removeFixtures();
  });

  it.each(['evening', 'morning'] as const)(
    'deleteTick splits the session and the %s half keeps its anchor',
    async (anchorHalf) => {
      const seeded = await seedBridgedSession(anchorHalf);

      await tickMutations.deleteTick(null, { uuid: seeded.bridge.uuid }, context);

      expect(await climber.sessions()).toHaveLength(2);
      await expectSplitKeepingAnchor(seeded, anchorHalf);
    },
  );

  it.each(['evening', 'morning'] as const)(
    'moving the bridge out splits the session and the %s half keeps its anchor',
    async (anchorHalf) => {
      const seeded = await seedBridgedSession(anchorHalf);
      const movedTo = BRIDGE_AT + 5 * 24 * HOUR;

      await tickMutations.updateTick(
        null,
        { uuid: seeded.bridge.uuid, input: { climbedAt: new Date(movedTo).toISOString() } },
        context,
      );

      const splitSessionId = await expectSplitKeepingAnchor(seeded, anchorHalf);
      const bridgeSessionId = (await climber.assignments()).get(Number(seeded.bridge.id));
      expect([seeded.original.id, splitSessionId, null]).not.toContain(bridgeSessionId);
      expect(await climber.sessions()).toHaveLength(3);
    },
  );

  it('changes nothing when the split halves are reconciled again', async () => {
    const seeded = await seedBridgedSession('morning');
    await tickMutations.deleteTick(null, { uuid: seeded.bridge.uuid }, context);
    const sessionsAfterSplit = await climber.sessions();
    const assignmentsAfterSplit = await climber.assignments();

    for (const climbedAt of [...EVENING_TIMES, BRIDGE_AT, ...MORNING_TIMES]) {
      await climber.reconcileAt(climbedAt);
    }

    expect(await climber.sessions()).toEqual(sessionsAfterSplit);
    expect(await climber.assignments()).toEqual(assignmentsAfterSplit);
    expect(await socialEntityIds(dbSchema.votes)).toEqual([seeded.original.id]);
  });

  it('an import still groups a tick written between the two runs of a followed session', async () => {
    // One session holds an evening and a run five days on. Reconciling the evening
    // follows the session to the far run, but never loads the days in between.
    const farAt = EVENING + 5 * 24 * HOUR;
    const betweenAt = EVENING + 2 * 24 * HOUR;
    const eveningId = await climber.insertTick(EVENING);
    await climber.reconcileAt(EVENING);
    const [scattered] = await climber.sessions();
    const farId = await climber.insertTick(farAt, scattered.id);
    const betweenId = await climber.insertTick(betweenAt);

    const summary = await reconcileImportedTicks(db, USER_ID, [new Date(EVENING), new Date(betweenAt)]);

    expect(summary).toEqual({ windows: 2, failedWindows: 0 });
    const assignments = await climber.assignments();
    expect(assignments.get(eveningId)).toBe(scattered.id);
    const sessionIds = new Set([eveningId, farId, betweenId].map((id) => assignments.get(id)));
    expect(sessionIds.has(null)).toBe(false);
    expect(sessionIds.size).toBe(3);
  });

  it('leaves an explicit session holding both halves untouched', async () => {
    const explicitId = await climber.insertExplicitSession();
    const looseEvening = await climber.insertTick(EVENING_TIMES[0]);
    await climber.insertTick(EVENING_TIMES[1], explicitId);
    const bridgeId = await climber.insertTick(BRIDGE_AT, explicitId);
    await climber.insertTick(MORNING_TIMES[0], explicitId);
    const looseMorning = await climber.insertTick(MORNING_TIMES[1]);
    await climber.reconcileAt(BRIDGE_AT);
    const before = await climber.assignments();
    expect(before.get(looseEvening)).toBe(explicitId);
    expect(before.get(looseMorning)).toBe(explicitId);

    const [bridge] = (await climber.ticks()).filter((tick) => Number(tick.id) === bridgeId);
    await tickMutations.deleteTick(null, { uuid: bridge.uuid }, context);

    const after = await climber.assignments();
    before.delete(bridgeId);
    expect(after).toEqual(before);
    const sessions = await climber.sessions();
    expect(sessions.map((session) => session.id)).toEqual([explicitId]);
  });
});
