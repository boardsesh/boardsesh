import { createHash } from 'node:crypto';
import type { DbInstance } from '@boardsesh/db/client';
import {
  accountEmailOptional,
  accountEmailRequiredFor,
  findAccountHoldersByEmail,
} from '@boardsesh/db/queries/account-email';
import { sendAccountEmail, type AccountEmailNotice } from '@boardsesh/email';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { checkRateLimitRedis } from '../../utils/redis-rate-limiter';
import { RateLimitError } from '../../utils/rate-limiter';
import { logger } from '../../utils/logger';
import { accountEmailVerificationStatus, issueAccountEmail } from './requests';

export async function limitAccountEmail(email: string, operation: 'verify' | 'change' | 'password' | 'resend') {
  const key = createHash('sha256').update(normalizeAccountEmail(email)).digest('hex');
  await checkRateLimitRedis(key, 'account-email-' + operation, operation === 'password' ? 10 : 5, 15 * 60_000);
}

/** Public replies must not disclose whether a signup needs proof. An anonymous
 * request for an older account cannot spend its signed-in verification budget. */
export async function allowVerificationResend(database: DbInstance, email: string): Promise<boolean> {
  if (!accountEmailOptional()) {
    await limitAccountEmail(email, 'verify');
    return true;
  }
  await limitAccountEmail(email, 'resend');
  const { rows } = await findAccountHoldersByEmail(database, email);
  if (rows.length !== 1 || !accountEmailRequiredFor(rows[0].createdAt)) {
    return false;
  }
  try {
    // Also count actual deliveries against the signup and password-login limit.
    await limitAccountEmail(email, 'verify');
    return true;
  } catch (error) {
    if (error instanceof RateLimitError) {
      return false;
    }
    throw error;
  }
}

export async function deliverNotice(notice: AccountEmailNotice): Promise<boolean> {
  try {
    await sendAccountEmail(notice, process.env.BOARDSESH_WEB_URL || 'https://www.boardsesh.com');
    return true;
  } catch {
    logger.warn('Account email delivery failed', { purpose: notice.purpose });
    return false;
  }
}

export async function sendSignInVerification(database: DbInstance, email: string, locale: string, userId?: string) {
  await limitAccountEmail(email, 'verify');
  const { notice } = await issueAccountEmail(database, { purpose: 'verify', email, locale, userId });
  return notice ? deliverNotice(notice) : false;
}

export async function verifyCurrentEmail(
  database: DbInstance,
  userId: string,
  expectedEmail: string,
  locale: string,
): Promise<AccountEmailReply> {
  // Only charge the signed-in account's inbox. The issuer checks the address
  // and proof again under lock after the Redis call.
  const current = await accountEmailVerificationStatus(database, userId);
  if (!current.email || normalizeAccountEmail(current.email) !== normalizeAccountEmail(expectedEmail)) {
    return { status: 'invalid' };
  }
  if (current.status === 'confirmed') {
    return { status: 'confirmed' };
  }
  await limitAccountEmail(current.email, 'verify');
  const { reply, notice } = await issueAccountEmail(database, {
    purpose: 'verify',
    userId,
    email: current.email,
    locale,
  });
  if (!notice) {
    return reply;
  }
  return (await deliverNotice(notice)) ? reply : { status: 'unavailable' };
}

// The email is already changed. Never turn slow SMTP into a client timeout or
// return an error that invites the user to replay a consumed confirmation.
export async function alertPreviousInbox(notice: AccountEmailNotice) {
  if (!(await deliverNotice(notice))) {
    await new Promise<void>((resolve) => setTimeout(resolve, 30_000).unref());
    await deliverNotice(notice);
  }
}
