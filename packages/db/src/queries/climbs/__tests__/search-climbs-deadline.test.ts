import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { DbInstance } from '../../../client/postgres';
import { searchClimbs } from '../search-climbs';
import type { BoardRouteParams } from '../types';

const moonboard: BoardRouteParams = {
  board_name: 'moonboard',
  layout_id: 2,
  size_id: 1,
  set_ids: [2, 3, 4],
  angle: 0,
};

// Use real Drizzle statements, with empty pages so ascents needs both search
// transactions. Each boundary can spend the rest of the request budget.
function fixture(expireAt?: string) {
  let remainingMs = 6000;
  const expired = new Error('caller gave up');
  const calls: string[] = [];
  const setup: { statement: string; params: unknown[] }[] = [];
  function record(action: string) {
    calls.push(action);
    remainingMs = action === expireAt ? 0 : remainingMs - 100;
  }
  const transaction = drizzle(async (statement, params, method) => {
    if (method === 'execute') {
      setup.push({ statement, params });
      record('setup');
    } else {
      record('select');
    }
    return { rows: [] };
  });
  const db = {
    transaction: async (work: (tx: typeof transaction) => Promise<unknown>) => {
      record('acquire');
      return work(transaction);
    },
  } as unknown as DbInstance;
  function budget() {
    if (remainingMs <= 0) {
      throw expired;
    }
    return remainingMs;
  }
  return { db, calls, setup, budget, expired };
}

void describe('climb search request deadline', () => {
  for (const sortBy of ['ascents', 'name'] as const) {
    void it(`skips the ${sortBy} search if the caller timed out waiting for a connection`, async () => {
      const { db, calls, budget, expired } = fixture('acquire');
      await assert.rejects(searchClimbs(db, moonboard, { sortBy }, undefined, budget), expired);
      assert.deepEqual(calls, ['acquire']);
    });
  }

  void it('does not start the SELECT if the transaction setup used the remaining time', async () => {
    const { db, calls, budget, expired } = fixture('setup');
    await assert.rejects(searchClimbs(db, moonboard, {}, undefined, budget), expired);
    assert.deepEqual(calls, ['acquire', 'setup']);
  });

  void it('does not queue the fallback if the stats read used the remaining time', async () => {
    const { db, calls, budget, expired } = fixture('select');
    await assert.rejects(searchClimbs(db, moonboard, {}, undefined, budget), expired);
    assert.deepEqual(calls, ['acquire', 'setup', 'select']);
  });

  void it('stops after a short public list prefix if the deadline has passed', async () => {
    const { db, calls, budget, expired } = fixture('select');
    await assert.rejects(
      searchClimbs(db, { ...moonboard, angle: 40 }, { sortBy: 'ascents' }, undefined, budget, { publicList: true }),
      expired,
    );
    assert.deepEqual(calls, ['acquire', 'setup', 'select']);
  });

  void it('shares one deadline across the public list prefix, full ranking and fallback', async () => {
    const { db, setup, budget } = fixture();
    await searchClimbs(db, { ...moonboard, angle: 25 }, { sortBy: 'ascents' }, undefined, budget, { publicList: true });
    assert.deepEqual(
      setup.map(({ params }) => params),
      [[5900], [5600], [5300]],
    );
  });

  void it('keeps both queries serial and gives the fallback only the time left after acquisition', async () => {
    const { db, calls, setup, budget } = fixture();
    const result = await searchClimbs(db, moonboard, {}, undefined, budget);
    assert.deepEqual(result, { climbs: [], hasMore: false });
    assert.deepEqual(calls, ['acquire', 'setup', 'select', 'acquire', 'setup', 'select']);
    assert.deepEqual(
      setup.map(({ params }) => params),
      [[5900], [5600]],
    );
    for (const { statement } of setup) {
      assert.match(statement, /set_config\('max_parallel_workers_per_gather', '0', true\)/i);
      assert.match(statement, /set_config\(\s*'statement_timeout',\s*least\([\s\S]*nullif\([\s\S]*true\s*\)/i);
    }
  });

  void it('leaves existing callers without a deadline on their original transaction guard', async () => {
    const { db, setup } = fixture();
    await searchClimbs(db, moonboard, {});
    assert.equal(setup.length, 2);
    for (const { statement } of setup) {
      assert.match(statement, /^SET LOCAL max_parallel_workers_per_gather = 0$/);
    }
  });
});
