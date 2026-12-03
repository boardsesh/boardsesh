import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';

export type MoonBoardMigrationState =
  | 'pending'
  | 'running'
  | 'retryable'
  | 'needs-attention'
  | 'cancelled'
  | 'complete';
/**
 * Why a request needs attention, when the member can fix it by relinking.
 * credentials_rejected: the companion worker could not sign in with the saved
 * password. credential_unreadable: the saved credentials could not be read.
 * Every other stored error stays internal and reads as null.
 */
export const MOONBOARD_MIGRATION_ATTENTION_REASONS = ['credentials_rejected', 'credential_unreadable'] as const;
export type MoonBoardMigrationAttentionReason = (typeof MOONBOARD_MIGRATION_ATTENTION_REASONS)[number];
export type MoonBoardMigrationStatus = {
  linked: boolean;
  import: {
    requestId: string;
    status: MoonBoardMigrationState;
    requestedAt: string;
    completedAt: string | null;
    /** Set only for needs-attention with an allowlisted error; never raw error text. */
    reason: MoonBoardMigrationAttentionReason | null;
  } | null;
};
/** Only a trusted verifier may supply this identity. Ciphertexts use encryptMoonBoardCredential (MOONBOARD_CREDENTIALS_SECRET), never the shared key. */
export type MoonBoardMigrationAccount = {
  accountId: string;
  username: string;
  encryptedUsername: string;
  encryptedPassword: string;
};
export class MoonBoardMigrationNotLinked extends Error {
  constructor() {
    super('Link a MoonBoard account before requesting an import');
    this.name = 'MoonBoardMigrationNotLinked';
  }
}

async function lockAccount(tx: postgres.TransactionSql, userId: string): Promise<void> {
  // Serializes admission even when the mapping does not exist yet. Workers do
  // not use this lock. Row locks match their commit order: mapping, credential, job.
  await tx`SELECT pg_advisory_xact_lock(hashtext('moonboard-migration-admission'), hashtext(${userId}))`;
  await tx`SELECT id FROM user_board_mappings WHERE user_id=${userId} AND board_type='moonboard' FOR UPDATE`;
  await tx`SELECT id FROM aurora_credentials WHERE user_id=${userId} AND board_type='moonboard' FOR UPDATE`;
}
async function cancelOn(tx: postgres.TransactionSql, userId: string): Promise<void> {
  await tx`UPDATE moonboard_import_jobs SET status='cancelled',owner=NULL,lease_until=NULL,retry_at=NULL,
    last_error=NULL,updated_at=now() WHERE user_id=${userId} AND status NOT IN ('complete','cancelled')`;
}
async function statusOn(
  sql: postgres.Sql | postgres.TransactionSql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  const rows = await sql`SELECT m.board_user_id_text,
    (c.encrypted_username IS NOT NULL AND c.encrypted_password IS NOT NULL) AS has_credentials,
    j.request_id,j.status,j.requested_at::text,j.completed_at::text,
    CASE WHEN j.status='needs-attention' AND j.last_error IN ${sql([...MOONBOARD_MIGRATION_ATTENTION_REASONS])}
      THEN j.last_error END AS reason
    FROM user_board_mappings m
    LEFT JOIN aurora_credentials c ON c.user_id=m.user_id AND c.board_type='moonboard'
    LEFT JOIN moonboard_import_jobs j ON j.user_id=m.user_id AND j.account_id=m.board_user_id_text
    WHERE m.user_id=${userId} AND m.board_type='moonboard'`;
  const row = rows[0];
  return {
    linked: !!(row?.board_user_id_text && row.has_credentials),
    import: row?.request_id
      ? {
          requestId: row.request_id as string,
          status: row.status as MoonBoardMigrationState,
          requestedAt: row.requested_at as string,
          completedAt: row.completed_at as string | null,
          reason: (row.reason ?? null) as MoonBoardMigrationAttentionReason | null,
        }
      : null,
  };
}

/**
 * Linking stores credentials only; it never grants permission to read a logbook, favourites or lists.
 * An account whose import is already complete is linked without them: that import never runs again.
 */
export async function linkMoonBoardMigrationAccount(
  sql: postgres.Sql,
  userId: string,
  account: MoonBoardMigrationAccount,
): Promise<MoonBoardMigrationStatus> {
  if (!account.accountId.trim() || !account.username.trim() || !account.encryptedUsername || !account.encryptedPassword)
    throw new Error('Invalid verified MoonBoard account');
  return sql.begin(async (tx) => {
    await lockAccount(tx, userId);
    // Any credential replacement invalidates uncompleted consent and worker leases.
    await cancelOn(tx, userId);
    await tx`INSERT INTO user_board_mappings(user_id,board_type,board_user_id,board_user_id_text,board_username,linked_at)
      VALUES(${userId},'moonboard',NULL,${account.accountId},${account.username},clock_timestamp())
      ON CONFLICT(user_id,board_type) DO UPDATE SET board_user_id=NULL,
      board_user_id_text=excluded.board_user_id_text,board_username=excluded.board_username,linked_at=excluded.linked_at`;
    const finished = await tx`SELECT 1 FROM moonboard_import_jobs
      WHERE user_id=${userId} AND account_id=${account.accountId} AND status='complete'`;
    if (finished.length) {
      // The completion trigger's rule (moonboard_forget_login_after_import): a finished account keeps no login.
      await tx`DELETE FROM aurora_credentials WHERE user_id=${userId} AND board_type='moonboard'`;
      return statusOn(tx, userId);
    }
    await tx`INSERT INTO aurora_credentials(user_id,board_type,encrypted_username,encrypted_password,sync_status)
      VALUES(${userId},'moonboard',${account.encryptedUsername},${account.encryptedPassword},'active')
      ON CONFLICT(user_id,board_type) DO UPDATE SET encrypted_username=excluded.encrypted_username,
      encrypted_password=excluded.encrypted_password,encrypted_refresh_token=NULL,aurora_user_id=NULL,aurora_token=NULL,
      sync_status='active',sync_error=NULL,last_sync_error=NULL,credential_failure_count=0,
      last_credential_failure_at=NULL,consecutive_failures=0,provider_retry_after_until=NULL,updated_at=now()`;
    return statusOn(tx, userId);
  }) as Promise<MoonBoardMigrationStatus>;
}

/**
 * This is the only operation that admits work: one import of the linked
 * account's logbook, favourites and lists. Repeated active requests reuse the same identity.
 * A finished import is returned as it is, with or without a stored login.
 */
export async function requestMoonBoardMigration(sql: postgres.Sql, userId: string): Promise<MoonBoardMigrationStatus> {
  return sql.begin(async (tx) => {
    await lockAccount(tx, userId);
    const current = await statusOn(tx, userId);
    if (current.import?.status === 'complete') return current;
    const rows = await tx`SELECT m.board_user_id_text AS account_id,
      md5(c.encrypted_username || ':' || c.encrypted_password || ':' || m.linked_at::text) AS credential_version
      FROM user_board_mappings m JOIN aurora_credentials c ON c.user_id=m.user_id AND c.board_type='moonboard'
      WHERE m.user_id=${userId} AND m.board_type='moonboard' AND m.board_user_id_text IS NOT NULL
      AND c.encrypted_username IS NOT NULL AND c.encrypted_password IS NOT NULL`;
    const account = rows[0];
    if (!account) throw new MoonBoardMigrationNotLinked();
    await tx`INSERT INTO moonboard_import_jobs(user_id,account_id,credential_version,request_id,requested_at)
      VALUES(${userId},${account.account_id},${account.credential_version},${randomUUID()},now())
      ON CONFLICT(user_id,account_id) DO UPDATE SET credential_version=excluded.credential_version,
      request_id=excluded.request_id,requested_at=excluded.requested_at,status='pending',owner=NULL,lease_until=NULL,
      attempts=0,retry_at=NULL,last_error=NULL,completed_at=NULL,updated_at=now()
      WHERE moonboard_import_jobs.status IN ('cancelled','needs-attention')`;
    return statusOn(tx, userId);
  }) as Promise<MoonBoardMigrationStatus>;
}
export async function getMoonBoardMigrationStatus(
  sql: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return statusOn(sql, userId);
}
export async function cancelMoonBoardMigration(sql: postgres.Sql, userId: string): Promise<MoonBoardMigrationStatus> {
  return sql.begin(async (tx) => {
    await lockAccount(tx, userId);
    await cancelOn(tx, userId);
    return statusOn(tx, userId);
  }) as Promise<MoonBoardMigrationStatus>;
}
export async function disconnectMoonBoardMigrationAccount(
  sql: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return sql.begin(async (tx) => {
    await lockAccount(tx, userId);
    await cancelOn(tx, userId);
    await tx`DELETE FROM aurora_credentials WHERE user_id=${userId} AND board_type='moonboard'`;
    await tx`DELETE FROM user_board_mappings WHERE user_id=${userId} AND board_type='moonboard'`;
    // Keep durable completion and source receipts across disconnects.
    return { linked: false, import: null };
  }) as Promise<MoonBoardMigrationStatus>;
}
