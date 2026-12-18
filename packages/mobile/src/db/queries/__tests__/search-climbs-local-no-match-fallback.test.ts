// No matching on the on-device search keeps older Aurora climbs whose rule only
// lives in the description, as `resolveClimbNoMatch` and the server do
// (packages/db climb-rule-filter.ts).
import { describe, it, expect, beforeEach } from 'vitest';
import { ensureMutationQueueTable, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { isNoMatchClimb, resolveClimbNoMatch } from '@boardsesh/shared-schema';
import { countClimbsLocal, searchClimbsLocal } from '../search-climbs-local';
import { LOCAL_OWNER, insertClimb, insertStat, makeInput, uuids } from './search-climbs-local-fixtures';

type Row = { uuid: string; boardType: string; characteristics: string[] | null; description: string };

const ROWS: Row[] = [
  { uuid: 'kilter-prose-only', boardType: 'kilter', characteristics: null, description: 'No match\nHigh start' },
  {
    uuid: 'kilter-trailing',
    boardType: 'kilter',
    characteristics: null,
    description: 'Kick board is off. No matching.',
  },
  { uuid: 'kilter-explicit-empty', boardType: 'kilter', characteristics: [], description: 'No match\nHigh start' },
  { uuid: 'kilter-structured', boardType: 'kilter', characteristics: ['no_match'], description: '' },
  { uuid: 'kilter-plain', boardType: 'kilter', characteristics: null, description: 'Crimpy start' },
  { uuid: 'moonboard-prose-only', boardType: 'moonboard', characteristics: null, description: 'No match\nHigh start' },
];

async function insertRow(db: TestSqliteDb, row: Row, ascents: number): Promise<void> {
  const moonboard = row.boardType === 'moonboard';
  await insertClimb(db, {
    uuid: row.uuid,
    boardType: row.boardType,
    layoutId: moonboard ? 2 : 1,
    compatibleSizeIds: moonboard ? null : undefined,
    characteristics: row.characteristics,
    description: row.description,
  });
  await insertStat(db, { climbUuid: row.uuid, boardType: row.boardType, ascensionistCount: ascents });
}

describe('searchClimbsLocal No matching description fallback', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    for (const [index, row] of ROWS.entries()) {
      await insertRow(db, row, 100 - index);
    }
  });

  it('keeps an Aurora climb whose only rule is in its prose, and drops an explicit []', async () => {
    const input = makeInput({ characteristicsAny: ['no_match'] });
    const expected = ['kilter-prose-only', 'kilter-trailing', 'kilter-structured'];
    expect(uuids(await searchClimbsLocal(db, input))).toEqual(expected);
    expect(await countClimbsLocal(db, input)).toBe(expected.length);
    for (const row of ROWS.filter((candidate) => candidate.boardType === 'kilter')) {
      expect(expected.includes(row.uuid)).toBe(resolveClimbNoMatch('kilter', row.characteristics, row.description));
    }
  });

  it('never counts MoonBoard prose', async () => {
    const input = makeInput({ boardName: 'moonboard', layoutId: 2, sizeId: 1, characteristicsAny: ['no_match'] });
    expect(uuids(await searchClimbsLocal(db, input))).toEqual([]);
    expect(await countClimbsLocal(db, input)).toBe(0);
  });

  it('skips the fallback when No matching is not selected', async () => {
    const input = makeInput({ characteristicsAny: ['method_footless'] });
    expect(uuids(await searchClimbsLocal(db, input))).toEqual([]);
  });

  it.each([
    'No match',
    'no matching feet',
    'Kick board is off. No matching.',
    'Feet follow hands; no-match!',
    'Big moves (nomatches)',
    'Sit start\nNo match',
    'Sit start\n   no match  ',
    'Low start - no match',
    'Low start -no match',
    'No match? ',
    '  no match',
    'Matches are fine',
    'Low start no match',
    'Low start-no match',
    'Nomatcher',
    'no matched',
    'Anything goes.',
    '',
  ])('reads %j the same as isNoMatchClimb', async (description) => {
    await insertRow(db, { uuid: 'probe', boardType: 'kilter', characteristics: null, description }, 1);
    const result = uuids(await searchClimbsLocal(db, makeInput({ characteristicsAny: ['no_match'] })));
    expect(result.includes('probe')).toBe(isNoMatchClimb(description));
  });
});
