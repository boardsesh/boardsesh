import { webCredentialProofMode, webCredentialProofSchema } from '@boardsesh/auth-protocol';
import { BROWSER_SESSION_MODE_ENV, parseBrowserSessionMode } from '@boardsesh/auth-protocol/browser-session-mode';
import type { NextAuthOptions } from 'next-auth';
import { randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/nextjs';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import GoogleProvider from 'next-auth/providers/google';
import { oidcStandInWellKnown } from './oidc-stand-in.server';
import AppleProvider from 'next-auth/providers/apple';
import CredentialsProvider from 'next-auth/providers/credentials';
import { getDb } from '@/app/lib/db/db';
import * as schema from '@/app/lib/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { compare } from 'bcryptjs';
import { ABSENT_PASSWORD_HASH } from '@boardsesh/auth-protocol/password-hash';
import { normalizeAccountEmail, soleAccount } from '@boardsesh/auth-protocol/account-email';
import { findAccountsByEmail } from '@boardsesh/db/queries/account-email';
import { nativeOAuthTransferSpentMarker, verifyNativeOAuthTransferToken } from '@/app/lib/auth/native-oauth-transfer';
import { isSecureCookieContext, sessionCookieDomain } from '@/app/lib/auth/secure-cookies';
import { isAllowedAppOrigin } from '@/app/lib/auth/app-origin-allowlist';
import { applyCanonicalAuthUrl } from '@/app/lib/auth/canonical-auth-url';
import { partnerLinkGuardActive } from '@/app/lib/auth/partner-link-guard-mode';
import { admitLegacyWebPasswordGuess } from './guess-limit-client.server';
import { webPasswordMode, AuthBackendUnavailableError } from './password-command-client.server';
import { createNativeTransferCommandClient } from './native-transfer-command-client.server';
import { parseAccountCreationReceipt } from '@boardsesh/analytics';

// Must run before anything below reads NEXTAUTH_URL (the cookie block does, via
// isSecureCookieContext/sessionCookieDomain) and before next-auth resolves the
// origin it builds OAuth redirect URIs from. Without it, a hosted deployment
// with an unset or loopback NEXTAUTH_URL sends users to http://localhost:3000
// after a Google/Apple sign-in (issue #4227).
applyCanonicalAuthUrl();

// How long a JWT-cached profile avatar/name stays authoritative before the
// `jwt` callback re-reads userProfiles. A Settings edit refreshes it instantly
// (the client calls `update()` → `trigger: 'update'`); this TTL is only the
// safety net for changes made elsewhere (another device, a backend avatar
// swap). Long enough that ordinary browsing never re-queries the DB, short
// enough that out-of-band edits still surface within a few minutes.
const PROFILE_CLAIMS_TTL_MS = 5 * 60 * 1000;

/**
 * The cutoff generation a new login is stamped with: 0 when the climber has no
 * cutoff row. Rotations never call this; they keep the login's stamp. A failed
 * read also stamps 0 and lets the sign-in through: generations only rise, so a
 * low stamp can end the cookie sooner but never let it outlive a reset. For a
 * climber whose generation has moved, the backend refuses that cookie, so the
 * emission check answers 401 before any cookie is sent and the sign-in fails.
 * Each failure is reported to Sentry so a run of them (or a web role that
 * lost SELECT on the table) raises an issue instead of quietly failing sign-ins.
 */
async function signInGeneration(userId: string): Promise<number> {
  try {
    const [cutoff] = await getDb()
      .select({ generation: schema.authSubjectCutoffs.generation })
      .from(schema.authSubjectCutoffs)
      .where(eq(schema.authSubjectCutoffs.userId, userId))
      .limit(1);
    return cutoff?.generation ?? 0;
  } catch {
    console.warn(JSON.stringify({ event: 'auth_generation_read_unavailable', phase: 'jwt' }));
    Sentry.captureMessage('auth_generation_read_unavailable', {
      level: 'warning',
      tags: { area: 'auth', phase: 'jwt' },
      fingerprint: ['auth_generation_read_unavailable'],
    });
    return 0;
  }
}

/** Any mode but `legacy` (an unknown value too) takes the generation from a backend proof only. */
function browserSessionModeRequiresProof(): boolean {
  try {
    return parseBrowserSessionMode(process.env[BROWSER_SESSION_MODE_ENV]) !== 'legacy';
  } catch {
    return true;
  }
}

const OAUTH_EMAIL_REQUIRED_ERROR = 'OAuthEmailRequired';
const OAUTH_EMAIL_REQUIRED_REDIRECT = `/auth/error?error=${OAUTH_EMAIL_REQUIRED_ERROR}`;
const OAUTH_TELEMETRY_PROVIDERS = new Set(['google', 'apple']);

function hasUsableEmail(email: string | null | undefined): email is string {
  return typeof email === 'string' && email.trim().length > 0;
}

function reportMissingOAuthEmail(provider: string): void {
  // Keep this a single JSON record so hosted logs can filter by event/provider.
  // The provider is allow-listed because an arbitrary identifier must never be
  // copied from an OAuth callback into telemetry.
  console.warn(
    JSON.stringify({
      event: 'oauth_sign_in_rejected',
      provider: OAUTH_TELEMETRY_PROVIDERS.has(provider) ? provider : 'unknown',
      error_code: OAUTH_EMAIL_REQUIRED_ERROR,
    }),
  );
}

// Build providers array conditionally based on available env vars
const providers: NextAuthOptions['providers'] = [];

/**
 * The browser-session e2e run's stand-in discovery document for a provider
 * (`oidc-stand-in.server.ts`): only on `.boardsesh.test` origins, never on a
 * hosted deployment. Refused anywhere else, where instrumentation.ts stops
 * the boot; here a refused value simply points nowhere.
 */
function providerStandIn(provider: 'google' | 'apple'): { wellKnown: string } | Record<string, never> {
  try {
    const wellKnown = oidcStandInWellKnown(provider);
    return wellKnown ? { wellKnown } : {};
  } catch {
    return {};
  }
}

// Only add Google provider if credentials are configured
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      allowDangerousEmailAccountLinking: true,
      ...providerStandIn('google'),
    }),
  );
}

// Only add Apple provider if credentials are configured
if (process.env.APPLE_ID && process.env.APPLE_SECRET) {
  providers.push(
    AppleProvider({
      clientId: process.env.APPLE_ID,
      clientSecret: process.env.APPLE_SECRET,
      checks: ['pkce', 'state'],
      allowDangerousEmailAccountLinking: true,
      ...providerStandIn('apple'),
    }),
  );
}

// Always add credentials provider
providers.push(
  CredentialsProvider({
    id: 'native-oauth',
    name: 'Native OAuth',
    credentials: {
      transferToken: { label: 'Transfer Token', type: 'text' },
    },
    async authorize(credentials) {
      // Under AUTH_BROWSER_SESSION_MODE=better-auth (or any value but legacy) www
      // refuses this provider (#7596 B4c-web): nothing has called it since
      // 2026-08-15, and a transfer token would otherwise mint a second session.
      if (browserSessionModeRequiresProof()) {
        return null;
      }
      if (!credentials?.transferToken) {
        return null;
      }

      const decoded = verifyNativeOAuthTransferToken(credentials.transferToken);
      if (!decoded) {
        return null;
      }

      // Explicit staging delegates the write. An unavailable backend never falls
      // back to the web login, which is being fenced away from identity tables.
      if (webPasswordMode() === 'backend-staging') {
        const reply = await createNativeTransferCommandClient().claim(credentials.transferToken);
        if (reply.outcome === 'denied') {
          return null;
        }
        // The service may confirm the claim, never restamp the signed source.
        if (
          reply.user.id !== decoded.userId ||
          reply.sourceGeneration !== decoded.generation ||
          JSON.stringify(reply.credentialProof) !== JSON.stringify(decoded.credentialProof)
        ) {
          throw new AuthBackendUnavailableError();
        }
        return {
          ...reply.user,
          nativeOAuthSourceGeneration: reply.sourceGeneration,
          ...(reply.credentialProof ? { webCredentialProof: reply.credentialProof } : {}),
        };
      }

      const db = getDb();
      const users = await db.select().from(schema.users).where(eq(schema.users.id, decoded.userId)).limit(1);

      if (users.length === 0) {
        return null;
      }

      // A transfer token signs in once. The insert is the claim: a second use
      // meets the row the first one wrote and is refused.
      const spentMarker = nativeOAuthTransferSpentMarker(credentials.transferToken);
      if (!spentMarker) {
        return null;
      }
      const claimed = await db
        .insert(schema.verificationTokens)
        .values(spentMarker)
        .onConflictDoNothing()
        .returning({ token: schema.verificationTokens.token });
      if (claimed.length !== 1) {
        return null;
      }

      const user = users[0];
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
        nativeOAuthSourceGeneration: decoded.generation ?? 0,
        ...(decoded.credentialProof ? { webCredentialProof: decoded.credentialProof } : {}),
      };
    },
  }),
);

// Always add email/password credentials provider
providers.push(
  CredentialsProvider({
    name: 'Email',
    credentials: {
      email: { label: 'Email', type: 'email', placeholder: 'your@email.com' },
      password: { label: 'Password', type: 'password' },
    },
    async authorize(credentials, request) {
      if (!credentials?.email || !credentials?.password) {
        return null;
      }

      // An unknown address, an account with no password (OAuth only), an
      // address several accounts share in different capitals and a wrong
      // password must take the same time to reject, or the answer tells a
      // caller which addresses have accounts. So every path makes this one
      // query and then one bcrypt comparison at the stored cost.
      const found = await findAccountsByEmail(getDb(), credentials.email);
      const admission = await admitLegacyWebPasswordGuess({
        email: credentials.email,
        accounts: found.rows,
        cookieHeader: request?.headers?.cookie,
      });
      try {
        const candidates = found.rows.flatMap((account) =>
          account.passwordHash === null ? [] : [{ ...account, passwordHash: account.passwordHash }],
        );
        if (candidates.length === 0) {
          await compare(credentials.password, ABSENT_PASSWORD_HASH);
          await admission.settle('rejected');
          return null;
        }
        // Several rows can store the very same text. The password decides, as
        // native sign-in's bounded match does: exactly one of them must accept it.
        const accepted = await Promise.all(
          candidates.map((candidate) => compare(credentials.password, candidate.passwordHash)),
        );
        const matched = candidates.filter((_candidate, index) => accepted[index]);
        if (matched.length !== 1) {
          await admission.settle('rejected');
          return null;
        }
        await admission.settle('accepted');
        const [account] = matched;

        return {
          id: account.id,
          email: account.email,
          name: account.name,
          image: account.image,
        };
      } finally {
        await admission.settle('no_verdict');
      }
    },
  }),
);

// Apple Sign-In posts its callback cross-origin (response_mode=form_post),
// so verification cookies need SameSite=None (which requires Secure).
// We override callbackUrl, state, nonce, and pkceCodeVerifier cookies for this reason.
//
// INTENTIONAL, REVIEWED: these four short-lived OAuth-flow cookies carry
// SameSite=None on the shared `.boardsesh.com` scope. They are NOT the login —
// they hold only in-flight CSRF/PKCE/nonce state consumed within a single OAuth
// round-trip, and each requires Secure. The session token itself stays
// SameSite=Lax (see the sessionToken block below); None is confined to these
// transient flow cookies so the actual login is never sent cross-site.
const useSecureCookies = isSecureCookieContext();

// Shared parent domain so the session (and the OAuth-flow cookies) are readable
// on every *.boardsesh.com subdomain — www.boardsesh.com sets the login, and the
// standalone Expo-web app at app.boardsesh.com reads it cross-origin. The domain
// is derived from the actual serving host (sessionCookieDomain): only the
// production www/apex host gets `.boardsesh.com`; localhost, Vercel previews
// (*.vercel.app would reject the Domain outright), and homelab preview hosts
// all stay host-only. Override with AUTH_COOKIE_DOMAIN if the parent domain
// ever differs from the prod default.
//
// SECURITY: with a `.boardsesh.com` Domain the session cookie is sent to *every*
// subdomain (kiosk, embed previews, `{N}.app.boardsesh.com`, any future
// subdomain), not just www + app. Any subdomain we serve can therefore read the
// logged-in user's HttpOnly session — keep untrusted/third-party content off
// *.boardsesh.com hosts.
const cookieDomain = sessionCookieDomain();

type AccountAdapter = ReturnType<typeof DrizzleAdapter>;

/**
 * NextAuth links a Google or Apple sign-in to the account its email names, and
 * creates an account when none does. Both follow the BA-02 address rule: the
 * account storing the address exactly, else the one storing it in other
 * capitals. An address several accounts share names nobody, and creating
 * another account for it is refused, so a provider sign-in never adds to a
 * shared address. New accounts store the normalized form.
 */
function withAccountEmailRule(adapter: AccountAdapter): AccountAdapter {
  return {
    ...adapter,
    async getUserByEmail(email) {
      const account = soleAccount(await findAccountsByEmail(getDb(), email));
      if (!account) {
        return null;
      }
      if (!adapter.getUser) {
        throw new Error('The account adapter cannot read users');
      }
      return adapter.getUser(account.id);
    },
    async createUser(user) {
      if ((await findAccountsByEmail(getDb(), user.email)).kind !== 'none') {
        throw new Error('An account already holds this email address');
      }
      if (!adapter.createUser) {
        throw new Error('The account adapter cannot create users');
      }
      return adapter.createUser({ ...user, email: normalizeAccountEmail(user.email) });
    },
  };
}

export const authOptions: NextAuthOptions = {
  adapter: withAccountEmailRule(
    DrizzleAdapter(getDb(), {
      usersTable: schema.users,
      accountsTable: schema.accounts,
      sessionsTable: schema.sessions,
      verificationTokensTable: schema.verificationTokens,
    }),
  ),
  providers,
  cookies: {
    // The session token is the login itself. SameSite=Lax (NOT None) is correct
    // here: app.boardsesh.com and www.boardsesh.com are the same SITE
    // (registrable domain boardsesh.com), so Lax cookies ARE sent on
    // cross-subdomain requests — no need for the weaker SameSite=None. `secure`
    // stays true in secure contexts and the `__Secure-` prefix (which permits a
    // Domain attribute) is kept so the name still matches what getToken reads.
    sessionToken: {
      name: `${useSecureCookies ? '__Secure-' : ''}next-auth.session-token`,
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: useSecureCookies,
        domain: cookieDomain,
      },
    },
    callbackUrl: {
      name: `${useSecureCookies ? '__Secure-' : ''}next-auth.callback-url`,
      options: {
        httpOnly: true,
        sameSite: useSecureCookies ? 'none' : 'lax',
        path: '/',
        secure: useSecureCookies,
        domain: cookieDomain,
      },
    },
    state: {
      name: `${useSecureCookies ? '__Secure-' : ''}next-auth.state`,
      options: {
        httpOnly: true,
        sameSite: useSecureCookies ? 'none' : 'lax',
        path: '/',
        secure: useSecureCookies,
        domain: cookieDomain,
      },
    },
    nonce: {
      name: `${useSecureCookies ? '__Secure-' : ''}next-auth.nonce`,
      options: {
        httpOnly: true,
        sameSite: useSecureCookies ? 'none' : 'lax',
        path: '/',
        secure: useSecureCookies,
        domain: cookieDomain,
      },
    },
    pkceCodeVerifier: {
      name: `${useSecureCookies ? '__Secure-' : ''}next-auth.pkce.code_verifier`,
      options: {
        httpOnly: true,
        sameSite: useSecureCookies ? 'none' : 'lax',
        path: '/',
        secure: useSecureCookies,
        domain: cookieDomain,
      },
    },
  },
  session: {
    strategy: 'jwt', // Required for credentials provider
  },
  pages: {
    signIn: '/auth/login',
    verifyRequest: '/auth/verify-request',
    error: '/auth/error',
    // Replace NextAuth's built-in GET /api/auth/signout confirmation page. Its
    // form POSTs only a CSRF token, which the identity-guarded signout route now
    // rejects with 400. This page drives the guarded sign-out sequence instead.
    signOut: '/auth/signout',
  },
  callbacks: {
    async redirect({ url, baseUrl }) {
      // Mirror NextAuth's default resolution (relative → baseUrl-prefixed;
      // same-origin → as-is; anything else → baseUrl) and ADDITIONALLY allow the
      // standalone Expo-web app's own origin. Without this, a sign-in/sign-out
      // started on app.boardsesh.com passes a cross-origin `callbackUrl`, which
      // the default callback would coerce to the www base origin — and the app's
      // sign-out confirmation (which compares the returned URL's origin+path to
      // its own app-origin callback) would then mismatch and throw. Restricted
      // to the same anchored app allow-list the CORS layer uses, so every other
      // cross-origin URL still collapses to baseUrl (open-redirect guard).
      if (url.startsWith('/')) {
        return `${baseUrl}${url}`;
      }
      try {
        // Compare origins, not the raw baseUrl string. baseUrl mirrors
        // NEXTAUTH_URL verbatim and may carry a trailing slash or path, so a
        // literal `targetOrigin === baseUrl` check misses a genuine same-origin
        // redirect and strips it to the base. `new URL(baseUrl).origin` is
        // scheme+host only, matching what `new URL(url).origin` returns.
        const baseOrigin = new URL(baseUrl).origin;
        const targetOrigin = new URL(url).origin;
        if (targetOrigin === baseOrigin) {
          return url;
        }
        if (isAllowedAppOrigin(targetOrigin)) {
          return url;
        }
      } catch {
        // Unparseable URL falls through to the safe baseUrl default.
      }
      return baseUrl;
    },
    async signIn({ user, account, profile }) {
      // Retain stored identities and sessions, but accept no new Facebook login or link.
      if (account?.provider === 'facebook') {
        return false;
      }
      // OAuth providers - allow sign in (emails are pre-verified by provider)
      // Skip native-oauth (transfer token flow) — email is already verified
      if (account?.provider !== 'credentials' && account?.provider !== 'native-oauth') {
        // NextAuth runs this callback before its adapter creates or links an
        // OAuth user. Rejecting here prevents a provider profile with no email
        // from reaching either this callback's verification update or the
        // adapter's users insert (users.email is intentionally NOT NULL).
        // For an already-linked account NextAuth supplies the stored user here,
        // so providers that omit email on later callbacks continue to work.
        if (!hasUsableEmail(user.email)) {
          reportMissingOAuthEmail(account?.provider ?? 'unknown');
          return OAUTH_EMAIL_REQUIRED_REDIRECT;
        }

        // Native rejects an unverified email claim for an existing account.
        // Older iOS clients then try this browser flow, so it must require the
        // same ownership proof before NextAuth's automatic email linking.
        // A persisted provider subject remains authoritative even when its
        // current profile omits or changes its verified-email assertion.
        const emailVerifiedAssertion = profile && 'email_verified' in profile ? profile.email_verified : undefined;
        const verifiedEmailClaim =
          (account?.provider === 'google' || account?.provider === 'apple') &&
          (emailVerifiedAssertion === true || emailVerifiedAssertion === 'true');
        // Require stable proof even if the address is currently free: a
        // registration can commit before NextAuth's later adapter lookup.
        if (!verifiedEmailClaim) {
          if (!account?.providerAccountId) {
            return false;
          }
          const [linkedAccount] = await getDb()
            .select({ userId: schema.accounts.userId })
            .from(schema.accounts)
            .where(
              and(
                eq(schema.accounts.provider, account.provider),
                eq(schema.accounts.providerAccountId, account.providerAccountId),
              ),
            )
            .limit(1);
          if (!linkedAccount || linkedAccount.userId !== user.id) {
            return false;
          }
        }

        // Mark email as verified if not already (provider already verified it)
        if (user.id) {
          try {
            const db = getDb();
            await db
              .update(schema.users)
              .set({ emailVerified: new Date() })
              .where(and(eq(schema.users.id, user.id), isNull(schema.users.emailVerified)));
          } catch (error) {
            // Best-effort — don't block sign-in if this fails
            console.warn('Failed to mark email as verified during OAuth sign-in:', error);
          }
        }
        return true;
      }

      // Native OAuth transfer tokens — already authenticated, allow through
      if (account?.provider === 'native-oauth') {
        return true;
      }

      // For credentials, check if email is verified
      if (!user.email) {
        return false;
      }

      // By the ID authorize proved, never by address: another account can
      // share this address in different capitals or even as the same text.
      const db = getDb();
      const existingUser = await db.select().from(schema.users).where(eq(schema.users.id, user.id)).limit(1);

      // Check if email verification is enabled (disabled by default until Fastmail auth is set up)
      const emailVerificationEnabled = process.env.EMAIL_VERIFICATION_ENABLED === 'true';
      if (emailVerificationEnabled && existingUser.length > 0 && !existingUser[0].emailVerified) {
        // Redirect to verification page with error
        return '/auth/verify-request?error=EmailNotVerified';
      }

      return true;
    },
    async session({ session, token }) {
      session.authGeneration = token.gen ?? 0;
      if (typeof token.authSessionId === 'string' && token.authSessionId) {
        session.authSessionId = token.authSessionId;
      }
      if (
        token.nativeOAuthCreationProof?.authSessionId === token.authSessionId &&
        token.nativeOAuthCreationProof?.accountCreation.userId === token.sub
      ) {
        session.nativeOAuthCreationProof = token.nativeOAuthCreationProof;
      }
      // Include user ID in session from JWT
      if (session?.user && token?.sub) {
        session.user.id = token.sub;

        // Custom avatar/display name come off the JWT, which the `jwt` callback
        // keeps fresh (sign-in, Settings `update()`, or a TTL refresh) — so a
        // session read no longer runs a userProfiles DB query on every call.
        if (token.profileAvatarUrl) {
          session.user.image = token.profileAvatarUrl;
        }
        if (token.profileDisplayName) {
          session.user.name = token.profileDisplayName;
        }
      }
      return session;
    },
    async jwt({ token, user, trigger, account, isNewUser }) {
      if (user && account?.provider === 'facebook') {
        throw new Error('Unsupported OAuth provider');
      }
      // Stable for one NextAuth login across cookie rotations and tabs, but new
      // for a later login even when it belongs to the same user. A historical
      // jti identifies this rolling copy only, so retain that unknown ancestry
      // when assigning its public SID. Renewal cannot prove a stable login.
      if (!token.authSessionId) {
        token.authSessionId = typeof token.jti === 'string' && token.jti ? token.jti : randomUUID();
        token.legacy_no_sid = true;
      }
      // Persist the OAuth access_token and user id to the token right after signin
      if (user) {
        token.id = user.id;
        if (webCredentialProofMode(process.env) === 'compatible') {
          throw new Error('Web proof compatibility mode is backend-only');
        }
        const proved = user.webCredentialProof ? webCredentialProofSchema.parse(user.webCredentialProof) : undefined;
        if (proved && proved.userId !== user.id) {
          throw new Error('Web proof identity mismatch');
        }
        if (
          !proved &&
          webCredentialProofMode(process.env) === 'required' &&
          ['credentials', 'google', 'apple', 'native-oauth'].includes(account?.provider ?? '')
        ) {
          throw new Error('Backend web credential proof required');
        }
        // Under AUTH_BROWSER_SESSION_MODE=better-auth only a backend proof names the
        // generation; www never stamps a sign-in from its own read (#7596 B2c,
        // STAGED_WEB_PROOF_GENERATION_STAMP). Legacy reads nothing more.
        if (!proved && browserSessionModeRequiresProof()) {
          throw new Error('Backend web credential proof required');
        }
        token.authSessionId = proved?.authSessionId ?? randomUUID();
        if (proved?.requiresAccountCutoff) {
          token.legacy_no_sid = true;
        } else {
          delete token.legacy_no_sid;
        }
        delete token.nativeOAuthCreationProof;
        const nativeSourceGeneration =
          account?.provider === 'native-oauth' ? (user.nativeOAuthSourceGeneration ?? 0) : undefined;
        if (
          nativeSourceGeneration !== undefined &&
          (!Number.isSafeInteger(nativeSourceGeneration) || nativeSourceGeneration < 0)
        ) {
          throw new Error('Invalid native OAuth source generation');
        }
        token.gen = proved ? proved.generation : (nativeSourceGeneration ?? (await signInGeneration(user.id)));
        // Epoch seconds of the sign-in. Only this branch sees a completed sign-in, so
        // a cookie rotation neither sets nor moves it and a cookie from before this
        // claim stays without one, which readers must treat as "age unknown". A native
        // transfer hands over a login made elsewhere, so it never claims a fresh one.
        if (proved) {
          if (proved.authenticatedAt !== null) {
            token.auth_time = Math.floor(Date.parse(proved.authenticatedAt) / 1000);
          } else {
            delete token.auth_time;
          }
        } else if (account && account.provider !== 'native-oauth') {
          token.auth_time = Math.floor(Date.now() / 1000);
        } else {
          delete token.auth_time;
        }
        // Marks a sign-in made while OAuth account links are guarded, so this
        // auth_time cannot have been bought by linking a provider into an old
        // session. Partner consent accepts no sign-in without it. Like auth_time,
        // only a completed sign-in writes or clears it; a rotation keeps it.
        if (proved ? proved.linkGuarded : token.auth_time !== undefined && partnerLinkGuardActive()) {
          token.link_guarded = true;
        } else {
          delete token.link_guarded;
        }
        // Only this completed provider sign-in knows whether its adapter created a user.
        if ((account?.provider === 'apple' || account?.provider === 'google') && typeof isNewUser === 'boolean') {
          try {
            const createdRows = await getDb()
              .select({ createdAt: schema.users.createdAt })
              .from(schema.users)
              .where(eq(schema.users.id, user.id))
              .limit(1);
            const createdAt = createdRows[0]?.createdAt;
            const receipt = parseAccountCreationReceipt({
              userId: user.id,
              accountCreated: isNewUser,
              provider: account.provider,
              createdAt: createdAt instanceof Date ? createdAt.toISOString() : null,
            });
            if (receipt) {
              token.nativeOAuthCreationProof = {
                authSessionId: token.authSessionId,
                provider: account.provider,
                signedInAt: Date.now(),
                accountCreation: receipt,
              };
            }
          } catch {
            // Attribution metadata is best-effort and never blocks authentication.
          }
        }
      }
      // A cookie from before the claim was signed in while generation 0 was the
      // only one, so stamping 0 at its next rotation keeps it valid exactly as long.
      token.gen ??= 0;

      // Cache the userProfiles avatar/display name ON the token so the `session`
      // callback (which runs on every /api/auth/session read — each page load,
      // plus NextAuth's client polling) doesn't hit the DB every time. Refresh
      // on sign-in (`user`), on an explicit `update()` after a Settings edit
      // (`trigger === 'update'`), or when the cache has aged past the TTL;
      // otherwise the previously cached claims stand.
      const profileCacheStale =
        typeof token.profileClaimsRefreshedAt !== 'number' ||
        Date.now() - token.profileClaimsRefreshedAt > PROFILE_CLAIMS_TTL_MS;
      if (token.sub && (Boolean(user) || trigger === 'update' || profileCacheStale)) {
        try {
          const db = getDb();
          const profiles = await db
            .select({ avatarUrl: schema.userProfiles.avatarUrl, displayName: schema.userProfiles.displayName })
            .from(schema.userProfiles)
            .where(eq(schema.userProfiles.userId, token.sub))
            .limit(1);
          token.profileAvatarUrl = profiles[0]?.avatarUrl ?? null;
          token.profileDisplayName = profiles[0]?.displayName ?? null;
          token.profileClaimsRefreshedAt = Date.now();
        } catch {
          // Keep whatever claims are already cached rather than failing the
          // whole token read — a briefly stale avatar/name is fine; a broken
          // session (signed-out header, failed page load) is not.
          console.warn(JSON.stringify({ event: 'auth_profile_refresh_unavailable', phase: 'jwt' }));
        }
      }
      return token;
    },
  },
  events: {
    async createUser({ user }) {
      // Create profile for new OAuth users. New accounts start public (the
      // column defaults); Private is opt-in.
      if (user.id) {
        const db = getDb();
        await db.insert(schema.userProfiles).values({ userId: user.id }).onConflictDoNothing();
      }
    },
  },
};
