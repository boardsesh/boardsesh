import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ensureMutationQueueTable,
  markScopeDownloadComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { insertClimb, insertStat, LOCAL_OWNER } from '../../../db/queries/__tests__/search-climbs-local-fixtures';
import { listLitHoldTargets, searchMoonFrame, searchLitHolds } from '../lit-holds';
import { readMoonFrame, supportsMoonFrame } from '../moon-frame';

const phone = vi.hoisted(() => ({ db: null as TestSqliteDb | null, generation: 1 }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => phone.db }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../settings/hooks', () => ({ getSetting: () => ['moonboard:4:1'] }));
vi.mock('../../../settings/offline-boards', () => ({ getOfflineBoards: () => [] }));
vi.mock('../../local-user-id', () => ({ readLocalUserId: async () => LOCAL_OWNER }));

const ranking = { anchors: [1, 23, 198], weights: { 1: 6, 23: 4, 198: 1 } };

beforeEach(async () => {
  const db = createTestDatabase();
  phone.db = db;
  await ensureMutationQueueTable(db);
  await runMigrations(db);
  await stampLocalUserId(db, LOCAL_OWNER);
  await markScopeDownloadComplete(db, 'moonboard:4:1');
  for (const [uuid, frames] of [
    ['strong', 'p1r42p23r43p198r44'],
    ['two', 'p1r42p23r43'],
    ['one', 'p1r42p1r43'],
    ['malformed', 'p1r42p23r43p198r999'],
    ['hidden', 'p1r42p23r43p198r44'],
  ]) {
    await insertClimb(db, { uuid, boardType: 'moonboard', layoutId: 4, frames, isHidden: uuid === 'hidden' ? 1 : 0 });
  }
});

afterEach(() => phone.db?.close());

it('checks distinct anchors and visibility and never labels a visual suggestion as exact', async () => {
  const [target] = await listLitHoldTargets();
  const matches = await searchMoonFrame(target, ranking);
  expect(matches.map((item) => item.climb.uuid)).toEqual(['strong', 'two']);
  expect(matches[0]).not.toHaveProperty('exact');
  expect(matches[0]).not.toHaveProperty('missingIds');
  expect(await searchLitHolds(target, [1, 23])).toEqual([]);
  phone.generation++;
  expect(await searchMoonFrame(target, ranking)).toEqual([]);
});

it('cannot clear the evidence threshold with popularity, repeated or invalid positions', async () => {
  const [target] = await listLitHoldTargets();
  await insertStat(phone.db!, {
    boardType: 'moonboard',
    climbUuid: 'strong',
    angle: target.board.config.angle,
    ascensionistCount: 100000,
  });
  expect(await searchMoonFrame(target, { anchors: [1, 23], weights: { 1: 6, 23: 3 } })).toEqual([]);
  const extra = target.geometry.holdTargets.find(({ id }) => !ranking.anchors.includes(id))!.id;
  expect(await searchMoonFrame(target, { anchors: [1, 23, extra], weights: { 1: 6, 23: 3, [extra]: 2 } })).toEqual([]);
  expect(await searchMoonFrame(target, { ...ranking, anchors: [1, 1] })).toEqual([]);
  expect(await searchMoonFrame(target, { ...ranking, weights: { ...ranking.weights, 199: 7 } })).toEqual([]);
});

it('skips untrained layouts and cancelled frames', async () => {
  const [target] = await listLitHoldTargets();
  expect(supportsMoonFrame(target)).toBe(true);
  expect(
    supportsMoonFrame({ ...target, board: { ...target.board, config: { ...target.board.config, layoutId: 1 } } }),
  ).toBe(false);
  const controller = new AbortController();
  controller.abort();
  expect(
    await readMoonFrame(
      { width: 0, height: 0, data: new Uint8ClampedArray() },
      target,
      { board: [], frame: [] },
      [],
      controller.signal,
    ),
  ).toBeNull();
});
