import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { GRADE_MODEL_VERSION } from '../constants';
import { nightlyGradeOwnership } from '../ownership';

void test('stale cleanup owns previous nightly models while preserving standalone and future producers', () => {
  const query = new PgDialect().sqlToQuery(nightlyGradeOwnership(sql`g.model_version`));
  assert.match(query.sql, /^g\.model_version IN \(/);
  for (const version of ['v1.0', 'v1.1', 'v2.0', 'v2.1', GRADE_MODEL_VERSION]) {
    assert.ok(query.params.includes(version), `${version} stale rows must remain eligible for cleanup`);
  }
  for (const version of ['moonboard-angle-v1', 'moonboard-wide-angle-v1', 'v99.0']) {
    assert.ok(!query.params.includes(version), `${version} rows belong to another producer`);
  }
});
