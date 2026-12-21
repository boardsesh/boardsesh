import { describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { lockUserTicksForImport } from '@boardsesh/db/queries';
import { applyAuroraAscents, applyAuroraBids } from '../apply-user-logbook';
import { ascent, bid, createTx } from './logbook-fixtures';

vi.mock('@boardsesh/db/queries', async (importActual) => ({
  ...(await importActual<typeof import('@boardsesh/db/queries')>()),
  lockUserTicksForImport: vi.fn(),
}));

type Db = Parameters<typeof applyAuroraAscents>[0];

describe('Boardsesh deletions on Aurora replay', () => {
  it.each([
    { board: 'tension', apply: applyAuroraAscents, entry: ascent },
    { board: 'grasshopper', apply: applyAuroraBids, entry: bid },
  ] as const)('checks the locked $board account before matching any tick', async ({ board, apply, entry }) => {
    const { tx, calls, skipRows } = createTx({ deletedIds: ['gone'] });
    const recompute = vi.fn();
    vi.mocked(lockUserTicksForImport).mockImplementationOnce(async () => {
      expect(calls).toEqual([]);
    });
    await apply(tx as unknown as Db, board, 'climber', [entry({ uuid: 'gone' })], recompute);

    expect(lockUserTicksForImport).toHaveBeenCalledWith(tx, 'climber', board);
    expect(calls.map((call) => call.kind)).toEqual(['deleted-ids', 'skip-delete']);
    const lookup = new PgDialect().sqlToQuery(calls[0].where as SQL);
    expect(lookup.params).toEqual(['climber', board, 'aurora', 'gone']);
    expect(skipRows).toEqual([]);
    expect(recompute).toHaveBeenCalledWith(tx, []);
  });

  it('keeps other ascents at the same climb, angle and timestamp even after an upstream edit', async () => {
    const { tx, calls, insertValues, skipRows } = createTx({ deletedIds: ['gone'] });
    const recompute = vi.fn();
    await applyAuroraAscents(
      tx as unknown as Db,
      'decoy',
      'climber',
      [ascent({ uuid: 'gone' }), ascent({ uuid: 'repeat' }), ascent({ uuid: 'gone', angle: 50 })],
      recompute,
    );

    const ownerLookup = calls.find((call) => call.kind === 'select');
    expect(new PgDialect().sqlToQuery(ownerLookup?.where as SQL).params).toEqual(['repeat']);
    expect(insertValues.flat().map((entry) => entry.auroraId)).toEqual(['repeat']);
    expect(skipRows).toEqual([]);
    expect(recompute).toHaveBeenCalledWith(tx, [{ boardType: 'decoy', climbUuid: 'climb-1', angle: 40 }]);
  });

  it('still applies upstream tombstones when every live entry was deleted here', async () => {
    const { tx, calls, skipRows } = createTx({
      selectResults: [[{ uuid: 'tick', origin: 'aurora_pull', climbUuid: 'retired', angle: 25 }]],
      deletedIds: ['gone'],
    });
    const recompute = vi.fn();
    await applyAuroraAscents(
      tx as unknown as Db,
      'soill',
      'climber',
      [ascent({ uuid: 'upstream', is_listed: false }), ascent({ uuid: 'gone', climbed_at: undefined })],
      recompute,
    );
    expect(calls.map((call) => call.kind)).toEqual(['select', 'delete', 'deleted-ids', 'skip-delete']);
    expect(skipRows).toEqual([]);
    expect(recompute).toHaveBeenCalledWith(tx, [{ boardType: 'soill', climbUuid: 'retired', angle: 25 }]);
  });
});
