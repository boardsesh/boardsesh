import 'server-only';
import type { Account, NextAuthOptions, Profile } from 'next-auth';
import type { Adapter, AdapterAccount, AdapterUser } from 'next-auth/adapters';
import { and, eq } from 'drizzle-orm';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import {
  accountEmailProofsEnabled,
  lockAccountEmailKey,
  recordAccountEmailProof,
  registrationEmailHolders,
} from '@boardsesh/db/queries/account-email';
import { accounts, users } from '@boardsesh/db/schema/auth';

// The web database module opens a pool on import. Staged OAuth always writes
// through its backend command and must not open this legacy writer.
async function legacyWriter() {
  const { getDb } = await import('@/app/lib/db/db');
  return getDb();
}

/** NextAuth may replace the profile user with an already-linked user's stored
 * email. An assertion for the original provider address cannot verify that one. */
export function providerVerifiedAddress(
  profile: Profile | undefined,
  account: Account,
  email: string | null | undefined,
) {
  const assertion = profile && 'email_verified' in profile ? profile.email_verified : undefined;
  if (
    (account.provider !== 'google' && account.provider !== 'apple') ||
    !account.providerAccountId ||
    profile?.sub !== account.providerAccountId ||
    (assertion !== true && assertion !== 'true') ||
    typeof profile.email !== 'string' ||
    !email ||
    normalizeAccountEmail(profile.email) !== normalizeAccountEmail(email)
  ) {
    return null;
  }
  return {
    provider: account.provider,
    subject: account.providerAccountId,
    email: normalizeAccountEmail(email),
  } as const;
}

/** Request-local, legacy NextAuth only. The session link guard wraps this
 * adapter, so it can still refuse an attempt before any link is written. */
export function withProviderEmailProof(base: NextAuthOptions): NextAuthOptions {
  if (!accountEmailProofsEnabled()) {
    return base;
  }
  let claim: ReturnType<typeof providerVerifiedAddress> = null;
  let linkedHere = false;
  let createdUserId: string | undefined;
  const adapter: Adapter = {
    ...base.adapter,
    async getUserByEmail(email) {
      const holders = await registrationEmailHolders(await legacyWriter(), normalizeAccountEmail(email));
      if (holders.length === 0) {
        return null;
      }
      if (holders.length !== 1 || !base.adapter?.getUser) {
        throw new Error('Account email is unavailable');
      }
      return base.adapter.getUser(holders[0].id);
    },
    async createUser(user: Omit<AdapterUser, 'id'>) {
      const proof = claim;
      if (!proof || normalizeAccountEmail(user.email) !== proof.email) {
        throw new Error('Missing provider email proof');
      }
      return (await legacyWriter()).transaction(async (transaction) => {
        await lockAccountEmailKey(transaction, proof.email);
        if ((await registrationEmailHolders(transaction, proof.email)).length) {
          throw new Error('Account email is unavailable');
        }
        const [created] = await transaction
          .insert(users)
          .values({ email: proof.email, name: user.name, image: user.image })
          .returning();
        createdUserId = created.id;
        return created;
      });
    },
    async linkAccount(account: AdapterAccount) {
      const proof = claim;
      if (!proof || proof.provider !== account.provider || proof.subject !== account.providerAccountId) {
        throw new Error('Missing provider email proof');
      }
      // The adapter lookup is outside this transaction. Check the selected
      // account still uniquely owns the email before attaching a new login.
      await (
        await legacyWriter()
      ).transaction(async (transaction) => {
        await lockAccountEmailKey(transaction, proof.email);
        const holders = await registrationEmailHolders(transaction, proof.email);
        if (
          holders.length !== 1 ||
          holders[0].id !== account.userId ||
          !(await recordAccountEmailProof(transaction, account.userId, proof.email, proof.provider))
        ) {
          throw new Error('Provider account changed before linking');
        }
        await transaction.insert(accounts).values({ ...account, type: 'oauth' });
      });
      linkedHere = true;
    },
  };
  return {
    ...base,
    adapter,
    callbacks: {
      ...base.callbacks,
      async signIn(parameters) {
        const { account, profile, user } = parameters;
        claim = account && providerVerifiedAddress(profile, account, user.email);
        return (await base.callbacks?.signIn?.(parameters)) ?? false;
      },
      async jwt(parameters) {
        const proof = claim;
        const userId = parameters.user?.id;
        if (proof && userId && !linkedHere) {
          await (
            await legacyWriter()
          ).transaction(async (transaction) => {
            // Follow the identity writer's lock order when racing an unlink.
            await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
            const [owner] = await transaction
              .select({ id: accounts.userId })
              .from(accounts)
              .where(and(eq(accounts.provider, proof.provider), eq(accounts.providerAccountId, proof.subject)))
              .for('update');
            if (owner?.id !== userId) {
              throw new Error('Provider account changed before sign-in');
            }
            await recordAccountEmailProof(transaction, userId, proof.email, proof.provider);
          });
        }
        // NextAuth also reports isNewUser when attaching a provider to an
        // existing email. Only an account inserted by this request is new.
        const actual = linkedHere ? { ...parameters, isNewUser: createdUserId === userId } : parameters;
        return base.callbacks?.jwt?.(actual) ?? parameters.token;
      },
    },
  };
}
