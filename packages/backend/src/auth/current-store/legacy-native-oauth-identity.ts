import { randomUUID } from 'node:crypto';
import { normalizeAccountEmail, soleAccount } from '@boardsesh/auth-protocol/account-email';
import { findAccountHoldersByEmail, lockAccountEmailSnapshot } from '@boardsesh/db/queries/account-email';
import { accounts, users, userProfiles } from '@boardsesh/db/schema/auth';
import { and, eq, isNull } from 'drizzle-orm';
import { identityMirrorMode } from '../authority/mirror-configuration';
import { requireHumanSubjectForIssuance } from '../human-admission';
import { lockEmailKeyForCreation, lockProviderSubject, type CurrentStoreTransaction } from './foundation-context';
import { lockLegacyIdentityWriterManifest } from './identity-writer-gate';
import {
  resolveNativeOAuthDisplayName,
  type NativeOAuthForwardedName,
  type NativeOAuthProvider,
  type VerifiedNativeOAuthIdentity,
} from './native-oauth-identity';
import { assertPreEnforcementManifest } from './pre-enforcement-context';
import { registrationEmailHolders } from './registration-context';

type LegacyNativeOAuthOwner =
  | { status: 'ok'; userId: string; createdAt: Date; created: boolean }
  | { status: 'no_email' }
  | { status: 'conflict' };

/** Resolve only an already verified native provider assertion. The caller issues
 * its credentials in this transaction so an issuance failure rolls back creation. */
export async function resolveLegacyNativeOAuthIdentity(
  transaction: CurrentStoreTransaction,
  provider: NativeOAuthProvider,
  identity: VerifiedNativeOAuthIdentity,
  forwardedName?: NativeOAuthForwardedName,
): Promise<LegacyNativeOAuthOwner> {
  if (identityMirrorMode() === 'on') {
    throw new Error('AUTH_IDENTITY_MIRROR refuses legacy native OAuth writes');
  }
  const manifest = await lockLegacyIdentityWriterManifest(transaction);
  await lockProviderSubject(transaction, provider, identity.sub);
  const providerSubject = and(eq(accounts.provider, provider), eq(accounts.providerAccountId, identity.sub));
  const [linked] = await transaction
    .select({ userId: accounts.userId, createdAt: users.createdAt })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(providerSubject)
    .limit(1);
  if (linked) {
    return { status: 'ok', ...linked, created: false };
  }

  const email = identity.email && normalizeAccountEmail(identity.email);
  if (!email) {
    return { status: 'no_email' };
  }

  // Existing subject sign-ins need no identity mutation. New links and users
  // must move to the reserved writer once the projection is enforced.
  assertPreEnforcementManifest(manifest);
  // Password registration takes this same key before its final ownership check.
  await lockEmailKeyForCreation(transaction, email);
  const holders = await findAccountHoldersByEmail(transaction, email);
  if (holders.kind !== 'none') {
    const matched = identity.emailVerified && soleAccount(holders);
    if (!matched || !(await lockAccountEmailSnapshot(transaction, matched))) {
      return { status: 'conflict' };
    }
    await requireHumanSubjectForIssuance(transaction, matched.id);
    await transaction
      .insert(accounts)
      .values({ userId: matched.id, type: 'oauth', provider, providerAccountId: identity.sub })
      .onConflictDoNothing();
    // Older deployments may insert without taking the subject lock.
    const [persisted] = await transaction
      .select({ userId: accounts.userId })
      .from(accounts)
      .where(providerSubject)
      .limit(1);
    if (persisted?.userId !== matched.id) {
      return { status: 'conflict' };
    }
    if (!matched.emailVerified) {
      await transaction
        .update(users)
        .set({ emailVerified: new Date() })
        .where(and(eq(users.id, matched.id), isNull(users.emailVerified)));
    }
    return { status: 'ok', userId: matched.id, createdAt: matched.createdAt, created: false };
  }

  // Historical whitespace and Unicode can be missed by the indexed legacy
  // lookup. They occupy the key but cannot establish a new provider link.
  if ((await registrationEmailHolders(transaction, email)).length) {
    return { status: 'conflict' };
  }
  const userId = randomUUID();
  const createdAt = new Date();
  await transaction.insert(users).values({
    id: userId,
    email,
    createdAt,
    name: resolveNativeOAuthDisplayName(identity, forwardedName),
    emailVerified: identity.emailVerified ? new Date() : null,
  });
  await transaction.insert(userProfiles).values({ userId }).onConflictDoNothing();
  await transaction.insert(accounts).values({ userId, type: 'oauth', provider, providerAccountId: identity.sub });
  return { status: 'ok', userId, createdAt, created: true };
}
