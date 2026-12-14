/**
 * Partner OAuth admin commands. Each acts on exactly the one id you name, and
 * reports what it would do without writing anything unless you add --apply.
 * `--actor` is your own Boardsesh user id, an account with the global admin role:
 * it goes into the audit with the reason.
 *
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts suspend --client-id <id> --actor <your user id> --reason "<shown to the developer>"
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unsuspend --client-id <id> --actor <your user id> --reason "<kept in the audit>"
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts ban --user-id <id> --actor <your user id> --reason "<shown on each app it suspends>"
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unban --user-id <id> --actor <your user id> --reason "<kept with the ban>"
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts verify-email --user-id <id> --actor <your user id> --reason "<kept in the audit>" [--email <address the dry run reported>]
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts revoke-user --user-id <id>
 *   vp exec tsx packages/backend/src/scripts/partner-app-admin.ts set-publisher --client-id <id> --publisher "<shown to climbers>"
 *
 * suspend      Sets `oauth_client.disabled`, which the provider checks on every
 *              authorize, token and revoke call, and records when and why on
 *              the app's policy row. Tokens stay in place, so unsuspend brings
 *              the app back. Other backend instances stop answering its browser
 *              origins within the 60 s origin cache.
 * unsuspend    Clears both again.
 * ban          Bans a developer account from the developer console and, in the
 *              same transaction, suspends every app it owns. Unban lifts the ban
 *              and leaves the apps suspended. Its --user-id is the banned
 *              account's id, even after that account was deleted, or the id of
 *              a new account with the banned address; the report lists every
 *              ban row it lifts.
 * verify-email Marks a developer's current account email as verified for the
 *              developer console, on your word instead of the emailed link: the
 *              proof row a confirmed link leaves, plus an audit row. It binds to
 *              the address the account has now, so a later email change undoes
 *              it. Sends no email; refused for a banned developer. The dry run
 *              names the address; --apply needs it back as --email, exactly,
 *              and is refused if the account's address changed since.
 * revoke-user  Ends every partner connection a climber has, through
 *              public.partner_revoke_user(): generations bumped, connections
 *              revoked, and every token, consent, ancestor, pending code, grant,
 *              consent screen and partner session deleted. The climber's own
 *              first-party sign-ins are untouched.
 * set-publisher Sets the "Made by" name the consent screen shows, under the
 *              same rules registration applies: an app registered before
 *              publishers were recorded, or one whose publisher must be
 *              corrected. Works on a suspended app too.
 *
 * suspend, unsuspend, ban, unban and verify-email are `auth/partner/moderation.ts`,
 * the same functions the admin page (/admin/partner-apps) calls. The page is the
 * primary path and emails the developer; this command line is the fallback and
 * does not.
 *
 * Connects with DATABASE_URL. partner_revoke_user is SECURITY INVOKER, so the
 * login needs UPDATE on users (it locks the climber's row FOR NO KEY UPDATE) and
 * SELECT, UPDATE and DELETE on the oauth_ tables. In production that is the
 * backend service's own login, boardsesh_runtime, which the migration runner's
 * ACL reconcile grants DML on every table and EXECUTE on every routine. Every
 * transaction here asks for READ COMMITTED itself, whatever the role's default,
 * because the function refuses any other isolation.
 */
import { pathToFileURL } from 'node:url';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { closePool, executeFirstRow } from '@boardsesh/db/client';
import {
  oauthAccessToken,
  oauthAppPolicy,
  oauthConnections,
  oauthConsent,
  oauthConsentInteractions,
  oauthGrants,
  oauthRefreshAncestors,
  oauthRefreshToken,
  oauthSession,
  oauthVerification,
  users,
} from '@boardsesh/db/schema/auth';
import {
  banPartnerDeveloper,
  inPartnerAdminTransaction,
  PARTNER_MODERATION_REASON_MAX_LENGTH,
  PartnerModerationError,
  readPartnerApp,
  suspendPartnerApp,
  unbanPartnerDeveloper,
  unsuspendPartnerApp,
  verifyPartnerDeveloperEmail,
  type PartnerModerationDatabase,
} from '../auth/partner/moderation';
import { PartnerRegistrationError, validatePartnerPublisherName } from '../auth/partner/registration-rules';
import { db, type Database } from '../db/client';
import { getPostgresErrorCode } from '../utils/postgres-errors';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type PartnerAdminDatabase = PartnerModerationDatabase;

const MAX_ID_LENGTH = 128;

export const PARTNER_ADMIN_USAGE = `Usage:
  partner-app-admin.ts suspend --client-id <id> --actor <your user id> --reason "<text the developer sees>" [--apply]
  partner-app-admin.ts unsuspend --client-id <id> --actor <your user id> --reason "<text for the audit>" [--apply]
  partner-app-admin.ts ban --user-id <id> --actor <your user id> --reason "<text the developer sees on each app>" [--apply]
  partner-app-admin.ts unban --user-id <banned id, deleted or not, or a new account with its address> --actor <your user id> --reason "<text for the audit>" [--apply]
  partner-app-admin.ts verify-email --user-id <developer id> --actor <your user id> --reason "<text for the audit>" [--email <address the dry run reported> --apply]
  partner-app-admin.ts revoke-user --user-id <id> [--apply]
  partner-app-admin.ts set-publisher --client-id <id> --publisher "<text climbers see>" [--apply]
Without --apply nothing is written.`;

export class PartnerAdminUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PartnerAdminUsageError';
  }
}

type Moderation = { actorUserId: string; reason: string; apply: boolean };

export type PartnerAdminCommand =
  | ({ command: 'suspend' | 'unsuspend'; clientId: string } & Moderation)
  | ({ command: 'ban' | 'unban'; userId: string } & Moderation)
  | ({ command: 'verify-email'; userId: string; email: string | null } & Moderation)
  | { command: 'revoke-user'; userId: string; apply: boolean }
  | { command: 'set-publisher'; clientId: string; publisherName: string; apply: boolean };

const FLAGS_BY_COMMAND = {
  suspend: ['--client-id', '--actor', '--reason'],
  unsuspend: ['--client-id', '--actor', '--reason'],
  ban: ['--user-id', '--actor', '--reason'],
  unban: ['--user-id', '--actor', '--reason'],
  'verify-email': ['--user-id', '--actor', '--reason', '--email'],
  'revoke-user': ['--user-id'],
  'set-publisher': ['--client-id', '--publisher'],
} as const;

/** Flags a dry run may leave out. verify-email's `--email` is required with `--apply`. */
const OPTIONAL_FLAGS: readonly string[] = ['--email'];

const COMMANDS = Object.keys(FLAGS_BY_COMMAND) as ReadonlyArray<keyof typeof FLAGS_BY_COMMAND>;

function isCommand(candidate: string | undefined): candidate is keyof typeof FLAGS_BY_COMMAND {
  return COMMANDS.some((command) => command === candidate);
}

function singleId(value: string, flag: string): string {
  if (value.length === 0 || value.length > MAX_ID_LENGTH || /[\s,*%]/.test(value)) {
    throw new PartnerAdminUsageError(`${flag} takes exactly one id, with no spaces, commas or wildcards.`);
  }
  return value;
}

function moderationReason(raw: string, command: string): string {
  const reason = raw.trim();
  if (reason.length === 0 || reason.length > PARTNER_MODERATION_REASON_MAX_LENGTH) {
    const who = command === 'suspend' || command === 'ban' ? 'the developer sees it' : 'it is kept in the audit';
    throw new PartnerAdminUsageError(
      `--reason must be 1 to ${PARTNER_MODERATION_REASON_MAX_LENGTH} characters; ${who}.`,
    );
  }
  return reason;
}

/** Every value must be given explicitly: no defaults, no lists, no repeated flags. */
export function parsePartnerAdminArguments(argv: readonly string[]): PartnerAdminCommand {
  const [command, ...rest] = argv;
  if (!isCommand(command)) {
    throw new PartnerAdminUsageError(`Unknown command ${JSON.stringify(command ?? '')}.`);
  }
  const allowed: readonly string[] = FLAGS_BY_COMMAND[command];
  const values = new Map<string, string>();
  let apply = false;
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === '--apply') {
      if (apply) {
        throw new PartnerAdminUsageError('--apply is given twice.');
      }
      apply = true;
      continue;
    }
    if (!allowed.includes(flag)) {
      throw new PartnerAdminUsageError(`${command} does not take ${flag}.`);
    }
    if (values.has(flag)) {
      throw new PartnerAdminUsageError(`${flag} is given twice.`);
    }
    const value = rest[index + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PartnerAdminUsageError(`${flag} needs a value.`);
    }
    values.set(flag, value);
    index += 1;
  }
  for (const flag of allowed) {
    if (!values.has(flag) && !OPTIONAL_FLAGS.includes(flag)) {
      throw new PartnerAdminUsageError(`${command} needs ${flag}.`);
    }
  }
  if (command === 'revoke-user') {
    return { command, userId: singleId(values.get('--user-id') as string, '--user-id'), apply };
  }
  if (command === 'set-publisher') {
    const clientId = singleId(values.get('--client-id') as string, '--client-id');
    try {
      return { command, clientId, publisherName: validatePartnerPublisherName(values.get('--publisher')), apply };
    } catch (error) {
      if (error instanceof PartnerRegistrationError) {
        throw new PartnerAdminUsageError(`--publisher: ${error.message}`);
      }
      throw error;
    }
  }
  const moderation: Moderation = {
    actorUserId: singleId(values.get('--actor') as string, '--actor'),
    reason: moderationReason(values.get('--reason') as string, command),
    apply,
  };
  if (command === 'verify-email') {
    const email = values.get('--email') ?? null;
    if (apply && email === null) {
      throw new PartnerAdminUsageError(
        'verify-email --apply needs --email: the address the dry run reported, exactly as shown.',
      );
    }
    return { command, userId: singleId(values.get('--user-id') as string, '--user-id'), email, ...moderation };
  }
  if (command === 'ban' || command === 'unban') {
    return { command, userId: singleId(values.get('--user-id') as string, '--user-id'), ...moderation };
  }
  return { command, clientId: singleId(values.get('--client-id') as string, '--client-id'), ...moderation };
}

export interface PartnerUserRows {
  liveConnections: number;
  accessTokens: number;
  refreshTokens: number;
  consents: number;
  refreshAncestors: number;
  consentScreens: number;
  partnerSessions: number;
  grants: number;
  pendingCodes: number;
}

export interface PartnerUserRevocationReport {
  command: 'revoke-user';
  applied: boolean;
  userId: string;
  before: PartnerUserRows;
  /** Null on a dry run. */
  after: PartnerUserRows | null;
  /** What partner_revoke_user returned: connection rows it bumped. Null on a dry run. */
  connectionsRevoked: number | null;
}

async function countPartnerUserRows(transaction: Transaction, userId: string): Promise<PartnerUserRows> {
  const connectionIds = (
    await transaction
      .select({ id: oauthConnections.id })
      .from(oauthConnections)
      .where(eq(oauthConnections.userId, userId))
  ).map((connection) => connection.id);
  const codeIds =
    connectionIds.length === 0
      ? []
      : (
          await transaction
            .select({ id: oauthGrants.authorizationCodeId })
            .from(oauthGrants)
            .where(inArray(oauthGrants.connectionId, connectionIds))
        ).map((grant) => grant.id);
  return {
    liveConnections: await transaction.$count(
      oauthConnections,
      and(eq(oauthConnections.userId, userId), isNull(oauthConnections.revokedAt)),
    ),
    accessTokens: await transaction.$count(oauthAccessToken, eq(oauthAccessToken.userId, userId)),
    refreshTokens: await transaction.$count(oauthRefreshToken, eq(oauthRefreshToken.userId, userId)),
    consents: await transaction.$count(oauthConsent, eq(oauthConsent.userId, userId)),
    refreshAncestors: await transaction.$count(oauthRefreshAncestors, eq(oauthRefreshAncestors.userId, userId)),
    consentScreens: await transaction.$count(oauthConsentInteractions, eq(oauthConsentInteractions.userId, userId)),
    partnerSessions: await transaction.$count(oauthSession, eq(oauthSession.userId, userId)),
    grants: codeIds.length,
    pendingCodes:
      codeIds.length === 0
        ? 0
        : await transaction.$count(oauthVerification, inArray(oauthVerification.identifier, codeIds)),
  };
}

/**
 * Account-wide partner revocation for one climber, the explicit admin row of
 * the fast path's revocation table. The same function the password trigger calls.
 */
export async function revokePartnerUser(
  database: PartnerAdminDatabase,
  { userId, apply }: { userId: string; apply: boolean },
): Promise<PartnerUserRevocationReport> {
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    const [climber] = await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!climber) {
      throw new PartnerAdminUsageError(`No account has id ${userId}.`);
    }
    const before = await countPartnerUserRows(transaction, userId);
    if (!apply) {
      return { command: 'revoke-user', applied: false, userId, before, after: null, connectionsRevoked: null };
    }
    const result = await executeFirstRow<{ revoked: number }>(
      transaction,
      sql`select public.partner_revoke_user(${userId}) as revoked`,
    );
    return {
      command: 'revoke-user',
      applied: true,
      userId,
      before,
      after: await countPartnerUserRows(transaction, userId),
      connectionsRevoked: result?.revoked ?? 0,
    };
  });
}

export interface PartnerPublisherReport {
  command: 'set-publisher';
  applied: boolean;
  clientId: string;
  name: string | null;
  before: string | null;
  /** The publisher after --apply, or the one --apply would write. */
  after: string;
  /** False when the app already has this publisher. */
  changes: boolean;
}

/**
 * Sets the "Made by" name on one app's policy row. An app with no policy row is
 * refused rather than given one: without a policy row it can gain no connections,
 * and naming its publisher must not change that.
 */
export async function setPartnerAppPublisher(
  database: PartnerAdminDatabase,
  { clientId, publisherName, apply }: { clientId: string; publisherName: string; apply: boolean },
): Promise<PartnerPublisherReport> {
  return inPartnerAdminTransaction(database, apply, async (transaction) => {
    const { app, policy } = await readPartnerApp(transaction, clientId);
    if (!policy) {
      throw new PartnerAdminUsageError(`App ${clientId} has no policy row, so it has no publisher to set.`);
    }
    const changes = policy.publisherName !== publisherName;
    if (apply && changes) {
      await transaction
        .update(oauthAppPolicy)
        .set({ publisherName, updatedAt: new Date() })
        .where(eq(oauthAppPolicy.clientId, clientId));
    }
    return {
      command: 'set-publisher',
      applied: apply && changes,
      clientId,
      name: app.name,
      before: policy.publisherName,
      after: publisherName,
      changes,
    };
  });
}

export function runPartnerAdminCommand(database: PartnerAdminDatabase, command: PartnerAdminCommand) {
  switch (command.command) {
    case 'suspend':
      return suspendPartnerApp(database, command);
    case 'unsuspend':
      return unsuspendPartnerApp(database, command);
    case 'ban':
      return banPartnerDeveloper(database, { ...command, developerUserId: command.userId });
    case 'unban':
      return unbanPartnerDeveloper(database, { ...command, developerUserId: command.userId });
    case 'verify-email':
      return verifyPartnerDeveloperEmail(database, {
        ...command,
        developerUserId: command.userId,
        email: command.email ?? undefined,
      });
    case 'set-publisher':
      return setPartnerAppPublisher(database, command);
    default:
      return revokePartnerUser(database, command);
  }
}

async function main(): Promise<void> {
  let command: PartnerAdminCommand;
  try {
    command = parsePartnerAdminArguments(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${PARTNER_ADMIN_USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    const report = await runPartnerAdminCommand(db, command);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    if (!command.apply) {
      process.stdout.write('Dry run: nothing was written. Add --apply to write.\n');
    }
  } catch (error) {
    // A query error's text carries its parameters: name and database code only.
    const message =
      error instanceof PartnerAdminUsageError || error instanceof PartnerModerationError
        ? error.message
        : `${error instanceof Error ? error.name : 'Error'} (database code ${getPostgresErrorCode(error) ?? 'none'})`;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
