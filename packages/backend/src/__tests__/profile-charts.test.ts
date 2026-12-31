import { beforeAll, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { insertClimb, insertTick, insertUsers, profileSummaryFor } from './helpers/profile-summary-fixture';
import { insertBenchmarkClimb, profileBenchmarksFor } from './helpers/profile-benchmarks-fixture';

const owner = 'charts-owner';
const reader = 'charts-reader';
const old = 'old-benchmark';
const recent = 'recent-send';
const hidden = 'private-tick';
const charts = { gradeFormat: 'v-grade', comparisonMode: 'trailing', timeframe: 'all' } as const;

beforeAll(async () => {
  await insertUsers(owner, reader);
  await insertBenchmarkClimb(old, { 40: 28 });
  await insertClimb(recent, { boardType: 'tension', layoutId: 9 });
  await insertTick('old-tick', owner, old, {
    difficulty: 28,
    climbedAt: '2025-10-15 10:00:00',
    status: 'flash',
  });
  // Identical timestamps exercise the id tie-break. Only a board filter
  // applied before the preview would let an anonymous caller name the old log.
  for (let i = 0; i < 20; i++) {
    await insertTick(`recent-${i}`, owner, recent, {
      boardType: 'tension',
      difficulty: 20,
      climbedAt: '2026-01-01 10:00:00',
    });
  }
  await insertTick(hidden, owner, old, { difficulty: 30, climbedAt: '2026-01-31 12:00:00' });
  await db.insert(schema.contentPrivacy).values({
    entityType: 'tick',
    entityId: hidden,
    ownerId: owner,
    audience: 'only_me',
  });
});

describe('profile charts and individual highlights', () => {
  it('counts all public activity without returning any raw logbook in the chart fields', async () => {
    const result = await profileSummaryFor(owner, { period: 'allTime', charts }, null);
    expect(result.charts).toMatchObject({
      activityCount: 21,
      hardestSend: { difficulty: 28 },
      hardestFlash: { difficulty: 28 },
    });
    expect(result.topSends.map((send) => send.climbUuid)).toEqual([recent]);
    expect(JSON.stringify(result.charts)).not.toMatch(/old-benchmark|recent-send|private-tick|climbUuid|climbedAt/);
    expect(result.recap?.sessions).toEqual([]);
  });

  it('cannot restart guest access by choosing a board or month', async () => {
    const input = { period: 'month', month: '2025-10', boardType: 'kilter', charts } as const;
    const guest = await profileSummaryFor(owner, input, null);
    expect(guest.charts?.activityCount).toBe(1);
    expect(guest.topSends).toEqual([]);
    expect(guest.recap?.topSend).toBeNull();
    const visited = await profileSummaryFor(owner, input, reader);
    expect(visited.topSends.map((send) => send.climbUuid)).toEqual([old]);
    expect(visited.charts?.activityCount).toBe(1);
    const self = await profileSummaryFor(owner, input, owner);
    expect(self.charts?.activityCount).toBe(2);
  });

  it('keeps benchmark totals while limiting the named examples', async () => {
    const input = { month: '2025-10', boardType: 'kilter' };
    const guest = await profileBenchmarksFor(owner, input, null);
    expect(guest.period?.firstSends).toBe(1);
    expect(guest.period?.examples).toEqual([]);
    const visited = await profileBenchmarksFor(owner, input, reader);
    expect(visited.period?.examples.map((send) => send.climbUuid)).toEqual([old]);
  });
});
