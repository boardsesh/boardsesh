import { readFileSync, readdirSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { JobDatabase } from '../../../jobs/types';

import { recordGradeGuardSeen } from '../../climb-opinion-rollout';

const migrations = new URL('../../../../drizzle/', import.meta.url);

function migration(suffix: string): string {
  const filename = readdirSync(migrations).find((name) => name.endsWith('_' + suffix + '.sql'));
  if (!filename) {
    throw new Error('Missing migration ' + suffix);
  }
  return readFileSync(new URL(filename, migrations), 'utf8');
}

export const key = { boardType: 'kilter', userId: 'climber', climbUuid: 'problem', angle: 40 };

/** Use the real migration and session-local tables. No application tables are touched. */
export async function inOpinionFixture(
  check: (tx: JobDatabase) => Promise<void>,
  seedLegacy = false,
  logQuery?: (query: string) => void,
): Promise<void> {
  const url = process.env.MIGRATION_REPLAY_DB_URL;
  if (!url) {
    throw new Error('Set MIGRATION_REPLAY_DB_URL to a scratch Postgres');
  }
  const rollback = new Error('Rollback the scratch schema and any fixture extensions');
  const client = postgres(url, { max: 1, prepare: false });
  try {
    await drizzle(client, { logger: logQuery ? { logQuery } : false }).transaction(async (tx) => {
      const [create, , unique, , kilterUnique] = migration('spicy_photon').split('--> statement-breakpoint');
      await tx.execute(sql.raw(create.replace('CREATE TABLE', 'CREATE TEMP TABLE')));
      await tx.execute(sql.raw(unique));
      await tx.execute(sql.raw(kilterUnique));
      await tx.execute(sql.raw(migration('spooky_kat_farrell')));
      await tx.execute(sql.raw(migration('puzzling_kabuki')));
      if (seedLegacy) {
        await tx.execute(sql`
          INSERT INTO board_climb_ratings (board_type, climb_uuid, angle, user_id,
            rating, difficulty_grade_id, kilter_id, comment, created_at)
          VALUES ('kilter','problem',40,'climber',3,21,'upstream','memo','2026-01-02 00:00:00')
        `);
      }
      for (const suffix of [
        'climb_opinions',
        'kilter_opinion_sources',
        'kilter_opinion_lookups',
        'opinion_tick_sources',
      ]) {
        for (const statement of migration(suffix).split('--> statement-breakpoint')) {
          await tx.execute(sql.raw(statement));
        }
      }
      await tx.execute(sql`
        CREATE TEMP TABLE boardsesh_ticks (
          id bigserial, uuid text DEFAULT gen_random_uuid()::text,
          board_type text DEFAULT 'kilter', climb_uuid text DEFAULT 'problem', angle int DEFAULT 40,
          user_id text DEFAULT 'climber', aurora_id text, kilter_detached_at timestamp, kilter_id text, kilter_synced_at timestamp,
          status text DEFAULT 'attempt', board_id bigint, climbed_at timestamp DEFAULT now(),
          origin text DEFAULT 'native', difficulty int, quality int,
          created_at timestamp DEFAULT '2025-01-01', updated_at timestamp DEFAULT '2025-01-01'
        )
      `);
      await tx.execute(sql.raw(migration('managed_tick_opinions')));
      await tx.execute(sql`
        CREATE TEMP TABLE board_climb_aliases (
          board_type text, alias_uuid text, canonical_uuid text, PRIMARY KEY (board_type, alias_uuid)
        )
      `);
      // Create the extension before any callback can acquire the rollout lock.
      // Parallel stats and history suites must take these in the same order.
      await tx.execute(sql`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
      await check(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) {
      throw error;
    }
  } finally {
    await client.end();
  }
}

export async function withHistory(
  check: (tx: JobDatabase) => Promise<void>,
  seedLegacy = false,
  logQuery?: (query: string) => void,
) {
  const previous = process.env.BOARDSESH_CLIMB_OPINIONS;
  try {
    process.env.BOARDSESH_CLIMB_OPINIONS = 'write';
    await inOpinionFixture(
      async (tx) => {
        await tx.execute(sql`CREATE TEMP TABLE users (id text PRIMARY KEY)`);
        await tx.execute(sql`INSERT INTO users VALUES ('climber')`);
        await tx.execute(
          sql`CREATE TEMP TABLE moonboard_logbook_entries (
          tick_uuid text, user_id text, account_id text, entry_id text, created_at timestamptz DEFAULT '2025-01-04T00:00Z'
        )`,
        );
        await tx.execute(sql`CREATE TEMP TABLE logbook_changes (user_id text, tick_uuid text, created_at timestamp)`);
        await tx.execute(sql`CREATE TEMP TABLE board_shared_syncs (
        board_type text, table_name text, last_synchronized_at text, metadata jsonb,
        PRIMARY KEY (board_type, table_name)
      )`);
        await recordGradeGuardSeen(tx);
        await check(tx);
      },
      seedLegacy,
      logQuery,
    );
  } finally {
    if (previous === undefined) {
      delete process.env.BOARDSESH_CLIMB_OPINIONS;
    } else {
      process.env.BOARDSESH_CLIMB_OPINIONS = previous;
    }
  }
}
