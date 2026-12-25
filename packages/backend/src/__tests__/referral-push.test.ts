import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  notificationDeliveries,
  notificationDevices,
  notifications,
  referralAccounts,
  referralAlerts,
  referralBonuses,
  referralDeals,
  referrals,
  users,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { notificationPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import * as queue from '../services/job-queue';
import { NOTIFICATION_PUSH_QUEUE } from '../services/notification-push-options';
import { enqueueReferralPush, referralPushCopy, referralPushTarget } from '../services/referrals/push';
import { reconcile } from '../services/referrals/rewards';
import { deliverSprayNotification } from '../services/spray-detection-notifications';
import { DAY_MS, insertClimber, insertDevice } from './logbook-import-fixtures';
import { fakeBoss } from './year-recap-push-fixtures';

async function setup() {
  const owner = randomUUID();
  await insertClimber(owner, new Date(Date.now() - DAY_MS * 45));
  await insertDevice(owner, new Date(Date.now() + DAY_MS));
  await db.insert(referralAccounts).values({ userId: owner, reminders: true });
  const [deal] = await db
    .insert(referralDeals)
    .values({
      userId: owner,
      instagram: 'creator',
      name: 'creator',
      startsAt: new Date(Date.now() - DAY_MS),
      endsAt: new Date(Date.now() + DAY_MS),
      currency: 'USD',
      budgetCents: 5000,
      rules: [
        { id: randomUUID(), target: 'signup', threshold: 10, repeats: 3, amountCents: 1000 },
        { id: randomUUID(), target: 'signup', threshold: 30, repeats: 1, amountCents: 2000 },
      ],
    })
    .returning();
  const add = async (signups: number) => {
    const recruits = Array.from({ length: signups }, () => randomUUID());
    await db.insert(users).values(recruits.map((id) => ({ id, email: id + '@test.example' })));
    await db.insert(referrals).values(
      recruits.map((userId) => ({
        userId,
        referrerId: owner,
        dealId: deal.id,
        signedUpAt: new Date(),
      })),
    );
    await db.transaction((tx) => reconcile(tx, owner, deal.id));
    return recruits;
  };
  const alerts = () => db.select().from(referralAlerts).where(eq(referralAlerts.userId, owner));
  const { send, boss } = fakeBoss();
  vi.spyOn(queue, 'requireJobQueue').mockReturnValue(boss);
  return { owner, add, deal, alerts, send, boss };
}

const deliveries = (eventId: string) =>
  db.select().from(notificationDeliveries).where(eq(notificationDeliveries.notificationUuid, eventId));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('referral push events', () => {
  it('claims one job per live installation, even on racing dispatches, without posting to the feed', async () => {
    const { owner, add, alerts, send } = await setup();
    await add(5);
    const [event] = await alerts();
    await db.insert(notificationDevices).values([
      {
        installationId: randomUUID(),
        token: randomUUID(),
        userId: owner,
        locale: 'de',
        platform: 'android',
        expiresAt: new Date(Date.now() + DAY_MS),
      },
      {
        installationId: randomUUID(),
        token: randomUUID(),
        userId: owner,
        locale: 'fr',
        platform: 'ios',
        expiresAt: new Date(Date.now() - DAY_MS),
      },
    ]);
    await Promise.all([enqueueReferralPush(event.id, owner), enqueueReferralPush(event.id, owner)]);
    const jobs = await deliveries(event.id);
    expect(jobs.map((job) => job.locale).sort()).toEqual(['de', 'en-US']);
    expect(send).toHaveBeenCalledTimes(2);
    for (const job of jobs) {
      expect(send).toHaveBeenCalledWith(
        NOTIFICATION_PUSH_QUEUE,
        { deliveryId: job.id },
        expect.objectContaining({ db: expect.anything() }),
      );
    }
    const listed = await db
      .select({ visible: notificationPrivacyCondition(owner) })
      .from(notifications)
      .where(eq(notifications.uuid, event.id));
    expect(listed).toEqual([{ visible: false }]);
  });

  it('retries a failed queue write without claiming the event or changing progress', async () => {
    const { owner, add, alerts, send } = await setup();
    await add(8);
    const [event] = await alerts();
    send.mockResolvedValueOnce(null);
    await expect(enqueueReferralPush(event.id, owner)).rejects.toThrow('PUSH_ENQUEUE_FAILED');
    expect(await deliveries(event.id)).toHaveLength(0);
    await enqueueReferralPush(event.id, owner);
    expect(await deliveries(event.id)).toHaveLength(1);
    expect(await alerts()).toEqual([event]);
  });

  it('rechecks progress and consent at delivery and skips stale alerts', async () => {
    const { owner, add, alerts, boss } = await setup();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await add(5);
    const [half] = await alerts();
    expect((await referralPushTarget(half.id, owner, 'en-US'))?.copy.body).toContain('5 more signups');
    expect(await referralPushTarget(half.id, randomUUID(), 'en-US')).toBeNull();
    await enqueueReferralPush(half.id, owner);
    await add(3);
    const near = (await alerts()).find((event) => event.id !== half.id)!;
    await enqueueReferralPush(near.id, owner);
    const [firstJob] = await deliveries(half.id);
    await deliverSprayNotification(boss, firstJob.id);
    expect((await deliveries(half.id))[0].status).toBe('skipped');
    await db.update(referralAccounts).set({ reminders: false }).where(eq(referralAccounts.userId, owner));
    const [secondJob] = await deliveries(near.id);
    await deliverSprayNotification(boss, secondJob.id);
    expect((await deliveries(near.id))[0].status).toBe('skipped');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses current progress and only exposes the routing data in the payload', async () => {
    const { owner, add, alerts, boss } = await setup();
    await add(4);
    expect(await alerts()).toHaveLength(0);
    await add(4);
    const [event] = await alerts();
    await enqueueReferralPush(event.id, owner);
    await add(1);
    expect(await alerts()).toHaveLength(1);
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ data: [{ status: 'ok', id: 'ticket' }] }) });
    vi.stubGlobal('fetch', fetch);
    const [job] = await deliveries(event.id);
    await deliverSprayNotification(boss, job.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetch.mock.calls[0][1].body);
    expect(payload.body).toContain('1 more signup ');
    expect(payload.data).toEqual({
      type: 'follow',
      userId: '',
      notificationType: 'referral_milestone',
      notificationUuid: event.id,
    });
    expect((await deliveries(event.id))[0].status).toBe('receipt');
  });

  it('combines stacked wins, keeps bonuses pending and drops the summary once reviewed', async () => {
    const { owner, deal, add, alerts } = await setup();
    await add(8);
    await db
      .update(referralAccounts)
      .set({ reminders: false, celebrations: true })
      .where(eq(referralAccounts.userId, owner));
    await add(24);
    await db.transaction((tx) => reconcile(tx, owner, deal.id));
    const notices = await alerts();
    expect(notices).toHaveLength(2);
    const summary = notices.find((event) => event.items.some((item) => item.stage === 100))!;
    expect(summary.items).toHaveLength(4);
    const sent = await referralPushTarget(summary.id, owner, 'en-US');
    expect(sent?.copy.body).toContain('several milestones');
    expect(sent?.copy.body).toContain('pending review');
    expect(JSON.stringify(sent)).not.toMatch(/creator|USD|\$/);
    await db.update(referralBonuses).set({ status: 'approved' }).where(eq(referralBonuses.dealId, deal.id));
    expect(await referralPushTarget(summary.id, owner, 'en-US')).toBeNull();
  });

  it.each(['en-US', 'es', 'fr', 'de', 'it', 'zh-CN'])(
    'supplies localized reminder and celebration copy for %s',
    (locale) => {
      const copy = referralPushCopy(locale, { kind: 'near', remaining: 2, target: 'activation' });
      expect(copy.body).toContain('2');
      expect(copy.body).not.toContain('{{');
      for (const kind of ['pending', 'reached', 'multiple', 'multiplePending'] as const) {
        expect(referralPushCopy(locale, { kind, remaining: 0, target: 'signup' }).body).toBeTruthy();
      }
      for (const kind of ['half', 'near'] as const) {
        const generic = referralPushCopy(locale, { kind, remaining: 1, target: 'activation' });
        for (const remaining of [1, 2]) {
          const builder = referralPushCopy(locale, { kind, remaining, target: 'contributors' });
          expect(builder.body).toContain(String(remaining));
          expect(builder.body).not.toContain('{{');
          expect(builder.title).not.toBe(generic.title);
        }
      }
      const reached = referralPushCopy(locale, { kind: 'reached', remaining: 0, target: 'contributors' });
      expect(reached.body).not.toBe(referralPushCopy(locale, { kind: 'reached', remaining: 0, target: 'signup' }).body);
    },
  );

  it('names points earned, picks the plural and keeps the generic title for a Community builder win', () => {
    expect(referralPushCopy('en-US', { kind: 'half', remaining: 1, target: 'contributors' })).toEqual({
      title: 'Halfway to Community builder',
      body: 'Just 1 more invite earning you points to unlock Community builder.',
    });
    expect(referralPushCopy('en-US', { kind: 'near', remaining: 2, target: 'contributors' })).toEqual({
      title: 'Almost a Community builder',
      body: 'Just 2 more invites earning you points to unlock Community builder.',
    });
    expect(referralPushCopy('en-US', { kind: 'reached', remaining: 0, target: 'contributors' })).toEqual({
      title: 'Your referrals',
      body: 'You unlocked Community builder. Your invites are earning you points.',
    });
  });
});
