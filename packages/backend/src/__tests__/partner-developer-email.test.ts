import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { users, partnerDeveloperEmails, partnerDeveloperEmailSends } from '@boardsesh/db/schema/auth';
import { db } from '../db/client';
import {
  confirmPartnerDeveloperEmail,
  hasVerifiedPartnerDeveloperEmail,
  isMajorEmailDomain,
  PARTNER_EMAIL_PROOF_LIFETIME_MS,
  PARTNER_EMAIL_PROOF_LIMITS,
  PARTNER_EMAIL_PROOF_RECIPIENT_WINDOW_MS,
  proofRecipientKey,
  requestPartnerDeveloperEmail,
  type PartnerDeveloperEmailRequestContext,
} from '../auth/partner/developer-email';
import type { PartnerDatabase } from '../auth/partner/tables';
import { logger } from '../utils/logger';

const database = db as unknown as PartnerDatabase;
/** The partner keyring the counters are keyed with, and no network: each test names its own when it needs one. */
const REQUEST: PartnerDeveloperEmailRequestContext = {
  keyring: [{ version: 1, value: 'partner-proof-email-test-secret-0123456789abcdef' }],
  clientIp: null,
};
/** An account on a domain of its own, so the per-domain hourly cap never meets another test's. */
async function account(emailVerified: Date | null = null) {
  const userId = `partner-proof-${randomUUID()}`;
  await db.insert(users).values({ id: userId, email: `${userId}@${userId}.example.com`, emailVerified });
  return userId;
}
async function challenge(userId: string) {
  let token = '';
  await requestPartnerDeveloperEmail(
    database,
    userId,
    async (_email, rawToken) => {
      token = rawToken;
    },
    REQUEST,
  );
  return token;
}

describe('independent partner developer email proof', () => {
  it('never trusts or writes the legacy verification flag; stores a hash and consumes once', async () => {
    const userId = await account();
    const token = await challenge(userId);
    const [stored] = await db.select().from(partnerDeveloperEmails).where(eq(partnerDeveloperEmails.userId, userId));
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.expiresAt!.getTime() - stored.requestedAt!.getTime()).toBe(PARTNER_EMAIL_PROOF_LIFETIME_MS);
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(false);
    expect(await confirmPartnerDeveloperEmail(database, userId, token)).toBe(true);
    expect(await confirmPartnerDeveloperEmail(database, userId, token)).toBe(false);
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(true);
    const [unchanged] = await db.select({ emailVerified: users.emailVerified }).from(users).where(eq(users.id, userId));
    expect(unchanged.emailVerified).toBeNull();
  });

  it('binds to the current account and exact email, even when legacy verified is set', async () => {
    const userId = await account(new Date());
    const otherUserId = await account(new Date());
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(false);
    const token = await challenge(userId);
    expect(await confirmPartnerDeveloperEmail(database, otherUserId, token)).toBe(false);
    await db
      .update(users)
      .set({ email: `changed-${userId}@example.com` })
      .where(eq(users.id, userId));
    expect(await confirmPartnerDeveloperEmail(database, userId, token)).toBe(false);
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(false);
  });

  it('preserves current-email proof when stale tabs resend concurrently, without sending mail', async () => {
    const userId = await account();
    const token = await challenge(userId);
    expect(await confirmPartnerDeveloperEmail(database, userId, token)).toBe(true);
    const [verified] = await db.select().from(partnerDeveloperEmails).where(eq(partnerDeveloperEmails.userId, userId));
    const notify = vi.fn().mockResolvedValue(undefined);
    await Promise.all(Array.from({ length: 4 }, () => requestPartnerDeveloperEmail(database, userId, notify, REQUEST)));
    expect(notify).not.toHaveBeenCalled();
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(true);
    const [retained] = await db.select().from(partnerDeveloperEmails).where(eq(partnerDeveloperEmails.userId, userId));
    expect(retained).toEqual(verified);
  });

  it('locks the proof row before deciding whether to replace a challenge', async () => {
    const lockProof = vi.fn().mockResolvedValue([
      {
        email: 'owner@example.com',
        requestedAt: new Date(),
        verifiedAt: new Date(),
      },
    ]);
    const lockAccount = vi.fn().mockResolvedValue([{ email: 'owner@example.com' }]);
    const transaction = {
      select: vi
        .fn()
        .mockReturnValueOnce({ from: () => ({ where: () => ({ for: lockAccount }) }) })
        .mockReturnValueOnce({ from: () => ({ where: () => ({ for: lockProof }) }) }),
      execute: vi.fn().mockResolvedValue(undefined),
    };
    const lockedDatabase = {
      transaction: async (work: (current: typeof transaction) => Promise<unknown>) => work(transaction),
    } as unknown as PartnerDatabase;
    const notify = vi.fn();
    await requestPartnerDeveloperEmail(lockedDatabase, 'owner', notify, REQUEST);
    expect(lockAccount).toHaveBeenCalledWith('share');
    expect(lockProof).toHaveBeenCalledWith('update');
    expect(notify).not.toHaveBeenCalled();
  });

  it('requires a fresh challenge when a verified account changes its address', async () => {
    const userId = await account();
    const oldToken = await challenge(userId);
    expect(await confirmPartnerDeveloperEmail(database, userId, oldToken)).toBe(true);
    const changedEmail = `updated-${userId}@example.com`;
    await db.update(users).set({ email: changedEmail }).where(eq(users.id, userId));
    await db
      .update(partnerDeveloperEmails)
      .set({ requestedAt: new Date(Date.now() - 61_000) })
      .where(eq(partnerDeveloperEmails.userId, userId));
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(false);
    const notify = vi.fn().mockResolvedValue(undefined);
    await requestPartnerDeveloperEmail(database, userId, notify, REQUEST);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify.mock.calls[0][0]).toBe(changedEmail);
    expect(await confirmPartnerDeveloperEmail(database, userId, oldToken)).toBe(false);
    expect(await hasVerifiedPartnerDeveloperEmail(database, userId)).toBe(false);
    expect(await confirmPartnerDeveloperEmail(database, userId, notify.mock.calls[0][1])).toBe(true);
  });

  it('says so, and sends nothing, when the address is already proven', async () => {
    const userId = await account();
    const token = await challenge(userId);
    expect(await confirmPartnerDeveloperEmail(database, userId, token)).toBe(true);
    const notify = vi.fn().mockResolvedValue(undefined);
    expect(await requestPartnerDeveloperEmail(database, userId, notify, REQUEST)).toBe('already_verified');
    expect(notify).not.toHaveBeenCalled();
  });

  it('invalidates expired and replaced links, throttles resends, and only one racing confirmation wins', async () => {
    const userId = await account();
    const original = await challenge(userId);
    await expect(challenge(userId)).rejects.toMatchObject({ reason: 'busy' });
    await db
      .update(partnerDeveloperEmails)
      .set({ requestedAt: new Date(Date.now() - 61_000) })
      .where(eq(partnerDeveloperEmails.userId, userId));
    const replacement = await challenge(userId);
    expect(await confirmPartnerDeveloperEmail(database, userId, original)).toBe(false);
    const outcomes = await Promise.all([
      confirmPartnerDeveloperEmail(database, userId, replacement),
      confirmPartnerDeveloperEmail(database, userId, replacement),
    ]);
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const expiredUserId = await account();
    const expired = await challenge(expiredUserId);
    await db
      .update(partnerDeveloperEmails)
      .set({ expiresAt: new Date(Date.now() - 1) })
      .where(
        and(
          eq(partnerDeveloperEmails.userId, expiredUserId),
          eq(partnerDeveloperEmails.email, `${expiredUserId}@${expiredUserId}.example.com`),
        ),
      );
    expect(await confirmPartnerDeveloperEmail(database, expiredUserId, expired)).toBe(false);
  });
});

describe('proof email caps across accounts', () => {
  /** An account with exactly this address. */
  async function accountWith(email: string) {
    const userId = `partner-proof-${randomUUID()}`;
    await db.insert(users).values({ id: userId, email, emailVerified: null });
    return userId;
  }

  async function ask(email: string, context: Partial<PartnerDeveloperEmailRequestContext> = {}) {
    const notify = vi.fn().mockResolvedValue(undefined);
    const outcome = await requestPartnerDeveloperEmail(database, await accountWith(email), notify, {
      ...REQUEST,
      ...context,
    }).catch((error: unknown) => (error instanceof Error && 'reason' in error ? String(error.reason) : 'error'));
    return { outcome, sent: notify.mock.calls.length };
  }

  /** Rows filling a cap for the next hour: they count, and the test removes them after. */
  async function fill(rows: number, values: Partial<typeof partnerDeveloperEmailSends.$inferInsert> = {}) {
    const digest = () => createHash('sha256').update(randomUUID()).digest('hex');
    return db
      .insert(partnerDeveloperEmailSends)
      .values(
        Array.from({ length: rows }, () => ({
          recipientHash: digest(),
          addressHash: digest(),
          domainHash: digest(),
          sentAt: new Date(Date.now() - 60_000),
          ...values,
        })),
      )
      .returning({ id: partnerDeveloperEmailSends.id });
  }

  async function removeRows(rows: { id: number }[]) {
    await db.delete(partnerDeveloperEmailSends).where(
      inArray(
        partnerDeveloperEmailSends.id,
        rows.map(({ id }) => id),
      ),
    );
  }

  it.each([
    ['Ana.Ruiz+boardsesh@Gmail.com', 'anaruiz@gmail.com'],
    ['a.n.a.ruiz@googlemail.com', 'anaruiz@gmail.com'],
    [' Dev+tag@Example.COM ', 'dev@example.com'],
    // Dots matter outside Gmail.
    ['dev.one@example.com', 'dev.one@example.com'],
  ])('counts %j as the mailbox %j', (email, key) => {
    expect(proofRecipientKey(email)).toBe(key);
  });

  it('refuses a fourth email to one inbox from other spellings, and says so', async () => {
    const mailbox = `victim${randomUUID().replaceAll('-', '')}`;
    const spellings = [
      `${mailbox}+1@gmail.com`,
      `${mailbox.slice(0, 4)}.${mailbox.slice(4)}@gmail.com`,
      `${mailbox}+2@googlemail.com`,
      `${mailbox}+again@gmail.com`,
    ];
    const results = [];
    for (const email of spellings) {
      results.push(await ask(email));
    }
    expect(results.map(({ outcome }) => outcome)).toEqual(['sent', 'sent', 'sent', 'email_inbox_limit']);
    expect(results.map(({ sent }) => sent)).toEqual([1, 1, 1, 0]);
    // The refused request wrote no challenge, so there is nothing it could confirm.
    const [fourth] = await db.select({ id: users.id }).from(users).where(eq(users.email, spellings[3]));
    expect(await db.$count(partnerDeveloperEmails, eq(partnerDeveloperEmails.userId, fourth.id))).toBe(0);

    // The inbox's own plain spelling keeps its own three, so other spellings cannot lock its owner out.
    // Its fourth is withheld silently: nobody learns what other accounts asked for that address.
    const plain = await Promise.all([1, 2, 3, 4].map(() => ask(`${mailbox}@gmail.com`)));
    expect(plain.map(({ outcome }) => outcome).sort()).toEqual(['sent', 'sent', 'sent', 'withheld']);
  });

  it.each(['hotmail.co.uk', 'yahoo.co.uk', 'yahoo.fr', 'outlook.de', 'live.com', 'gmx.at', 'web.de', 'proton.me'])(
    'treats %s as a big provider, with no domain cap',
    (domain) => {
      expect(isMajorEmailDomain(domain)).toBe(true);
    },
  );

  it.each(['example.com', 'yahoo.example.com', 'hotmail.climbing', 'my-gmx.de'])(
    'holds %s to the domain cap',
    (domain) => {
      expect(isMajorEmailDomain(domain)).toBe(false);
    },
  );

  it('keys every counter with the partner keyring, never the address or a plain hash of it', async () => {
    const mailbox = `keyed${randomUUID().replaceAll('-', '')}`;
    expect((await ask(`${mailbox}@gmail.com`, { clientIp: '203.0.113.7' })).outcome).toBe('sent');
    const plainDigest = createHash('sha256').update(`${mailbox}@gmail.com`).digest('hex');
    expect(await db.$count(partnerDeveloperEmailSends, eq(partnerDeveloperEmailSends.recipientHash, plainDigest))).toBe(
      0,
    );
    const rows = await db.select().from(partnerDeveloperEmailSends);
    expect(JSON.stringify(rows)).not.toContain(mailbox);
    expect(JSON.stringify(rows)).not.toContain('203.0.113.7');
  });

  it('sends again a day later', async () => {
    const mailbox = `later${randomUUID().replaceAll('-', '')}`;
    for (const tag of [1, 2, 3]) {
      expect((await ask(`${mailbox}+${tag}@gmail.com`)).outcome).toBe('sent');
    }
    expect((await ask(`${mailbox}+4@gmail.com`)).outcome).toBe('email_inbox_limit');
    await db
      .update(partnerDeveloperEmailSends)
      .set({ sentAt: new Date(Date.now() - PARTNER_EMAIL_PROOF_RECIPIENT_WINDOW_MS - 1000) })
      .where(lt(partnerDeveloperEmailSends.sentAt, new Date(Date.now() + 1000)));
    expect((await ask(`${mailbox}+5@gmail.com`)).outcome).toBe('sent');
  });

  it('pauses one network or one small domain for the hour before the ceiling for everyone', async () => {
    const network = `198.51.100.${Math.floor(Math.random() * 200)}`;
    for (let index = 0; index < PARTNER_EMAIL_PROOF_LIMITS.perNetworkPerHour; index += 1) {
      expect((await ask(`dev${randomUUID()}@${randomUUID()}.example.com`, { clientIp: network })).outcome).toBe('sent');
    }
    expect((await ask(`dev${randomUUID()}@${randomUUID()}.example.com`, { clientIp: network })).outcome).toBe(
      'email_proof_paused',
    );

    const domain = `catchall-${randomUUID()}.example.com`;
    for (let index = 0; index < PARTNER_EMAIL_PROOF_LIMITS.perDomainPerHour; index += 1) {
      expect((await ask(`dev${index}@${domain}`)).outcome).toBe('sent');
    }
    expect((await ask(`another@${domain}`)).outcome).toBe('email_proof_paused');
    // A big provider has no domain cap: the mailbox caps and the ceiling cover it.
    expect((await ask(`dev${randomUUID().replaceAll('-', '')}@gmail.com`)).outcome).toBe('sent');
  });

  it('pauses every send at the ceiling, logs an error with no address, and prunes old rows', async () => {
    const filler = await fill(PARTNER_EMAIL_PROOF_LIMITS.perHour);
    const stale = await fill(1, { sentAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) });
    const error = vi.spyOn(logger, 'error');
    try {
      const address = `ceiling${randomUUID().replaceAll('-', '')}@gmail.com`;
      expect(await ask(address)).toEqual({ outcome: 'email_proof_paused', sent: 0 });
      expect(error.mock.calls.map(([message]) => message)).toContain(
        '[PartnerApps] Developer proof emails paused: the hourly ceiling was reached',
      );
      expect(JSON.stringify(error.mock.calls)).not.toContain(address);
      expect(await db.$count(partnerDeveloperEmailSends, eq(partnerDeveloperEmailSends.id, stale[0].id))).toBe(0);
    } finally {
      error.mockRestore();
      await removeRows(filler);
    }
  });

  it('sends nothing, and says so in the logs, without the partner keyring', async () => {
    const error = vi.spyOn(logger, 'error');
    try {
      // A configuration fault, not a limit: the requester is told to try later, not in an hour.
      expect(await ask(`nokey${randomUUID().replaceAll('-', '')}@gmail.com`, { keyring: null })).toEqual({
        outcome: 'email_proof_unavailable',
        sent: 0,
      });
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
