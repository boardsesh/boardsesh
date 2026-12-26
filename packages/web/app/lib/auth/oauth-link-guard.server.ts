import 'server-only';
import type { NextAuthOptions } from 'next-auth';
import type { Adapter, AdapterAccount, AdapterUser } from 'next-auth/adapters';
import { getToken, type JWT } from 'next-auth/jwt';
import { NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import {
  accountEmailProofsEnabled,
  lockAccountEmailKey,
  recordAccountEmailProof,
  registrationEmailHolders,
} from '@boardsesh/db/queries/account-email';
import { accounts, users } from '@boardsesh/db/schema/auth';
import type { DbInstance } from '@boardsesh/db/client';
import { providerVerifiedAddress } from './provider-email-proof.server';
import { signInCheck, SignInRefusedError } from './sign-in-check.server';
import {
  isLinkGuardedSignIn,
  isSignInGoodForPartnerConsent,
  readAuthTimeClaim,
} from '@boardsesh/auth-protocol/auth-time';
import { partnerLinkGuardActive } from './partner-link-guard-mode';

/** Named so NextAuth's logs say why the callback failed. It sends the browser to `error=Callback`. */
export class StaleSessionLinkError extends Error {
  constructor() {
    super('Refused to link a provider account into a session that could not approve a partner app.');
    this.name = 'StaleSessionLinkError';
  }
}

type SessionRead = { status: 'none' } | { status: 'read'; token: JWT } | { status: 'unreadable' };
type LinkAccount = NonNullable<Adapter['linkAccount']>;

/**
 * The session NextAuth itself will find on this callback: the configured cookie
 * name (with its chunks), decoded with the configured secret and decoder. Only
 * cookies, never an Authorization header, which NextAuth's callback ignores.
 */
async function readCallbackSession(base: NextAuthOptions, request: NextRequest): Promise<SessionRead> {
  const cookieName = base.cookies?.sessionToken?.name;
  if (!cookieName) {
    return { status: 'unreadable' };
  }
  if (!request.cookies.getAll().some(({ name }) => name.startsWith(cookieName))) {
    return { status: 'none' };
  }
  try {
    // The same cookies and nothing else: getToken would also take a Bearer header.
    const cookiesOnly = new NextRequest(request.url, { headers: { cookie: request.headers.get('cookie') ?? '' } });
    const token = await getToken({
      req: cookiesOnly,
      cookieName,
      secret: base.secret ?? process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET,
      decode: base.jwt?.decode,
    });
    // An expired or undecodable cookie is no session to NextAuth either.
    return token ? { status: 'read', token } : { status: 'none' };
  } catch {
    return { status: 'unreadable' };
  }
}

/**
 * The climber's last password write, read on the primary like every web
 * credential read. Loaded on first use: the route module imports this file, and
 * the database client opens its pool on import.
 */
async function passwordChangedAt(userId: string): Promise<Date | null> {
  const [{ getDb }, schema] = await Promise.all([import('@/app/lib/db/db'), import('@/app/lib/db/schema')]);
  const [password] = await getDb()
    .select({ updatedAt: schema.userCredentials.updatedAt })
    .from(schema.userCredentials)
    .where(eq(schema.userCredentials.userId, userId))
    .limit(1);
  return password?.updatedAt ?? null;
}

/**
 * Request-local options for an OAuth callback in legacy mode.
 *
 * When a callback arrives with a live session and the provider account is not
 * linked yet, NextAuth links it into the session's user and then runs the jwt
 * callback with `user` and `account`, which writes a fresh `auth_time`. Without
 * this guard, a 40-day-old cookie, or one from before a password reset, would
 * buy a new sign-in time, and pass partner consent's 30-day rule, just by
 * linking some Google account the holder controls. Dropping the claim on this
 * request would not be enough: the link itself would stay, and a later plain
 * Google sign-in would then mint a real one.
 *
 * So `linkAccount` refuses a link into a session unless that session's own
 * sign-in could approve a partner app itself: the rule consent applies
 * (`isSignInGoodForPartnerConsent`), known, under 30 days old, made while links
 * were guarded (`link_guarded`), and clearly after the last password write, so
 * neither an old cookie nor one from before a reset can buy a new sign-in time,
 * and a sign-in bought while the guard was off cannot be laundered through a
 * second link once it is on. Nothing else changes: a sign-in with
 * no session cookie, a provider account already linked to this user, and a
 * new account all run as before. Staged mode needs none of this, because its
 * adapter refuses every link and the backend refuses to link into an actor.
 *
 * The guard only matters once partner consent can exist, so it follows the
 * same `PARTNER_OAUTH_MODE` the backend reads, and does nothing while that is
 * `off` (absent, empty or misspelled included). That defers its cost rather than
 * avoiding it: NextAuth re-issues cookies on every use but writes `auth_time`
 * and `link_guarded` only at sign-in, so when the mode turns on every climber
 * must sign in once before linking a provider. The web service needs the
 * variable set whenever the backend's mode leaves `off`.
 */
export async function withSessionLinkGuard(base: NextAuthOptions, request: NextRequest): Promise<NextAuthOptions> {
  if (!partnerLinkGuardActive()) {
    return base;
  }
  // The adapter type is a union of NextAuth's and Auth.js's; both take one account.
  const linkAccount = base.adapter?.linkAccount as unknown as ((account: AdapterAccount) => unknown) | undefined;
  if (!base.adapter || !linkAccount) {
    return base;
  }
  const callbackSession = await readCallbackSession(base, request);
  const guardedLinkAccount = async (account: AdapterAccount) => {
    if (callbackSession.status === 'unreadable') {
      throw new StaleSessionLinkError();
    }
    // NextAuth links into the cookie's user, so a matching user id is that link.
    // Any other link is to a user this callback created or matched by email.
    if (callbackSession.status === 'read' && callbackSession.token.sub === account.userId) {
      const { token } = callbackSession;
      const now = Date.now();
      const signIn = {
        authTimeSeconds: readAuthTimeClaim(token.auth_time, now),
        linkGuarded: isLinkGuardedSignIn(token),
        // Read only for a link into a session, and failing shut: no answer, no link.
        passwordChangedAt: await passwordChangedAt(account.userId).catch(() => {
          throw new StaleSessionLinkError();
        }),
      };
      if (!isSignInGoodForPartnerConsent(signIn, now)) {
        throw new StaleSessionLinkError();
      }
    }
    return linkAccount(account);
  };
  // NextAuth awaits linkAccount, so a refusal fails the callback as a failed write would.
  const adapter: Adapter = { ...base.adapter, linkAccount: guardedLinkAccount as unknown as LinkAccount };
  return { ...base, adapter };
}

// The web database module opens a pool on import. Staged OAuth always writes
// through its backend command and must not open this legacy writer.
async function legacyWriter() {
  const { getDb } = await import('@/app/lib/db/db');
  return getDb();
}

type AccountTransaction = Parameters<Parameters<DbInstance['transaction']>[0]>[0];

/** One transaction of a provider sign-in. It turns the sign-in down with a `SignInRefusedError`. */
function writeAccount<Outcome>(write: (transaction: AccountTransaction) => Promise<Outcome>): Promise<Outcome> {
  return signInCheck('provider_account', async () => (await legacyWriter()).transaction(write));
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
      const holders = await signInCheck('provider_email', async () =>
        registrationEmailHolders(await legacyWriter(), normalizeAccountEmail(email)),
      );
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
      return writeAccount(async (transaction) => {
        await lockAccountEmailKey(transaction, proof.email);
        if ((await registrationEmailHolders(transaction, proof.email)).length) {
          throw new SignInRefusedError('Account email is unavailable');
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
      await writeAccount(async (transaction) => {
        await lockAccountEmailKey(transaction, proof.email);
        const holders = await registrationEmailHolders(transaction, proof.email);
        if (
          holders.length !== 1 ||
          holders[0].id !== account.userId ||
          !(await recordAccountEmailProof(transaction, account.userId, proof.email, proof.provider))
        ) {
          throw new SignInRefusedError('Provider account changed before linking');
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
          await writeAccount(async (transaction) => {
            // Follow the identity writer's lock order when racing an unlink.
            await transaction.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
            const [owner] = await transaction
              .select({ id: accounts.userId })
              .from(accounts)
              .where(and(eq(accounts.provider, proof.provider), eq(accounts.providerAccountId, proof.subject)))
              .for('update');
            if (owner?.id !== userId) {
              throw new SignInRefusedError('Provider account changed before sign-in');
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
