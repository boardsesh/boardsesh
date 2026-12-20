import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { DbInstance } from '../../../client/postgres';
import { searchClimbs, statsDrivenClimbFields } from '../search-climbs';
import { mapSearchInputToParams, type BoardRouteParams } from '../types';

const moonboard: BoardRouteParams = {
  board_name: 'moonboard',
  layout_id: 3,
  size_id: 1,
  set_ids: [5, 6, 7, 8, 9, 10],
  angle: 40,
};
const criteria = mapSearchInputToParams({ pageSize: 2, sortBy: 'ascents', boulders: true, routes: false });
const list = { publicList: true };

/** Capture real Drizzle SQL, returning only the first field (uuid) of each row. */
function captureSearch(...responses: string[][]) {
  const selects: Array<{ query: string; params: unknown[] }> = [];
  const client = drizzle(async (query, params) => {
    if (query.startsWith('select ')) {
      selects.push({ query, params });
      const rows = responses.shift();
      assert.ok(rows, 'unexpected extra SELECT');
      // Every remaining field plus the two grades columns is SQL NULL.
      const otherFields = Array<null>(Object.keys(statsDrivenClimbFields()).length + 1).fill(null);
      return { rows: rows.map((uuid) => [uuid, ...otherFields]) };
    }
    assert.match(query, /SET LOCAL max_parallel_workers_per_gather = 0/i);
    return { rows: [] };
  });
  // Use the execute-only test seam of withSerialPlan.
  const db = { select: client.select.bind(client), execute: client.execute.bind(client) } as unknown as DbInstance;
  return { db, selects };
}

void describe('public MoonBoard ascents list', () => {
  for (const angle of [25, 40]) {
    void it(`keeps the complete order and visibility checks for a full ${angle}° page`, async () => {
      const { db, selects } = captureSearch(['first', 'second', 'lookahead']);
      const result = await searchClimbs(db, { ...moonboard, angle }, criteria, undefined, undefined, list);
      assert.deepEqual(
        result.climbs.map((climb) => climb.uuid),
        ['first', 'second'],
      );
      assert.equal(result.hasMore, true);
      assert.equal(selects.length, 1);
      const [{ query, params }] = selects;
      assert.deepEqual(params.slice(0, 3), ['moonboard', angle, 2048]);
      const order =
        /order by "board_climb_stats"."ascensionist_count" DESC NULLS LAST, "board_climb_stats"."climb_uuid" desc limit/g;
      assert.equal(query.match(order)?.length, 2, 'same order and tiebreak inside and outside the prefix');
      assert.match(query, /limit \$3\) "board_climb_stats" inner join "board_climbs"/);
      for (const column of ['layout_id', 'is_listed', 'is_hidden', 'is_draft', 'required_set_ids']) {
        assert.ok(query.includes(`"board_climbs"."${column}"`));
      }
    });
  }

  void it('retries the complete search even when only the lookahead is missing', async () => {
    const { db, selects } = captureSearch(['a', 'b'], ['a', 'b', 'c']);
    const result = await searchClimbs(db, moonboard, criteria, undefined, undefined, list);
    assert.equal(result.hasMore, true);
    assert.equal(selects.length, 2);
    assert.equal(selects[1].params.includes(2048), false);
  });

  void it('retains the ordinary stats-less fallback for a sparse layout', async () => {
    const { db, selects } = captureSearch([], ['ranked'], ['ranked', 'project']);
    const result = await searchClimbs(db, moonboard, criteria, undefined, undefined, list);
    assert.deepEqual(
      result.climbs.map((climb) => climb.uuid),
      ['ranked', 'project'],
    );
    assert.equal(result.hasMore, false);
    assert.match(selects[2].query, /left join "board_climb_stats"/);
  });

  void it('leaves other callers, angles, sort orders and later pages alone', async () => {
    const { db, selects } = captureSearch(...Array.from({ length: 6 }, () => ['a', 'b', 'c']));
    await searchClimbs(db, moonboard, criteria);
    await searchClimbs(db, moonboard, criteria, 'viewer', undefined, list);
    await searchClimbs(db, { ...moonboard, board_name: 'kilter' }, criteria, undefined, undefined, list);
    await searchClimbs(db, { ...moonboard, angle: 35 }, criteria, undefined, undefined, list);
    await searchClimbs(db, moonboard, { ...criteria, sortBy: 'quality' }, undefined, undefined, list);
    await searchClimbs(db, moonboard, { ...criteria, page: 1 }, undefined, undefined, list);
    assert.equal(selects.length, 6);
    assert.ok(selects.every(({ params }) => !params.includes(2048)));
  });
});
