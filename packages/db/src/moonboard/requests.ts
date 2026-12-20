import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { DrizzleQueryError, and, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { moonboardImportJobs } from '../schema/app/moonboard-sync.js';
import { auroraCredentials, userBoardMappings } from '../schema/auth/mappings.js';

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

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// SQLSTATE classes whose server messages name objects, never values:
// connection, integrity constraints, rollbacks, syntax and access rules,
// resources, object state, operator intervention.
const MESSAGES_WITHOUT_VALUES = new Set(['08', '23', '40', '42', '53', '55', '57']);

type SafePostgresErrorFields = Pick<
  postgres.PostgresError,
  'message' | 'code' | 'severity' | 'constraint_name' | 'table_name' | 'column_name'
>;
// postgres.js builds a PostgresError from the server's fields; its types only declare Error's constructor.
const SafePostgresError = postgres.PostgresError as unknown as new (
  fields: SafePostgresErrorFields,
) => postgres.PostgresError;

/**
 * What a failed query may say outside this module. The values sent here are
 * the encrypted credentials and the MoonBoard username. Drizzle's
 * DrizzleQueryError prints every parameter in its message; the database error
 * under it can print the whole failing row in `detail` (a check or not-null
 * violation), and the row or query in `where`, `internal_query`, `query` and
 * `parameters`. So a database error leaves as a new PostgresError with only
 * its code, severity, constraint, table and column, and its message only when
 * the code's class never puts values in one.
 */
function withoutValues(error: unknown): unknown {
  const failure = error instanceof DrizzleQueryError && error.cause ? error.cause : error;
  if (!(failure instanceof postgres.PostgresError)) {
    return failure;
  }
  const { code, severity, constraint_name, table_name, column_name } = failure;
  return new SafePostgresError({
    message: MESSAGES_WITHOUT_VALUES.has(code.slice(0, 2)) ? failure.message : `database error ${code}`,
    code,
    severity,
    constraint_name,
    table_name,
    column_name,
  });
}

async function failingWithoutValues<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work();
  } catch (error) {
    throw withoutValues(error);
  }
}

/**
 * One admission transaction on the caller's postgres-js client, through Drizzle.
 * `drizzle(client)` replaces the date and time parsers (and the JSON serializers)
 * on the client passed in with pass-through ones, for every later query on it.
 */
function admit<Result>(client: postgres.Sql, work: (db: DrizzleDb) => Promise<Result>): Promise<Result> {
  return failingWithoutValues(() => drizzle(client).transaction((transaction) => work(transaction)));
}

const moonboardMapping = (userId: string) =>
  and(eq(userBoardMappings.userId, userId), eq(userBoardMappings.boardType, 'moonboard'));
const moonboardCredential = (userId: string) =>
  and(eq(auroraCredentials.userId, userId), eq(auroraCredentials.boardType, 'moonboard'));

async function lockAccount(db: DrizzleDb, userId: string): Promise<void> {
  // Serializes admission even when the mapping does not exist yet. Workers do
  // not use this lock. Row locks match their commit order: mapping, credential, job.
  // Raw: Drizzle has no builder for advisory locks.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('moonboard-migration-admission'), hashtext(${userId}))`);
  await db.select({ id: userBoardMappings.id }).from(userBoardMappings).where(moonboardMapping(userId)).for('update');
  await db
    .select({ id: auroraCredentials.id })
    .from(auroraCredentials)
    .where(moonboardCredential(userId))
    .for('update');
}
async function cancelOn(db: DrizzleDb, userId: string): Promise<void> {
  await db
    .update(moonboardImportJobs)
    .set({
      status: 'cancelled',
      owner: null,
      leaseUntil: null,
      retryAt: null,
      lastError: null,
      updatedAt: sql`now()`,
    })
    .where(
      and(eq(moonboardImportJobs.userId, userId), notInArray(moonboardImportJobs.status, ['complete', 'cancelled'])),
    );
}
async function statusOn(db: DrizzleDb, userId: string): Promise<MoonBoardMigrationStatus> {
  const [row] = await db
    .select({
      accountId: userBoardMappings.boardUserIdText,
      hasCredentials: sql<boolean>`(${isNotNull(auroraCredentials.encryptedUsername)} AND ${isNotNull(auroraCredentials.encryptedPassword)})`,
      requestId: moonboardImportJobs.requestId,
      status: moonboardImportJobs.status,
      // Text, as Postgres prints it: callers compare these strings as they are.
      requestedAt: sql<string>`${moonboardImportJobs.requestedAt}::text`,
      completedAt: sql<string | null>`${moonboardImportJobs.completedAt}::text`,
      // Decided in the database, so raw error text never leaves it.
      reason: sql<MoonBoardMigrationAttentionReason | null>`CASE WHEN ${and(
        eq(moonboardImportJobs.status, 'needs-attention'),
        inArray(moonboardImportJobs.lastError, [...MOONBOARD_MIGRATION_ATTENTION_REASONS]),
      )} THEN ${moonboardImportJobs.lastError} END`,
    })
    .from(userBoardMappings)
    .leftJoin(
      auroraCredentials,
      and(eq(auroraCredentials.userId, userBoardMappings.userId), eq(auroraCredentials.boardType, 'moonboard')),
    )
    .leftJoin(
      moonboardImportJobs,
      and(
        eq(moonboardImportJobs.userId, userBoardMappings.userId),
        eq(moonboardImportJobs.accountId, userBoardMappings.boardUserIdText),
      ),
    )
    .where(moonboardMapping(userId));
  return {
    linked: !!(row?.accountId && row.hasCredentials),
    import: row?.requestId
      ? {
          requestId: row.requestId,
          status: row.status as MoonBoardMigrationState,
          requestedAt: row.requestedAt,
          completedAt: row.completedAt,
          reason: row.reason ?? null,
        }
      : null,
  };
}

/**
 * Linking stores credentials only; it never grants permission to read a logbook, favourites or lists.
 * An account whose import is already complete is linked without them: that import never runs again.
 */
export async function linkMoonBoardMigrationAccount(
  client: postgres.Sql,
  userId: string,
  account: MoonBoardMigrationAccount,
): Promise<MoonBoardMigrationStatus> {
  if (
    !account.accountId.trim() ||
    !account.username.trim() ||
    !account.encryptedUsername ||
    !account.encryptedPassword
  ) {
    throw new Error('Invalid verified MoonBoard account');
  }
  return admit(client, async (db) => {
    await lockAccount(db, userId);
    // Any credential replacement invalidates uncompleted consent and worker leases.
    await cancelOn(db, userId);
    await db
      .insert(userBoardMappings)
      .values({
        userId,
        boardType: 'moonboard',
        boardUserId: null,
        boardUserIdText: account.accountId,
        boardUsername: account.username,
        linkedAt: sql`clock_timestamp()`,
      })
      .onConflictDoUpdate({
        target: [userBoardMappings.userId, userBoardMappings.boardType],
        set: {
          boardUserId: null,
          boardUserIdText: sql`excluded.board_user_id_text`,
          boardUsername: sql`excluded.board_username`,
          linkedAt: sql`excluded.linked_at`,
        },
      });
    const finished = await db
      .select({ requestId: moonboardImportJobs.requestId })
      .from(moonboardImportJobs)
      .where(
        and(
          eq(moonboardImportJobs.userId, userId),
          eq(moonboardImportJobs.accountId, account.accountId),
          eq(moonboardImportJobs.status, 'complete'),
        ),
      );
    if (finished.length) {
      // The completion trigger's rule (moonboard_forget_login_after_import): a finished account keeps no login.
      await db.delete(auroraCredentials).where(moonboardCredential(userId));
      return statusOn(db, userId);
    }
    await db
      .insert(auroraCredentials)
      .values({
        userId,
        boardType: 'moonboard',
        encryptedUsername: account.encryptedUsername,
        encryptedPassword: account.encryptedPassword,
        syncStatus: 'active',
      })
      .onConflictDoUpdate({
        target: [auroraCredentials.userId, auroraCredentials.boardType],
        set: {
          encryptedUsername: sql`excluded.encrypted_username`,
          encryptedPassword: sql`excluded.encrypted_password`,
          encryptedRefreshToken: null,
          auroraUserId: null,
          auroraToken: null,
          syncStatus: 'active',
          syncError: null,
          lastSyncError: null,
          credentialFailureCount: 0,
          lastCredentialFailureAt: null,
          consecutiveFailures: 0,
          providerRetryAfterUntil: null,
          updatedAt: sql`now()`,
        },
      });
    return statusOn(db, userId);
  });
}

/**
 * This is the only operation that admits work: one import of the linked
 * account's logbook, favourites and lists. Repeated active requests reuse the same identity.
 * A finished import is returned as it is, with or without a stored login.
 */
export async function requestMoonBoardMigration(
  client: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return admit(client, async (db) => {
    await lockAccount(db, userId);
    const current = await statusOn(db, userId);
    if (current.import?.status === 'complete') {
      return current;
    }
    const [account] = await db
      .select({
        accountId: sql<string>`${userBoardMappings.boardUserIdText}`,
        // The generation migration 0358's trigger recomputes to match a job to its login: keep both in step.
        credentialVersion: sql<string>`md5(${auroraCredentials.encryptedUsername} || ':' || ${auroraCredentials.encryptedPassword} || ':' || ${userBoardMappings.linkedAt}::text)`,
      })
      .from(userBoardMappings)
      .innerJoin(
        auroraCredentials,
        and(eq(auroraCredentials.userId, userBoardMappings.userId), eq(auroraCredentials.boardType, 'moonboard')),
      )
      .where(
        and(
          moonboardMapping(userId),
          isNotNull(userBoardMappings.boardUserIdText),
          isNotNull(auroraCredentials.encryptedUsername),
          isNotNull(auroraCredentials.encryptedPassword),
        ),
      );
    if (!account) {
      throw new MoonBoardMigrationNotLinked();
    }
    await db
      .insert(moonboardImportJobs)
      .values({
        userId,
        accountId: account.accountId,
        credentialVersion: account.credentialVersion,
        requestId: randomUUID(),
        requestedAt: sql`now()`,
      })
      .onConflictDoUpdate({
        target: [moonboardImportJobs.userId, moonboardImportJobs.accountId],
        set: {
          credentialVersion: sql`excluded.credential_version`,
          requestId: sql`excluded.request_id`,
          requestedAt: sql`excluded.requested_at`,
          status: 'pending',
          owner: null,
          leaseUntil: null,
          attempts: 0,
          retryAt: null,
          lastError: null,
          completedAt: null,
          updatedAt: sql`now()`,
        },
        setWhere: inArray(moonboardImportJobs.status, ['cancelled', 'needs-attention']),
      });
    return statusOn(db, userId);
  });
}
export async function getMoonBoardMigrationStatus(
  client: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return failingWithoutValues(() => statusOn(drizzle(client), userId));
}
export async function cancelMoonBoardMigration(
  client: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return admit(client, async (db) => {
    await lockAccount(db, userId);
    await cancelOn(db, userId);
    return statusOn(db, userId);
  });
}
export async function disconnectMoonBoardMigrationAccount(
  client: postgres.Sql,
  userId: string,
): Promise<MoonBoardMigrationStatus> {
  return admit(client, async (db) => {
    await lockAccount(db, userId);
    await cancelOn(db, userId);
    await db.delete(auroraCredentials).where(moonboardCredential(userId));
    await db.delete(userBoardMappings).where(moonboardMapping(userId));
    // Keep durable completion and source receipts across disconnects.
    return { linked: false, import: null };
  });
}
