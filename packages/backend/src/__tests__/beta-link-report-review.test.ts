import { asc, eq } from 'drizzle-orm';
import { graphql } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { BetaLinkReviewPage } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import {
  betaLinkReportWorld,
  LINK,
  OTHER_SPELLING,
  VIDEO,
  type BetaLinkReportWorld,
} from './helpers/beta-link-report-world';
import { signedOut, viewer } from './helpers/climb-video-world';

const DAY = 24 * 60 * 60 * 1000;
let world: BetaLinkReportWorld;
let reporter: string;

beforeEach(async () => {
  world = await betaLinkReportWorld();
  reporter = await world.addPerson('reporter');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the queue', () => {
  it('says which link, who added it, and who reported it for what', async () => {
    const { on, owner, admin } = world;
    const picture = 'https://img.example.test/reporter.png';
    await db.insert(schema.userProfiles).values({ userId: reporter, displayName: 'Rae', avatarUrl: picture });
    await world.report(world.people.stranger, { reason: 'SPAM' });
    await world.decide({ decision: 'LEAVE_ON' });
    await world.report(reporter, { reason: 'OTHER', note: 'It is an advert' });
    await world.report(await world.addPerson('third'), { reason: 'NOT_THE_CLIMB' });

    const source = `{ betaLinkReports { totalCount nextCursor items {
      id boardType climbUuid climbName link thumbnail postedBy addedBy { id displayName avatarUrl } isOnClimb
      waitingReports waitingSince upTo
      reports { id reason note reporter { id displayName avatarUrl } createdAt outcome resolvedAt } } } }`;
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: viewer(admin) });
    expect(errors).toBeUndefined();
    const [answered, waiting, newest] = await world.reports();
    const [climb] = await db.select().from(schema.boardClimbs).where(eq(schema.boardClimbs.uuid, on.climbUuid));
    const open = { outcome: null, resolvedAt: null };
    expect(JSON.parse(JSON.stringify(data)).betaLinkReports).toEqual({
      totalCount: 1,
      nextCursor: null,
      items: [
        {
          id: String(waiting.id),
          boardType: 'kilter',
          climbUuid: on.climbUuid,
          climbName: climb.name,
          link: LINK,
          thumbnail: '/static/beta-link-thumbnails/tiktok/x.jpg',
          postedBy: 'climber',
          addedBy: { id: owner, displayName: 'owner', avatarUrl: null },
          isOnClimb: true,
          waitingReports: 2,
          waitingSince: waiting.createdAt.toISOString(),
          upTo: String(newest.id),
          reports: [
            {
              ...open,
              id: String(waiting.id),
              reason: 'OTHER',
              note: 'It is an advert',
              reporter: { id: reporter, displayName: 'Rae', avatarUrl: picture },
              createdAt: waiting.createdAt.toISOString(),
            },
            {
              ...open,
              id: String(newest.id),
              reason: 'NOT_THE_CLIMB',
              note: null,
              reporter: { id: newest.reporterId, displayName: 'third', avatarUrl: null },
              createdAt: newest.createdAt.toISOString(),
            },
            {
              id: String(answered.id),
              reason: 'SPAM',
              note: null,
              reporter: { id: world.people.stranger, displayName: 'stranger', avatarUrl: null },
              createdAt: answered.createdAt.toISOString(),
              outcome: 'LEAVE_ON',
              resolvedAt: answered.resolvedAt!.toISOString(),
            },
          ],
        },
      ],
    });
  });

  it('still opens a link that went from the climb since, and says that it did', async () => {
    const synced = await world.addClimb();
    await world.addSyncedLink(synced, 'https://www.instagram.com/reel/DAbc_12-xyZ/?igsh=somebody');
    const on = { on: synced, link: 'https://www.instagram.com/reel/DAbc_12-xyZ/' };
    await world.report(reporter, on);
    await expect(world.inQueue(synced)).resolves.toMatchObject({ link: on.link, addedBy: null, isOnClimb: true });
    await db.delete(schema.boardBetaLinks);
    await db.delete(schema.boardClimbs).where(eq(schema.boardClimbs.uuid, synced.climbUuid));
    const gone = { climbName: null, thumbnail: null, postedBy: null, addedBy: null, isOnClimb: false };
    await expect(world.inQueue(synced)).resolves.toMatchObject({ ...gone, link: on.link, waitingReports: 1 });
  });

  it('keeps climbs apart that have the same video, and names whoever added one of two spellings', async () => {
    const other = await world.addClimb();
    await world.addSyncedLink(other);
    // The one of a sync first, or this would pass by looking at the first row only.
    await db.delete(schema.boardBetaLinks).where(eq(schema.boardBetaLinks.climbUuid, world.on.climbUuid));
    await world.addSyncedLink();
    await world.addLink();
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await world.report(await world.addPerson(), { on: other });
    const { items } = await world.queue();
    expect(items).toMatchObject([
      { climbUuid: world.on.climbUuid, waitingReports: 1, reports: [{ reason: 'NOT_THE_CLIMB' }], link: LINK },
      { climbUuid: other.climbUuid, waitingReports: 1, reports: [{ reason: 'SPAM' }], link: OTHER_SPELLING },
    ]);
    expect(items.map(({ addedBy }) => addedBy?.id)).toEqual([world.owner, undefined]);
  });

  it('keeps two videos on one climb apart', async () => {
    const other = await world.addPerson('other');
    const link = 'https://vm.tiktok.com/another/';
    await world.addLink(world.on, { link, videoIdentity: `raw:${link}`, createdByUserId: other });
    await world.report(reporter);
    await world.report(reporter, { link });
    await expect(world.queue()).resolves.toMatchObject({
      items: [
        { link: LINK, addedBy: { id: world.owner }, waitingReports: 1 },
        { link, addedBy: { id: other }, waitingReports: 1 },
      ],
    });
    await world.resolve({ link, upTo: (await world.queue()).items[1].upTo });
    await expect(world.queue()).resolves.toMatchObject({ items: [{ link: LINK, isOnClimb: true }] });
    await expect(world.typesHeardBy(world.owner)).resolves.toEqual([]);
  });

  it('shows what is on a private wall, and by somebody who blocks the admin', async () => {
    const { people, owner, admin } = world;
    const onWall = await world.addClimb(world.onWall);
    await world.addLink(onWall, { videoIdentity: null });
    await world.report(people.member, { on: onWall });
    await db.insert(schema.userBlocks).values({ blockerId: owner, blockedId: admin });
    await expect(world.inQueue(onWall)).resolves.toMatchObject({
      climbName: 'Climb ' + onWall.climbUuid,
      addedBy: { id: owner },
      isOnClimb: true,
    });
  });

  it('has the longest waiting first, and pages through them while others are answered', async () => {
    const climbs = [world.on];
    for (let more = 0; more < 4; more += 1) {
      const climb = await world.addClimb();
      await world.addSyncedLink(climb);
      climbs.push(climb);
    }
    for (const on of climbs) {
      await world.report(await world.addPerson(), { on, reason: 'NOT_THE_CLIMB' });
    }
    // Another report doesn't send the first one to the back.
    await world.report(reporter);
    const uuidsOf = ({ items }: BetaLinkReviewPage) => items.map(({ climbUuid }) => climbUuid);
    const uuids = climbs.map(({ climbUuid }) => climbUuid);
    const first = await world.queue({ limit: 2 });
    expect(first).toMatchObject({ totalCount: 5, nextCursor: expect.any(String) });
    expect(uuidsOf(first)).toEqual(uuids.slice(0, 2));
    // With an offset the next page would now skip one.
    await world.decide({ decision: 'LEAVE_ON' });
    const second = await world.queue({ limit: 2, cursor: first.nextCursor });
    const third = await world.queue({ limit: 2, cursor: second.nextCursor });
    expect([...uuidsOf(second), ...uuidsOf(third)]).toEqual(uuids.slice(2));
    expect(third).toMatchObject({ totalCount: 4, nextCursor: null });
    await expect(world.queue({ limit: 0 }).then(uuidsOf)).resolves.toEqual([uuids[1]]);
    await expect(world.queue({ cursor: String(Number.MAX_SAFE_INTEGER).slice(1) })).resolves.toEqual({
      items: [],
      nextCursor: null,
      totalCount: 4,
    });
    await expect(world.queue({ cursor: 'nonsense' })).rejects.toThrow('Invalid cursor');
  });

  it('shows at most 50 reports, the ones that wait first, and leaves the rest of those waiting', async () => {
    const { boardName: boardType, climbUuid } = world.on;
    const waiting = { boardType, climbUuid, videoIdentity: VIDEO, link: LINK, reason: 'SPAM' as const };
    const answered = { ...waiting, outcome: 'LEAVE_ON' as const, resolvedAt: new Date() };
    const since = new Date(Date.now() - DAY);
    await db
      .insert(schema.betaLinkReports)
      .values([
        ...Array.from({ length: 3 }, () => answered),
        ...Array.from({ length: 52 }, () => ({ ...waiting, createdAt: since })),
      ]);
    await world.report(reporter, { reason: 'ABUSE', note: 'What the others bury' });
    const ids = (await world.reports()).map(({ id }) => String(id)).slice(3);
    const first = (await world.inQueue())!;
    expect(first).toMatchObject({ waitingReports: 53, waitingSince: since.toISOString(), upTo: ids[49] });
    expect(first.reports.map(({ id }) => id)).toEqual(ids.slice(0, 50));
    await world.resolve({ upTo: first.upTo, decision: 'LEAVE_ON' });
    await expect(world.heardBy(reporter)).resolves.toEqual([]);
    const second = (await world.inQueue())!;
    expect(second).toMatchObject({ waitingReports: 3, upTo: ids[52] });
    expect(second.reports.slice(0, 4).map(({ id }) => id)).toEqual([...ids.slice(50), ids[49]]);
    expect(second.reports).toHaveLength(50);
  });

  it('is for admins alone, and so is an answer', async () => {
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    for (const userId of [world.owner, reporter, await world.addAdmin('kilter')]) {
      await expect(world.queue({}, userId)).rejects.toThrow('Admin role required');
      await expect(world.resolve({ upTo }, userId)).rejects.toThrow('Admin role required');
    }
    const source = '{ betaLinkReports { totalCount } }';
    const { data, errors } = await graphql({ schema: graphqlSchema, source, contextValue: signedOut() });
    expect([data, errors?.length]).toEqual([null, 1]);
    await expect(world.reports()).resolves.toMatchObject([{ outcome: null }]);
    await expect(world.removals()).resolves.toEqual([]);
  });
});

describe('deleting an account', () => {
  const deleteAccount = (id: string) => db.delete(schema.users).where(eq(schema.users.id, id));

  it('of a reporter or an admin leaves the reports and the removal standing', async () => {
    const [left, other] = [await world.addPerson(), await world.addAdmin()];
    await world.report(left);
    await world.report(reporter);
    await deleteAccount(left);
    await expect(world.inQueue()).resolves.toMatchObject({
      waitingReports: 2,
      reports: [{ reporter: null }, { reporter: { id: reporter } }],
    });
    await world.decide();
    await deleteAccount(world.admin);
    expect(await world.reports()).toMatchObject([
      { reporterId: null, resolvedBy: null, outcome: 'TAKE_OFF' },
      { reporterId: reporter, resolvedBy: null, outcome: 'TAKE_OFF' },
    ]);
    expect(await world.removals()).toMatchObject([{ videoIdentity: VIDEO, removedBy: null }]);
    await expect(world.isShownTo(null)).resolves.toBe(false);
    await expect(world.queue({}, other)).resolves.toMatchObject({ totalCount: 0 });
    await expect(world.heardBy(reporter)).resolves.toHaveLength(1);
  });

  it('of whoever added the link leaves it in the queue, without their name', async () => {
    await world.report(reporter);
    await db
      .update(schema.boardBetaLinks)
      .set({ tickUuid: await world.addLog() })
      .where(eq(schema.boardBetaLinks.climbUuid, world.on.climbUuid));
    await deleteAccount(world.owner);
    await expect(world.inQueue()).resolves.toMatchObject({ link: LINK, addedBy: null });
    await expect(world.decide()).resolves.toBe(true);
    const told = await db.select().from(schema.notifications).orderBy(asc(schema.notifications.id));
    expect(told.filter(({ entityId }) => entityId?.includes(world.on.climbUuid)).map(({ type }) => type)).toEqual([
      'beta_link_report_taken_off',
    ]);
  });
});
