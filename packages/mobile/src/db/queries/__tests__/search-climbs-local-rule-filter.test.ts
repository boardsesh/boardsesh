// The climb-rule filter (#5533) on the on-device search, mirroring the server's
// `characteristics && ARRAY[...]` overlap (packages/db climb-rule-filter.ts).
import { describe, it, expect, beforeEach } from 'vitest';
import { ensureMutationQueueTable, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { climbRuleSearchTokens } from '@boardsesh/shared-schema';
import { countClimbsLocal, isOfflineSearchSupported, searchClimbsLocal } from '../search-climbs-local';
import { LOCAL_OWNER, insertClimb, insertStat, makeInput, uuids } from './search-climbs-local-fixtures';

const moonBoardInput = (overrides: Parameters<typeof makeInput>[0] = {}) =>
  makeInput({ boardName: 'moonboard', layoutId: 2, sizeId: 1, ...overrides });

async function insertMoonBoardClimb(
  db: TestSqliteDb,
  uuid: string,
  characteristics: string[] | null,
  ascents: number,
): Promise<void> {
  await insertClimb(db, { uuid, boardType: 'moonboard', layoutId: 2, compatibleSizeIds: null, characteristics });
  await insertStat(db, { climbUuid: uuid, boardType: 'moonboard', ascensionistCount: ascents, displayDifficulty: 20 });
}

describe('searchClimbsLocal climb rules', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    await insertMoonBoardClimb(db, 'footless', ['method_footless'], 50);
    await insertMoonBoardClimb(db, 'footless-kb', ['method_footless_kickboard'], 40);
    await insertMoonBoardClimb(db, 'no-kb', ['method_no_kickboard'], 30);
    await insertMoonBoardClimb(db, 'campus', ['campus', 'no_match'], 20);
    await insertMoonBoardClimb(db, 'feet-follow-hands', null, 10);
    await insertMoonBoardClimb(db, 'empty-rules', [], 5);
  });

  it('is answered on the device', () => {
    expect(isOfflineSearchSupported(moonBoardInput({ characteristicsAny: ['method_footless'] }))).toBe(true);
  });

  it('applies no filter without tokens', async () => {
    expect(uuids(await searchClimbsLocal(db, moonBoardInput()))).toHaveLength(6);
    expect(uuids(await searchClimbsLocal(db, moonBoardInput({ characteristicsAny: [] })))).toHaveLength(6);
  });

  it('keeps footless and footless + kickboard apart', async () => {
    const footless = await searchClimbsLocal(db, moonBoardInput({ characteristicsAny: ['method_footless'] }));
    expect(uuids(footless)).toEqual(['footless']);
    const withKickboard = await searchClimbsLocal(
      db,
      moonBoardInput({ characteristicsAny: ['method_footless_kickboard'] }),
    );
    expect(uuids(withKickboard)).toEqual(['footless-kb']);
  });

  it('finds campus climbs under Footless, and never footless + kickboard', async () => {
    const input = moonBoardInput({ characteristicsAny: climbRuleSearchTokens(['method_footless']) });
    expect(uuids(await searchClimbsLocal(db, input))).toEqual(['footless', 'campus']);
    expect(await countClimbsLocal(db, input)).toBe(2);
  });

  it('matches any of several tokens, and the count agrees', async () => {
    const input = moonBoardInput({ characteristicsAny: ['method_footless', 'method_no_kickboard', 'no_match'] });
    expect(uuids(await searchClimbsLocal(db, input))).toEqual(['footless', 'no-kb', 'campus']);
    expect(await countClimbsLocal(db, input)).toBe(3);
  });

  it('ignores tokens no rule filter sends, as the server does', async () => {
    expect(uuids(await searchClimbsLocal(db, moonBoardInput({ characteristicsAny: ['quantum_edge'] })))).toHaveLength(
      6,
    );
  });

  it('never matches a malformed characteristics value', async () => {
    await db.runAsync(`UPDATE board_climbs SET characteristics = 'not json' WHERE uuid = 'feet-follow-hands'`);
    const result = await searchClimbsLocal(db, moonBoardInput({ characteristicsAny: ['method_footless'] }));
    expect(uuids(result)).toEqual(['footless']);
  });

  it('pages the ranked ascents walk correctly under the filter', async () => {
    for (let index = 0; index < 5; index += 1) {
      await insertMoonBoardClimb(db, `extra-footless-${index}`, ['method_footless'], 45 - index);
    }
    const input = moonBoardInput({ characteristicsAny: ['method_footless'], pageSize: 2 });
    const pages = [];
    for (let page = 0; page < 3; page += 1) {
      pages.push(uuids(await searchClimbsLocal(db, { ...input, page })));
    }
    expect(pages).toEqual([
      ['footless', 'extra-footless-0'],
      ['extra-footless-1', 'extra-footless-2'],
      ['extra-footless-3', 'extra-footless-4'],
    ]);
  });
});
