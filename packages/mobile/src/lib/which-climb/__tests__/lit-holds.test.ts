import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureMutationQueueTable,
  markScopeDownloadComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { getBoardLayouts, getBoardSizesForLayoutId, QUANTUM_BOARD_FLAG } from '@boardsesh/board-config';
import { isBoardConfigVisible, type BoardVisibilityConfig } from '@boardsesh/board-config/visibility';
import { projectHolds } from '@boardsesh/active-holds';
import { STATE_TO_PRIMARY_CODE } from '@boardsesh/board-constants/hold-states';
import { SUPPORTED_BOARDS, type UserBoard } from '@boardsesh/shared-schema';
import * as details from '../../../db/queries/get-climb-local';
import * as boardDetails from '../../board-details';
import * as sprayRegistry from '../../spray/spray-wall-registry';
import {
  insertClimb,
  insertStat,
  LOCAL_OWNER,
  type ClimbFixture,
} from '../../../db/queries/__tests__/search-climbs-local-fixtures';
import { listLitHoldTargets, mirrorLitHolds, searchLitHolds, type LitHoldTarget } from '../lit-holds';
import { anchorsFor, readTestLights } from './lit-frame-fixture';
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
    await save('mini', { layoutId: 6, frames: 'p12r42p23r43p132r44' });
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
  it('only relaxes two strong automatic picks within the recording’s history', async () => {
    await save('mine');
    await save('unlogged');
    await save('one', { frames: 'p1r42p1r43p198r44' });
    await save('hidden', { isHidden: 1 });
    await save('bad-role', { frames: frame + 'p1r999' });
    const [target] = await listLitHoldTargets();
    const pair = [1, 23];
    const evidence = pair.map((holdId) => ({ holdId, score: 0.9 }));
    const history = new Map(
      ['mine', 'one', 'hidden', 'bad-role'].map((uuid) => [uuid, { source: 'log' as const, bonus: 6 }]),
    );
    expect(await searchLitHolds(target, pair, evidence)).toEqual([]);
    expect(await searchLitHolds(target, pair, undefined, 'both', history)).toEqual([]);
    expect(await searchLitHolds(target, pair, [evidence[0], { holdId: 23, score: 0.69 }], 'both', history)).toEqual([]);
    const matches = await searchLitHolds(target, pair, evidence, 'both', history);
    expect(matches.map((row) => row.climb.uuid)).toEqual(['mine']);
    expect(matches[0]).toMatchObject({ skippedIds: [], missingIds: [198], exact: false });
    phone.generation++;
    expect(await searchLitHolds(target, pair, evidence, 'both', history)).toEqual([]);
  });

  it('keeps exact and unlogged matches while admitting a logged climb with three false lights', async () => {
    await save('session');
    await save('unlogged');
    await save('exact', { frames: frame + 'p12r42p44r43p90r44' });
    await save('regular', { frames: frame + 'p12r42p44r43' });
    const [target] = await listLitHoldTargets();
    const ids = [...marked, 12, 44, 90];
    const evidence = ids.map((holdId) => ({ holdId, score: 0.94 }));
    const history = new Map([['session', { source: 'log' as const, bonus: 10 }]]);
    const matches = await searchLitHolds(target, ids, evidence, 'filmed', history);
    expect(matches.map((row) => row.climb.uuid)).toEqual(['exact', 'regular', 'session']);
    expect(matches[2].skippedIds).toEqual([12, 44, 90]);
    expect((await searchLitHolds(target, ids, undefined, 'filmed', history)).map((row) => row.climb.uuid)).toEqual([
      'exact',
    ]);
  });

  it('tolerates two model mistakes but keeps every hand pick mandatory', async () => {
    await save('one', { frames: frame + 'p12r42' });
    await save('two', { frames: frame });
    await save('three', { frames: 'p1r42p23r43p90r44' });
    await save('invalid', { frames: frame + 'p12r999' });
    await save('hidden', { frames: frame, isHidden: 1 });
    const [target] = await listLitHoldTargets();
    const ids = [...marked, 12, 44];
    const evidence = ids.map((holdId, index) => ({ holdId, score: 0.99 - index * 0.05 }));
    expect(await searchLitHolds(target, ids)).toEqual([]);
    expect(await searchLitHolds(target, ids, [...evidence, evidence[0]])).toEqual([]);
    const matches = await searchLitHolds(target, ids, evidence);
    expect(matches.map(({ climb, exact, skippedIds }) => [climb.uuid, exact, skippedIds])).toEqual([
      ['one', false, [44]],
      ['two', false, [12, 44]],
    ]);
    await save('exact', { frames: frame + 'p12r42p44r44' });
    expect((await searchLitHolds(target, ids, evidence))[0]).toMatchObject({
      exact: true,
      skippedIds: [],
      missingIds: [],
    });
  });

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
    await save('mini', { layoutId: 6, frames: 'p12r42p23r43p132r44' });
    const [target] = await listLitHoldTargets();
    const queries = vi.spyOn(db, 'getAllAsync');
    for (const ids of [[], [1, 23, 23], [0, 23, 132], [1, 23, 133], [1, 23, 3.5], [1, 23, NaN]]) {
      expect(await searchLitHolds(target, ids)).toEqual([]);
    }
    if (target.rows === null) {
      throw new Error('Expected Mini geometry');
    }
    expect(await searchLitHolds({ ...target, rows: 18 }, marked)).toEqual([]);
    expect(await searchLitHolds(target, [1, 23, 132])).toEqual([]);
    expect(queries).not.toHaveBeenCalled();
    expect(await searchLitHolds(target, [12, 23, 132])).toMatchObject([{ exact: true }]);
  });

  it('excludes uninstalled MoonBoard holds even when required sets were never recorded', async () => {
    phone.boards = [wall(4, '11')];
    await save('wrong-kit');
    await save('partial', { frames: 'p2r42p8r43p23r44p1r42' });
    await save('installed', { frames: 'p2r42p8r43p23r44' });
    const [target] = await listLitHoldTargets();
    expect(await searchLitHolds(target, marked)).toEqual([]);
    expect(await searchLitHolds(target, [2, 8, 23])).toMatchObject([{ exact: true, climb: { uuid: 'installed' } }]);
  });
});

const withQuantum = (config: BoardVisibilityConfig) => isBoardConfigVisible(config, { [QUANTUM_BOARD_FLAG]: true });

async function download(boardType: string, layoutId: number, sizeId: number) {
  const key = `${boardType}:${layoutId}:${sizeId}`;
  phone.enabled.push(key);
  await markScopeDownloadComplete(db, key);
  await save('exists-' + key, { boardType, layoutId, compatibleSizeIds: [sizeId], frames: '' });
  return key;
}

function idsOn(target: LitHoldTarget, count = 3) {
  if (target.rows !== null) {
    return [...target.allowedIds].slice(0, count);
  }
  return [...new Set(target.geometry.holdTargets.map(({ id }) => id))].slice(0, count);
}

describe('physical layouts for video import', () => {
  it.each(SUPPORTED_BOARDS.filter((name) => name !== 'spray'))(
    'matches an exact boulder on every released layout and size of %s',
    async (boardType) => {
      phone.boards = [];
      phone.enabled = [];
      for (const { id: layoutId } of getBoardLayouts(boardType)) {
        for (const { id: sizeId } of getBoardSizesForLayoutId(boardType, layoutId)) {
          await download(boardType, layoutId, sizeId);
        }
      }
      expect(phone.enabled.length).toBeGreaterThan(0);
      const targets = await listLitHoldTargets(null, withQuantum);
      expect(targets.map(({ board }) => board.key)).toEqual(phone.enabled);
      for (const target of targets) {
        const { key, config } = target.board;
        if (target.rows === null) {
          const map = target.geometry;
          const { references } = anchorsFor(target);
          const anchors = references.map((id) => {
            const { cx, cy } = map.holdTargets.find((hold) => hold.id === id)!;
            return [cx, cy] as [number, number];
          });
          const visible = projectHolds(map.boardWidth, map.boardHeight, anchors, map, references);
          expect(visible.length, key).toBeGreaterThan(2);
          const locations = new Map(visible.map((cell) => [cell.holdId, cell]));
          for (const { id, cx, cy } of map.holdTargets) {
            const cell = locations.get(id);
            expect(cell, key + ' hold ' + id).toMatchObject({ x: expect.closeTo(cx), y: expect.closeTo(cy) });
          }
        }
        const ids = idsOn(target);
        expect(ids).toHaveLength(3);
        const { STARTING, HAND, FINISH } = STATE_TO_PRIMARY_CODE[boardType];
        // Use the product codes in the imported catalogue for each layout.
        let roles = [STARTING, HAND, FINISH];
        if (boardType === 'kilter' && config.layoutId === 1) {
          roles = [12, 13, 14];
        } else if (boardType === 'tension' && [10, 11].includes(config.layoutId)) {
          roles = [5, 6, 7];
        }
        const frames = ids.map((id, index) => `p${id}r${roles[index]}`).join('');
        await save(key, {
          boardType,
          layoutId: config.layoutId,
          compatibleSizeIds: [config.sizeId],
          requiredSetIds: config.setIds.split(',').map(Number),
          frames,
          angle: 25,
        });
        const measured = readTestLights(target, ids);
        expect(measured, key).toEqual(new Set(ids));
        const matches = await searchLitHolds(target, [...measured]);
        expect(matches, key).toMatchObject([{ exact: true, climb: { uuid: key } }]);
        if (boardType === 'woods') {
          expect(ids).toContain(0);
          expect(projectOf(matches[0]).angle).toBe(25);
        }
      }
    },
  );

  it.each([
    ['kilter', 1, 10, 'Kilter Original', [1379, 1395, 1106, 1090], false],
    ['kilter', 8, 17, 'Kilter Homewall', [4131, 4421, 4407, 4117], false],
    ['kilter', 8, 23, 'Kilter Homewall', [4131, 4421, 4552, 4522], false],
    ['tension', 9, 1, 'Tension Original', [86, 87, 258, 257], true],
    ['tension', 10, 8, 'Tension 2 Mirror', [636, 758, 497, 379], true],
    ['tension', 11, 8, 'Tension 2 Spray', [852, 1257, 1247, 1088], false],
  ] as const)(
    'aligns %s layout %i size %i on its main panel',
    async (boardType, layoutId, sizeId, name, ids, mirror) => {
      await download(boardType, layoutId, sizeId);
      const [target] = await listLitHoldTargets();
      expect(target.label.split(' · ')[0]).toBe(name);
      if (target.rows !== null) {
        throw new Error('Expected a mapped board');
      }
      const guide = anchorsFor(target);
      expect(guide.references).toEqual(ids);
      expect(mirrorLitHolds(target, []) !== null).toBe(mirror);
    },
  );

  it('honours the Quantum rollout and leaves unreleased or unknown configurations hidden', async () => {
    await download('quantum', 9101, 9201);
    await download('quantum', 9105, 9205);
    await download('unknown', 2, 3);
    await download('kilter', 1, 9201);
    expect(await listLitHoldTargets()).toEqual([]);
    expect((await listLitHoldTargets(null, withQuantum)).map(({ board }) => board.key)).toEqual(['quantum:9101:9201']);
  });

  it('keeps different installed sets apart and checks picks after the SQL prefilter', async () => {
    await download('kilter', 1, 7);
    const gym = { boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 35, name: 'Gym' } as UserBoard;
    const home = { ...gym, uuid: 'home', setIds: '1', name: 'Home' };
    phone.boards = [gym, { ...home, setIds: '20' }, { ...gym, setIds: '20,1' }];
    const targets = await listLitHoldTargets(home);
    expect(targets.map(({ board }) => board.name)).toEqual(['Home', 'Gym']);
    const [small, full] = targets;
    expect(small.label).not.toBe(full.label);
    const picks = idsOn(small, 11);
    expect(picks).toHaveLength(11);
    const frames = picks.map((id) => `p${id}r13`);
    const setup = { boardType: 'kilter', layoutId: 1, compatibleSizeIds: [7], requiredSetIds: [1] };
    await save('installed', { ...setup, frames: frames.join('') });
    await save('short', { ...setup, frames: frames.slice(0, 10).join('') });
    await save('more-sets', { ...setup, requiredSetIds: [1, 20], frames: frames.join('') });
    await save('invalid-placement', { ...setup, frames: frames.join('') + 'p9999999r12' });
    await save('invalid-role', { ...setup, frames: frames.join('') + `p${picks[0]}r99` });
    await save('other-size', { ...setup, compatibleSizeIds: [10], frames: frames.join('') });
    expect(await searchLitHolds(small, picks)).toMatchObject([{ exact: true, climb: { uuid: 'installed' } }]);
    expect(await searchLitHolds(full, picks)).toHaveLength(2);
    expect(await searchLitHolds(full, [...picks, 9999999])).toEqual([]);
    expect(mirrorLitHolds(small, picks)).toBeNull();
    phone.generation++;
    expect(await searchLitHolds(small, picks)).toEqual([]);
  });

  it.each([
    ['woods', 1, 1],
    ['tension', 9, 1],
    ['tension', 10, 6],
    ['decoy', 2, 1],
  ] as const)('looks up reciprocal mirror partners on %s layout %d', async (boardName, layoutId, sizeId) => {
    await download(boardName, layoutId, sizeId);
    const [target] = await listLitHoldTargets();
    const ids = idsOn(target, 100)
      .filter((id) => {
        const partner = mirrorLitHolds(target, [id]);
        return partner && partner[0] !== id;
      })
      .slice(0, 3);
    expect(ids).toHaveLength(3);
    const reflected = mirrorLitHolds(target, ids);
    expect(reflected).not.toEqual(ids);
    expect(mirrorLitHolds(target, reflected ?? [])).toEqual(ids);
    expect(mirrorLitHolds(target, [9999999])).toBeNull();
  });

  it('finds a mirrored climb, keeps corrections on the filmed side and honours manual picks', async () => {
    await download('tension', 10, 6);
    const [target] = await listLitHoldTargets();
    const filmed = idsOn(target, 100)
      .filter((id) => (mirrorLitHolds(target, [id])?.[0] ?? id) > id)
      .slice(0, 5);
    expect(filmed).toHaveLength(5);
    const mirrored = mirrorLitHolds(target, filmed)!;
    const picks = filmed.slice(0, 4);
    const signals = filmed.map((holdId, index) => ({ holdId, score: index === 4 ? 0.15 : 0.96 }));
    const frames = [mirrored[0], mirrored[1], mirrored[2], mirrored[4]].map((id) => `p${id}r6`).join('');
    await save('mirror-only', {
      boardType: 'tension',
      layoutId: 10,
      compatibleSizeIds: [6],
      requiredSetIds: target.board.config.setIds.split(',').map(Number),
      frames,
    });
    const both = await searchLitHolds(target, picks, signals, 'both');
    expect(both).toMatchObject([{ exact: false, missingIds: [filmed[4]], skippedIds: [filmed[3]] }]);
    expect(projectOf(both[0])).toMatchObject({ climbUuid: 'mirror-only', isMirror: true });
    expect(await searchLitHolds(target, picks, signals, 'filmed')).toEqual([]);
    expect(await searchLitHolds(target, picks, signals, 'mirrored')).toEqual(both);
    expect(await searchLitHolds(target, picks, undefined, 'mirrored')).toEqual([]);
    expect(await searchLitHolds(target, picks.slice(0, 3), undefined, 'both')).toEqual([]);
    expect(await searchLitHolds(target, picks.slice(0, 3), undefined, 'mirrored')).toMatchObject([
      { skippedIds: [], missingIds: [filmed[4]], board: { isMirror: true } },
    ]);
  });

  it('does not mirror Tension Spray', async () => {
    await download('tension', 11, 6);
    const [target] = await listLitHoldTargets();
    expect(mirrorLitHolds(target, idsOn(target))).toBeNull();
  });

  it('requires an owner-stamped published spray map and rechecks for resets and withdrawal', async () => {
    await download('spray', 41, 41);
    const renderData = vi.spyOn(boardDetails, 'getBoardRenderData');
    const setup = { boardType: 'spray', layoutId: 41, compatibleSizeIds: [41], requiredSetIds: [1], angle: 15 };
    await save('wall', { ...setup, frames: 'p400r1p930r2p214r3' });
    await save('removed', { ...setup, frames: 'p400r1p930r2p214r3p11r4' });
    expect(await listLitHoldTargets()).toEqual([]);
    await db.runAsync(
      `INSERT INTO spray_walls
       (layout_id, board_uuid, name, reference_width, reference_height, current_version_number, holds, updated_at, sync_seq)
       VALUES (41, 'the-wall', 'Garage', 800, 600, 1, ?, '2026-06-01T00:00:00Z', 12)`,
      [JSON.stringify([400, 930, 214].map((id, index) => ({ id, cx: 300, cy: index * 20 + 10, r: 6 })))],
    );
    const [target] = await listLitHoldTargets();
    expect(target).toMatchObject({ label: 'Spray wall · Garage', geometry: { boardWidth: 800, boardHeight: 600 } });
    const ids = idsOn(target);
    expect(mirrorLitHolds(target, ids)).toBeNull();
    const matches = await searchLitHolds(target, ids);
    expect(renderData).not.toHaveBeenCalled();
    expect(matches).toMatchObject([{ exact: true, climb: { uuid: 'wall' } }]);
    expect(projectOf(matches[0]).angle).toBe(15);
    await db.runAsync('UPDATE spray_walls SET current_version_number = 2 WHERE layout_id = 41');
    expect(await searchLitHolds(target, ids)).toEqual([]);
    const [updated] = await listLitHoldTargets();
    const removed = vi.spyOn(sprayRegistry, 'sprayWallRemovalGeneration').mockReturnValue(1);
    expect(await searchLitHolds(updated, ids)).toEqual([]);
    expect(await listLitHoldTargets()).toEqual([]);
    removed.mockRestore();
    await db.runAsync('DELETE FROM spray_walls WHERE layout_id = 41');
    expect(await searchLitHolds(updated, ids)).toEqual([]);
  });
});
