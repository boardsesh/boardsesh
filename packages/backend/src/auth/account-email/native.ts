import type { ServerResponse } from 'node:http';
import type { DbInstance } from '@boardsesh/db/client';
import {
  accountEmailProof,
  accountEmailProofsEnabled,
  accountEmailRequiredFor,
} from '@boardsesh/db/queries/account-email';
import { users } from '@boardsesh/db/schema/auth';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { eq } from 'drizzle-orm';
import type { CurrentStoreTransaction } from '../current-store/foundation-context';
import { PasswordProofStaleError } from '../human-admission';
import { sendSignInVerification } from './delivery';

export class UnverifiedAccountEmail extends Error {
  constructor(readonly userId: string) {
    super('Email verification required');
  }
}

/** Called under the same user lock that admits the password to token issuance. */
export async function checkPasswordEmail(
  transaction: CurrentStoreTransaction,
  userId: string,
  email: string | undefined,
) {
  if (!accountEmailProofsEnabled()) {
    return;
  }
  const [user] = await transaction
    .select({ email: users.email, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!email || !user || normalizeAccountEmail(email) !== normalizeAccountEmail(user.email)) {
    throw new PasswordProofStaleError();
  }
  const proof = await accountEmailProof(transaction, userId, user.email);
  if (proof?.requiresPasswordReset) {
    throw new PasswordProofStaleError();
  }
  if (accountEmailRequiredFor(user.createdAt) && !proof) {
    throw new UnverifiedAccountEmail(userId);
  }
}

export async function verificationRequired(
  response: ServerResponse,
  database: DbInstance,
  email: string,
  language?: string,
  userId?: string,
) {
  const emailSent = await sendSignInVerification(database, email, language?.slice(0, 64) ?? 'en', userId).catch(
    () => false,
  );
  // Installed clients interpret every 2xx as usable session credentials.
  response.writeHead(403, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ error: 'EmailVerificationRequired', code: 'EMAIL_VERIFICATION_REQUIRED', emailSent }));
}
