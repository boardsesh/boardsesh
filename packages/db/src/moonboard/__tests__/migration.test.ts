import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import postgres from 'postgres';
import { auroraCredentials, userBoardMappings } from '../../schema/auth/mappings.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { applyGeneratedMigration, createStrictTable } from './fixture-tables.js';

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

void test(
  'the forget-login migration deletes exactly the logins of finished accounts and installs a pinned definer trigger',
  { skip: !url },
  async () => {
    const sql = postgres(url!, { max: 1, onnotice: () => {} });
    const schema = `moonboard_forget_${randomUUID().replaceAll('-', '')}`;
    try {
      await sql.unsafe(`CREATE SCHEMA "${schema}"`);
      await sql.unsafe(`SET search_path TO "${schema}"`);
      await sql.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      for (const table of [userBoardMappings, auroraCredentials]) {
        await createStrictTable(sql, table);
      }
      await applyGeneratedMigration(sql, schema, '_moonboard_oneoff_user_import');
      const climbers = ['finished', 'relinked', 'switched', 'running', 'never', 'unmapped'];
      for (const id of climbers) {
        await sql`INSERT INTO users VALUES (${id})`;
      }
      const link = (userId: string, accountId: string) =>
        sql`INSERT INTO user_board_mappings(user_id,board_type,board_user_id_text,board_username)
          VALUES (${userId},'moonboard',${accountId},${userId})`;
      const login = (userId: string, boardType = 'moonboard') =>
        sql`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password)
          VALUES (${userId},${boardType},'cipher-user',${`${userId}-${boardType}`})`;
      const job = (userId: string, accountId: string, status: string) =>
        sql`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,request_id,requested_at,status)
          VALUES (${userId},${accountId},'generation-at-request',${`${userId}-request`},now(),${status})`;
      // Finished: the mapped account's import is complete. Its other board's login stays.
      await link('finished', 'a');
      await login('finished');
      await login('finished', 'tension');
      await job('finished', 'a', 'complete');
      // Finished, then the same account linked again: a complete job is final, so this goes too.
      await link('relinked', 'b');
      await login('relinked');
      await job('relinked', 'b', 'complete');
      // An earlier account finished, but the climber has linked another since.
      await link('switched', 'c2');
      await login('switched');
      await job('switched', 'c1', 'complete');
      await job('switched', 'c2', 'pending');
      // Still importing, never asked, and a login with no mapping at all.
      await link('running', 'd');
      await login('running');
      await job('running', 'd', 'running');
      await link('never', 'e');
      await login('never');
      await login('unmapped');
      await job('unmapped', 'f', 'complete');

      await applyGeneratedMigration(sql, schema, '_moonboard_forget_login_after_import');

      assert.deepEqual(
        (await sql`SELECT encrypted_password FROM aurora_credentials ORDER BY 1`).map((row) => row.encrypted_password),
        ['finished-tension', 'never-moonboard', 'running-moonboard', 'switched-moonboard', 'unmapped-moonboard'],
      );
      assert.equal((await sql`SELECT * FROM user_board_mappings`).length, 5);
      assert.equal((await sql`SELECT * FROM moonboard_import_jobs`).length, 6);

      const [definition] = await sql`SELECT p.prosecdef, p.proconfig, p.proacl::text AS acl
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname=${schema} AND p.proname='moonboard_forget_login_after_import'`;
      assert.equal(definition.prosecdef, true);
      assert.deepEqual(definition.proconfig, ['search_path=public, pg_catalog', 'DateStyle=ISO, MDY']);
      // No EXECUTE for PUBLIC: an entry for PUBLIC starts with '='.
      assert.equal(/(^|[{,])=/.test(definition.acl as string), false);
      const [trigger] = await sql`SELECT pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t
        JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=${schema} AND c.relname='moonboard_import_jobs' AND NOT t.tgisinternal`;
      assert.match(trigger.definition as string, /AFTER UPDATE ON .*moonboard_import_jobs FOR EACH ROW WHEN/);
    } finally {
      await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await sql.end();
    }
  },
);

void test(
  'owned by a non-superuser table owner, the trigger still forgets the login for a role with no DELETE',
  { skip: !url },
  async () => {
    const sql = postgres(url!, { max: 1, onnotice: () => {} });
    const suffix = randomUUID().replaceAll('-', '');
    const schema = `moonboard_owner_${suffix}`;
    const owner = `moonboard_owner_${suffix}`;
    const worker = `moonboard_worker_${suffix}`;
    try {
      await sql.unsafe(`CREATE ROLE "${owner}" NOLOGIN NOSUPERUSER NOBYPASSRLS;
        CREATE ROLE "${worker}" NOLOGIN NOSUPERUSER NOBYPASSRLS;
        CREATE SCHEMA "${schema}" AUTHORIZATION "${owner}"`);
      // Everything below is created, and so owned, by the table owner.
      await sql.unsafe(`SET ROLE "${owner}"; SET search_path TO "${schema}"`);
      await sql.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      for (const table of [userBoardMappings, auroraCredentials]) {
        await createStrictTable(sql, table);
      }
      await applyGeneratedMigration(sql, schema, '_moonboard_oneoff_user_import');
      await applyGeneratedMigration(sql, schema, '_moonboard_forget_login_after_import');
      await sql.unsafe(`GRANT USAGE ON SCHEMA "${schema}" TO "${worker}";
        GRANT SELECT, UPDATE ON moonboard_import_jobs TO "${worker}"`);
      await sql`INSERT INTO users VALUES ('climber')`;
      await sql`INSERT INTO user_board_mappings(user_id,board_type,board_user_id_text,board_username)
        VALUES ('climber','moonboard','account','climber')`;
      await sql`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password)
        VALUES ('climber','moonboard','cipher-user','cipher-password')`;
      await sql`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,request_id,requested_at,status)
        SELECT m.user_id,m.board_user_id_text,
          md5(c.encrypted_username||':'||c.encrypted_password||':'||m.linked_at::text),'request',now(),'running'
        FROM user_board_mappings m JOIN aurora_credentials c ON c.user_id=m.user_id AND c.board_type=m.board_type`;
      const [definer] = await sql`SELECT pg_get_userbyid(p.proowner) AS owner, r.rolsuper, p.prosecdef
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_roles r ON r.oid=p.proowner
        WHERE n.nspname=${schema} AND p.proname='moonboard_forget_login_after_import'`;
      assert.deepEqual({ ...definer }, { owner, rolsuper: false, prosecdef: true });

      await sql.unsafe(`RESET ROLE; SET ROLE "${worker}"`);
      await assert.rejects(
        sql`DELETE FROM aurora_credentials`,
        (error: unknown) => (error as { code?: string }).code === '42501',
      );
      const completed = await sql`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()
        WHERE status='running' RETURNING user_id`;
      assert.equal(completed.length, 1);
      await sql.unsafe('RESET ROLE');
      assert.equal((await sql`SELECT * FROM aurora_credentials`).length, 0);
      assert.equal((await sql`SELECT * FROM user_board_mappings`).length, 1);
    } finally {
      await sql.unsafe('RESET ROLE');
      await sql.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await sql.unsafe(`DROP OWNED BY "${owner}", "${worker}"; DROP ROLE "${worker}"; DROP ROLE "${owner}"`);
      await sql.end();
    }
  },
);
