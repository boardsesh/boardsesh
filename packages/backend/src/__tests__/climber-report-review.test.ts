import { eq } from 'drizzle-orm';
import { graphql } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ClimberReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import { climbVideoMutations } from '../graphql/resolvers/climb-videos';
import { pubsub } from '../pubsub';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climberReportWorld, untilWaiting, type ClimberReportWorld } from './helpers/climber-report-world';

const DAY = 24 * 60 * 60 * 1000;
const changed = refusedWith('CLIMBER_REPORTS_CHANGED');
let world: ClimberReportWorld;
let reporter: string;

const deleteAccount = (id: string) => db.delete(schema.users).where(eq(schema.users.id, id));
const typesHeardBy = async (userId: string) => (await world.heardBy(userId)).map(({ type }) => type);

beforeEach(async () => {
  world = await climberReportWorld();
  reporter = await world.addPerson('reporter');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the queue', () => {
  it('says who reported a climber, for what, and what they saw', async () => {
    const { sam, admin } = world;
    const first = 'https://img.example.test/sam.png?v=1';
    await db.insert(schema.userProfiles).values({ userId: sam, displayName: 'Rude name', avatarUrl: first });
    await world.report(reporter, { reason: 'NAME_OR_PICTURE' });
    await world.resolve({ upTo: (await world.inQueue())!.upTo, decision: 'DEALT_WITH', note: ' Wrote to Sam ' });
    await world.report(reporter, { reason: 'OTHER', note: 'Still the same name' });
    const changes = { displayName: 'Sam', avatarUrl: 'https://img.example.test/sam.png?v=2' };
    await db.update(schema.userProfiles).set(changes).where(eq(schema.userProfiles.userId, sam));
    const other = await world.addPerson('other');
    await world.report(other);
    await climbVideoMutations.setClimbVideoPosting(null, { userId: sam, allowed: false }, viewer(admin));

    const source = `{ climberReports { totalCount nextCursor items {
      climber { id displayName avatarUrl } waitingReports waitingSince upTo postingStopped
      reports { id reason note reporter { id displayName avatarUrl } nameThen pictureChanged createdAt outcome adminNote
        resolvedAt } } } }`;
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: viewer(admin) });
    expect(errors).toBeUndefined();
    const [answered, waiting, newest] = await world.reports();
    const reportedBy = { id: reporter, displayName: 'reporter', avatarUrl: null };
    const seenThen = { reporter: reportedBy, nameThen: 'Rude name', pictureChanged: true };
    const open = { outcome: null, adminNote: null, resolvedAt: null };
    expect(JSON.parse(JSON.stringify(data)).climberReports).toEqual({
      totalCount: 1,
      nextCursor: null,
      items: [
        {
          climber: { id: sam, ...changes },
          waitingReports: 2,
          waitingSince: waiting.createdAt.toISOString(),
          upTo: String(newest.id),
          postingStopped: true,
          reports: [
            {
              ...open,
              ...seenThen,
              id: String(waiting.id),
              reason: 'OTHER',
              note: 'Still the same name',
              createdAt: waiting.createdAt.toISOString(),
            },
            {
              ...open,
              id: String(newest.id),
              reason: 'BULLYING',
              note: null,
              reporter: { id: other, displayName: 'other', avatarUrl: null },
              nameThen: null,
              pictureChanged: false,
              createdAt: newest.createdAt.toISOString(),
            },
            {
              ...seenThen,
              id: String(answered.id),
              reason: 'NAME_OR_PICTURE',
              note: null,
              createdAt: answered.createdAt.toISOString(),
              outcome: 'DEALT_WITH',
              adminNote: 'Wrote to Sam',
              resolvedAt: answered.resolvedAt!.toISOString(),
            },
          ],
        },
      ],
    });
  });

  it('has the longest waiting first, and pages through them while others are answered', async () => {
    const climbers = [world.sam, ...(await Promise.all(Array.from({ length: 4 }, () => world.addPerson())))];
    for (const climberId of climbers) {
      await world.report(await world.addPerson(), { climberId });
    }
    // Another report doesn't send the first one to the back.
    await world.report(reporter);
    const idsOf = ({ items }: ClimberReviewPage) => items.map(({ climber }) => climber.id);
    const first = await world.queue({ limit: 2 });
    expect(first).toMatchObject({ totalCount: 5, nextCursor: expect.any(String) });
    expect(idsOf(first)).toEqual(climbers.slice(0, 2));
    // With an offset the next page would now skip one.
    await world.answer(climbers[0]);
    const second = await world.queue({ limit: 2, cursor: first.nextCursor });
    const third = await world.queue({ limit: 2, cursor: second.nextCursor });
    expect([...idsOf(second), ...idsOf(third)]).toEqual(climbers.slice(2));
    expect(third).toMatchObject({ totalCount: 4, nextCursor: null });
    await expect(world.queue({ limit: 0 }).then(idsOf)).resolves.toEqual([climbers[1]]);
    await expect(world.queue({ cursor: 'nonsense' })).rejects.toThrow('Invalid cursor');
  });

  it('shows at most 50 reports of a climber, the ones that wait first, and counts them all', async () => {
    const answered = {
      climberId: world.sam,
      reason: 'BULLYING',
      outcome: 'DEALT_WITH',
      resolvedAt: new Date(),
    } as const;
    const waiting = { climberId: world.sam, reason: 'OTHER', createdAt: new Date(Date.now() - DAY) } as const;
    await db
      .insert(schema.climberReports)
      .values([...Array.from({ length: 25 }, () => waiting), ...Array.from({ length: 30 }, () => answered)]);
    const item = (await world.inQueue())!;
    expect(item).toMatchObject({ waitingReports: 25, waitingSince: waiting.createdAt.toISOString() });
    expect(item.reports.map(({ outcome }) => outcome)).toEqual([
      ...Array(25).fill(null),
      ...Array(25).fill('DEALT_WITH'),
    ]);
  });

  it('leaves waiting what is over 50, because the admin was not shown it', async () => {
    const waiting = { climberId: world.sam, reason: 'BULLYING' } as const;
    await db.insert(schema.climberReports).values(Array.from({ length: 52 }, () => waiting));
    await world.report(reporter, { reason: 'OTHER', note: 'What the others bury' });
    const ids = (await world.reports()).map(({ id }) => String(id));
    const idsIn = ({ reports }: ClimberReviewPage['items'][number]) => reports.map(({ id }) => id);

    const first = (await world.inQueue())!;
    expect(first).toMatchObject({ waitingReports: 53, upTo: ids[49] });
    expect(idsIn(first)).toEqual(ids.slice(0, 50));
    await world.resolve({ upTo: first.upTo });
    await expect(world.heardBy(reporter)).resolves.toEqual([]);

    const second = (await world.inQueue())!;
    expect(second).toMatchObject({ waitingReports: 3, upTo: ids[52] });
    expect(idsIn(second).slice(0, 4)).toEqual([...ids.slice(50), ids[49]]);
    await world.resolve({ upTo: second.upTo });
    await expect(world.inQueue()).resolves.toBeUndefined();
    await expect(typesHeardBy(reporter)).resolves.toEqual(['climber_report_answered']);
  });

  it('never says to an admin that somebody reported them', async () => {
    const other = await world.addAdmin();
    await world.report(reporter, { climberId: world.admin });
    const nothing = { items: [], nextCursor: null, totalCount: 0 };
    await expect(world.queue()).resolves.toEqual(nothing);
    const { items } = await world.queue({}, other);
    expect(items).toMatchObject([{ climber: { id: world.admin }, waitingReports: 1 }]);
    // The same answer whether there is one or not.
    const { upTo } = items[0];
    const own = refusedWith('NOT_FOUND');
    await expect(world.resolve({ climberId: world.admin, upTo })).rejects.toMatchObject(own);
    await expect(world.resolve({ climberId: other, upTo }, other)).rejects.toMatchObject(own);
    await expect(world.reports(world.admin)).resolves.toMatchObject([{ outcome: null }]);
    await expect(world.resolve({ climberId: world.admin, upTo }, other)).resolves.toBe(true);
    await expect(world.heardBy(world.admin)).resolves.toEqual([]);
  });

  it('is for admins alone, and so is an answer', async () => {
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    for (const userId of [world.sam, reporter, await world.addAdmin('kilter')]) {
      await expect(world.queue({}, userId)).rejects.toThrow('Admin role required');
      await expect(world.resolve({ upTo }, userId)).rejects.toThrow('Admin role required');
    }
    const source = '{ climberReports { totalCount } }';
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: signedOut() });
    expect([data, errors?.length]).toEqual([null, 1]);
    await expect(world.reports()).resolves.toMatchObject([{ outcome: null }]);
  });
});

describe('an answer', () => {
  it.each(['NOTHING_TO_DO', 'DEALT_WITH'] as const)('of %s tells each reporter that we looked', async (decision) => {
    const publish = vi.spyOn(pubsub, 'publishNotificationEvent');
    const other = await world.addPerson('other');
    await world.report(reporter);
    await world.report(other, { reason: 'PRETENDING' });
    const { upTo } = (await world.inQueue())!;
    await expect(world.resolve({ upTo, decision, note: 'We wrote to Sam' })).resolves.toBe(true);

    const answer = { outcome: decision, resolvedBy: world.admin, adminNote: 'We wrote to Sam' };
    expect(await world.reports()).toMatchObject(Array(2).fill({ ...answer, resolvedAt: expect.any(Date) }));
    await expect(world.queue()).resolves.toEqual({ items: [], nextCursor: null, totalCount: 0 });

    // Once each, with who it is about, and without anything that we said or did.
    const notice = { type: 'climber_report_answered', entityId: world.sam, entityType: null, actorId: null };
    for (const userId of [reporter, other]) {
      const heard = await world.heardBy(userId);
      expect(heard).toMatchObject([notice]);
      for (const secret of [decision, 'wrote', world.admin, userId === other ? reporter : other]) {
        expect(JSON.stringify(heard)).not.toContain(secret);
      }
    }
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish.mock.calls.map(([userId]) => userId).sort()).toEqual([reporter, other].sort());
    expect(publish).toHaveBeenCalledWith(reporter, { notification: expect.objectContaining(notice) });
    // And nothing to Sam, ever.
    await expect(world.heardBy(world.sam)).resolves.toEqual([]);
  });

  it('doesn’t count for a report that the admin has not seen, or for another climber', async () => {
    const [later, another] = [await world.addPerson(), await world.addPerson()];
    await world.report(later, { climberId: another });
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    await world.report(later);
    await expect(world.resolve({ upTo })).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([{ outcome: 'NOTHING_TO_DO' }, { outcome: null }]);
    expect(await world.reports(another)).toMatchObject([{ outcome: null }]);
    await expect(world.inQueue()).resolves.toMatchObject({ waitingReports: 1 });
    await expect(typesHeardBy(later)).resolves.toEqual([]);
    // What they looked at has its answer now.
    await expect(world.resolve({ upTo })).rejects.toMatchObject(changed);
    await expect(world.answer()).resolves.toBe(true);
    await expect(typesHeardBy(later)).resolves.toEqual(['climber_report_answered']);
  });

  it('leaves waiting what the same climber reports while it is given', async () => {
    await world.report(reporter);
    let again: Promise<boolean> | undefined;
    await db.transaction(async (tx) => {
      const answered = { outcome: 'NOTHING_TO_DO', resolvedAt: new Date(), resolvedBy: world.admin } as const;
      await tx.update(schema.climberReports).set(answered).where(eq(schema.climberReports.climberId, world.sam));
      again = world.report(reporter, { reason: 'PRETENDING' });
      await untilWaiting(1);
    });
    await expect(again).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([
      { reason: 'BULLYING', outcome: 'NOTHING_TO_DO' },
      { reason: 'PRETENDING', outcome: null },
    ]);
  });

  it('is given once, when two admins press at the same time', async () => {
    const other = await world.addAdmin();
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    const outcomes = await Promise.allSettled([
      world.resolve({ upTo }),
      world.resolve({ upTo, decision: 'DEALT_WITH', note: 'Done' }, other),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({ reason: changed });
    await expect(world.heardBy(reporter)).resolves.toHaveLength(1);
  });

  it('needs a note when something was done, and none that is too long', async () => {
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    for (const note of [undefined, '   ']) {
      await expect(world.resolve({ upTo, decision: 'DEALT_WITH', note })).rejects.toThrow('Say what you did');
    }
    for (const decision of ['DEALT_WITH', 'NOTHING_TO_DO'] as const) {
      await expect(world.resolve({ upTo, decision, note: 'x'.repeat(501) })).rejects.toThrow('500 characters');
    }
    await expect(world.resolve({ upTo: '1; DROP' })).rejects.toThrow('Not the id of a report');
    await expect(world.reports()).resolves.toMatchObject([{ outcome: null }]);
    await expect(world.resolve({ upTo, decision: 'DEALT_WITH', note: 'x' })).resolves.toBe(true);
  });
});

describe('deleting an account', () => {
  it('of a reporter or an admin leaves the report standing', async () => {
    const [gone, other] = [await world.addPerson(), await world.addAdmin()];
    await world.report(reporter);
    await world.answer();
    await world.report(gone);
    await world.report(reporter);
    for (const id of [gone, world.admin]) {
      await deleteAccount(id);
    }
    expect(await world.reports()).toMatchObject([
      { reporterId: reporter, resolvedBy: null, outcome: 'NOTHING_TO_DO' },
      { reporterId: null },
      { reporterId: reporter },
    ]);
    const [item] = (await world.queue({}, other)).items;
    expect(item).toMatchObject({
      waitingReports: 2,
      reports: [{ reporter: null }, { reporter: { id: reporter } }, {}],
    });
    await expect(world.resolve({ upTo: item.upTo }, other)).resolves.toBe(true);
    await expect(world.heardBy(reporter)).resolves.toHaveLength(2);
  });

  it('of a reporter at the same moment as the answer lets both through', async () => {
    const other = await world.addPerson();
    await world.report(reporter);
    await world.report(other);
    const { upTo } = (await world.inQueue())!;
    let answered: Promise<boolean> | undefined;
    await db.transaction(async (tx) => {
      // As a deletion does: first the account, and then what is left of it.
      const account = eq(schema.users.id, reporter);
      await tx.select().from(schema.users).where(account).for('update');
      answered = world.resolve({ upTo });
      await untilWaiting(1);
      await tx.delete(schema.users).where(account);
    });
    await expect(answered).resolves.toBe(true);
    expect(await world.reports()).toMatchObject(Array(2).fill({ outcome: 'NOTHING_TO_DO' }));
    await expect(typesHeardBy(other)).resolves.toEqual(['climber_report_answered']);
  });

  it('of the reported climber takes the reports along', async () => {
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    await deleteAccount(world.sam);
    await expect(world.reports()).resolves.toEqual([]);
    await expect(world.queue()).resolves.toMatchObject({ items: [], totalCount: 0 });
    await expect(world.resolve({ upTo })).rejects.toMatchObject(changed);
    await expect(world.heardBy(reporter)).resolves.toEqual([]);
  });
});
