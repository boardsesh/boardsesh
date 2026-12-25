import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/db';
import { accounts, userProfiles, users } from '@/app/lib/db/schema';
import { signInCheck } from './sign-in-check.server';

/** Whether this Google or Apple account is already linked to this climber. */
export async function isProviderAccountLinkedTo(
  account: { provider: string; providerAccountId: string },
  userId: string,
): Promise<boolean> {
  const [linkedAccount] = await signInCheck('provider_account', () =>
    getDb()
      .select({ userId: accounts.userId })
      .from(accounts)
      .where(and(eq(accounts.provider, account.provider), eq(accounts.providerAccountId, account.providerAccountId)))
      .limit(1),
  );
  return linkedAccount?.userId === userId;
}

/** Best-effort: a sign-in goes on when this fails. */
export async function markEmailVerified(userId: string): Promise<void> {
  try {
    await getDb()
      .update(users)
      .set({ emailVerified: new Date() })
      .where(and(eq(users.id, userId), isNull(users.emailVerified)));
  } catch {
    console.warn(JSON.stringify({ event: 'auth_email_verified_write_unavailable' }));
  }
}

/** Best-effort, as NextAuth's own events are: the account exists by now. */
export async function createClimberProfile(userId: string): Promise<void> {
  try {
    await getDb().insert(userProfiles).values({ userId }).onConflictDoNothing();
  } catch {
    console.warn(JSON.stringify({ event: 'auth_profile_create_unavailable' }));
  }
}

type AdapterMethod = (...args: unknown[]) => PromiseLike<unknown>;

/**
 * The same account adapter, with each of its reads and writes run by `signInCheck`:
 * NextAuth logs what a method throws.
 */
export function withSignInChecks<AccountAdapter extends object>(adapter: AccountAdapter): AccountAdapter {
  const methods = Object.entries(adapter) as [string, AdapterMethod][];
  return Object.fromEntries(
    methods.map(([name, method]) => [
      name,
      (...args: unknown[]) => signInCheck('provider_account', () => method(...args)),
    ]),
  ) as AccountAdapter;
}
