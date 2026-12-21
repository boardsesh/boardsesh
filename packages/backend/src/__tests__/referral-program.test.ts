import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { buildSchema, parse, validate } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { referralQueries, referralMutations } from '../graphql/resolvers/referrals';
import { typeDefs } from '@boardsesh/shared-schema/schema';
import * as contract from '@boardsesh/shared-schema/referrals';
import {
  boardseshTicks,
  communityRoles,
  referralAlerts,
  referralBonuses,
  referralDeals,
  referralReviews,
  referrals,
  users,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { claimReferral, claimUsername, eligibility, searchCreators } from '../services/referrals/accounts';
import { createDeal, endDeal, reviewBonus, setExclusion } from '../services/referrals/admin';
import { dashboard, listDeals, setPreferences } from '../services/referrals/dashboard';
import { anniversary, day, progressStage, visibleCounts } from '../services/referrals/logic';
import { getReferralAlert, reachableCounts } from '../services/referrals/alerts';
import { pendingSummaries, refreshClaim } from '../services/referrals/sweep';
import { resolveInvitation } from '../services/referrals/redirect';
import { insertClimber, insertClimb } from './logbook-import-fixtures';

const now = Date.now();
const instant = (offset = 0) => new Date(now + offset);
async function person(created = instant()) {
  const userId = randomUUID();
  await insertClimber(userId, created);
  return userId;
}
async function fixture() {
  const owner = await person(instant(-100 * day));
  const admin = await person(instant(-100 * day));
  const name = 'climb' + owner.slice(0, 8);
  await claimUsername(owner, name);
  const terms = {
    userId: owner,
    instagram: '@' + name,
    startsAt: instant(-1000).toISOString(),
    currency: 'EUR',
    budgetCents: 3000,
    rules: [
      { target: 'signup', threshold: 2, repeats: 2, amountCents: 1000 },
      { target: 'signup', threshold: 4, repeats: 1, amountCents: 1000 },
    ],
  };
  return { owner, admin, name, terms };
}

describe('referral contract and invitation routing', () => {
  it('validates every app and admin operation against the real GraphQL schema', () => {
    const schema = buildSchema(typeDefs.join('\n'));
    for (const query of Object.values(contract)) {
      if (typeof query === 'string') {
        expect(validate(schema, parse(query))).toEqual([]);
      }
    }
  });
  it('scopes dashboards to their owner and reserves deal management for global admins', async () => {
    const { owner, admin, terms } = await fixture();
    const localAdmin = await person();
    const ctx = (userId?: string) =>
      ({ connectionId: randomUUID(), isAuthenticated: Boolean(userId), userId }) as ConnectionContext;
    await db.insert(communityRoles).values([
      { userId: admin, role: 'admin', boardType: null },
      { userId: localAdmin, role: 'admin', boardType: 'kilter' },
    ]);
    await expect(referralQueries.referralDashboard(null, {}, ctx())).rejects.toThrow('Authentication');
    await expect(referralQueries.adminReferralAccounts(null, { query: owner }, ctx(localAdmin))).rejects.toThrow(
      'Admin role',
    );
    await expect(referralMutations.createReferralDeal(null, { input: terms }, ctx(owner))).rejects.toThrow(
      'Admin role',
    );
    await expect(
      referralQueries.adminReferralAccounts(null, { query: owner.toUpperCase() + '@test.com' }, ctx(admin)),
    ).resolves.toMatchObject([{ userId: owner }]);
    const id = await referralMutations.createReferralDeal(
      null,
      { input: { ...terms, startsAt: new Date().toISOString() } },
      ctx(admin),
    );
    expect((await referralQueries.referralDashboard(null, {}, ctx(owner))).deals[0].id).toBe(id);
    expect((await referralQueries.referralDashboard(null, {}, ctx(localAdmin))).deals).toEqual([]);
    await expect(referralQueries.adminReferralClaims(null, { dealId: id }, ctx(owner))).rejects.toThrow('Admin role');
    await expect(referralMutations.endReferralDeal(null, { id }, ctx(localAdmin))).rejects.toThrow('Admin role');
  });
  it('keeps old QR codes, prevents collisions and never exposes ordinary members through search', async () => {
    const creator = await person();
    const generated = (await dashboard(creator)).name;
    const name = 'myname' + creator.slice(0, 8);
    const friend = await person();
    await claimUsername(creator, name.toUpperCase());
    expect((await dashboard(creator)).name).toBe(name);
    await expect(claimUsername(friend, name)).rejects.toThrow();
    await expect(claimUsername(friend, 'maya')).rejects.toThrow();
    await expect(claimUsername(friend, 'boardsesh')).rejects.toThrow();
    expect(await searchCreators(friend, name)).toEqual([]);
    await expect(claimReferral(friend, '@' + name)).rejects.toThrow();
    await expect(claimReferral(creator, name)).rejects.toThrow();
    await Promise.all([claimReferral(friend, generated), claimReferral(friend, name)]);
    expect((await dashboard(creator)).counts).toMatchObject({ signup: 1, activation: null, retention: null });
  });
  it('keeps the most recent user selection final across conflicting requests and enforces the cutoff', async () => {
    const { name } = await fixture();
    const friend = await person();
    const other = await fixture();
    expect(await claimReferral(friend, null, instant())).toBe(true);
    expect(await eligibility(friend, instant(100))).toMatchObject({ canClaim: true, dismissed: true });
    expect(await claimReferral(friend, name, instant(day - 1))).toBe(true);
    expect(await claimReferral(friend, other.name, instant(day - 1))).toBe(false);
    expect(await claimReferral(await person(), name, instant(day))).toBe(false);
    expect(await claimReferral(await person(instant(-2 * day)), name)).toBe(false);
  });
  it('refuses a mutual referral between two new accounts', async () => {
    const [first, second] = [await person(instant(-1000)), await person(instant(-1000))];
    const firstName = await claimUsername(first, 'mutual' + first.slice(0, 8));
    const secondName = await claimUsername(second, 'mutual' + second.slice(0, 8));
    expect(await claimReferral(second, firstName)).toBe(true);
    expect(await claimReferral(first, secondName)).toBe(false);
    expect(await db.select().from(referrals).where(eq(referrals.userId, first))).toEqual([]);
  });
  it('routes without analytics or arbitrary redirects', async () => {
    const { admin, terms, name } = await fixture();
    const page = randomUUID();
    await createDeal(admin, { ...terms, applePageId: page }, instant(-1000));
    const mobile = await resolveInvitation(name, 'Instagram Android');
    expect(new URL(mobile!).searchParams.get('referrer')).toBe('bse_ref=' + name);
    const apple = await resolveInvitation(name, 'iPhone');
    expect(new URL(apple!).searchParams.get('ppid')).toBe(page);
    expect(await resolveInvitation(name, 'Firefox Windows')).toBe('https://www.boardsesh.com/?bse_ref=' + name);
    expect(await resolveInvitation('unknownxyz', 'Android')).toBeNull();
    expect(await searchCreators(await person(), name)).toEqual([{ name, instagram: name }]);
  });
});

describe('finite budgets and payment review', () => {
  it('rejects unlimited, overcommitted, undercommitted and concurrent overlapping deals', async () => {
    const { terms, admin } = await fixture();
    for (const budgetCents of [100, 4000]) {
      await expect(createDeal(admin, { ...terms, budgetCents })).rejects.toThrow();
    }
    await expect(createDeal(admin, { ...terms, rules: [{ ...terms.rules[0], repeats: 0 }] })).rejects.toThrow();
    const created = await Promise.allSettled([createDeal(admin, terms), createDeal(admin, terms)]);
    expect(created.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(anniversary(new Date('2024-02-29T20:00:00Z')).toISOString()).toBe('2025-02-28T20:00:00.000Z');
  });
  it('allows an Apple page renewal but never books it for another creator', async () => {
    const creators = await Promise.all([fixture(), fixture()]);
    const applePageId = randomUUID();
    const results = await Promise.allSettled(
      creators.map(({ admin, terms }) => createDeal(admin, { ...terms, applePageId }, instant(-1000))),
    );
    const winner = results.findIndex((result) => result.status === 'fulfilled');
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const { admin, terms } = creators[winner];
    const startsAt = anniversary(instant(-1000)).toISOString();
    await expect(createDeal(admin, { ...terms, startsAt, applePageId })).resolves.toBeTruthy();
    await expect(createDeal(admin, { ...creators[1 - winner].terms, startsAt, applePageId })).rejects.toThrow(
      'another account',
    );
  });
  it('locks each award, stacks rules, reopens a held occurrence and preserves paid amounts', async () => {
    const { owner, admin, terms, name } = await fixture();
    const dealId = await createDeal(admin, terms, instant(-1000));
    const friends = await Promise.all(Array.from({ length: 4 }, () => person()));
    await Promise.all([...friends, ...friends].map((friend) => claimReferral(friend, name)));
    const [deal] = await listDeals(db, owner);
    expect(deal.bonuses).toHaveLength(3);
    expect(deal.bonuses.reduce((sum, item) => sum + item.amountCents, 0)).toBe(deal.budgetCents);
    expect(deal.counts).toMatchObject({ signup: 4, activation: 0, retention: 0 });
    expect((await dashboard(owner)).counts.activation).toBeNull();
    const bonusId = deal.bonuses.find((item) => item.occurrence === 2)!.id;
    const check = async () => (await db.select().from(referralBonuses).where(eq(referralBonuses.id, bonusId)))[0];
    const exclusion = { userId: friends[0], dealId, excluded: true, reason: 'Duplicate' };
    await setExclusion(admin, exclusion);
    expect((await check()).status).toBe('held');
    expect(await reviewBonus(admin, { bonusId, status: 'approved' })).toBe(false);
    await claimReferral(await person(), name);
    expect((await check()).status).toBe('pending');
    const payment = { bonusId, status: 'paid', paidAt: instant().toISOString(), reference: 'receipt' };
    await expect(reviewBonus(admin, payment)).rejects.toThrow();
    await reviewBonus(admin, { bonusId, status: 'approved' });
    await Promise.all([reviewBonus(admin, payment), reviewBonus(admin, payment)]);
    expect(
      await db
        .select()
        .from(referralReviews)
        .where(and(eq(referralReviews.bonusId, bonusId), eq(referralReviews.action, 'paid'))),
    ).toHaveLength(1);
    await setExclusion(admin, { ...exclusion, userId: friends[1] });
    expect((await check()).status).toBe('paid');
    expect((await dashboard(owner)).deals[0].bonuses.find((bonus) => bonus.id === bonusId)?.reference).toBeNull();
  });
  it('keeps late claims and offline activity on their original deal and excludes post-expiry signups', async () => {
    const { owner, admin, terms, name } = await fixture();
    const dealId = await createDeal(
      admin,
      { ...terms, rules: [{ target: 'retention', threshold: 1, repeats: 1, amountCents: 3000 }] },
      instant(-1000),
    );
    const expiry = anniversary(instant(-1000));
    const signed = new Date(expiry.getTime() - 1000);
    const friend = await person(signed);
    await claimReferral(friend, name, expiry);
    await claimReferral(await person(expiry), name, expiry);
    const climbUuid = randomUUID();
    await insertClimb(climbUuid, 'kilter');
    await db.insert(boardseshTicks).values(
      [1, 9].map((offset) => ({
        uuid: randomUUID(),
        userId: friend,
        climbUuid,
        boardType: 'kilter',
        angle: 40,
        climbedAt: new Date(signed.getTime() + day * offset).toISOString(),
        status: 'attempt' as const,
      })),
    );
    const [claim] = await db.select().from(referrals).where(eq(referrals.userId, friend));
    expect(claim.dealId).toBe(dealId);
    await refreshClaim(claim, new Date(expiry.getTime() + 32 * day));
    const [deal] = await listDeals(db, owner);
    expect(deal.counts).toMatchObject({ signup: 1, activation: 1, retention: 1 });
    expect(deal.bonuses).toHaveLength(1);
    expect((await dashboard(owner)).counts.signup).toBe(2);
  });
  it('preserves the attribution lock and approved payment when a creator closes their account', async () => {
    const { owner, admin, terms, name } = await fixture();
    const id = await createDeal(admin, terms, instant(-1000));
    const friend = await person();
    await claimReferral(friend, name);
    await claimReferral(await person(), name);
    const [deal] = await listDeals(db, owner);
    const bonusId = deal.bonuses[0].id;
    await reviewBonus(admin, { bonusId, status: 'approved' });
    await db.delete(users).where(eq(users.id, owner));
    expect((await eligibility(friend)).canClaim).toBe(false);
    expect(await claimReferral(friend, (await fixture()).name)).toBe(false);
    expect((await listDeals(db)).find((item) => item.id === id)?.userId).toBe('');
    expect(
      await reviewBonus(admin, {
        bonusId,
        status: 'paid',
        reference: 'paid after closure',
        paidAt: instant().toISOString(),
      }),
    ).toBe(true);
    await expect(claimUsername(admin, name)).rejects.toThrow();
  });

  it('closes intake early without deleting prior claims', async () => {
    const { owner, admin, terms, name } = await fixture();
    const dealId = await createDeal(admin, terms, instant(-1000));
    await endDeal(admin, dealId, instant(100));
    await claimReferral(await person(), name, instant(250));
    await claimReferral(await person(instant(100)), name, instant(250));
    expect((await listDeals(db, owner))[0].counts.signup).toBe(1);
  });
});

describe('threshold notifications', () => {
  it('rounds up, restarts each group and skips intermediate steps', () => {
    expect([1, 2, 3, 4, 5].map((n) => progressStage(n, 5, 5))).toEqual([0, 0, 50, 80, 100]);
    expect([10, 15, 18, 20].map((n) => progressStage(n, 20, 10))).toEqual([0, 50, 80, 100]);
    expect(progressStage(1, 1, 1)).toBe(100);
  });
  it('hides every activity count, contributors included, until 5 signups', () => {
    expect(visibleCounts({ signup: 4, activation: 3, retention: 2, contributors: 1 })).toEqual({
      signup: 4,
      activation: null,
      retention: null,
      contributors: null,
    });
    const shown = { signup: 5, activation: 3, retention: 2, contributors: 1 };
    expect(visibleCounts(shown)).toEqual(shown);
    expect(visibleCounts({ ...shown, contributors: null }).contributors).toBeNull();
  });
  it('reports no contributors yet and never sends a Community builder alert without a count', async () => {
    const { owner, name } = await fixture();
    await setPreferences(owner, true, true);
    for (let i = 0; i < 5; i++) {
      await claimReferral(await person(), name);
    }
    expect((await dashboard(owner)).counts).toEqual({ signup: 5, activation: 0, retention: 0, contributors: null });
    const goal = { key: 'communityBuilder', target: 'contributors', threshold: 3, groupSize: 3, dealId: null } as const;
    const [event] = await db
      .insert(referralAlerts)
      .values({ userId: owner, items: [{ ...goal, stage: 50 }] })
      .returning();
    expect(await getReferralAlert(event.id, owner)).toBeNull();
  });
  it.each([true, false])('groups individual signups into one summary with reminders %s', async (reminders) => {
    const { owner, name, terms, admin } = await fixture();
    await createDeal(admin, terms, instant(-1000));
    await setPreferences(owner, reminders, true);
    for (let i = 0; i < 4; i++) {
      await claimReferral(await person(), name);
    }
    const ready = (await pendingSummaries(new Date())).filter((item) => item.userId === owner);
    expect(ready).toHaveLength(1);
    expect(await getReferralAlert(ready[0].id, owner)).toMatchObject({ kind: 'multiplePending' });
    expect((await pendingSummaries(new Date())).filter((item) => item.userId === owner)).toHaveLength(1);
  });
  it('suppresses progress reminders for an unreachable activation target after expiry', async () => {
    const { owner, name, terms, admin } = await fixture();
    const signup = instant(-8 * day);
    const dealId = await createDeal(
      admin,
      {
        ...terms,
        startsAt: signup.toISOString(),
        rules: [{ target: 'activation', threshold: 2, repeats: 1, amountCents: 3000 }],
      },
      signup,
    );
    await setPreferences(owner, true, false);
    for (let i = 0; i < 2; i++) {
      await claimReferral(await person(signup), name, signup);
    }
    const [claim] = await db.select().from(referrals).where(eq(referrals.dealId, dealId));
    const climbUuid = randomUUID();
    await insertClimb(climbUuid, 'kilter');
    await db.insert(boardseshTicks).values({
      uuid: randomUUID(),
      userId: claim.userId,
      climbUuid,
      boardType: 'kilter',
      angle: 40,
      climbedAt: instant(-6 * day).toISOString(),
      status: 'attempt',
    });
    await refreshClaim(claim, new Date());
    const [event] = await db.select().from(referralAlerts).where(eq(referralAlerts.userId, owner));
    expect((await getReferralAlert(event.id, owner))?.kind).toBe('half');
    const [open] = await db.select().from(referralDeals).where(eq(referralDeals.id, dealId));
    expect(await reachableCounts(db, open, false)).toEqual({ signup: 0, activation: 0, retention: 0, contributors: 0 });
    await endDeal(admin, dealId);
    expect(await getReferralAlert(event.id, owner)).toBeNull();
    const [closed] = await db.select().from(referralDeals).where(eq(referralDeals.id, dealId));
    // One invitee started inside the 7 days; the other can't any more. Contributors never caps a deal.
    expect(await reachableCounts(db, closed, true)).toEqual({
      signup: 0,
      activation: 1,
      retention: 1,
      contributors: 0,
    });
  });
  it('checks preferences and current progress again before sending a reminder', async () => {
    const { owner, name, admin, terms } = await fixture();
    await createDeal(admin, terms, instant(-1000));
    await setPreferences(owner, true, false);
    await claimReferral(await person(), name);
    const [event] = await db.select().from(referralAlerts).where(eq(referralAlerts.userId, owner));
    expect(await getReferralAlert(event.id, owner)).toMatchObject({ kind: 'half', remaining: 1 });
    await setPreferences(owner, false, false);
    expect(await getReferralAlert(event.id, owner)).toBeNull();
    await setPreferences(owner, true, true);
    await claimReferral(await person(), name);
    expect(await getReferralAlert(event.id, owner)).toBeNull();
    expect(await getReferralAlert(event.id, admin)).toBeNull();
  });
});
