import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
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
import { applyGeneratedMigration } from './fixture-tables.js';

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const schema = `moonboard_requests_${randomUUID().replaceAll('-', '')}`;
const sql = url
  ? postgres(url, { max: 4, connection: { search_path: schema, application_name: schema }, onnotice: () => {} })
  : undefined;
const account = {
  accountId: 'verified-string-id',
  username: 'synthetic',
  encryptedUsername: 'cipher-user',
  encryptedPassword: 'cipher-password',
};
before(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`CREATE SCHEMA "${schema}"`);
  await sql.unsafe(`CREATE TABLE users(id text PRIMARY KEY);
    CREATE TABLE user_board_mappings(id bigserial PRIMARY KEY,user_id text REFERENCES users(id),board_type text,
      board_user_id integer,board_user_id_text text,board_username text,linked_at timestamp NOT NULL DEFAULT now(),UNIQUE(user_id,board_type));
    CREATE TABLE aurora_credentials(id bigserial PRIMARY KEY,user_id text REFERENCES users(id),board_type text,
      encrypted_username text,encrypted_password text,encrypted_refresh_token text,aurora_user_id integer,aurora_token text,
      sync_status text, sync_error text,last_sync_error text,credential_failure_count integer DEFAULT 0,
      last_credential_failure_at timestamp,consecutive_failures integer DEFAULT 0,provider_retry_after_until timestamptz,
      last_sync_at timestamp,last_sync_attempt_at timestamp,created_at timestamp NOT NULL DEFAULT now(),
      updated_at timestamp DEFAULT now(),UNIQUE(user_id,board_type));`);
  await applyGeneratedMigration(sql, schema, '_moonboard_oneoff_user_import');
  await applyGeneratedMigration(sql, schema, '_moonboard_list_receipts');
  await applyGeneratedMigration(sql, schema, '_moonboard_forget_login_after_import');
});
beforeEach(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`TRUNCATE moonboard_import_jobs,moonboard_logbook_entries,moonboard_list_receipts,
    moonboard_list_item_receipts,user_board_mappings,aurora_credentials,users CASCADE`);
  await sql`INSERT INTO users VALUES ('user'),('other')`;
});
after(async () => {
  if (!sql) {
    return;
  }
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

const secondAccount = {
  accountId: 'second-account',
  username: 'synthetic-two',
  encryptedUsername: 'cipher-user-2',
  encryptedPassword: 'cipher-password-2',
};
const storedLogins = async () =>
  (await sql!`SELECT user_id,board_type,encrypted_password FROM aurora_credentials ORDER BY user_id,board_type`).map(
    (row) => `${row.user_id}:${row.board_type}:${row.encrypted_password}`,
  );

/**
 * The rule as a query: a stored MoonBoard login whose mapped account has a
 * complete job requested with this very login. Completion must leave none.
 */
const finishedLoginsSurviving = async () =>
  (
    await sql!`SELECT count(*)::int AS count FROM aurora_credentials c
      JOIN user_board_mappings m ON m.user_id=c.user_id AND m.board_type='moonboard'
      JOIN moonboard_import_jobs j ON j.user_id=m.user_id AND j.account_id=m.board_user_id_text AND j.status='complete'
      WHERE c.board_type='moonboard'
        AND md5(c.encrypted_username||':'||c.encrypted_password||':'||m.linked_at::text)=j.credential_version`
  )[0].count as number;
/** Wait until one of this file's sessions is blocked on a row or table lock. */
async function waitForLockWait(): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt++) {
    const waiting = await sql!`SELECT 1 FROM pg_stat_activity
      WHERE application_name=${schema} AND wait_event_type='Lock'`;
    if (waiting.length) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('No session of this test ever waited on a lock');
}

void test(
  'completing the import forgets that login and keeps the link, the job and every receipt',
  options,
  async () => {
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    // Another climber linked to the same MoonBoard account, and another board's login, are left alone.
    await linkMoonBoardMigrationAccount(sql!, 'other', { ...account, encryptedPassword: 'other-cipher' });
    await sql!`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password)
      VALUES ('user','tension','tension-user','tension-password')`;
    const requested = await requestMoonBoardMigration(sql!, 'user');
    await requestMoonBoardMigration(sql!, 'other');
    await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker',lease_until=now()+interval '1 hour'`;
    await sql!`INSERT INTO moonboard_logbook_entries(user_id,account_id,entry_id,tick_uuid)
      VALUES ('user',${account.accountId},'entry','tick')`;
    await sql!`INSERT INTO moonboard_list_receipts(user_id,account_id,list_id,playlist_uuid)
      VALUES ('user',${account.accountId},'list','playlist')`;
    await sql!`INSERT INTO moonboard_list_item_receipts(user_id,account_id,list_item_id,list_id,climb_uuid,angle)
      VALUES ('user',${account.accountId},'item','list','climb',40)`;

    // The import worker marks the job complete.
    const [completed] = await sql!`UPDATE moonboard_import_jobs
      SET status='complete',completed_at=now(),owner=NULL,lease_until=NULL,updated_at=now()
      WHERE user_id='user' AND status='running' AND owner='worker' RETURNING completed_at::text`;

    assert.deepEqual(await storedLogins(), ['other:moonboard:other-cipher', 'user:tension:tension-password']);
    assert.equal(await finishedLoginsSurviving(), 0);
    const [mapping] =
      await sql!`SELECT board_user_id_text,board_username FROM user_board_mappings WHERE user_id='user'`;
    assert.deepEqual({ ...mapping }, { board_user_id_text: account.accountId, board_username: account.username });
    for (const table of ['moonboard_logbook_entries', 'moonboard_list_receipts', 'moonboard_list_item_receipts']) {
      assert.equal((await sql!.unsafe(`SELECT * FROM ${table}`)).length, 1, table);
    }
    assert.deepEqual(await getMoonBoardMigrationStatus(sql!, 'user'), {
      linked: false,
      import: {
        requestId: requested.import!.requestId,
        status: 'complete',
        requestedAt: requested.import!.requestedAt,
        completedAt: completed.completed_at,
        reason: null,
      },
    });
    assert.equal((await getMoonBoardMigrationStatus(sql!, 'other')).linked, true);
  },
);

void test(
  'a login with no DELETE on credentials completes the job under any DateStyle, and the login is still forgotten',
  options,
  async () => {
    const role = `moonboard_worker_${randomUUID().replaceAll('-', '')}`;
    await sql!.unsafe(`CREATE ROLE "${role}" NOLOGIN;
      GRANT USAGE ON SCHEMA "${schema}" TO "${role}";
      GRANT SELECT, UPDATE ON moonboard_import_jobs TO "${role}"`);
    try {
      await linkMoonBoardMigrationAccount(sql!, 'user', account);
      await requestMoonBoardMigration(sql!, 'user');
      await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker'`;
      await assert.rejects(
        sql!.begin(async (tx) => {
          await tx.unsafe(`SET LOCAL ROLE "${role}"`);
          await tx`DELETE FROM aurora_credentials`;
        }),
        (error: unknown) => (error as { code?: string }).code === '42501',
      );
      await sql!.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL ROLE "${role}"`);
        // The generation was computed under ISO; the trigger pins ISO whatever the caller uses.
        await tx.unsafe(`SET LOCAL datestyle = 'SQL, DMY'`);
        const updated = await tx`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()
          WHERE status='running' AND owner='worker' RETURNING user_id`;
        assert.equal(updated.length, 1);
      });
      assert.deepEqual(await storedLogins(), []);
      assert.equal(await finishedLoginsSurviving(), 0);
      assert.equal((await getMoonBoardMigrationStatus(sql!, 'user')).import?.status, 'complete');
    } finally {
      await sql!.unsafe(`DROP OWNED BY "${role}"; DROP ROLE "${role}"`);
    }
  },
);

void test('an old job completing late never deletes a login saved after it was requested', options, async () => {
  // The climber switched to another MoonBoard account while the first import ran.
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  await requestMoonBoardMigration(sql!, 'user');
  await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker' WHERE user_id='user'`;
  await linkMoonBoardMigrationAccount(sql!, 'user', secondAccount);
  // The same account, linked again with a new password while its import ran.
  await linkMoonBoardMigrationAccount(sql!, 'other', account);
  await requestMoonBoardMigration(sql!, 'other');
  await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker' WHERE user_id='other'`;
  await linkMoonBoardMigrationAccount(sql!, 'other', { ...account, encryptedPassword: 'changed-cipher' });

  // Both old jobs are cancelled now; a late write that skips the fence marks them complete anyway.
  await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()`;
  assert.deepEqual(await storedLogins(), ['other:moonboard:changed-cipher', 'user:moonboard:cipher-password-2']);
  assert.deepEqual(await getMoonBoardMigrationStatus(sql!, 'user'), { linked: true, import: null });
  assert.equal((await getMoonBoardMigrationStatus(sql!, 'other')).linked, true);
});

void test('only a change to complete forgets the login', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  await requestMoonBoardMigration(sql!, 'user');
  for (const state of ['running', 'retryable', 'needs-attention', 'pending', 'running', 'cancelled'] as const) {
    await sql!`UPDATE moonboard_import_jobs SET status=${state},updated_at=now()`;
    assert.deepEqual(await storedLogins(), ['user:moonboard:cipher-password'], state);
  }
  await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()`;
  assert.deepEqual(await storedLogins(), []);
  // The same login put back by hand: touching a job that is already complete deletes nothing.
  await sql!`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password)
    VALUES ('user','moonboard',${account.encryptedUsername},${account.encryptedPassword})`;
  await sql!`UPDATE moonboard_import_jobs SET status='complete',updated_at=now()`;
  assert.deepEqual(await storedLogins(), ['user:moonboard:cipher-password']);
});

void test(
  'relinking a finished account keeps no login, and asking again returns the finished import',
  options,
  async () => {
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    const first = await requestMoonBoardMigration(sql!, 'user');
    await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()`;
    const finished = await getMoonBoardMigrationStatus(sql!, 'user');
    assert.equal(finished.linked, false);
    assert.equal(finished.import?.requestId, first.import?.requestId);

    assert.deepEqual(
      await linkMoonBoardMigrationAccount(sql!, 'user', { ...account, encryptedPassword: 'new-cipher' }),
      finished,
    );
    assert.deepEqual(await storedLogins(), []);
    assert.deepEqual(await requestMoonBoardMigration(sql!, 'user'), finished);
    // Unlinking and linking that account again changes nothing either.
    await disconnectMoonBoardMigrationAccount(sql!, 'user');
    assert.deepEqual(await linkMoonBoardMigrationAccount(sql!, 'user', account), finished);
    assert.deepEqual(await requestMoonBoardMigration(sql!, 'user'), finished);
    assert.deepEqual(await storedLogins(), []);
    assert.equal(await finishedLoginsSurviving(), 0);
    assert.equal((await sql!`SELECT * FROM moonboard_import_jobs`).length, 1);
    // A different account still links with its login, ready for its own import.
    assert.deepEqual(await linkMoonBoardMigrationAccount(sql!, 'user', secondAccount), { linked: true, import: null });
    assert.deepEqual(await storedLogins(), ['user:moonboard:cipher-password-2']);
  },
);

void test(
  'a completion that first takes the mapping and credential FOR SHARE forgets the login; a racing cancel waits',
  options,
  async () => {
    await linkMoonBoardMigrationAccount(sql!, 'user', account);
    const requested = await requestMoonBoardMigration(sql!, 'user');
    await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker'`;
    const worker = await sql!.reserve();
    let cancelling: ReturnType<typeof cancelMoonBoardMigration> | undefined;
    try {
      // The admission order, held to commit: mapping, then credential, then the job.
      await worker`BEGIN`;
      await worker`SELECT id FROM user_board_mappings WHERE user_id='user' AND board_type='moonboard' FOR SHARE`;
      await worker`SELECT id FROM aurora_credentials WHERE user_id='user' AND board_type='moonboard' FOR SHARE`;
      // The climber cancels meanwhile; admission queues behind the mapping row.
      cancelling = cancelMoonBoardMigration(sql!, 'user');
      await waitForLockWait();
      const updated = await worker`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()
        WHERE user_id='user' AND status='running' AND owner='worker' RETURNING user_id`;
      assert.equal(updated.length, 1);
      await worker`COMMIT`;
    } catch (error) {
      await worker`ROLLBACK`;
      throw error;
    } finally {
      worker.release();
    }
    const cancelled = await cancelling;
    assert.equal(cancelled.linked, false);
    assert.equal(cancelled.import?.status, 'complete');
    assert.equal(cancelled.import?.requestId, requested.import?.requestId);
    assert.deepEqual(await storedLogins(), []);
    assert.equal(await finishedLoginsSurviving(), 0);
  },
);

void test('cancelling a complete import leaves it complete and deletes nothing', options, async () => {
  await linkMoonBoardMigrationAccount(sql!, 'user', account);
  await requestMoonBoardMigration(sql!, 'user');
  await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now()`;
  await sql!`INSERT INTO moonboard_logbook_entries(user_id,account_id,entry_id,tick_uuid)
    VALUES ('user',${account.accountId},'entry','tick')`;
  // A login put back by hand, so a cancel that wrongly deleted would show.
  await sql!`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password)
    VALUES ('user','moonboard',${account.encryptedUsername},${account.encryptedPassword})`;
  const job = () =>
    sql!`SELECT status,request_id,owner,last_error,completed_at::text,updated_at::text FROM moonboard_import_jobs`;
  const [before] = await job();
  const cancelled = await cancelMoonBoardMigration(sql!, 'user');
  assert.equal(cancelled.import?.status, 'complete');
  assert.deepEqual({ ...(await job())[0] }, { ...before });
  assert.deepEqual(await storedLogins(), ['user:moonboard:cipher-password']);
  assert.equal((await sql!`SELECT * FROM user_board_mappings`).length, 1);
  assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 1);
});

void test(
  'no login with a complete job and its own generation survives, however many jobs complete at once',
  options,
  async () => {
    const climbers = ['a', 'b', 'c', 'd'];
    for (const id of climbers) {
      await sql!`INSERT INTO users VALUES (${id})`;
    }
    for (const id of [...climbers, 'user', 'other']) {
      await linkMoonBoardMigrationAccount(sql!, id, {
        ...account,
        accountId: `account-${id}`,
        encryptedPassword: `cipher-${id}`,
      });
      await requestMoonBoardMigration(sql!, id);
    }
    await sql!`UPDATE moonboard_import_jobs SET status='running',owner='worker'`;
    // One statement completes four jobs, another completes one; one import is still running.
    await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now() WHERE user_id IN ('a','b','c','d')`;
    await sql!`UPDATE moonboard_import_jobs SET status='complete',completed_at=now() WHERE user_id='user'`;
    assert.equal(await finishedLoginsSurviving(), 0);
    assert.deepEqual(await storedLogins(), ['other:moonboard:cipher-other']);
    assert.equal((await sql!`SELECT * FROM user_board_mappings`).length, 6);
  },
);

/** Link fails as `refuse` makes it; the error must carry none of the values the link sent. */
async function failedLink(refuse: string, undo: string): Promise<postgres.PostgresError> {
  await sql!.unsafe(refuse);
  try {
    const failure: unknown = await linkMoonBoardMigrationAccount(sql!, 'user', account).then(
      () => assert.fail('the credential write should fail'),
      (error: unknown) => error,
    );
    assert.ok(failure instanceof postgres.PostgresError);
    for (const sent of [account.accountId, account.username, account.encryptedUsername, account.encryptedPassword]) {
      for (const [field, text] of Object.entries({
        message: failure.message,
        stack: String(failure.stack),
        json: JSON.stringify(failure),
        detail: String(failure.detail),
        where: String(failure.where),
        query: String(failure.query),
        parameters: String(failure.parameters),
      })) {
        assert.equal(text.includes(sent), false, `${field} carries ${sent}`);
      }
    }
    for (const field of ['detail', 'where', 'internal_query', 'hint', 'query', 'parameters'] as const) {
      assert.equal(failure[field], undefined, field);
    }
    // The whole admission rolled back, the mapping write with it.
    assert.equal((await sql!`SELECT 1 FROM user_board_mappings`).length, 0);
    return failure;
  } finally {
    await sql!.unsafe(undo);
  }
}

void test('a failed query throws a database error without the values it was sent', options, async () => {
  // A trigger's own message may hold anything, so only its code leaves.
  const raised = await failedLink(
    `CREATE FUNCTION reject_credential() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'refused %', NEW.encrypted_password; END $$;
    CREATE TRIGGER reject_credential BEFORE INSERT ON aurora_credentials
      FOR EACH ROW EXECUTE FUNCTION reject_credential();`,
    `DROP TRIGGER reject_credential ON aurora_credentials; DROP FUNCTION reject_credential()`,
  );
  assert.deepEqual(
    { code: raised.code, message: raised.message, severity: raised.severity },
    { code: 'P0001', message: 'database error P0001', severity: 'ERROR' },
  );
  // A check violation's detail prints the whole failing row; it stays behind.
  const checked = await failedLink(
    `ALTER TABLE aurora_credentials ADD CONSTRAINT refuse_credential
      CHECK (encrypted_password <> '${account.encryptedPassword}')`,
    `ALTER TABLE aurora_credentials DROP CONSTRAINT refuse_credential`,
  );
  assert.deepEqual(
    {
      code: checked.code,
      message: checked.message,
      constraint: checked.constraint_name,
      table: checked.table_name,
    },
    {
      code: '23514',
      message: 'new row for relation "aurora_credentials" violates check constraint "refuse_credential"',
      constraint: 'refuse_credential',
      table: 'aurora_credentials',
    },
  );
});
