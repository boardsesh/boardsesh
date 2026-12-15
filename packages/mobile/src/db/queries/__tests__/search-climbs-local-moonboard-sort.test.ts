import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { ensureMutationQueueTable, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { searchClimbsLocal } from '../search-climbs-local';
import {
  LOCAL_OWNER,
  insertClimb,
  insertGrade,
  insertStat,
  insertTick,
  makeInput,
  uuids,
} from './search-climbs-local-fixtures';

// A MoonBoard problem set at 40° has no Moon grade at 25°, and its row shows the
// transposed estimate. The upstream difficulty sort must place it by that estimate.
describe('MoonBoard difficulty sort fills a missing grade with the estimate', () => {
  let db: TestSqliteDb;
  // Browsing 25°: Moon only has a grade here for the problems set at 25°.
  const search = (sortOrder: 'asc' | 'desc', overrides: Partial<ClimbSearchInput> = {}) =>
    makeInput({ boardName: 'moonboard', angle: 25, sortBy: 'difficulty', sortOrder, ...overrides });

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);

    const moon = (uuid: string) => insertClimb(db, { uuid, boardType: 'moonboard', compatibleSizeIds: null });
    // A real Moon V4 at 25°.
    await moon('real-v4');
    await insertStat(db, { climbUuid: 'real-v4', boardType: 'moonboard', angle: 25, displayDifficulty: 18 });
    // A real Moon grade beats any grade row the climb also carries.
    await moon('real-v3-with-grade-row');
    await insertStat(db, {
      climbUuid: 'real-v3-with-grade-row',
      boardType: 'moonboard',
      angle: 25,
      displayDifficulty: 17,
    });
    await insertGrade(db, {
      climbUuid: 'real-v3-with-grade-row',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 30,
      confidence: 'confirmed',
    });
    // Set at 40°: no Moon grade at 25°, only the transposed estimate (≈V8).
    await moon('estimate-v8');
    await insertGrade(db, {
      climbUuid: 'estimate-v8',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 24.2,
      confidence: 'moonboard_angle_estimate',
    });
    // A setter_only grade is never shown, so it never sorts either.
    await moon('setter-only');
    await insertGrade(db, {
      climbUuid: 'setter-only',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 30,
      confidence: 'setter_only',
    });
    await moon('no-grade');
  });

  it('sorts the estimate among the real grades, easiest first', async () => {
    const order = uuids(await searchClimbsLocal(db, search('asc')));
    expect(order.slice(-3)).toEqual(['real-v3-with-grade-row', 'real-v4', 'estimate-v8']);
    expect(order.slice(0, 2).sort()).toEqual(['no-grade', 'setter-only']);
  });

  it('sorts the estimate among the real grades, hardest first', async () => {
    const order = uuids(await searchClimbsLocal(db, search('desc')));
    expect(order.slice(0, 3)).toEqual(['estimate-v8', 'real-v4', 'real-v3-with-grade-row']);
    expect(order.slice(3).sort()).toEqual(['no-grade', 'setter-only']);
  });

  it('keeps my own grade ahead of the estimate', async () => {
    await insertTick(db, {
      uuid: 'my-tick',
      climbUuid: 'estimate-v8',
      boardType: 'moonboard',
      angle: 25,
      status: 'send',
      difficulty: 12,
    });
    const order = uuids(await searchClimbsLocal(db, search('asc', { useMyGrades: true })));
    expect(order.indexOf('estimate-v8')).toBeLessThan(order.indexOf('real-v3-with-grade-row'));
  });

  it('leaves a stats-less Kilter climb unsorted, estimate or not', async () => {
    await insertClimb(db, { uuid: 'kilter-real' });
    await insertStat(db, { climbUuid: 'kilter-real', angle: 25, displayDifficulty: 18 });
    await insertClimb(db, { uuid: 'kilter-estimate' });
    await insertGrade(db, {
      climbUuid: 'kilter-estimate',
      angle: 25,
      localGrade: 24,
      confidence: 'cross_angle_estimate',
    });

    const order = uuids(await searchClimbsLocal(db, search('desc', { boardName: 'kilter' })));
    expect(order).toEqual(['kilter-real', 'kilter-estimate']);
  });
});
