/**
 * One-time website invitation. Plan prints counts, prepare freezes eligible
 * account/address/message digests, send takes one explicitly bounded batch.
 * Each run reads a fresh standby snapshot. No proof links are issued here.
 */
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { eq, and, desc, exists, gt, isNotNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { z } from 'zod';
import { notificationDevices } from '@boardsesh/db/schema/app';
import {
  accountEmailProofs,
  accountEmailRequests,
  authSubjectCutoffs,
  userCredentials,
  users,
} from '@boardsesh/db/schema/auth';
import { sendEmail } from '@boardsesh/email';
import { deliverInvitations, passwordInvitations } from '../auth/account-email/invitations';
import { PrivateFileError, writePrivateFileExclusively } from '../auth/email-audit/private-file';
import { resolveWorksheetPath } from './account-email-evidence';

const planName = 'audience.json';
const planSchema = z.array(z.string().regex(/^[a-f0-9]{64}$/));
const directory = join(homedir(), 'Private', 'boardsesh-verification-invitations');

type InvitationCommand = { mode: 'plan' } | { mode: 'prepare' } | { mode: 'send'; limit: number };

export function parseInvitationCommand(args: string[]): InvitationCommand {
  if (args.length === 1 && (args[0] === 'plan' || args[0] === 'prepare')) {
    return { mode: args[0] };
  }
  const [mode, option, count] = args;
  if (args.length === 3 && mode === 'send' && option === '--limit' && /^([1-9]|1\d|2[0-5])$/.test(count)) {
    return { mode, limit: Number(count) };
  }
  throw new Error('Expected plan, prepare or send --limit 1..25.');
}

export function checkInvitationDatabase(connection?: string) {
  if (!connection || process.env.DEBUG_SQL === 'true') {
    throw new Error('Missing standby URL or SQL logging enabled.');
  }
  const target = new URL(connection);
  if (
    target.username !== 'boardsesh_homelab_readonly' ||
    target.searchParams.get('target_session_attrs') !== 'standby'
  ) {
    throw new Error('Dedicated standby URL required.');
  }
  return connection;
}

async function readInvitations() {
  const connection = checkInvitationDatabase(process.env.BOARDSESH_READONLY_DATABASE_URL);
  const client = postgres(connection, {
    max: 1,
    connect_timeout: 10,
    target_session_attrs: 'standby',
    debug: false,
    onnotice: () => {},
  });
  try {
    return await drizzle(client).transaction(
      async (tx) => {
        const [guard] = await tx.execute(sql`SELECT current_user, pg_is_in_recovery() as standby,
        current_setting('transaction_read_only') as readonly,
        pg_last_xact_replay_timestamp() >= now() - interval '60 seconds' as fresh`);
        if (
          guard.current_user !== 'boardsesh_homelab_readonly' ||
          guard.standby !== true ||
          guard.readonly !== 'on' ||
          guard.fresh !== true
        ) {
          throw new Error('Fresh read-only standby required.');
        }
        const deviceLocale = tx
          .select({ locale: notificationDevices.locale })
          .from(notificationDevices)
          .where(
            and(
              eq(notificationDevices.userId, users.id),
              eq(notificationDevices.active, true),
              gt(notificationDevices.expiresAt, sql`now()`),
            ),
          )
          .orderBy(desc(notificationDevices.updatedAt), notificationDevices.installationId)
          .limit(1);
        const pending = tx
          .select({ userId: accountEmailRequests.userId })
          .from(accountEmailRequests)
          .where(and(eq(accountEmailRequests.userId, users.id), gt(accountEmailRequests.expiresAt, sql`now()`)));
        const accounts = await tx
          .select({
            id: users.id,
            email: users.email,
            hasPassword: sql<boolean>`${isNotNull(userCredentials.userId)}`,
            deleted: sql<boolean>`${isNotNull(authSubjectCutoffs.deletedAt)}`,
            proofEmail: accountEmailProofs.email,
            outstandingRequest: sql<boolean>`${exists(pending)}`,
            locale: sql<string | null>`(${deviceLocale})`,
          })
          .from(users)
          .leftJoin(userCredentials, eq(users.id, userCredentials.userId))
          .leftJoin(authSubjectCutoffs, eq(users.id, authSubjectCutoffs.userId))
          .leftJoin(accountEmailProofs, eq(users.id, accountEmailProofs.userId))
          .orderBy(users.id);
        return passwordInvitations(accounts);
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  } finally {
    await client.end({ timeout: 5 });
  }
}

export function claimInvitation(folder: string, key: string) {
  try {
    writePrivateFileExclusively(join(folder, key), [new Date().toISOString()], 64);
    return true;
  } catch (error) {
    if (error instanceof PrivateFileError && error.code === 'EXISTS') {
      return false;
    }
    throw error;
  }
}

async function run() {
  const command = parseInvitationCommand(process.argv.slice(2));
  const invitations = await readInvitations();
  const counts = { mode: command.mode, eligible: invitations.length, sent: 0 };
  if (command.mode === 'plan') {
    return counts;
  }
  const plan = join(directory, planName);
  if (command.mode === 'prepare') {
    // Same owner-only directory and no-repository policy as the identity audit.
    const keys = invitations.map(({ key }) => key);
    writePrivateFileExclusively(resolveWorksheetPath(plan), [JSON.stringify(keys)], 8 * 1024 * 1024);
    return counts;
  }
  const folder = lstatSync(directory);
  const file = lstatSync(plan);
  if (
    !folder.isDirectory() ||
    realpathSync(directory) !== directory ||
    folder.uid !== process.getuid?.() ||
    (folder.mode & 0o777) !== 0o700 ||
    !file.isFile() ||
    file.uid !== process.getuid?.() ||
    (file.mode & 0o777) !== 0o600 ||
    process.env.ACCOUNT_EMAIL_VERIFICATION !== 'optional' ||
    process.env.EMAIL_VERIFICATION_ENABLED === 'true' ||
    !process.env.SMTP_USER ||
    !process.env.SMTP_PASSWORD
  ) {
    throw new Error('Check campaign folder, optional policy and mail configuration.');
  }
  const approved = new Set(planSchema.parse(JSON.parse(readFileSync(plan, 'utf8'))));
  counts.sent = await deliverInvitations(
    invitations,
    approved,
    command.limit,
    (key) => claimInvitation(directory, key),
    sendEmail,
  );
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void run()
    .then((counts) => process.stdout.write(JSON.stringify(counts) + '\n'))
    .catch(() => {
      // SMTP and database errors may contain an address or connection details.
      process.stderr.write(
        'Invitation run stopped. Check arguments, standby, private folder and SMTP. Retain all claims.\n',
      );
      process.exitCode = 1;
    });
}
