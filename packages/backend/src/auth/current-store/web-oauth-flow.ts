import { createHash } from 'node:crypto';
import { executeFirstRow } from '@boardsesh/db/client';
import { authSubjectCutoffs, authWebOAuthCommands, authWebOAuthIntents } from '@boardsesh/db/schema/auth';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  AUTH_COMMAND_FUTURE_SKEW_MS,
  AUTH_COMMAND_MAX_AGE_MS,
  AUTH_COMMAND_TIMEOUT_MS,
  WEB_OAUTH_PROTOCOL_VERSION,
  webOAuthIntentReplySchema,
  type WebOAuthCommand,
  type WebOAuthIntentCommand,
  type WebOAuthIntentReply,
  type WebOAuthResolveDenialCode,
} from '@boardsesh/auth-protocol';
import { assertFresh } from './command-context';
import { lockSubjectRow, type CurrentStoreTransaction } from './foundation-context';
import { readNegativeWebOAuthActor, type NegativeWebOAuthActor } from './web-oauth-actor';

export const WEB_OAUTH_INTENT_LIFETIME_MS = 15 * 60_000;
type Intent = typeof authWebOAuthIntents.$inferSelect;

export function digest(parts: readonly string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export function denied<
  Operation extends 'intent' | 'resolve',
  Code extends WebOAuthResolveDenialCode = 'identity_unavailable',
>(operation: Operation, requestId: string, code: Code = 'identity_unavailable' as Code) {
  return {
    webOAuthProtocolVersion: WEB_OAUTH_PROTOCOL_VERSION,
    operation,
    requestId,
    outcome: 'denied',
    code,
  } as const;
}
export async function nowMilliseconds(transaction: CurrentStoreTransaction) {
  const row = await executeFirstRow<{ milliseconds: string | number }>(
    transaction,
    sql`SELECT floor(extract(epoch from clock_timestamp()) * 1000) AS milliseconds`,
  );
  const milliseconds = Number(row?.milliseconds);
  if (!Number.isSafeInteger(milliseconds)) {
    throw new Error('Web OAuth clock unavailable');
  }
  return milliseconds;
}
export async function claim(
  transaction: CurrentStoreTransaction,
  command: Pick<WebOAuthCommand, 'issuedAt' | 'operation' | 'requestId'>,
) {
  const issuedAt = Date.parse(command.issuedAt);
  assertFresh(issuedAt);
  const inserted = await transaction
    .insert(authWebOAuthCommands)
    .values({
      commandHash: digest(['web-oauth-command-v1', command.requestId.toLowerCase()]),
      operation: command.operation,
      issuedAt: new Date(issuedAt),
      expiresAt: new Date(issuedAt + AUTH_COMMAND_MAX_AGE_MS + AUTH_COMMAND_FUTURE_SKEW_MS + AUTH_COMMAND_TIMEOUT_MS),
    })
    .onConflictDoNothing()
    .returning({ commandHash: authWebOAuthCommands.commandHash });
  return inserted.length === 1;
}
export async function captureActor(cookie: string | null, secret: string) {
  try {
    return { actor: await readNegativeWebOAuthActor(cookie, secret), valid: true };
  } catch {
    return { actor: null, valid: false };
  }
}
export async function actorGeneration(transaction: CurrentStoreTransaction, actor: NegativeWebOAuthActor | null) {
  if (!actor) {
    return { valid: true, generation: null };
  }
  const user = await lockSubjectRow(transaction, actor.userId);
  const [cutoff] = await transaction
    .select()
    .from(authSubjectCutoffs)
    .where(eq(authSubjectCutoffs.userId, actor.userId))
    .for('update');
  return { valid: Boolean(user) && !cutoff?.deletedAt, generation: cutoff?.generation ?? 0 };
}
export function sameBinding(before: Intent, after: Intent) {
  return (
    before.intentHash === after.intentHash &&
    before.provider === after.provider &&
    before.flowHash === after.flowHash &&
    before.actorUserId === after.actorUserId &&
    before.actorLineageHash === after.actorLineageHash &&
    before.actorObservedGeneration === after.actorObservedGeneration &&
    before.issuedAt.getTime() === after.issuedAt.getTime() &&
    before.expiresAt.getTime() === after.expiresAt.getTime()
  );
}

export async function insertWebOAuthIntent(
  transaction: CurrentStoreTransaction,
  command: Pick<WebOAuthIntentCommand, 'requestId'> & Pick<WebOAuthIntentCommand['payload'], 'provider' | 'flow'>,
  intentHash: string,
  actor: NegativeWebOAuthActor | null,
  generation: number | null,
): Promise<WebOAuthIntentReply> {
  const { requestId, provider, flow } = command;
  const now = await nowMilliseconds(transaction);
  const expiresAt = new Date(now + WEB_OAUTH_INTENT_LIFETIME_MS);
  const inserted = await transaction
    .insert(authWebOAuthIntents)
    .values({
      intentHash,
      provider,
      flowHash: flow,
      actorUserId: actor?.userId ?? null,
      actorLineageHash: actor?.lineageHash ?? null,
      actorObservedGeneration: generation,
      issuedAt: new Date(now),
      expiresAt,
    })
    .onConflictDoNothing()
    .returning({ intentHash: authWebOAuthIntents.intentHash });
  if (inserted.length !== 1) {
    return denied('intent', requestId, 'replayed');
  }
  return webOAuthIntentReplySchema.parse({
    webOAuthProtocolVersion: WEB_OAUTH_PROTOCOL_VERSION,
    operation: 'intent',
    requestId,
    outcome: 'recorded',
    flow,
    expiresAt: expiresAt.toISOString(),
  });
}

export async function consumeWebOAuthIntent(
  transaction: CurrentStoreTransaction,
  intentHash: string,
): Promise<boolean> {
  const consumed = await transaction
    .update(authWebOAuthIntents)
    .set({ consumedAt: sql`clock_timestamp()` })
    .where(
      and(
        eq(authWebOAuthIntents.intentHash, intentHash),
        isNull(authWebOAuthIntents.consumedAt),
        sql`${authWebOAuthIntents.expiresAt} > clock_timestamp()`,
      ),
    )
    .returning({ intentHash: authWebOAuthIntents.intentHash });
  return consumed.length === 1;
}
