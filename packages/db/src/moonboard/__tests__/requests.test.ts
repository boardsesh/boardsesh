import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import {
  linkMoonBoardMigrationAccount,
  requestMoonBoardMigration,
  getMoonBoardMigrationStatus,
  cancelMoonBoardMigration,
  disconnectMoonBoardMigrationAccount,
  MoonBoardMigrationNotLinked,
} from '../requests.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const schema = `moonboard_requests_${randomUUID().replaceAll('-', '')}`;
const sql = url ? postgres(url, { max: 4, connection: { search_path: schema }, onnotice: () => {} }) : undefined;
const account = {
  accountId: 'verified-string-id',
  username: 'synthetic',
  encryptedUsername: 'cipher-user',
  encryptedPassword: 'cipher-password',
};
before(async () => {
  if (!sql) return;
  await sql.unsafe(`CREATE SCHEMA "${schema}"`);
  await sql.unsafe(`CREATE TABLE users(id text PRIMARY KEY);
    CREATE TABLE user_board_mappings(id bigserial PRIMARY KEY,user_id text REFERENCES users(id),board_type text,
      board_user_id integer,board_user_id_text text,board_username text,linked_at timestamp NOT NULL DEFAULT now(),UNIQUE(user_id,board_type));
    CREATE TABLE aurora_credentials(id bigserial PRIMARY KEY,user_id text REFERENCES users(id),board_type text,
      encrypted_username text,encrypted_password text,encrypted_refresh_token text,aurora_user_id integer,aurora_token text,
      sync_status text, sync_error text,last_sync_error text,credential_failure_count integer DEFAULT 0,
      last_credential_failure_at timestamp,consecutive_failures integer DEFAULT 0,provider_retry_after_until timestamptz,
      updated_at timestamp DEFAULT now(),UNIQUE(user_id,board_type));`);
  const migration = await readFile(
    new URL('../../../drizzle/0356_moonboard_oneoff_user_import.sql', import.meta.url),
    'utf8',
  );
  await sql.unsafe(migration.replaceAll('"public"."users"', `"${schema}"."users"`));
});
beforeEach(async () => {
  if (!sql) return;
  await sql.unsafe(
    'TRUNCATE moonboard_import_jobs,moonboard_logbook_entries,user_board_mappings,aurora_credentials,users CASCADE',
  );
  await sql`INSERT INTO users VALUES ('user'),('other')`;
});
after(async () => {
  if (!sql) return;
  await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await sql.end();
});
const options = { skip: !sql };
void test('link stores verified string identity and encrypted values without creating a job', options, async () => {
  assert.deepEqual(await linkMoonBoardMigrationAccount(sql!, 'user', account), { linked: true, import: null });
  assert.equal((await sql!`SELECT * FROM moonboard_import_jobs`).length, 0);
  const [mapping] = await sql!`SELECT * FROM user_board_mappings`;
  assert.equal(mapping.board_user_id, null);
  assert.equal(mapping.board_user_id_text, account.accountId);
  assert.equal(
    (await sql!`SELECT encrypted_password FROM aurora_credentials`)[0].encrypted_password,
    'cipher-password',
  );
  assert.deepEqual(await getMoonBoardMigrationStatus(sql!, 'other'), { linked: false, import: null });
});
void test(
  'only explicit requests create work; concurrent requests are idempotent with exact credential generation',
  options,
  async () => {
    await assert.rejects(requestMoonBoardMigration(sql!, 'user'), MoonBoardMigrationNotLinked);
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    const [first, repeated] = await Promise.all([
      requestMoonBoardMigration(sql!, 'user'),
      requestMoonBoardMigration(sql!, 'user'),
    ]);
    assert.equal(first.import?.requestId, repeated.import?.requestId);
    assert.equal(first.import?.status, 'pending');
    const [job] = await sql!`SELECT * FROM moonboard_import_jobs`;
    const [generation] =
      await sql!`SELECT md5(c.encrypted_username||':'||c.encrypted_password||':'||m.linked_at::text) AS version
    FROM user_board_mappings m JOIN aurora_credentials c ON c.user_id=m.user_id AND c.board_type=m.board_type`;
    assert.equal(job.credential_version, generation.version);
    assert.ok(job.requested_at);
    assert.equal(JSON.stringify(first).includes('cipher'), false);
    assert.equal(JSON.stringify(first).includes(account.accountId), false);
  },
);
void test('cancel fences running work, clears lease and requires fresh explicit consent', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  const first = await requestMoonBoardMigration(sql!, 'user');
  await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker',lease_until=now()+interval '1 hour'`;
  assert.equal((await cancelMoonBoardMigration(sql!, 'user')).import?.status, 'cancelled');
  const staleCommit = await sql!`UPDATE moonboard_import_jobs SET status='complete' WHERE user_id='user'
    AND request_id=${first.import!.requestId} AND status='running' AND owner='worker' RETURNING *`;
  assert.equal(staleCommit.length, 0);
  const next = await requestMoonBoardMigration(sql!, 'user');
  assert.notEqual(next.import?.requestId, first.import?.requestId);
  const [job] = await sql!`SELECT * FROM moonboard_import_jobs`;
  assert.equal(job.owner, null);
  assert.equal(job.lease_until, null);
});
void test(
  'relink cancels outstanding consent and rotates generation without automatically resuming',
  options,
  async () => {
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    await requestMoonBoardMigration(sql!, 'user');
    const [before] = await sql!`SELECT * FROM moonboard_import_jobs`;
    assert.equal(
      (await linkMoonBoardMigrationAccount(sql!, 'user', { ...account, encryptedPassword: 'new-cipher' })).import
        ?.status,
      'cancelled',
    );
    assert.equal((await sql!`SELECT * FROM moonboard_import_jobs`).length, 1);
    await requestMoonBoardMigration(sql!, 'user');
    const [after] = await sql!`SELECT * FROM moonboard_import_jobs`;
    assert.notEqual(after.credential_version, before.credential_version);
    assert.notEqual(after.request_id, before.request_id);
  },
);
void test(
  'completion and receipts survive disconnect, account switching and relink; complete cannot be requested twice',
  options,
  async () => {
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    const first = await requestMoonBoardMigration(sql!, 'user');
    await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()`;
    await sql!`INSERT INTO moonboard_logbook_entries(user_id,account_id,entry_id,tick_uuid) VALUES('user',${account.accountId},'entry','tick')`;
    assert.deepEqual(await disconnectMoonBoardMigrationAccount(sql!, 'user'), { linked: false, import: null });
    assert.equal((await sql!`SELECT * FROM aurora_credentials`).length, 0);
    await linkMoonBoardMigrationAccount(sql!, 'user', { ...account, accountId: 'other-account' });
    assert.equal((await requestMoonBoardMigration(sql!, 'user')).import?.status, 'pending');
    const restored = await linkMoonBoardMigrationAccount(sql!, 'user', account);
    assert.equal(restored.import?.status, 'complete');
    assert.equal((await requestMoonBoardMigration(sql!, 'user')).import?.requestId, first.import?.requestId);
    assert.equal((await cancelMoonBoardMigration(sql!, 'user')).import?.status, 'complete');
    assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 1);
    assert.equal(
      (await sql!`SELECT status FROM moonboard_import_jobs WHERE account_id='other-account'`)[0].status,
      'cancelled',
    );
  },
);

void test('disconnect revokes running consent and reconnect alone never resumes work', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  const first = await requestMoonBoardMigration(sql!, 'user');
  await sql!`UPDATE moonboard_import_jobs SET status='running',owner='old-worker',lease_until=now()+interval '1 hour'`;
  await disconnectMoonBoardMigrationAccount(sql!, 'user');
  const [job] = await sql!`SELECT * FROM moonboard_import_jobs`;
  assert.equal(job.status, 'cancelled');
  assert.equal(job.owner, null);
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  assert.equal((await getMoonBoardMigrationStatus(sql!, 'user')).import?.status, 'cancelled');
  assert.notEqual((await requestMoonBoardMigration(sql!, 'user')).import?.requestId, first.import?.requestId);
});

void test('status explains needs-attention only with allowlisted reasons, never raw error text', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  assert.equal((await requestMoonBoardMigration(sql!, 'user')).import?.reason, null);
  for (const reason of ['credentials_rejected', 'credential_unreadable'] as const) {
    await sql!`UPDATE moonboard_import_jobs SET status='needs-attention',last_error=${reason}`;
    assert.equal((await getMoonBoardMigrationStatus(sql!, 'user')).import?.reason, reason);
  }
  for (const lastError of [
    'retry_limit_reached',
    'request_invalidated',
    'logbook_credentials_rejected',
    'credentials_rejected ',
    'CREDENTIALS_REJECTED',
    'credentials_rejected: private source detail',
    null,
  ]) {
    await sql!`UPDATE moonboard_import_jobs SET status='needs-attention',last_error=${lastError}`;
    const status = await getMoonBoardMigrationStatus(sql!, 'user');
    assert.equal(status.import?.status, 'needs-attention');
    assert.equal(status.import?.reason, null, String(lastError));
    assert.equal(JSON.stringify(status).includes('private source detail'), false);
  }
  for (const state of ['pending', 'running', 'retryable', 'cancelled', 'complete']) {
    await sql!`UPDATE moonboard_import_jobs SET status=${state},last_error='credentials_rejected'`;
    assert.equal((await getMoonBoardMigrationStatus(sql!, 'user')).import?.reason, null, state);
  }
});
void test('relinking after rejected credentials clears the reason and the next request is fresh', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  const first = await requestMoonBoardMigration(sql!, 'user');
  const [rejected] = await sql!`UPDATE moonboard_import_jobs
    SET status='needs-attention',last_error='credentials_rejected',attempts=1 RETURNING credential_version`;
  assert.equal((await getMoonBoardMigrationStatus(sql!, 'user')).import?.reason, 'credentials_rejected');

  const relinked = await linkMoonBoardMigrationAccount(sql!, 'user', { ...account, encryptedPassword: 'new-cipher' });
  assert.equal(relinked.import?.status, 'cancelled');
  assert.equal(relinked.import?.reason, null);

  const next = await requestMoonBoardMigration(sql!, 'user');
  assert.equal(next.import?.status, 'pending');
  assert.equal(next.import?.reason, null);
  assert.notEqual(next.import?.requestId, first.import?.requestId);
  const [job] = await sql!`SELECT * FROM moonboard_import_jobs`;
  assert.notEqual(job.credential_version, rejected.credential_version);
  assert.equal(job.last_error, null);
  assert.equal(job.attempts, 0);
  assert.equal((await sql!`SELECT * FROM moonboard_import_jobs`).length, 1);
});
