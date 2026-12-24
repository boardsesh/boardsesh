import { createHash } from 'node:crypto';
import type { DbInstance } from '@boardsesh/db/client';
import { sendAccountEmail, type AccountEmailNotice } from '@boardsesh/email';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { checkRateLimitRedis } from '../../utils/redis-rate-limiter';
import { logger } from '../../utils/logger';
import { accountEmailVerificationStatus, issueAccountEmail } from './requests';

export async function limitAccountEmail(email: string, operation: 'verify' | 'change' | 'password') {
  const key = createHash('sha256').update(normalizeAccountEmail(email)).digest('hex');
  await checkRateLimitRedis(key, 'account-email-' + operation, operation === 'password' ? 10 : 5, 15 * 60_000);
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
