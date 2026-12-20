import { createHmac } from 'node:crypto';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { partnerDeveloperBans, users } from '@boardsesh/db/schema/auth';
import { logger } from '../../utils/logger';
import { parsePartnerSecrets, type PartnerSecret } from './configuration';
import type { PartnerDatabase } from './tables';

/**
 * Partner developer bans: the lookups the console and registration ask, and the
 * address digest a ban keeps. Plain Drizzle and `node:crypto`, so the GraphQL
 * entry point can call it before it loads anything partner OAuth needs.
 *
 * A ban names the account and, because deleting the account must not lift it,
 * a keyed digest of the account's normalized address. A new account with that
 * address is banned too while the ban is in force. The key is derived from the
 * partner keyring (`PARTNER_OAUTH_SECRETS`), which every mode that serves the
 * console already requires, with the same HMAC-of-a-label derivation the
 * webhook secret sealing uses. A digest records its keyring version
 * (`pb1.<version>.<hex>`), and a lookup computes one candidate per configured
 * version, so a key rotation keeps matching for as long as the old version
 * stays configured (which token and cursor compatibility already requires).
 */

const EMAIL_DIGEST_CONTEXT = 'boardsesh-partner-developer-ban-email-v1';
const EMAIL_DIGEST_PREFIX = 'pb1';

type BanLookupDatabase = Pick<PartnerDatabase, 'select'>;

function emailDigestKey(secret: PartnerSecret): Buffer {
  return createHmac('sha256', secret.value).update(EMAIL_DIGEST_CONTEXT).digest();
}

/** The digest a new ban stores: under the newest keyring version. */
export function partnerBanEmailDigest(email: string, keyring: readonly PartnerSecret[]): string {
  const [newest] = keyring;
  if (!newest) {
    throw new Error('The partner keyring is empty.');
  }
  const digest = createHmac('sha256', emailDigestKey(newest)).update(normalizeAccountEmail(email)).digest('hex');
  return `${EMAIL_DIGEST_PREFIX}.${newest.version}.${digest}`;
}

/** Every digest a stored ban for this address could carry: one per configured keyring version. */
export function partnerBanEmailDigestCandidates(email: string, keyring: readonly PartnerSecret[]): string[] {
  const normalized = normalizeAccountEmail(email);
  return keyring.map(
    (secret) =>
      `${EMAIL_DIGEST_PREFIX}.${secret.version}.${createHmac('sha256', emailDigestKey(secret)).update(normalized).digest('hex')}`,
  );
}

let missingKeyringLogged = false;

/**
 * The keyring from `PARTNER_OAUTH_SECRETS`, or null when the variable is
 * missing or malformed. Every mode that reaches the console needs the keyring
 * (the authority refuses to start without it), so null is a broken deploy: the
 * caller then matches bans by account id only, and this logs once per replica.
 */
export function partnerBanKeyringFromEnvironment(
  environment: Record<string, string | undefined> = process.env,
): readonly PartnerSecret[] | null {
  try {
    return parsePartnerSecrets(environment.PARTNER_OAUTH_SECRETS);
  } catch {
    if (!missingKeyringLogged) {
      missingKeyringLogged = true;
      logger.error(
        '[PartnerDeveloperBan] PARTNER_OAUTH_SECRETS is missing or malformed; developer bans match by account id only',
      );
    }
    return null;
  }
}

/**
 * Whether a ban in force covers this account: a `partner_developer_bans` row
 * with no `lifted_at` that names the account, or whose address digest matches
 * the account's current address (a banned developer who deleted the account
 * and signed up again with the same address). Two indexed lookups' worth of
 * work, both on partial indexes over bans in force.
 *
 * The console asks before every operation, and registration asks again inside
 * its transaction, after the developer's advisory lock, which a ban takes too:
 * a registration that waited behind a ban sees it.
 */
export async function isPartnerDeveloperBanned(
  database: BanLookupDatabase,
  userId: string,
  keyring: readonly PartnerSecret[] | null,
): Promise<boolean> {
  const [account] = keyring
    ? await database.select({ email: users.email }).from(users).where(eq(users.id, userId))
    : [];
  const digests = account && keyring ? partnerBanEmailDigestCandidates(account.email, keyring) : [];
  const [ban] = await database
    .select({ id: partnerDeveloperBans.id })
    .from(partnerDeveloperBans)
    .where(
      and(
        isNull(partnerDeveloperBans.liftedAt),
        digests.length > 0
          ? or(eq(partnerDeveloperBans.userId, userId), inArray(partnerDeveloperBans.emailDigest, digests))
          : eq(partnerDeveloperBans.userId, userId),
      ),
    )
    .limit(1);
  return ban !== undefined;
}

export function __resetPartnerDeveloperBanForTests(): void {
  missingKeyringLogged = false;
}
