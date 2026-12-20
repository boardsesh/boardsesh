import { afterAll, beforeAll, describe, it } from 'vite-plus/test';
import postgres from 'postgres';
import { getWorkerDatabaseName } from './worker-db';

import {
  RESIDUAL_MIGRATION_TAG,
  prepareResidualReplay,
  residualReplayChecks,
} from '@boardsesh/db/testing/moonboard-residual-dedup-replay';

/**
 * CI replay of migration 0223_moonboard_residual_dedup.
 *
 * Runs as a regular backend-project test so it executes on every CI backend
 * job against the auto-started docker postgres (docker-compose.test.yml; CI=1
 * caller-provided services) — no extra env plumbing. Uses a throwaway
 * database per vitest worker (not the shared worker database) since the
 * migration needs its own minimal synthetic schema. Schema, seed, migration
 * application, and every assertion live in
 * @boardsesh/db/testing/moonboard-residual-dedup-replay, shared with the opt-in
 * local harness (packages/db moonboard-residual-dedup-replay.integration.test.ts)
 * so the two can't drift.
 * The db-migrations CI job also runs that harness on stock PostgreSQL: it
 * covers database-only changes, while this entry protects backend changes
 * that affect the shared replay. Both deliberately execute the same checks.
 */

// Same admin-connection derivation as worker-db.ts getBaseConnection(): take
// DATABASE_URL (already rewritten to the worker DB by setup) and re-point the
// path at the maintenance database.
const ADMIN_URL = (
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/boardsesh_backend_test'
).replace(/\/[^/]+$/, '/postgres');

// Same validated checkout/salt namespace as worker-db, including for forced teardown.
const DB_NAME = getWorkerDatabaseName('bs_moonboard_residual_replay');

describe(`moonboard residual dedup migration replay (${RESIDUAL_MIGRATION_TAG})`, () => {
  let admin: postgres.Sql;
  let db: postgres.Sql;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
    await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${DB_NAME}`);
    db = postgres(ADMIN_URL.replace(/\/[^/]+$/, `/${DB_NAME}`), { max: 1, onnotice: () => {} });

    await prepareResidualReplay(db);
  });

  afterAll(async () => {
    if (db) {
      await db.end().catch(() => {});
    }
    if (admin) {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  });

  for (const check of residualReplayChecks) {
    it(check.name, async () => {
      await check.run(db);
    });
  }
});
