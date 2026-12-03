import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import postgres from 'postgres';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);

void test(
  'generated migration requires explicit consent, validates job states, and keeps receipts after tick deletion',
  {
    skip: !url,
  },
  async () => {
    const sql = postgres(url!, { max: 1, onnotice: () => {} });
    const schema = `moonboard_migration_${randomUUID().replaceAll('-', '')}`;
    const journal = JSON.parse(
      await readFile(new URL('../../../drizzle/meta/_journal.json', import.meta.url), 'utf8'),
    ) as {
      entries: { tag: string }[];
    };
    const tag = journal.entries.find((entry) => entry.tag.endsWith('_moonboard_oneoff_user_import'))?.tag;
    assert.ok(tag);
    const migration = await readFile(new URL(`../../../drizzle/${tag}.sql`, import.meta.url), 'utf8');
    try {
      await sql.unsafe(`CREATE SCHEMA "${schema}"`);
      await sql.unsafe(`SET search_path TO "${schema}"`);
      await sql.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      // Isolate the generated migration's explicit user FK to the synthetic schema.
      await sql.unsafe(migration.replaceAll('"public"."users"', `"${schema}"."users"`));
      await sql`INSERT INTO users VALUES ('user')`;
      await assert.rejects(
        sql`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,requested_at)
      VALUES ('user','account','credential',now())`,
        (error: unknown) => (error as { code?: string }).code === '23502',
      );
      await assert.rejects(
        sql`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,request_id,requested_at,status)
      VALUES ('user','account','credential','request',now(),'periodic')`,
        (error: unknown) => (error as { code?: string }).code === '23514',
      );
      await sql`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,request_id,requested_at,status,completed_at)
      VALUES ('user','account','credential','request',now(),'complete',now())`;
      await sql`INSERT INTO moonboard_logbook_entries(user_id,account_id,entry_id,tick_uuid)
      VALUES ('user','account','entry','deleted-tick')`;
      // Neither table depends on account links, credentials, or live tick rows.
      assert.equal((await sql`SELECT status FROM moonboard_import_jobs`)[0].status, 'complete');
      assert.equal((await sql`SELECT tick_uuid FROM moonboard_logbook_entries`)[0].tick_uuid, 'deleted-tick');
      await sql`DELETE FROM users WHERE id='user'`;
      assert.equal((await sql`SELECT * FROM moonboard_import_jobs`).length, 0);
      assert.equal((await sql`SELECT * FROM moonboard_logbook_entries`).length, 0);
    } finally {
      await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await sql.end();
    }
  },
);
