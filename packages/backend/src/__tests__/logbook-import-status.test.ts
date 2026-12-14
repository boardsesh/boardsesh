import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import {
  credentialState,
  getLogbookImports,
  markLogbookArrivalSeen,
  moonBoardJobState,
} from '../services/logbook-import/status';
import { getLogbookArrival } from '../services/logbook-import/arrival';
import {
  NOW,
  daysBefore,
  ensureLogbookImportTables,
  insertClimb,
  insertClimber,
  insertCredential,
  insertMoonBoardJob,
  insertTicks,
  removeLogbookFixtures,
} from './logbook-import-fixtures';

/**
 * Per-brand import status and the arrival numbers the replay reads: hardest
 * send, the go-to climb (3 sends or more) and the grade counts.
 */

const PREFIX = 'lbi-status-';
const climb = (name: string) => `${PREFIX}${name}`;

beforeAll(async () => {
  await ensureLogbookImportTables();
  await removeLogbookFixtures(PREFIX);
});

afterAll(async () => {
  await removeLogbookFixtures(PREFIX);
});

describe('credentialState', () => {
  const base = { syncStatus: 'pending', lastSyncAt: null, pendingRunStatus: null, activeLease: false };

  it.each([
    [{ ...base, syncStatus: 'expired', lastSyncAt: NOW }, 'NEEDS_RELINK'],
    [{ ...base, syncStatus: 'error', lastSyncAt: NOW }, 'DONE'],
    [{ ...base, syncStatus: 'active', lastSyncAt: NOW, activeLease: true }, 'DONE'],
    [{ ...base, activeLease: true }, 'COPYING'],
    [{ ...base, pendingRunStatus: 'running' }, 'COPYING'],
    [{ ...base, syncStatus: 'error' }, 'FAILED'],
    [{ ...base, syncStatus: 'error', pendingRunStatus: 'queued' }, 'QUEUED'],
    [{ ...base, pendingRunStatus: 'queued' }, 'QUEUED'],
    [base, 'QUEUED'],
  ] as const)('%o is %s', (facts, state) => {
    expect(credentialState(facts)).toBe(state);
  });
});

describe('moonBoardJobState', () => {
  it.each([
    ['complete', null, 'DONE'],
    ['running', null, 'COPYING'],
    ['pending', null, 'QUEUED'],
    ['retryable', null, 'QUEUED'],
    ['needs-attention', 'credentials_rejected', 'NEEDS_RELINK'],
    ['needs-attention', null, 'FAILED'],
    ['cancelled', null, 'NOT_LINKED'],
  ] as const)('%s (%s) is %s', (status, reason, state) => {
    expect(moonBoardJobState(status, reason)).toBe(state);
  });
});

describe('getLogbookImports', () => {
  it('reports each brand the climber linked or imported, in a fixed order', async () => {
    const userId = `${PREFIX}mixed`;
    await insertClimber(userId, daysBefore(30));
    await insertClimb(climb('tension-climb'), 'tension');
    await insertClimb(climb('decoy-climb'), 'decoy');
    await insertCredential(userId, 'tension', { lastSyncAt: daysBefore(1), createdAt: daysBefore(2) });
    await insertCredential(userId, 'kilter', { syncStatus: 'pending', createdAt: daysBefore(0.5) });
    await insertMoonBoardJob(userId, { status: 'needs-attention', lastError: 'credentials_rejected' });
    await insertTicks(userId, [
      {
        climbUuid: climb('tension-climb'),
        boardType: 'tension',
        origin: 'aurora_pull',
        climbedAt: daysBefore(300),
        createdAt: daysBefore(1.5),
      },
      {
        climbUuid: climb('tension-climb'),
        boardType: 'tension',
        origin: 'aurora_pull',
        climbedAt: daysBefore(200),
        createdAt: daysBefore(1),
      },
      { climbUuid: climb('tension-climb'), boardType: 'tension', origin: 'native', climbedAt: daysBefore(1) },
      {
        climbUuid: climb('decoy-climb'),
        boardType: 'decoy',
        origin: 'json_import',
        status: 'attempt',
        climbedAt: daysBefore(500),
        createdAt: daysBefore(3),
      },
    ]);
    await markLogbookArrivalSeen(userId, 'tension', daysBefore(0.5));
    await markLogbookArrivalSeen(userId, 'tension', NOW);

    const rows = await getLogbookImports(userId);
    expect(rows).toEqual([
      {
        boardType: 'kilter',
        state: 'QUEUED',
        ticksAdded: 0,
        startedAt: daysBefore(0.5).toISOString(),
        finishedAt: null,
        arrivalSeenAt: null,
      },
      {
        boardType: 'tension',
        state: 'DONE',
        ticksAdded: 2,
        startedAt: daysBefore(2).toISOString(),
        finishedAt: daysBefore(1.5).toISOString(),
        arrivalSeenAt: daysBefore(0.5).toISOString(),
      },
      {
        boardType: 'decoy',
        state: 'DONE',
        ticksAdded: 1,
        startedAt: null,
        finishedAt: daysBefore(3).toISOString(),
        arrivalSeenAt: null,
      },
      {
        boardType: 'moonboard',
        state: 'NEEDS_RELINK',
        ticksAdded: 0,
        startedAt: daysBefore(1).toISOString(),
        finishedAt: null,
        arrivalSeenAt: null,
      },
    ]);
  });

  it("uses the MoonBoard completion time and keeps an expired login's first arrival", async () => {
    const userId = `${PREFIX}finished`;
    await insertClimber(userId, daysBefore(30));
    await insertClimb(climb('moon-climb'), 'moonboard');
    await insertMoonBoardJob(userId, { status: 'complete', completedAt: daysBefore(0.25) });
    await insertCredential(userId, 'grasshopper', { syncStatus: 'expired', lastSyncAt: daysBefore(4) });
    await insertTicks(userId, [
      {
        climbUuid: climb('moon-climb'),
        boardType: 'moonboard',
        origin: 'moonboard_import',
        climbedAt: daysBefore(90),
        createdAt: daysBefore(0.3),
      },
    ]);
    const rows = await getLogbookImports(userId);
    expect(rows.map(({ boardType, state, finishedAt }) => ({ boardType, state, finishedAt }))).toEqual([
      { boardType: 'grasshopper', state: 'NEEDS_RELINK', finishedAt: daysBefore(4).toISOString() },
      { boardType: 'moonboard', state: 'DONE', finishedAt: daysBefore(0.25).toISOString() },
    ]);
  });

  it('dates an Aurora copy by when it landed, not by the upstream log dates', async () => {
    const userId = `${PREFIX}aurora-landed`;
    await insertClimber(userId, daysBefore(30));
    await insertClimb(climb('tension-climb'), 'tension');
    await insertCredential(userId, 'tension', { lastSyncAt: daysBefore(0.1) });
    await insertTicks(userId, [
      {
        climbUuid: climb('tension-climb'),
        boardType: 'tension',
        origin: 'aurora_pull',
        climbedAt: daysBefore(800),
        createdAt: daysBefore(800),
        auroraSyncedAt: daysBefore(0.2),
      },
    ]);
    const [row] = await getLogbookImports(userId);
    expect(row).toMatchObject({ boardType: 'tension', state: 'DONE', finishedAt: daysBefore(0.2).toISOString() });
  });

  it('is empty for a climber who never linked or imported', async () => {
    const userId = `${PREFIX}empty`;
    await insertClimber(userId, daysBefore(30));
    expect(await getLogbookImports(userId)).toEqual([]);
  });

  it('ignores an arrival mark for a board with no import path', async () => {
    const userId = `${PREFIX}spray-mark`;
    await insertClimber(userId, daysBefore(30));
    await markLogbookArrivalSeen(userId, 'spray', NOW);
    expect(await getLogbookImports(userId)).toEqual([]);
  });
});

describe('getLogbookArrival', () => {
  const userId = `${PREFIX}arrival`;

  beforeAll(async () => {
    await insertClimber(userId, daysBefore(30));
    await insertClimb(climb('graded'), 'kilter', { name: 'Graded', displayDifficulty: 20 });
    await insertClimb(climb('own-grade'), 'kilter', { name: 'Own Grade', displayDifficulty: 18 });
    await insertClimb(climb('tie'), 'kilter', { name: 'Tie', displayDifficulty: 24 });
    await insertClimb(climb('favourite'), 'kilter', { name: 'Favourite', displayDifficulty: 16 });
    await insertClimb(climb('twice'), 'kilter', { name: 'Twice', displayDifficulty: 17 });
    await insertClimb(climb('hard-attempt'), 'kilter', { name: 'Hard Attempt', displayDifficulty: 28 });
    await insertClimb(climb('native-hard'), 'kilter', { name: 'Native Hard', displayDifficulty: 30 });
    await insertClimb(climb('ungraded'), 'kilter', { name: 'Ungraded' });
    const imported = { boardType: 'kilter', origin: 'kilter_pull' } as const;
    await insertTicks(userId, [
      { ...imported, climbUuid: climb('graded'), status: 'flash', climbedAt: daysBefore(100) },
      // The climber's own grade wins over the consensus: this one counts as 24.
      { ...imported, climbUuid: climb('own-grade'), difficulty: 24, climbedAt: daysBefore(90) },
      { ...imported, climbUuid: climb('tie'), climbedAt: daysBefore(80) },
      { ...imported, climbUuid: climb('favourite'), climbedAt: daysBefore(70) },
      { ...imported, climbUuid: climb('favourite'), status: 'flash', climbedAt: daysBefore(60) },
      { ...imported, climbUuid: climb('favourite'), climbedAt: daysBefore(50) },
      { ...imported, climbUuid: climb('favourite'), status: 'attempt', climbedAt: daysBefore(40) },
      { ...imported, climbUuid: climb('twice'), climbedAt: daysBefore(30) },
      { ...imported, climbUuid: climb('twice'), climbedAt: daysBefore(20) },
      { ...imported, climbUuid: climb('hard-attempt'), status: 'attempt', climbedAt: daysBefore(10) },
      { ...imported, climbUuid: climb('ungraded'), climbedAt: daysBefore(5) },
      { boardType: 'kilter', origin: 'native', climbUuid: climb('native-hard'), climbedAt: daysBefore(1) },
    ]);
  });

  it('counts only imported ticks', async () => {
    const arrival = await getLogbookArrival(userId, 'kilter');
    expect(arrival).toMatchObject({
      boardType: 'kilter',
      tickCount: 11,
      sendCount: 9,
      flashCount: 2,
      firstClimbedAt: daysBefore(100).toISOString(),
      seenAt: null,
    });
  });

  it('picks the hardest send, the earliest of a tie, never an attempt or a native tick', async () => {
    const arrival = await getLogbookArrival(userId, 'kilter');
    expect(arrival?.hardestSend).toMatchObject({
      climbUuid: climb('own-grade'),
      name: 'Own Grade',
      difficulty: 24,
      angle: 40,
      isMirror: false,
      frames: 'p1r1',
      layoutId: 1,
      climbedAt: daysBefore(90).toISOString(),
    });
  });

  it('names the go-to climb at 3 sends with its latest send', async () => {
    const arrival = await getLogbookArrival(userId, 'kilter');
    expect(arrival?.goToClimb).toMatchObject({
      climbUuid: climb('favourite'),
      difficulty: 16,
      climbedAt: daysBefore(50).toISOString(),
    });
    expect(arrival?.goToSendCount).toBe(3);
  });

  it('counts sends per grade, easiest first, ungraded left out', async () => {
    const arrival = await getLogbookArrival(userId, 'kilter');
    expect(arrival?.gradeCounts).toEqual([
      { difficulty: 16, count: 3 },
      { difficulty: 17, count: 2 },
      { difficulty: 20, count: 1 },
      { difficulty: 24, count: 2 },
    ]);
  });

  it('has no go-to climb when nothing was sent 3 times', async () => {
    const twoSends = `${PREFIX}two-sends`;
    await insertClimber(twoSends, daysBefore(30));
    await insertTicks(twoSends, [
      { boardType: 'kilter', origin: 'kilter_pull', climbUuid: climb('twice'), climbedAt: daysBefore(3) },
      { boardType: 'kilter', origin: 'kilter_pull', climbUuid: climb('twice'), climbedAt: daysBefore(2) },
      {
        boardType: 'kilter',
        origin: 'kilter_pull',
        climbUuid: climb('favourite'),
        status: 'attempt',
        climbedAt: daysBefore(1),
      },
    ]);
    await markLogbookArrivalSeen(twoSends, 'kilter', NOW);
    const arrival = await getLogbookArrival(twoSends, 'kilter');
    expect(arrival).toMatchObject({ tickCount: 3, sendCount: 2, goToClimb: null, goToSendCount: null });
    expect(arrival?.hardestSend?.climbUuid).toBe(climb('twice'));
    expect(arrival?.seenAt).toBe(NOW.toISOString());
  });

  it('is null for a brand with nothing imported, or no import path', async () => {
    expect(await getLogbookArrival(userId, 'tension')).toBeNull();
    expect(await getLogbookArrival(userId, 'spray')).toBeNull();
  });
});
