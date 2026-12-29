import { ensureMutationQueueTable, runMigrations } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { litHoldCandidates, type LitCandidate } from '../lit-hold-candidates';
import { buildJoinAndWhere } from '../search-climbs-local';
import { insertClimb, insertStat, LOCAL_OWNER, makeInput } from './search-climbs-local-fixtures';

let db: TestSqliteDb;

beforeEach(async () => {
  db = createTestDatabase();
  await ensureMutationQueueTable(db);
  await runMigrations(db);
});
afterEach(() => db.close());

const signals = [1, 2, 3, 4, 5].map((holdId, index) => ({ holdId, score: [0.95, 0.9, 0.8, 0.4, 0.2][index] }));

async function read(boardName: 'moonboard' | 'woods', evidence = signals, history?: ReadonlyMap<string, number>) {
  const angleBound = boardName === 'woods';
  const filters = buildJoinAndWhere(
    makeInput({ boardName, angle: 40, boulders: true, crossAngleStats: angleBound }),
    LOCAL_OWNER,
  );
  const { sql, params } = litHoldCandidates(
    filters,
    new Set([1, 2, 3]),
    new Set([1, 2, 3, 4, 5, 6]),
    ['12', '13', '14'],
    { boardName, angleBound },
    evidence,
    history,
  );
  return (await db.getAllAsync<LitCandidate>(sql, params)).map(({ uuid }) => uuid);
}

it('boosts a logged dim match outside the first five without admitting two weak signals', async () => {
  const boardType = 'moonboard';
  for (let i = 0; i < 6; i++) {
    await insertClimb(db, { uuid: 'line-' + i, boardType, frames: 'p1r12p2r13p3r14' });
  }
  await insertClimb(db, { uuid: 'two', boardType, frames: 'p1r12p2r13p4r14' });
  const dim = [1, 2, 3].map((holdId) => ({ holdId, score: 0.5 }));
  expect(await read(boardType, dim)).not.toContain('line-0');
  expect(
    await read(
      boardType,
      dim,
      new Map([
        ['line-0', 6],
        ['two', 10],
        ['line-5', 3],
      ]),
    ),
  ).toEqual(['line-0', 'line-5']);
});

it('requires two marked holds and a third supporting signal, including for repeated roles', async () => {
  const boardType = 'moonboard';
  for (const [uuid, frames] of [
    ['exact', 'p1r12p2r13p3r14'],
    ['one-mark', 'p1r12p4r13p5r14'],
    ['two-marks', 'p1r12p2r13p4r14'],
    ['two-signals', 'p1r12p2r13p6r14'],
    ['duplicate', 'p1r12p1r13p2r14'],
    ['bad-role', 'p1r12p2r13p4r14p1r999'],
    ['wrong-id', 'p1r12p2r13p04r14'],
  ]) {
    await insertClimb(db, { uuid, boardType, frames });
  }
  expect(await read(boardType)).toEqual(['exact', 'two-marks']);
});

it('uses off-angle Woods popularity before truncating the suggested climbs', async () => {
  const boardType = 'woods';
  const angle = 25;
  for (let i = 0; i < 8; i++) {
    const uuid = 'line-' + i;
    await insertClimb(db, { uuid, boardType, angle, frames: 'p1r12p2r13p4r14', requiredSetIds: [] });
    await insertStat(db, { boardType, climbUuid: uuid, angle, ascensionistCount: i === 0 ? 400 : 2 });
  }
  expect(await read(boardType)).toEqual(['line-0', 'line-7', 'line-6', 'line-5', 'line-4']);
});
