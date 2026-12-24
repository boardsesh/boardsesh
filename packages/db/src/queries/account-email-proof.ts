import { eq, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { accountEmailProofs, type EmailProofSource } from '../schema/auth/account-email';
import { users } from '../schema/auth/users';

type Database = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
type Reader = Pick<Database, 'select'>;

function verificationMode(environment: Readonly<Record<string, string | undefined>> = process.env) {
  const mode = environment.ACCOUNT_EMAIL_VERIFICATION || 'legacy';
  if (mode !== 'legacy' && mode !== 'drain' && mode !== 'optional' && mode !== 'required') {
    throw new Error('Invalid ACCOUNT_EMAIL_VERIFICATION');
  }
  return mode;
}

export function accountEmailRequired(): boolean {
  return verificationMode() === 'required';
}

export function accountEmailOptional(): boolean {
  return verificationMode() === 'optional';
}

// During rollback keep recording proof and honoring already issued links.
export function accountEmailProofsEnabled(environment?: Readonly<Record<string, string | undefined>>): boolean {
  return verificationMode(environment) !== 'legacy';
}

/** Registration and an address change must serialize on the same normalized key. */
export async function lockAccountEmailKey(transaction: Pick<Database, 'execute'>, key: string) {
  await transaction.execute(sql`SELECT pg_catalog.pg_advisory_xact_lock(${0x454d4b59}, pg_catalog.hashtext(${key}))`);
}

export async function accountEmailProof(database: Reader, userId: string, email: string) {
  const [proof] = await database.select().from(accountEmailProofs).where(eq(accountEmailProofs.userId, userId));
  if (!proof || proof.email !== normalizeAccountEmail(email)) {
    return null;
  }
  // The first proof establishes who controls this address. A provider cannot
  // vouch for whoever chose an existing password before the inbox was proven.
  return { ...proof, requiresPasswordReset: proof.source === 'apple' || proof.source === 'google' };
}

/** Call inside the identity transaction. Never stamp a replacement address with an older provider claim. */
export async function recordAccountEmailProof(
  transaction: Pick<Database, 'select' | 'insert' | 'update'>,
  userId: string,
  email: string,
  source: EmailProofSource,
): Promise<boolean> {
  const [owner] = await transaction
    .select({ email: users.email, verified: users.emailVerified })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  const key = normalizeAccountEmail(email);
  if (!owner || normalizeAccountEmail(owner.email) !== key) {
    return false;
  }
  const verifiedAt = new Date();
  if (!owner.verified) {
    await transaction.update(users).set({ emailVerified: verifiedAt }).where(eq(users.id, userId));
  }
  const existing = await accountEmailProof(transaction, userId, email);
  // A verification link alone must never reactivate a pre-existing password.
  // First-password confirmation and recovery install a new one atomically.
  if (!existing || (existing.requiresPasswordReset && (source === 'reset' || source === 'first-password'))) {
    const proof = { email: key, source, verifiedAt };
    await transaction
      .insert(accountEmailProofs)
      .values({ userId, ...proof })
      .onConflictDoUpdate({ target: accountEmailProofs.userId, set: proof });
  }
  return true;
}
