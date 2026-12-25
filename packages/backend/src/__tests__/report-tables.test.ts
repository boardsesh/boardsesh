import { randomUUID } from 'node:crypto';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { lockAccounts } from '../services/lock-accounts';

const { betaLinkRemovals, betaLinkReports, climberReports, commentReports, users } = schema;

let climber: string;
let reporter: string;
let other: string;
let admin: string;

const refusedBy = (constraint: string) => ({ cause: { constraint_name: constraint } });
const deleteAccount = (id: string) => db.delete(users).where(eq(users.id, id));

beforeEach(async () => {
  [climber, reporter, other, admin] = Array.from({ length: 4 }, () => randomUUID());
  await db
    .insert(users)
    .values([climber, reporter, other, admin].map((id) => ({ id, name: 'climber', email: id + '@example.test' })));
});

describe('reports about a climber', () => {
  const report = (change: Partial<typeof climberReports.$inferInsert> = {}) =>
    db.insert(climberReports).values({ climberId: climber, reporterId: reporter, reason: 'BULLYING', ...change });
  const reports = () =>
    db.select().from(climberReports).where(eq(climberReports.climberId, climber)).orderBy(asc(climberReports.id));

  it('has one that waits per pair, and a new one after an answer', async () => {
    await report();
    await expect(report({ reason: 'OTHER' })).rejects.toMatchObject(refusedBy('climber_reports_waiting_idx'));
    await report({ reporterId: other });
    await report({ climberId: reporter, reporterId: climber });
    for (let again = 0; again < 2; again += 1) {
      await db
        .update(climberReports)
        .set({ resolvedAt: new Date(), resolvedBy: admin, outcome: 'NOTHING_TO_DO' })
        .where(eq(climberReports.reporterId, reporter));
      await report();
    }
    await expect(reports()).resolves.toHaveLength(4);
  });

  it('is never about yourself', async () => {
    await expect(report({ reporterId: climber })).rejects.toMatchObject(refusedBy('climber_reports_not_self'));
  });

  it('outlives whoever reported and answered, and goes with the climber', async () => {
    await report();
    await report({ reporterId: other });
    await db.update(climberReports).set({ resolvedBy: admin }).where(eq(climberReports.reporterId, other));
    // Two that wait without a reporter are not a pair.
    for (const id of [reporter, other, admin]) {
      await deleteAccount(id);
    }
    const nobody = { reporterId: null, resolvedBy: null, resolvedAt: null };
    await expect(reports()).resolves.toMatchObject([nobody, nobody]);
    await deleteAccount(climber);
    await expect(reports()).resolves.toEqual([]);
  });
});

describe('reports about a comment', () => {
  const report = (change: Partial<typeof commentReports.$inferInsert> = {}) => {
    const comment = {
      commentUuid: randomUUID(),
      entityType: 'climb',
      entityId: 'this-climb',
      seenBody: 'Rude',
    } as const;
    return db
      .insert(commentReports)
      .values({ ...comment, authorId: climber, reporterId: reporter, reason: 'ABUSE', ...change });
  };

  it('has one per climber and comment, ever, and never about your own', async () => {
    const commentUuid = randomUUID();
    await report({ commentUuid, resolvedAt: new Date(), resolvedBy: admin, outcome: 'KEEP' });
    await expect(report({ commentUuid })).rejects.toMatchObject(refusedBy('comment_reports_reporter_idx'));
    await report({ commentUuid, reporterId: other });
    await report();
    // Without a reporter they are not the same.
    await report({ commentUuid, reporterId: null });
    await report({ commentUuid, reporterId: null });
    await expect(report({ reporterId: climber })).rejects.toMatchObject(refusedBy('comment_reports_not_own'));
  });
});

describe('beta links', () => {
  let videoIdentity: string;
  beforeEach(() => {
    videoIdentity = 'instagram:' + randomUUID();
  });
  const where = { boardType: 'kilter', climbUuid: 'this-climb' };

  it('has one report per climber and link on a climb, ever', async () => {
    const report = (change: Partial<typeof betaLinkReports.$inferInsert> = {}) =>
      db.insert(betaLinkReports).values({
        ...where,
        videoIdentity,
        link: 'https://www.instagram.com/reel/abc/',
        reporterId: reporter,
        reason: 'SPAM',
        ...change,
      });
    const again = refusedBy('beta_link_reports_reporter_idx');
    await report();
    await db
      .update(betaLinkReports)
      .set({ resolvedAt: new Date(), resolvedBy: admin, outcome: 'LEAVE_ON' })
      .where(eq(betaLinkReports.videoIdentity, videoIdentity));
    await expect(report({ link: 'https://instagram.com/p/abc/' })).rejects.toMatchObject(again);
    await report({ climbUuid: 'another-climb' });
    await report({ boardType: 'tension' });
    await report({ reporterId: other });
    for (const id of [reporter, other, admin]) {
      await deleteAccount(id);
    }
    const kept = await db.select().from(betaLinkReports).where(eq(betaLinkReports.videoIdentity, videoIdentity));
    expect(kept.map(({ reporterId, resolvedBy }) => [reporterId, resolvedBy])).toEqual(Array(4).fill([null, null]));
  });

  it('is off once per climb, also when the admin is gone', async () => {
    const removal = { ...where, videoIdentity, reason: 'NOT_THE_CLIMB', removedBy: admin } as const;
    await db.insert(betaLinkRemovals).values({ ...removal, tickUuid: 'a log that is gone' });
    await expect(db.insert(betaLinkRemovals).values({ ...removal, reason: 'ABUSE' })).rejects.toMatchObject(
      refusedBy('beta_link_removals_video_idx'),
    );
    await db.insert(betaLinkRemovals).values({ ...removal, climbUuid: 'another-climb' });
    await deleteAccount(admin);
    const kept = await db.select().from(betaLinkRemovals).where(eq(betaLinkRemovals.videoIdentity, videoIdentity));
    expect(kept.map(({ removedBy }) => removedBy)).toEqual([null, null]);
  });
});

describe('lockAccounts', () => {
  it('keeps every account it names from being deleted, or locked by a sign-out', async () => {
    await db.transaction(async (tx) => {
      await lockAccounts(tx, [other, null, climber, undefined]);
      const elsewhere = (work: (tx: Parameters<typeof lockAccounts>[0]) => Promise<unknown>) =>
        db.transaction(async (second) => {
          await second.execute(sql`SET LOCAL lock_timeout = '300ms'`);
          await work(second);
        });
      for (const id of [climber, other]) {
        const account = eq(users.id, id);
        const timedOut = { cause: { code: '55P03' } };
        await expect(elsewhere((second) => second.delete(users).where(account))).rejects.toMatchObject(timedOut);
        await expect(
          elsewhere((second) => second.select().from(users).where(account).for('update')),
        ).rejects.toMatchObject(timedOut);
      }
      await elsewhere((second) => second.update(users).set({ name: 'renamed' }).where(eq(users.id, climber)));
      await elsewhere((second) => lockAccounts(second, [climber, other]));
      await elsewhere((second) => second.delete(users).where(eq(users.id, reporter)));
    });
    await db.delete(users).where(inArray(users.id, [climber, other]));
  });

  it('takes them in one order, so that two at once never wait for each other', async () => {
    const [first, last] = [`a-${randomUUID()}`, `b-${randomUUID()}`];
    // Stored the other way around, which is how they are found without an order.
    for (const id of [last, first]) {
      await db.insert(users).values({ id, name: 'climber', email: id + '@example.test' });
    }
    let locks: Promise<unknown> | undefined;
    await db.transaction(async (deletion) => {
      await deletion.select().from(users).where(eq(users.id, first)).for('update');
      const [{ pid }] = await deletion.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
      locks = db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL enable_indexscan = off`);
        await lockAccounts(tx, [last, first]);
      });
      const somebodyWaits = sql`
        SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))) AS waits`;
      await expect.poll(async () => (await db.execute<{ waits: boolean }>(somebodyWaits))[0]?.waits).toBe(true);
      // It waits for the first, and does not have the last yet.
      await db.transaction((tx) => tx.select().from(users).where(eq(users.id, last)).for('update', { noWait: true }));
    });
    await locks;
  });

  it('has nothing to do for nobody', async () => {
    await expect(db.transaction((tx) => lockAccounts(tx, [null, undefined]))).resolves.toEqual(new Set());
  });
});
