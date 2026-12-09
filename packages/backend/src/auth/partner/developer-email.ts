import { createHash, createHmac, randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import { PARTNER_SUPPORT_EMAIL } from '@boardsesh/auth-protocol/partner-oauth';
import {
  users,
  partnerDeveloperEmails,
  partnerDeveloperEmailSends,
  type PartnerDeveloperEmailPreviousProof,
} from '@boardsesh/db/schema/auth';
import { normalizeAccountEmail } from '../normalize-email';
import { deliverableEmailSchema } from '../../email/email-service';
import { logger } from '../../utils/logger';
import type { PartnerSecret } from './configuration';
import { PartnerRegistrationError } from './registration-rules';
import type { PartnerDatabase } from './tables';

export const PARTNER_EMAIL_PROOF_LIFETIME_MS = 30 * 60 * 1000;
export const PARTNER_EMAIL_RESEND_INTERVAL_MS = 60 * 1000;

/**
 * The caps on developer proof emails. The one-a-minute limit is per account,
 * and an account can carry any address (the legacy verified stamp proves
 * nothing), so without caps that count across accounts anyone could make
 * Boardsesh mail a stranger as often as they make accounts.
 *
 * - `perAddress`: one address, spelled exactly as stored (`normalizeAccountEmail`),
 *   in any 24 hours, whichever accounts ask.
 * - `perMailbox`: other spellings of the same inbox (`proofRecipientKey`:
 *   `+tags` dropped, Gmail dots folded), together, in any 24 hours. The
 *   inbox's own plain spelling is not held to it, so nobody can use up an
 *   address's emails with `+tag` spellings and lock its owner out; it keeps
 *   its own `perAddress`. So one inbox gets at most 6 a day.
 * - `perNetworkPerHour`: from one client network (`trustedClientIp`, an IPv6 /64).
 * - `perDomainPerHour`: to one email domain, for domains outside
 *   `MAJOR_EMAIL_DOMAINS`, so a catch-all domain cannot mint addresses without end.
 * - `perHour`: everyone together. A circuit breaker far above any launch day;
 *   the network and domain caps trip long before it.
 *
 * Three a day covers a developer whose first email went missing. An address
 * at its cap is withheld silently, so nobody learns what other accounts asked
 * for it. A spelling held back by its inbox's cap is refused with
 * `email_inbox_limit`, which tells the requester to write to support: the
 * inbox's owner keeps the plain spelling. The hourly caps refuse with
 * `email_proof_paused`.
 */
export const PARTNER_EMAIL_PROOF_LIMITS = {
  perAddress: 3,
  perMailbox: 3,
  perNetworkPerHour: 10,
  perDomainPerHour: 10,
  perHour: 500,
} as const;
export const PARTNER_EMAIL_PROOF_RECIPIENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
/** Send rows outlive the longest window by a day, then the next request prunes them. */
const SEND_RETENTION_MS = 2 * PARTNER_EMAIL_PROOF_RECIPIENT_WINDOW_MS;

/**
 * Domains that are mail providers, not one organisation's catch-all: no
 * per-domain hourly cap. `MAJOR_PROVIDER_COUNTRY_DOMAIN` adds the providers'
 * country domains (`yahoo.co.uk`, `hotmail.fr`, `outlook.de`, `gmx.at`).
 */
const MAJOR_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'pm.me',
  'aol.com',
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'web.de',
  't-online.de',
  'orange.fr',
  'free.fr',
  'laposte.net',
  'libero.it',
  'yandex.ru',
  'mail.ru',
  'qq.com',
  '163.com',
  '126.com',
  'naver.com',
  'fastmail.com',
  'zoho.com',
]);

const MAJOR_PROVIDER_COUNTRY_DOMAIN =
  /^(?:yahoo|ymail|hotmail|outlook|live|msn|aol|gmx)\.(?:com|net|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;

export function isMajorEmailDomain(domain: string): boolean {
  return MAJOR_EMAIL_DOMAINS.has(domain) || MAJOR_PROVIDER_COUNTRY_DOMAIN.test(domain);
}

/** Advisory lock namespaces. One account's requests; then every send, so the counts hold under a race. */
const ACCOUNT_LOCK_NAMESPACE = 719284;
const SENDS_LOCK_NAMESPACE = 719285;

/** Key derivation label for the send counters, under the partner keyring. */
const SEND_DIGEST_CONTEXT = 'boardsesh-partner-proof-email-v1';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type PartnerDeveloperEmailStatus = { email: string; verified: boolean };
export type PartnerDeveloperEmailNotifier = (email: string, token: string) => Promise<void>;

/** What a request needs besides the account: the keyring the counters are keyed with, and the caller's network. */
export interface PartnerDeveloperEmailRequestContext {
  /** `PARTNER_OAUTH_SECRETS`, newest first. Null when it is missing: nothing is sent. */
  keyring: readonly PartnerSecret[] | null;
  /** `ConnectionContext.trustedClientIp`; null when unknown (tests, a direct call). */
  clientIp: string | null;
}

/**
 * What a request did. `withheld` (the address had its day's emails) answers
 * like `sent`, so the console never tells anyone what other accounts asked for
 * that address. `already_verified` is this account's own state.
 */
export type PartnerDeveloperEmailRequestOutcome = 'sent' | 'withheld' | 'already_verified';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The mailbox an address delivers to, for counting only: the account rule
 * (trimmed, lower case), then a `+tag` dropped, and Gmail's ignored dots and
 * googlemail.com alias folded. Wider than `normalizeAccountEmail`, so tagged
 * and dotted spellings of one inbox share a count; it never names an account.
 */
export function proofRecipientKey(email: string): string {
  const address = normalizeAccountEmail(email);
  const at = address.lastIndexOf('@');
  if (at <= 0) {
    return address;
  }
  let local = address.slice(0, at).split('+')[0];
  let domain = address.slice(at + 1);
  if (domain === 'googlemail.com') {
    domain = 'gmail.com';
  }
  if (domain === 'gmail.com') {
    local = local.replaceAll('.', '');
  }
  return `${local}@${domain}`;
}

/**
 * Keyed digests for the send counters: HMAC-SHA-256 under a key derived from
 * the newest partner keyring secret, so a stored row reveals no address, domain
 * or network to anyone without the key. A keyring rotation starts the counts afresh.
 */
function sendDigests(keyring: readonly PartnerSecret[], email: string, clientIp: string | null) {
  const [newest] = keyring;
  const key = createHmac('sha256', newest.value).update(SEND_DIGEST_CONTEXT).digest();
  const digest = (kind: string, value: string) => createHmac('sha256', key).update(`${kind}:${value}`).digest('hex');
  const address = normalizeAccountEmail(email);
  const mailbox = proofRecipientKey(email);
  const domain = mailbox.slice(mailbox.lastIndexOf('@') + 1);
  return {
    addressHash: digest('address', address),
    recipientHash: digest('mailbox', mailbox),
    domainHash: digest('domain', domain),
    networkHash: clientIp ? digest('network', clientIp) : null,
    plainSpelling: address === mailbox,
    majorDomain: isMajorEmailDomain(domain),
  };
}

function emailProofPaused(): PartnerRegistrationError {
  return new PartnerRegistrationError(
    'email_proof_paused',
    'Confirmation emails are paused for now. Try again in an hour.',
  );
}

function emailInboxLimit(): PartnerRegistrationError {
  return new PartnerRegistrationError(
    'email_inbox_limit',
    `This inbox has had today's confirmation emails. Write to ${PARTNER_SUPPORT_EMAIL} and we will confirm it for you.`,
  );
}

function emailProofUnavailable(): PartnerRegistrationError {
  return new PartnerRegistrationError(
    'email_proof_unavailable',
    `Confirmation emails are not available right now. Try again later, or write to ${PARTNER_SUPPORT_EMAIL}.`,
  );
}

/** Compare exact current email and account ID; never select an identity by email. */
export async function hasVerifiedPartnerDeveloperEmail(database: PartnerDatabase, userId: string): Promise<boolean> {
  const [proof] = await database
    .select({ userId: partnerDeveloperEmails.userId })
    .from(partnerDeveloperEmails)
    .innerJoin(users, and(eq(users.id, partnerDeveloperEmails.userId), eq(users.email, partnerDeveloperEmails.email)))
    .where(and(eq(users.id, userId), isNotNull(partnerDeveloperEmails.verifiedAt)));
  return Boolean(proof);
}

/**
 * `hasVerifiedPartnerDeveloperEmail` for many accounts at once, with the same
 * join: the ones among `userIds` whose proof is for their exact current email.
 * The admin page shows it beside each app's owner.
 */
export async function readVerifiedPartnerDeveloperEmails(
  database: Pick<PartnerDatabase, 'select'>,
  userIds: readonly string[],
): Promise<Set<string>> {
  if (userIds.length === 0) {
    return new Set();
  }
  const proofs = await database
    .select({ userId: partnerDeveloperEmails.userId })
    .from(partnerDeveloperEmails)
    .innerJoin(users, and(eq(users.id, partnerDeveloperEmails.userId), eq(users.email, partnerDeveloperEmails.email)))
    .where(and(inArray(users.id, [...userIds]), isNotNull(partnerDeveloperEmails.verifiedAt)));
  return new Set(proofs.map((proof) => proof.userId));
}

/** What a vouch found: the address proven already, or what the proof held before. */
export type PartnerDeveloperEmailVouchState =
  | { alreadyVerified: true }
  | { alreadyVerified: false; previousProof: PartnerDeveloperEmailPreviousProof; liveLink: boolean };

/**
 * The proof row an admin's vouch leaves (`verifyPartnerDeveloperEmail` in
 * `moderation.ts`), for a developer the owner knows in person: exactly what a
 * confirmed link leaves. `email` is the account's current address, `verified_at`
 * is now, and there is no token. So `hasVerifiedPartnerDeveloperEmail` reads a
 * vouch and a confirmed link alike, and a later email change voids either.
 *
 * A link still outstanding is voided with it. The row holds one token, bound to
 * the address it was mailed to, and that may be an address the account no
 * longer has: left in place beside the vouched address, it would confirm an
 * address its email never reached.
 *
 * The caller holds the account's `users` row FOR SHARE and passes the address it
 * read under that lock. This takes the account lock `requestPartnerDeveloperEmail`
 * takes, so a request in flight finishes first (its link is then voided) or
 * waits and then answers `already_verified`. It sends nothing and writes no send
 * row, so the send caps neither count it nor stop it. Without `apply` it only
 * reads, and takes no lock.
 */
export async function vouchPartnerDeveloperEmail(
  transaction: Pick<PartnerDatabase, 'execute' | 'select' | 'insert'>,
  { userId, email, apply, now }: { userId: string; email: string; apply: boolean; now: Date },
): Promise<PartnerDeveloperEmailVouchState> {
  if (apply) {
    await transaction.execute(sql`select pg_advisory_xact_lock(${ACCOUNT_LOCK_NAMESPACE}, hashtext(${userId}))`);
  }
  const query = transaction
    .select({
      email: partnerDeveloperEmails.email,
      tokenHash: partnerDeveloperEmails.tokenHash,
      expiresAt: partnerDeveloperEmails.expiresAt,
      verifiedAt: partnerDeveloperEmails.verifiedAt,
    })
    .from(partnerDeveloperEmails)
    .where(eq(partnerDeveloperEmails.userId, userId));
  const [previous] = apply ? await query.for('update') : await query;
  if (previous?.email === email && previous.verifiedAt) {
    return { alreadyVerified: true };
  }
  const resolvePreviousProof = (): PartnerDeveloperEmailPreviousProof => {
    if (!previous) {
      return 'none' as const;
    }
    if (previous.email === email) {
      return 'requested' as const;
    }
    return 'other_address' as const;
  };
  const previousProof: PartnerDeveloperEmailPreviousProof = resolvePreviousProof();
  const liveLink = Boolean(previous?.tokenHash && previous.expiresAt && previous.expiresAt > now);
  if (apply) {
    const proof = { email, tokenHash: null, expiresAt: null, verifiedAt: now };
    await transaction
      .insert(partnerDeveloperEmails)
      // `requested_at` dates the last email asked for: a vouch keeps it, or leaves it
      // empty on a new row, so it never starts the resend minute.
      .values({ userId, ...proof, requestedAt: null })
      .onConflictDoUpdate({ target: partnerDeveloperEmails.userId, set: proof });
  }
  return { alreadyVerified: false, previousProof, liveLink };
}

export async function readPartnerDeveloperEmailStatus(
  database: PartnerDatabase,
  userId: string,
): Promise<PartnerDeveloperEmailStatus> {
  const [account] = await database.select({ email: users.email }).from(users).where(eq(users.id, userId));
  if (!account) {
    throw new PartnerRegistrationError('not_found', 'Account is unavailable.');
  }
  return { email: account.email, verified: await hasVerifiedPartnerDeveloperEmail(database, userId) };
}

/**
 * The raw token exists only until the email is sent. A resend invalidates the
 * previous challenge. The limits, in order: one request a minute per account,
 * then `PARTNER_EMAIL_PROOF_LIMITS`. An address at its cap is `withheld`:
 * nothing is sent, the earlier link keeps working, and the caller answers as
 * if it were sent. A spelling over its inbox's cap is refused with
 * `email_inbox_limit`. The hourly caps refuse with `email_proof_paused`; the
 * one for everyone also logs an error, since only a flood reaches it. Without
 * the keyring nothing is counted, so nothing is sent: `email_proof_unavailable`,
 * and an error log, since that is a configuration fault.
 */
export async function requestPartnerDeveloperEmail(
  database: PartnerDatabase,
  userId: string,
  notify: PartnerDeveloperEmailNotifier,
  { keyring, clientIp }: PartnerDeveloperEmailRequestContext,
): Promise<PartnerDeveloperEmailRequestOutcome> {
  const token = randomBytes(32).toString('base64url');
  const decision = await database.transaction(async (transaction) => {
    const [account] = await transaction
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .for('share');
    if (!account) {
      throw new PartnerRegistrationError('not_found', 'Account is unavailable.');
    }
    if (!deliverableEmailSchema.safeParse(account.email).success) {
      throw new PartnerRegistrationError('invalid_input', 'This account needs a deliverable email address.');
    }
    // This lock serializes requests for one account even before a proof row exists.
    await transaction.execute(sql`select pg_advisory_xact_lock(${ACCOUNT_LOCK_NAMESPACE}, hashtext(${userId}))`);
    const [previous] = await transaction
      .select({
        email: partnerDeveloperEmails.email,
        requestedAt: partnerDeveloperEmails.requestedAt,
        verifiedAt: partnerDeveloperEmails.verifiedAt,
      })
      .from(partnerDeveloperEmails)
      .where(eq(partnerDeveloperEmails.userId, userId))
      .for('update');
    // A stale tab cannot undo an ownership proof for the unchanged address.
    if (previous?.email === account.email && previous.verifiedAt) {
      return { outcome: 'already_verified' } as const;
    }
    const now = new Date();
    // No `requested_at` means no email was ever asked for (an admin's vouch): nothing to wait for.
    if (previous?.requestedAt && now.getTime() - previous.requestedAt.getTime() < PARTNER_EMAIL_RESEND_INTERVAL_MS) {
      throw new PartnerRegistrationError('busy', 'Wait one minute before requesting another email.');
    }
    // Every mode that serves the console needs the keyring; without it the counters cannot be kept.
    if (!keyring || keyring.length === 0) {
      return { outcome: 'unkeyed' } as const;
    }

    // Every account's sends, one request at a time: a few a minute at most, and
    // nothing slow happens under the lock (the email goes after commit).
    await transaction.execute(sql`select pg_advisory_xact_lock(${SENDS_LOCK_NAMESPACE}, 0)`);
    await transaction
      .delete(partnerDeveloperEmailSends)
      .where(lt(partnerDeveloperEmailSends.sentAt, new Date(now.getTime() - SEND_RETENTION_MS)));
    const digests = sendDigests(keyring, account.email, clientIp);
    const lastDay = gt(
      partnerDeveloperEmailSends.sentAt,
      new Date(now.getTime() - PARTNER_EMAIL_PROOF_RECIPIENT_WINDOW_MS),
    );
    const lastHour = gt(partnerDeveloperEmailSends.sentAt, new Date(now.getTime() - HOUR_MS));
    const count = (where: SQL | undefined) => transaction.$count(partnerDeveloperEmailSends, where);

    if (
      (await count(and(eq(partnerDeveloperEmailSends.addressHash, digests.addressHash), lastDay))) >=
      PARTNER_EMAIL_PROOF_LIMITS.perAddress
    ) {
      return { outcome: 'withheld' } as const;
    }
    if (
      !digests.plainSpelling &&
      (await count(and(eq(partnerDeveloperEmailSends.recipientHash, digests.recipientHash), lastDay))) >=
        PARTNER_EMAIL_PROOF_LIMITS.perMailbox
    ) {
      return { outcome: 'inbox_limit' } as const;
    }
    if (
      digests.networkHash !== null &&
      (await count(and(eq(partnerDeveloperEmailSends.networkHash, digests.networkHash), lastHour))) >=
        PARTNER_EMAIL_PROOF_LIMITS.perNetworkPerHour
    ) {
      return { outcome: 'paused', cap: 'network' } as const;
    }
    if (
      !digests.majorDomain &&
      (await count(and(eq(partnerDeveloperEmailSends.domainHash, digests.domainHash), lastHour))) >=
        PARTNER_EMAIL_PROOF_LIMITS.perDomainPerHour
    ) {
      return { outcome: 'paused', cap: 'domain' } as const;
    }
    if ((await count(lastHour)) >= PARTNER_EMAIL_PROOF_LIMITS.perHour) {
      return { outcome: 'paused', cap: 'everyone' } as const;
    }

    await transaction.insert(partnerDeveloperEmailSends).values({
      recipientHash: digests.recipientHash,
      addressHash: digests.addressHash,
      domainHash: digests.domainHash,
      networkHash: digests.networkHash,
      sentAt: now,
    });
    const proof = {
      email: account.email,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + PARTNER_EMAIL_PROOF_LIFETIME_MS),
      requestedAt: now,
      verifiedAt: null,
    };
    await transaction
      .insert(partnerDeveloperEmails)
      .values({ userId, ...proof })
      .onConflictDoUpdate({ target: partnerDeveloperEmails.userId, set: proof });
    return { outcome: 'sent', email: account.email } as const;
  });
  // Logs name the cap, never an address, a domain, a network or an account.
  if (decision.outcome === 'unkeyed') {
    logger.error('[PartnerApps] Developer proof emails need PARTNER_OAUTH_SECRETS to count sends; none was sent');
    throw emailProofUnavailable();
  }
  if (decision.outcome === 'inbox_limit') {
    logger.warn('[PartnerApps] Developer proof email refused: the inbox had its emails for the day');
    throw emailInboxLimit();
  }
  if (decision.outcome === 'paused') {
    if (decision.cap === 'everyone') {
      logger.error('[PartnerApps] Developer proof emails paused: the hourly ceiling was reached', {
        perHour: PARTNER_EMAIL_PROOF_LIMITS.perHour,
      });
    } else {
      logger.warn('[PartnerApps] Developer proof email refused: an hourly cap was reached', { cap: decision.cap });
    }
    throw emailProofPaused();
  }
  if (decision.outcome === 'withheld') {
    logger.warn('[PartnerApps] Developer proof email withheld: the address had its emails for the day');
    return 'withheld';
  }
  if (decision.outcome === 'sent') {
    await notify(decision.email, token);
  }
  return decision.outcome;
}

/** Explicit POST/GraphQL action, not opening the email link. Conditional UPDATE consumes once under a race. */
export async function confirmPartnerDeveloperEmail(
  database: PartnerDatabase,
  userId: string,
  token: unknown,
): Promise<boolean> {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    return false;
  }
  return database.transaction(async (transaction) => {
    const [account] = await transaction
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .for('share');
    if (!account) {
      return false;
    }
    const now = new Date();
    const consumed = await transaction
      .update(partnerDeveloperEmails)
      .set({ tokenHash: null, expiresAt: null, verifiedAt: now })
      .where(
        and(
          eq(partnerDeveloperEmails.userId, userId),
          eq(partnerDeveloperEmails.email, account.email),
          eq(partnerDeveloperEmails.tokenHash, hashToken(token)),
          gt(partnerDeveloperEmails.expiresAt, now),
        ),
      )
      .returning({ userId: partnerDeveloperEmails.userId });
    return consumed.length === 1;
  });
}
