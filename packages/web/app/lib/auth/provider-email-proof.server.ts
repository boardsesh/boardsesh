import 'server-only';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';

/** NextAuth may replace the profile user with an already-linked user's stored
 * email. An assertion for the original provider address cannot verify that one. */
export function providerVerifiedAddress(
  profile: { sub?: string; email?: string | null } | undefined,
  account: { provider: string; providerAccountId: string },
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
