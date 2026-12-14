import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import {
  canPublishLegacyGrades,
  climbOpinionReadsEnabled,
  climbOpinionWritesEnabled,
  gradeBaselineProtected,
} from '../climb-opinion-rollout';

void test('the writer can collect opinions before any public read switches', () => {
  for (const disabled of ['', 'off', 'true', 'typo']) {
    assert.equal(climbOpinionWritesEnabled(disabled), false);
    assert.equal(climbOpinionReadsEnabled(disabled), false);
  }
  assert.equal(climbOpinionWritesEnabled('write'), true);
  assert.equal(climbOpinionReadsEnabled('write'), false);
  assert.equal(climbOpinionWritesEnabled('read'), true);
  assert.equal(climbOpinionReadsEnabled('read'), true);
});

void test('a refresh already computing grades must recheck after taking the publication lock', async () => {
  const statements: string[] = [];
  let held = false;
  const runner = {
    async execute(statement: SQL) {
      const query = new PgDialect().sqlToQuery(statement);
      statements.push(query.sql);
      return { rows: held ? [{ protected: 1 }] : [] };
    },
  } as unknown as Parameters<typeof gradeBaselineProtected>[0];

  assert.equal(await gradeBaselineProtected(runner), false);
  assert.equal(await canPublishLegacyGrades(runner), true);
  held = true;
  assert.equal(await canPublishLegacyGrades(runner), false);
  assert.match(statements.at(-2)!, /pg_advisory_xact_lock/);
  assert.match(statements.at(-1)!, /board_shared_syncs/);
});
