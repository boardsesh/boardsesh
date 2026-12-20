import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vite-plus/test';
import { and, eq } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { parseArgs, runBackfill } from '../scripts/backfill-inferred-sessions';
import { logger } from '../utils/logger';
import { HOUR, inferredSessionClimber } from './helpers/inferred-session-climber';

/**
 * `--allow-safe-merges` lets the backfill remove a session only when it holds no
 * history: an untouched inferred session with no name, edits, votes, comments or
 * other rows pointing at it. Any other removal still refuses its window.
 */

const USER_ID = 'inf-safe-merge-user';
const climber = inferredSessionClimber(USER_ID);
const BASE = Date.UTC(2026, 4, 10, 9);

const backfill = (...flags: string[]) => runBackfill(parseArgs(['--user', USER_ID, ...flags]));

/**
 * Two inferred sessions ten hours apart, then a loose tick between them that will
 * bridge them. The morning session has the earlier anchor, so the evening one loses.
 */
async function seedBridgeableSessions() {
  await climber.insertTick(BASE);
  await climber.insertTick(BASE + 10 * HOUR);
  await climber.reconcileAt(BASE);
  const [morning, evening] = await climber.sessions();
  await climber.insertTick(BASE + 5 * HOUR);
  return { morning, evening };
}

type Unsafe = 'vote' | 'name' | 'integration export';

async function giveHistory(sessionId: string, kind: Unsafe): Promise<void> {
  if (kind === 'vote') {
    await db.insert(dbSchema.votes).values({ userId: USER_ID, entityType: 'session', entityId: sessionId, value: 1 });
  } else if (kind === 'name') {
    await db
      .update(dbSchema.boardSessions)
      .set({ name: 'Evening burn' })
      .where(eq(dbSchema.boardSessions.id, sessionId));
  } else {
    await db.insert(dbSchema.integrationExports).values({
      provider: 'strava',
      userId: USER_ID,
      sessionType: 'inferred',
      sessionId,
      status: 'success',
    });
  }
}

const spyOnInfo = () => vi.spyOn(logger, 'info');

/** Run with warnings and errors silenced, handing over the info spy to read the report. */
async function withLogs<T>(run: (info: ReturnType<typeof spyOnInfo>) => Promise<T>): Promise<T> {
  const info = spyOnInfo();
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
  const error = vi.spyOn(logger, 'error').mockImplementation(() => logger);
  try {
    return await run(info);
  } finally {
    info.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  }
}

describe('backfill --allow-safe-merges', () => {
  beforeEach(async () => {
    await climber.cleanup();
    await climber.seed();
    process.env.INFERRED_SESSIONS_ENABLED = 'true';
  });

  afterEach(() => {
    delete process.env.INFERRED_SESSIONS_ENABLED;
  });

  afterAll(async () => {
    await climber.removeFixtures();
  });

  it('applies a merge whose losing session holds no history', async () => {
    const { morning } = await seedBridgeableSessions();

    expect(await withLogs(() => backfill('--apply', '--allow-safe-merges'))).toBe(0);

    const sessions = await climber.sessions();
    expect(sessions.map((session) => session.id)).toEqual([morning.id]);
    expect(new Set((await climber.assignments()).values())).toEqual(new Set([morning.id]));

    // A second pass finds nothing left to do.
    const assignments = await climber.assignments();
    expect(await withLogs(() => backfill('--apply', '--allow-safe-merges'))).toBe(0);
    expect(await climber.assignments()).toEqual(assignments);
  });

  it('removes a session an explicit session emptied when it holds no history', async () => {
    const inferredTick = await climber.insertTick(BASE);
    await climber.reconcileAt(BASE);
    expect(await climber.sessions()).toHaveLength(1);
    const explicitId = await climber.insertExplicitSession();
    await climber.insertTick(BASE + HOUR, explicitId);
    await climber.insertTick(BASE + 2 * HOUR);

    expect(await withLogs(() => backfill('--apply', '--allow-safe-merges'))).toBe(0);

    expect((await climber.sessions()).map((session) => session.id)).toEqual([explicitId]);
    expect((await climber.assignments()).get(inferredTick)).toBe(explicitId);
  });

  it.each(['vote', 'name', 'integration export'] as const)(
    'refuses the window when the losing session holds history: %s',
    async (kind) => {
      const { evening } = await seedBridgeableSessions();
      await giveHistory(evening.id, kind);
      const sessionsBefore = await climber.sessions();
      const assignmentsBefore = await climber.assignments();

      const exitCode = await withLogs(async (info) => {
        const code = await backfill('--apply', '--allow-safe-merges');
        expect(info).toHaveBeenCalledWith(expect.stringContaining('windows removing a session: 0 allowed, 1 refused'));
        return code;
      });

      expect(exitCode).toBe(1);
      expect(await climber.sessions()).toEqual(sessionsBefore);
      expect(await climber.assignments()).toEqual(assignmentsBefore);
    },
  );

  it('keeps refusing every removal without the flag', async () => {
    await seedBridgeableSessions();
    const sessionsBefore = await climber.sessions();
    const assignmentsBefore = await climber.assignments();

    expect(await withLogs(() => backfill('--apply'))).toBe(1);

    expect(await climber.sessions()).toEqual(sessionsBefore);
    expect(await climber.assignments()).toEqual(assignmentsBefore);
  });

  it('reports allowed and refused windows in --simulate without writing', async () => {
    const { evening } = await seedBridgeableSessions();
    const sessionsBefore = await climber.sessions();
    const assignmentsBefore = await climber.assignments();
    const simulate = (...flags: string[]) =>
      withLogs(async (info) => {
        expect(await backfill('--simulate', ...flags)).toBe(0);
        return info.mock.calls.map(([message]) => (typeof message === 'string' ? message : JSON.stringify(message)));
      });

    expect(await simulate('--allow-safe-merges')).toContainEqual(
      expect.stringContaining('windows removing a session: 1 allowed, 0 refused'),
    );
    expect(await simulate()).toContainEqual(
      expect.stringContaining('windows removing a session: 0 allowed, 1 refused'),
    );
    await giveHistory(evening.id, 'vote');
    expect(await simulate('--allow-safe-merges')).toContainEqual(
      expect.stringContaining('windows removing a session: 0 allowed, 1 refused'),
    );

    expect(await climber.sessions()).toEqual(sessionsBefore);
    expect(await climber.assignments()).toEqual(assignmentsBefore);
  });

  // The audit before resuming found four inferred sessions with internal gaps of
  // 8.41 to 17.22 hours. Splitting them needs no removal, so the plain backfill fixes
  // them and the original session keeps its anchor and its comments.
  it('splits an audited cross-midnight gap without the flag', async () => {
    const evening = Date.UTC(2026, 4, 10, 20);
    const anchorTick = await climber.insertTick(evening);
    await climber.reconcileAt(evening);
    const [original] = await climber.sessions();
    const strayTick = await climber.insertTick(evening + 17.22 * HOUR, original.id);
    await db.insert(dbSchema.comments).values({
      uuid: uuidv4(),
      userId: USER_ID,
      entityType: 'session',
      entityId: original.id,
      body: 'Keep this',
    });

    expect(await withLogs(() => backfill('--apply'))).toBe(0);

    const assignments = await climber.assignments();
    expect(assignments.get(anchorTick)).toBe(original.id);
    expect([original.id, null]).not.toContain(assignments.get(strayTick));
    const sessions = await climber.sessions();
    expect(sessions).toHaveLength(2);
    expect(sessions.find((session) => session.id === original.id)?.anchorTickId).toBe(original.anchorTickId);
    const comments = await db
      .select({ entityId: dbSchema.comments.entityId })
      .from(dbSchema.comments)
      .where(and(eq(dbSchema.comments.entityType, 'session'), eq(dbSchema.comments.userId, USER_ID)));
    expect(comments).toEqual([{ entityId: original.id }]);

    expect(await withLogs(() => backfill('--apply'))).toBe(0);
    expect(await climber.assignments()).toEqual(assignments);
  });
});
