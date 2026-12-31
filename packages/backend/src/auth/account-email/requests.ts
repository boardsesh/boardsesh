import type { AccountEmailNotice } from '@boardsesh/email';
import { createHash, randomBytes } from 'node:crypto';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import type { DbInstance } from '@boardsesh/db/client';
import {
  accountEmailOptional,
  accountEmailRequiredFor,
  findAccountHoldersByEmail,
  lockAccountEmailKey,
  recordAccountEmailProof,
} from '@boardsesh/db/queries/account-email';
import {
  accountEmailRequests,
  authEmailVerificationTokens,
  authPasswordRecoveryTokens,
  verificationTokens,
} from '@boardsesh/db/schema/auth';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { VerifiedIdentityPasswordSnapshot } from '../authority/password-verification';
import { bindIdentityAuthority } from '../authority/identity-authority';
import { verificationClock } from '../current-store/verification-receipts';
import type { CurrentStoreTransaction } from '../current-store/foundation-context';
import { registrationEmailHolders } from '../current-store/registration-context';
import { canReplaceAddress, emailAuthority, lockEmailOwner, passwordVersion, replaceAddress } from './identity';

type Request = typeof accountEmailRequests.$inferSelect;
export type EmailResult = { reply: AccountEmailReply; notice?: AccountEmailNotice };
const tokenHash = (token: string) => createHash('sha256').update('account-email-v1:').update(token).digest('hex');
const reply = (status: AccountEmailReply['status']): EmailResult => ({ reply: { status } });
const pending = (userId: string, purpose: Request['purpose']) =>
  and(eq(accountEmailRequests.userId, userId), eq(accountEmailRequests.purpose, purpose));
const sameProof = (left: Date | null, right: Date | null) => left?.getTime() === right?.getTime();

type SendInput = {
  email: string;
  locale: string;
} & (
  | { purpose: 'verify'; userId?: string }
  | {
      purpose: 'change';
      newEmail: string;
      password: VerifiedIdentityPasswordSnapshot;
      actorId?: string;
    }
);

export async function issueAccountEmail(database: DbInstance, input: SendInput): Promise<EmailResult> {
  return database.transaction(async (transaction) => {
    const authority = await emailAuthority(transaction);
    const address = normalizeAccountEmail(input.email);
    const recipient = input.purpose === 'change' ? normalizeAccountEmail(input.newEmail) : address;
    let userId = input.purpose === 'change' ? input.password.userId : input.userId;
    if (userId === undefined) {
      const found = await findAccountHoldersByEmail(transaction, input.email);
      if (found.rows.length !== 1) {
        return reply('sent');
      }
      userId = found.rows[0].id;
    }
    if (input.purpose === 'change') {
      await lockAccountEmailKey(transaction, recipient);
    }
    const owner = await lockEmailOwner(transaction, userId, authority);
    if (!owner || normalizeAccountEmail(owner.email) !== address) {
      return reply(input.purpose === 'verify' && input.userId === undefined ? 'sent' : 'invalid');
    }
    if (input.purpose === 'verify') {
      // Anonymous resend must not replace a voluntary user's signed-in request.
      if (
        input.userId === undefined &&
        accountEmailOptional() &&
        (!owner.version || !accountEmailRequiredFor(owner.createdAt))
      ) {
        return reply('sent');
      }
      if (owner.proofAt) {
        return reply(input.userId === undefined ? 'sent' : 'confirmed');
      }
      const members = await registrationEmailHolders(transaction, address);
      if (members.length !== 1 || members[0].id !== userId) {
        return reply(input.userId === undefined ? 'sent' : 'invalid');
      }
    } else {
      // Before global enforcement only unverified addresses can change. Only
      // someone blocked from signing in can correct an address without a session.
      if (
        accountEmailOptional() &&
        (owner.proofAt !== null || (!input.actorId && !accountEmailRequiredFor(owner.createdAt)))
      ) {
        return reply('invalid');
      }
      if (owner.requiresPasswordReset || (input.actorId ? input.actorId !== userId : owner.proofAt !== null)) {
        return reply('invalid');
      }
      if (!owner.version || owner.version !== passwordVersion(input.password.passwordHash, input.password.generation)) {
        return reply('invalid');
      }
      if (recipient === address || !(await canReplaceAddress(transaction, owner, recipient, authority))) {
        return reply('conflict');
      }
    }
    const now = await verificationClock(transaction);
    const token = randomBytes(32).toString('base64url');
    const record: Request = {
      userId,
      purpose: input.purpose,
      currentEmail: owner.email,
      recipient,
      locale: input.locale,
      tokenHash: tokenHash(token),
      passwordVersion: owner.version,
      proofAt: owner.proofAt,
      issuedAt: new Date(now),
      expiresAt: new Date(now + 60 * 60 * 1000),
    };
    await transaction
      .insert(accountEmailRequests)
      .values(record)
      .onConflictDoUpdate({
        target: [accountEmailRequests.userId, accountEmailRequests.purpose],
        set: record,
      });
    return { reply: { status: 'sent' }, notice: { purpose: input.purpose, recipient, locale: input.locale, token } };
  });
}

export function accountEmailVerificationStatus(database: DbInstance, userId: string): Promise<AccountEmailReply> {
  return readAccountEmail(database, userId, 'verification-status');
}

export function accountEmailSettings(
  database: DbInstance,
  userId: string,
  cancel: boolean,
): Promise<AccountEmailReply> {
  return readAccountEmail(database, userId, cancel ? 'cancel' : 'status');
}

function readAccountEmail(
  database: DbInstance,
  userId: string,
  action: 'verification-status' | 'status' | 'cancel',
): Promise<AccountEmailReply> {
  return database.transaction(async (transaction) => {
    const owner = await lockEmailOwner(transaction, userId, await emailAuthority(transaction));
    if (!owner) {
      return { status: 'invalid' };
    }
    if (action === 'cancel') {
      await transaction.delete(accountEmailRequests).where(pending(userId, 'change'));
      return { status: 'cancelled' };
    }
    if (action === 'verification-status' && owner.proofAt) {
      return { status: 'confirmed', email: owner.email };
    }
    const current = { email: owner.email, hasPassword: !!owner.version };
    if (owner.requiresPasswordReset) {
      return { ...current, status: 'idle', requiresPasswordReset: true };
    }
    const [request] = await transaction.select().from(accountEmailRequests).where(pending(userId, 'change'));
    if (
      request &&
      request.currentEmail === owner.email &&
      request.passwordVersion === owner.version &&
      sameProof(request.proofAt, owner.proofAt) &&
      request.expiresAt.getTime() > Date.now()
    ) {
      return {
        ...current,
        status: action === 'verification-status' ? 'idle' : 'pending',
        pendingEmail: request.recipient,
      };
    }
    return { ...current, status: 'idle' };
  });
}

async function retireOldLinks(transaction: CurrentStoreTransaction, request: Request) {
  const { userId, currentEmail, recipient } = request;
  // Old readers use the address as the identifier. Neither mailbox may carry
  // an outstanding link into its new ownership, even if the address is reused.
  // Legacy identifiers preserve the spelling supplied at issuance. The staged
  // reader strips the reset prefix before normalizing the address.
  const whitespace =
    ' \t\n\r\f\v\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  const mailbox = sql`lower(btrim(regexp_replace(${verificationTokens.identifier}, '^password-reset:', ''), ${whitespace}))`;
  await transaction
    .delete(verificationTokens)
    .where(inArray(mailbox, [currentEmail, recipient].map(normalizeAccountEmail)));
  const outstanding = (tokens: typeof authEmailVerificationTokens | typeof authPasswordRecoveryTokens) =>
    and(eq(tokens.userId, userId), isNull(tokens.consumedAt), isNull(tokens.supersededAt));
  const retired = { supersededAt: sql`clock_timestamp()` };
  await transaction.update(authEmailVerificationTokens).set(retired).where(outstanding(authEmailVerificationTokens));
  await transaction.update(authPasswordRecoveryTokens).set(retired).where(outstanding(authPasswordRecoveryTokens));
}

export async function confirmAccountEmail(database: DbInstance, token: string): Promise<EmailResult> {
  return database.transaction(async (transaction) => {
    const authority = await emailAuthority(transaction);
    const matches = eq(accountEmailRequests.tokenHash, tokenHash(token));
    const [hint] = await transaction.select().from(accountEmailRequests).where(matches);
    if (!hint) {
      return reply('invalid');
    }
    await lockAccountEmailKey(transaction, hint.recipient);
    const owner = await lockEmailOwner(transaction, hint.userId, authority);
    const [request] = await transaction.select().from(accountEmailRequests).where(matches).for('update');
    if (
      !owner ||
      !request ||
      request.currentEmail !== owner.email ||
      request.passwordVersion !== owner.version ||
      !sameProof(request.proofAt, owner.proofAt)
    ) {
      return reply('invalid');
    }
    if (request.expiresAt.getTime() <= (await verificationClock(transaction))) {
      return reply('expired');
    }
    const { purpose, recipient, locale } = request;
    if (purpose === 'change') {
      if (
        !owner.version ||
        owner.requiresPasswordReset ||
        !(await replaceAddress(transaction, owner, recipient, authority))
      ) {
        return reply('conflict');
      }
      await retireOldLinks(transaction, request);
    } else {
      const holders = await registrationEmailHolders(transaction, recipient);
      if (holders.length !== 1 || holders[0].id !== owner.id || owner.proofAt) {
        return reply('invalid');
      }
      if (authority) {
        await bindIdentityAuthority(transaction, authority).verifyEmail(
          owner.id,
          owner.email,
          owner.generation,
          new Date(),
        );
      }
    }
    if (
      !(await recordAccountEmailProof(
        transaction,
        owner.id,
        recipient,
        purpose === 'verify' ? 'confirmation' : 'change',
      ))
    ) {
      throw new Error('Stale account email');
    }
    await transaction.delete(accountEmailRequests).where(eq(accountEmailRequests.userId, owner.id));
    return purpose === 'change' && owner.proofAt
      ? { reply: { status: 'confirmed' }, notice: { purpose: 'alert', recipient: owner.email, locale } }
      : reply('confirmed');
  });
}
