import { randomInt } from 'node:crypto';
import { and, eq, gt, lte, or, isNull, sql } from 'drizzle-orm';
import { referralAccounts, referralDeals, referralNames, referrals, users } from '@boardsesh/db/schema';
import { parseReferralName } from '@boardsesh/shared-schema/referrals';
import { db } from '../../db/client';
import { isContributionPointsReadEnabledNow } from '../contribution-points/read-flag';
import { day, inClaimWindow } from './logic';
import { reconcile } from './rewards';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Reader = Pick<typeof db, 'select'>;

const first = [
  'chalk',
  'crimp',
  'rock',
  'moon',
  'tiny',
  'wild',
  'slab',
  'swift',
  'quiet',
  'dusty',
  'steep',
  'power',
  'granite',
  'grip',
  'high',
  'bold',
  'soft',
  'blue',
  'gold',
  'keen',
  'quick',
  'snow',
  'sun',
  'red',
  'peak',
  'happy',
];
const last = [
  'fox',
  'panda',
  'otter',
  'lynx',
  'goat',
  'hawk',
  'bear',
  'owl',
  'finch',
  'tiger',
  'cat',
  'yak',
  'bee',
  'dog',
  'hare',
  'lion',
  'seal',
  'ibex',
  'wren',
  'wolf',
  'gecko',
  'crow',
  'frog',
  'swan',
  'koala',
  'eagle',
];
const official =
  /boardsesh|^bse$|^(?:admins?|official|support|moderator|security|helpdesk|team|staff|payments|help)\d*$/;

export async function lockAccount(tx: Tx, userId: string) {
  await tx.insert(referralAccounts).values({ userId }).onConflictDoNothing();
  const [profile] = await tx.select().from(referralAccounts).where(eq(referralAccounts.userId, userId)).for('update');
  if (!profile) {
    throw new Error('Account unavailable');
  }
  return profile;
}

export async function reserve(tx: Tx, userId: string, name: string) {
  if (official.test(name.replace(/[01]/g, (digit) => (digit === '0' ? 'o' : 'i'))) || official.test(name)) {
    throw new Error('Name unavailable');
  }
  const [saved] = await tx.insert(referralNames).values({ name, userId }).onConflictDoNothing().returning();
  if (saved) {
    return true;
  }
  const [owner] = await tx.select().from(referralNames).where(eq(referralNames.name, name));
  return owner?.userId === userId;
}

export async function ensureLink(tx: Tx, profile: typeof referralAccounts.$inferSelect) {
  const existing = profile.shortName ?? profile.username ?? profile.generatedName;
  if (existing) {
    return existing;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const name =
      first[randomInt(first.length)] + last[randomInt(last.length)] + randomInt(10, attempt < 3 ? 1000 : 100000);
    if (await reserve(tx, profile.userId, name)) {
      await tx.update(referralAccounts).set({ generatedName: name }).where(eq(referralAccounts.userId, profile.userId));
      return name;
    }
  }
  throw new Error('Unable to reserve referral name');
}

export async function claimUsername(userId: string, input: string) {
  const name = input.trim().toLowerCase();
  if (!/^[a-z0-9]{7,32}$/.test(name)) {
    throw new Error('Choose 7–32 letters or digits');
  }
  return db.transaction(async (tx) => {
    const profile = await lockAccount(tx, userId);
    if (profile.username === name) {
      return name;
    }
    if (!(await reserve(tx, userId, name))) {
      throw new Error('Name unavailable');
    }
    await tx.update(referralAccounts).set({ username: name }).where(eq(referralAccounts.userId, userId));
    return name;
  });
}

export async function eligibility(userId: string, now = new Date()) {
  const [row] = await db
    .select({ created: users.createdAt, claimed: referralAccounts.credited, dismissed: referralAccounts.dismissed })
    .from(users)
    .leftJoin(referralAccounts, eq(referralAccounts.userId, users.id))
    .where(eq(users.id, userId));
  if (!row) {
    throw new Error('Account unavailable');
  }
  return {
    canClaim: !row.claimed && inClaimWindow(row.created, now),
    deadline: new Date(row.created.getTime() + day).toISOString(),
    dismissed: row.dismissed ?? false,
  };
}

export function atSignup(instant: Date) {
  return and(
    lte(referralDeals.startsAt, instant),
    gt(referralDeals.endsAt, instant),
    or(isNull(referralDeals.endedAt), gt(referralDeals.endedAt, instant)),
  );
}

export async function claimReferral(userId: string, input: string | null, now = new Date()) {
  const name = input === null ? null : parseReferralName(input);
  if (input !== null && !name) {
    throw new Error('Invalid referral');
  }
  return db.transaction(async (tx) => {
    const [alias] = name ? await tx.select().from(referralNames).where(eq(referralNames.name, name)) : [];
    const owner = alias?.userId;
    if (name && (!owner || owner === userId)) {
      throw new Error('Invalid referral');
    }
    // Lock both ends in stable order. A creator's first deal, a claim, and a
    // concurrent milestone review must agree on one order of events.
    let credited = false;
    for (const id of owner ? [owner, userId].sort() : [userId]) {
      const locked = await lockAccount(tx, id);
      if (id === userId) {
        credited = locked.credited;
      }
    }
    const [existing] = await tx.select().from(referrals).where(eq(referrals.userId, userId));
    if (existing) {
      return owner === existing.referrerId;
    }
    if (credited) {
      return false;
    }
    // Two new accounts crediting each other is the cheapest sybil pair. Both
    // ends are locked above, so the second half of the pair always sees the first.
    if (owner) {
      const [reverse] = await tx
        .select({ userId: referrals.userId })
        .from(referrals)
        .where(and(eq(referrals.userId, owner), eq(referrals.referrerId, userId)));
      if (reverse) {
        return false;
      }
    }
    const [account] = await tx.select({ created: users.createdAt }).from(users).where(eq(users.id, userId));
    if (!account || !inClaimWindow(account.created, now)) {
      return false;
    }
    if (!owner) {
      await tx.update(referralAccounts).set({ dismissed: true }).where(eq(referralAccounts.userId, userId));
      return true;
    }
    const [deal] = await tx
      .select({ id: referralDeals.id })
      .from(referralDeals)
      .where(and(eq(referralDeals.userId, owner), atSignup(account.created)));
    await tx.insert(referrals).values({ userId, referrerId: owner, signedUpAt: account.created, dealId: deal?.id });
    await tx.update(referralAccounts).set({ credited: true }).where(eq(referralAccounts.userId, userId));
    await reconcile(tx, owner, deal?.id, { contributors: isContributionPointsReadEnabledNow() });
    return true;
  });
}

export async function searchCreators(userId: string, input: string) {
  const query = input.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(query)) {
    return [];
  }
  const [viewer] = await db.select({ created: users.createdAt }).from(users).where(eq(users.id, userId));
  if (!viewer || !inClaimWindow(viewer.created, new Date())) {
    return [];
  }
  return db
    .select({ name: referralDeals.name, instagram: referralDeals.instagram })
    .from(referralDeals)
    .where(
      and(
        atSignup(viewer.created),
        sql`${referralDeals.userId} <> ${userId}`,
        sql`starts_with(${referralDeals.instagram},${query})`,
      ),
    )
    .orderBy(referralDeals.instagram)
    .limit(15);
}
