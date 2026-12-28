import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureMutationQueueTable,
  markScopeDownloadComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import type { UserBoard } from '@boardsesh/shared-schema';
import * as details from '../../../db/queries/get-climb-local';
import {
  insertClimb,
  insertStat,
  LOCAL_OWNER,
  type ClimbFixture,
} from '../../../db/queries/__tests__/search-climbs-local-fixtures';
import { listLitHoldTargets, searchLitHolds } from '../lit-holds';
import { projectOf } from '../which-climb-list';

const phone = vi.hoisted(() => ({
  db: null as TestSqliteDb | null,
  enabled: [] as string[],
  boards: [] as UserBoard[],
  viewer: undefined as string | undefined,
  generation: 0,
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => phone.db }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../settings/hooks', () => ({
  getSetting: (key: string) => (key === 'syncEnabledBoards' ? phone.enabled : undefined),
}));
vi.mock('../../../settings/offline-boards', () => ({ getOfflineBoards: () => phone.boards }));
vi.mock('../../local-user-id', () => ({ readLocalUserId: async () => phone.viewer }));

const wall = (layoutId: number, setIds: string, angle = 40) =>
  ({ name: 'At the gym', boardType: 'moonboard', layoutId, sizeId: 1, setIds, angle }) as UserBoard;
const standard = wall(4, '11,12,13,14,15,16', 25);
const mini = wall(6, '24,25,26,27');
const marked = [1, 23, 198];
const frame = 'p1r42p23r43p198r44';
let db: TestSqliteDb;

function save(uuid: string, changes: Partial<ClimbFixture> = {}) {
  return insertClimb(db, { uuid, boardType: 'moonboard', layoutId: 4, frames: frame, ...changes });
}

beforeEach(async () => {
  phone.db = db = createTestDatabase();
  phone.viewer = LOCAL_OWNER;
  phone.boards = [mini, standard];
  phone.enabled = ['moonboard:4:1', 'moonboard:6:1'];
  await ensureMutationQueueTable(db);
  await runMigrations(db);
  await stampLocalUserId(db, LOCAL_OWNER);
  for (const key of phone.enabled) {
    await markScopeDownloadComplete(db, key);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe('downloaded boards for a video', () => {
  it('shows completed local layouts once, active first, and uses each grid height', async () => {
    await save('standard');
    await save('mini', { layoutId: 6, frames: 'p1r42p23r43p132r44' });
    await save('pending', { layoutId: 3 });
    phone.enabled.push('moonboard:3:1', 'moonboard:7:1', 'kilter:1:7');
    await markScopeDownloadComplete(db, 'moonboard:7:1'); // No climbs on disk.
    const targets = await listLitHoldTargets(mini);
    expect(targets.map(({ board, rows, label }) => [board.key, rows, label])).toEqual([
      ['moonboard:6:1', 12, 'Mini MoonBoard 2020'],
      ['moonboard:4:1', 18, 'MoonBoard Masters 2017'],
    ]);
    expect(targets[1].board.config.angle).toBe(25);
  });

  it('offers a complete download even when its card fell out of the saved list', async () => {
    phone.boards = [];
    await save('only');
    const [target] = await listLitHoldTargets();
    expect(target.board.config).toMatchObject({ boardName: 'moonboard', layoutId: 4, setIds: standard.setIds });
    expect(await searchLitHolds(target, marked)).toHaveLength(1);
  });

  it('rechecks the download and account when the user searches', async () => {
    await save('mine');
    const [target] = await listLitHoldTargets();
    phone.enabled = [];
    expect(await searchLitHolds(target, marked)).toEqual([]);
    phone.enabled = ['moonboard:4:1'];
    phone.viewer = 'another-person';
    expect(await listLitHoldTargets()).toEqual([]);
    expect(await searchLitHolds(target, marked)).toEqual([]);
    phone.viewer = undefined;
    expect(await listLitHoldTargets()).toEqual([]);
    phone.db = null;
    expect(await searchLitHolds(target, marked)).toEqual([]);
  });
});

describe('matching lit placements in SQLite', () => {
  it.each(['account', 'database'])('discards results when the %s changes during the detail read', async (change) => {
    await save('exact');
    const [target] = await listLitHoldTargets();
    const reading = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const read = details.getClimbLocal;
    vi.spyOn(details, 'getClimbLocal').mockImplementationOnce(async (...args) => {
      const climb = await read(...args);
      reading.resolve();
      await resume.promise;
      return climb;
    });
    const pending = searchLitHolds(target, marked);
    await reading.promise;
    if (change === 'account') {
      phone.generation++;
      phone.viewer = 'another-person';
    } else {
      phone.db = null;
    }
    resume.resolve();
    expect(await pending).toEqual([]);
  });

  it('ranks all matches before limiting to five, including new climbs and repeated positions', async () => {
    for (let index = 0; index < 25; index++) {
      const uuid = `popular-${index}`;
      await save(uuid, { frames: `${frame}p44r43p90r43` });
      await insertStat(db, { boardType: 'moonboard', angle: 25, climbUuid: uuid, ascensionistCount: 300 + index });
    }
    await save('closer', { frames: `${frame}p12r42p12r43` });
    const [target] = await listLitHoldTargets();
    const picks = [198, 23, 1, 23];
    expect((await searchLitHolds(target, picks))[0].exact).toBe(false);
    await save('new', { frames: 'p198r42p1r43p1r42p23r44' });
    const matches = await searchLitHolds(target, picks);
    expect(matches.map(({ climb, exact, missingIds }) => [climb.uuid, exact, missingIds])).toEqual([
      ['new', true, []],
      ['closer', false, [12]],
      ['popular-24', false, [44, 90]],
      ['popular-23', false, [44, 90]],
      ['popular-22', false, [44, 90]],
    ]);
    expect(matches[0]).toMatchObject({ kind: 'climb', key: 'climb:moonboard:4:1:new', board: target.board });
    expect(projectOf(matches[0])).toMatchObject({ boardName: 'moonboard', layoutId: 4, climbUuid: 'new', angle: 25 });
  });

  it('respects normal board filters and does not equate damaged or multi-frame rows with a match', async () => {
    await save('only');
    await save('hidden', { isHidden: 1 });
    await save('unlisted', { isListed: 0 });
    await save('draft', { isDraft: 1 });
    await save('route', { framesCount: 2 });
    await save('other-board', { boardType: 'tension' });
    await save('other-layout', { layoutId: 5 });
    await save('other-set', { requiredSetIds: [20] });
    await save('other-hold', { frames: 'p11r42p123r43p198r44' });
    await save('wrong-size', { frames: `${frame}p199r43` });
    await save('damaged', { frames: `${frame}p1r` });
    await save('bad-json', { frames: `${frame}"` });
    await save('unknown-role', { frames: `${frame}p1r99` });
    const [target] = await listLitHoldTargets();
    expect((await searchLitHolds(target, marked)).map(({ climb }) => climb.uuid)).toEqual(['only']);
  });

  it('rejects too few distinct picks, invalid placements and the wrong grid before running SQL', async () => {
    await save('mini', { layoutId: 6, frames: 'p1r42p23r43p132r44' });
    const [target] = await listLitHoldTargets();
    const queries = vi.spyOn(db, 'getAllAsync');
    for (const ids of [[], [1, 23, 23], [0, 23, 132], [1, 23, 133], [1, 23, 3.5], [1, 23, NaN]]) {
      expect(await searchLitHolds(target, ids)).toEqual([]);
    }
    expect(await searchLitHolds({ ...target, rows: 18 }, marked)).toEqual([]);
    expect(queries).not.toHaveBeenCalled();
    expect(await searchLitHolds(target, [1, 23, 132])).toMatchObject([{ exact: true }]);
  });
});
