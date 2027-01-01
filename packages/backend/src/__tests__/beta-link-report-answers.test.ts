import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { graphql } from 'graphql';
import { GET_GROUPED_NOTIFICATIONS } from '@boardsesh/graphql/operations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { schema as graphqlSchema } from '../graphql';
import { betaLinkReportQueries } from '../graphql/resolvers/beta-link-reports';
import { betaLinkQueries } from '../graphql/resolvers/beta-videos/queries';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { pubsub } from '../pubsub';
import {
  betaLinkReportWorld,
  LINK,
  OTHER_SPELLING,
  VIDEO,
  type BetaLinkReportWorld,
} from './helpers/beta-link-report-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { untilWaiting } from './helpers/climber-report-world';

const changed = refusedWith('BETA_LINK_REPORTS_CHANGED');
let world: BetaLinkReportWorld;
let reporter: string;

type Climb = BetaLinkReportWorld['on'];
const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);
const attach = (userId: string, climb: Climb, link: string, tickUuid?: string) =>
  tickMutations.attachBetaLink(
    null,
    { input: { boardType: climb.boardName, climbUuid: climb.climbUuid, link, angle: 40, tickUuid } },
    viewer(userId),
  );
/** Logs a send with the video on it, and gives back the log. */
const saveLog = async (userId: string, { boardName: boardType, climbUuid }: Climb, videoUrl: string) => {
  const uuid = randomUUID();
  const send = { angle: 40, isMirror: false, status: 'send', attemptCount: 1, isBenchmark: false, comment: '' };
  const input = { uuid, boardType, climbUuid, ...send, climbedAt: '2026-10-03T10:00:00.000Z', videoUrl };
  return tickMutations.saveTick(null, { input }, viewer(userId));
};
const reasonFor = (userId: string, notificationUuid: string) =>
  betaLinkReportQueries.betaLinkTakenOffReason(null, { notificationUuid }, viewer(userId));
const entityIdOn = ({ boardName, climbUuid }: Climb, link = LINK) => `${boardName}:${climbUuid}:${link}`;

beforeEach(async () => {
  world = await betaLinkReportWorld();
  reporter = await world.addPerson('reporter');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('taking a link off', () => {
  it('takes the video off every climb, for good, and answers the reports from all of them', async () => {
    const other = await world.addClimb();
    await world.addSyncedLink(other);
    const [elsewhere, later] = [await world.addPerson('elsewhere'), await world.addPerson('later')];
    await world.report(elsewhere, { on: other, reason: 'NOT_THE_CLIMB' });
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    await world.report(later, { reason: 'ABUSE' });
    await expect(world.resolve({ upTo, link: OTHER_SPELLING })).resolves.toBe(true);

    for (const viewerId of [null, world.owner, world.people.stranger]) {
      await expect(world.isShownTo(viewerId)).resolves.toBe(false);
      await expect(world.isShownTo(viewerId, other)).resolves.toBe(false);
    }
    // The reason is the gravest that the admin saw, not that of the one who came later.
    const removal = { videoIdentity: VIDEO, reason: 'SPAM', removedBy: world.admin, tickUuid: null };
    expect(await world.removals()).toMatchObject([{ ...removal, boardType: 'kilter', climbUuid: world.on.climbUuid }]);
    const answer = { outcome: 'TAKE_OFF', resolvedBy: world.admin, resolvedAt: expect.any(Date) };
    expect(await world.reports()).toMatchObject(Array(3).fill(answer));
    await expect(world.queue()).resolves.toEqual({ items: [], nextCursor: null, totalCount: 0 });
    for (const [userId, climb] of [
      [reporter, world.on],
      [later, world.on],
      [elsewhere, other],
    ] as const) {
      const link = climb === other ? OTHER_SPELLING : LINK;
      await expect(world.heardBy(userId)).resolves.toMatchObject([
        { type: 'beta_link_report_taken_off', entityId: entityIdOn(climb, link), climbUuid: climb.climbUuid },
      ]);
    }
    // The rows are all there, and a sync that writes one again changes nothing.
    const third = await world.addClimb();
    await world.addSyncedLink(third);
    await expect(world.isShownTo(null, third)).resolves.toBe(false);
    await expect(attach(world.owner, third, OTHER_SPELLING)).rejects.toMatchObject(refusedWith('BETA_LINK_TAKEN_OFF'));
  });

  it('takes it off one climb when it only is the wrong one', async () => {
    const synced = await world.addClimb();
    await world.addSyncedLink(synced);
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await world.report(await world.addPerson(), { on: synced, reason: 'NOT_THE_CLIMB' });
    const { upTo } = (await world.inQueue())!;
    const later = await world.addPerson('later');
    await world.report(later, { reason: 'ABUSE' });
    await world.resolve({ upTo });

    await expect(world.isShownTo(null)).resolves.toBe(false);
    await expect(world.isShownTo(null, synced)).resolves.toBe(true);
    await expect(attach(world.owner, world.on, LINK)).rejects.toMatchObject(refusedWith('BETA_LINK_NOT_THIS_CLIMB'));
    // The admin never saw the last one, and it asks for more than this. The other climb's
    // is another question altogether.
    expect(await world.reports()).toMatchObject([{ outcome: 'TAKE_OFF' }, { outcome: null }, { outcome: null }]);
    await expect(world.heardBy(later)).resolves.toEqual([]);
    await expect(world.inQueue()).resolves.toMatchObject({ isOnClimb: false, waitingReports: 1 });
  });

  it('lets the video go on the right climb while the row on the wrong one is still there', async () => {
    const [right, third] = [await world.addClimb(), await world.addClimb()];
    await expect(attach(world.owner, right, LINK)).rejects.toThrow('already attached');
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await world.decide();
    await expect(world.rowsOn()).resolves.toMatchObject([{ link: LINK, videoIdentity: null }]);

    // The insert says nothing when the unique index refuses it, so the row has to be there.
    await expect(attach(world.owner, right, LINK)).resolves.toBe(true);
    await expect(world.rowsOn(right)).resolves.toMatchObject([
      { link: LINK, videoIdentity: VIDEO, createdByUserId: world.owner },
    ]);
    await expect(world.rowsOn()).resolves.toMatchObject([{ link: LINK, videoIdentity: null }]);
    // Without a picture, reading it would ask the internet for one.
    await db.update(schema.boardBetaLinks).set({ thumbnail: '/static/beta-link-thumbnails/tiktok/x.jpg' });
    for (const viewerId of [null, world.owner, reporter]) {
      await expect(world.isShownTo(viewerId, right)).resolves.toBe(true);
      await expect(world.isShownTo(viewerId)).resolves.toBe(false);
    }
    // It is on one climb again, and on one alone.
    await expect(attach(world.owner, third, LINK)).rejects.toThrow('already attached');
  });

  it('goes further when a later report asks for it, and tells whoever added it once', async () => {
    const other = await world.addClimb();
    await world.addSyncedLink(other);
    const later = await world.addPerson('later');
    const log = await world.addLog();
    await db
      .update(schema.boardBetaLinks)
      .set({ tickUuid: log })
      .where(sql`created_by_user_id IS NOT NULL`);
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    const { upTo } = (await world.inQueue())!;
    await world.report(later, { reason: 'ABUSE' });
    await world.resolve({ upTo });
    await world.decide();
    await expect(world.isShownTo(null, other)).resolves.toBe(false);
    // Which log it was is still known.
    expect(await world.removals()).toMatchObject([{ reason: 'ABUSE', tickUuid: log }]);
    await expect(world.typesHeardBy(later)).resolves.toEqual(['beta_link_report_taken_off']);
    await expect(world.typesHeardBy(world.owner)).resolves.toEqual(['beta_link_taken_off']);
  });

  it('has the reason of the admin, or else the gravest that they saw', async () => {
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await world.report(await world.addPerson(), { reason: 'ABUSE' });
    await world.report(await world.addPerson(), { reason: 'SPAM' });
    const { upTo } = (await world.inQueue())!;
    await world.resolve({ upTo });
    expect(await world.removals()).toMatchObject([{ reason: 'ABUSE' }]);

    const other = await world.addClimb();
    const link = 'https://vm.tiktok.com/another/';
    await world.addLink(other, { link, videoIdentity: `raw:${link}` });
    await world.report(reporter, { on: other, link, reason: 'ABUSE' });
    await world.decide({ on: other, link, reason: 'NOT_THE_CLIMB' });
    expect((await world.removals()).at(-1)).toMatchObject({ reason: 'NOT_THE_CLIMB', climbUuid: other.climbUuid });
  });

  it.each(['SPAM', 'NOT_THE_CLIMB'] as const)(
    'frees the log for another video, and keeps which it was: %s',
    async (reason) => {
      const { owner, on } = world;
      const [log, legacyLog] = [await world.addLog(), await world.addLog()];
      const [board] = await db
        .select({ id: schema.userBoards.id })
        .from(schema.userBoards)
        .where(eq(schema.userBoards.uuid, world.wall));
      await db.update(schema.boardBetaLinks).set({ tickUuid: log, boardId: board.id, angle: 40 });
      // From before a link knew who added it, on another climb.
      const other = await world.addClimb();
      await world.addSyncedLink(other);
      await db
        .update(schema.boardBetaLinks)
        .set({ tickUuid: legacyLog })
        .where(eq(schema.boardBetaLinks.climbUuid, other.climbUuid));
      await world.report(reporter, { reason });
      const next = 'https://www.tiktok.com/@climber/video/7399999999999999999';
      const taken = refusedWith('BETA_LINK_TICK_ALREADY_LINKED');
      await expect(attach(owner, on, next, log)).rejects.toMatchObject(taken);
      await world.decide();

      const isEverywhere = reason === 'SPAM';
      expect(await world.removals()).toMatchObject([
        { climbUuid: on.climbUuid, tickUuid: log, reason },
        ...(isEverywhere ? [{ climbUuid: other.climbUuid, tickUuid: legacyLog, reason }] : []),
      ]);
      expect((await world.rowsOn(other))[0].tickUuid).toBe(isEverywhere ? null : legacyLog);
      expect(await world.rowsOn()).toMatchObject([{ tickUuid: null, boardId: null, angle: null }]);
      await expect(attach(owner, on, next, log)).resolves.toBe(true);
      const logs = Object.fromEntries((await world.rowsOn()).map(({ link, tickUuid }) => [link, tickUuid]));
      expect(logs).toEqual({ [LINK]: null, [next]: log });
    },
  );

  it('works for a link that is not there any more, and keeps it off when it comes back', async () => {
    await world.report(reporter);
    await db.delete(schema.boardBetaLinks);
    await expect(world.decide()).resolves.toBe(true);
    await world.addSyncedLink();
    await expect(world.isShownTo(null)).resolves.toBe(false);
    await expect(world.typesHeardBy(reporter)).resolves.toEqual(['beta_link_report_taken_off']);
  });

  it('empties the cache of recent beta', async () => {
    const recent = async () => (await betaLinkQueries.recentBetaLinks(null, {}, signedOut())).length;
    await expect(recent()).resolves.toBe(1);
    await world.report(reporter);
    await world.decide({ decision: 'LEAVE_ON' });
    await world.report(await world.addPerson());
    await world.decide();
    // By hand, as an admin would undo it. The cached rows would still have the link.
    await db.delete(schema.betaLinkRemovals);
    await db.update(schema.boardBetaLinks).set({ foreignUsername: 'somebody new' });
    const [{ betaLink }] = await betaLinkQueries.recentBetaLinks(null, {}, signedOut());
    expect(betaLink.foreignUsername).toBe('somebody new');
  });
});

describe('an answer', () => {
  it('of LEAVE_ON changes nothing for anybody, and says so to who reported', async () => {
    const publish = vi.spyOn(pubsub, 'publishNotificationEvent');
    const other = await world.addPerson('other');
    const link = await world.rowsOn();
    await world.report(reporter);
    await world.report(other, { reason: 'ABUSE' });
    await world.decide({ decision: 'LEAVE_ON', reason: 'ABUSE' });
    await expect(world.rowsOn()).resolves.toEqual(link);
    await expect(world.removals()).resolves.toEqual([]);
    await expect(world.isShownTo(null)).resolves.toBe(true);
    const about = { entityId: entityIdOn(world.on), entityType: null, actorId: null };
    const climb = { climbUuid: world.on.climbUuid, climbName: 'Climb ' + world.on.climbUuid, boardType: 'kilter' };
    const notice = { type: 'beta_link_report_left_on', ...about, ...climb, climbLayoutId: 1 };
    for (const userId of [reporter, other]) {
      await expect(world.isShownTo(userId)).resolves.toBe(false);
      const heard = await world.heardBy(userId);
      expect(heard).toMatchObject([notice]);
      for (const secret of [world.admin, 'ABUSE', userId === other ? reporter : other]) {
        expect(JSON.stringify(heard)).not.toContain(secret);
      }
    }
    await expect(world.heardBy(world.owner)).resolves.toEqual([]);
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish).toHaveBeenCalledWith(reporter, { notification: expect.objectContaining(notice) });
  });

  it('leaves out who shared an Instagram address', async () => {
    const synced = await world.addClimb();
    const link = 'https://www.instagram.com/reel/DAbc_12-xyZ/';
    await world.addSyncedLink(synced, link + '?igsh=somebody');
    await world.report(reporter, { on: synced, link });
    await world.decide({ on: synced, link });
    await expect(world.heardBy(reporter)).resolves.toMatchObject([{ entityId: entityIdOn(synced, link) }]);
  });

  it('never says that a link is on which is off already', async () => {
    const later = await world.addPerson('later');
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    const { upTo } = (await world.inQueue())!;
    await world.report(later);
    await world.resolve({ upTo });
    await world.decide({ decision: 'LEAVE_ON' });
    await expect(world.typesHeardBy(later)).resolves.toEqual(['beta_link_report_taken_off']);
    expect(await world.reports()).toMatchObject([{ outcome: 'TAKE_OFF' }, { outcome: 'TAKE_OFF' }]);
    expect(await world.removals()).toMatchObject([{ reason: 'NOT_THE_CLIMB' }]);
  });

  it('doesn’t count for a report that the admin has not seen', async () => {
    const later = await world.addPerson();
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    await world.report(later);
    await world.resolve({ upTo, decision: 'LEAVE_ON' });
    expect(await world.reports()).toMatchObject([{ outcome: 'LEAVE_ON' }, { outcome: null }]);
    await expect(world.heardBy(later)).resolves.toEqual([]);
    for (const decision of ['LEAVE_ON', 'TAKE_OFF'] as const) {
      await expect(world.resolve({ upTo, decision })).rejects.toMatchObject(changed);
    }
    // Nor is one from another climb a reason to do something here.
    const other = await world.addClimb();
    const newest = (await world.reports()).at(-1)!.id;
    await expect(world.resolve({ on: other, upTo: String(newest) })).rejects.toMatchObject(changed);
    await expect(world.removals()).resolves.toEqual([]);
    await expect(world.isShownTo(null)).resolves.toBe(true);
  });

  it('is given once, when two admins press at the same time', async () => {
    const other = await world.addAdmin();
    await world.report(reporter);
    const { upTo } = (await world.inQueue())!;
    const outcomes = await Promise.allSettled([
      world.resolve({ upTo }),
      world.resolve({ upTo, decision: 'LEAVE_ON' }, other),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(outcomes.find(({ status }) => status === 'rejected')).toMatchObject({ reason: changed });
    await expect(world.heardBy(reporter)).resolves.toHaveLength(1);
  });

  it.each(['this climb', 'another climb'])(
    'leaves no report from %s that comes in at the same moment',
    async (from) => {
      const other = await world.addClimb();
      await world.addSyncedLink(other);
      const late = await world.addPerson('late');
      const on = from === 'this climb' ? world.on : other;
      await world.report(reporter);
      const { upTo } = (await world.inQueue())!;
      const both: Promise<unknown>[] = [];
      await db.transaction(async (tx) => {
        // The answer has begun, and waits for an account that is being changed.
        await tx.select().from(schema.users).where(eq(schema.users.id, reporter)).for('update');
        both.push(world.resolve({ upTo }));
        await untilWaiting(1);
        both.push(failure(world.report(late, { on, reason: 'ABUSE' })));
        await untilWaiting(2);
      });
      const [answered, reported] = await Promise.all(both);
      expect(answered).toBe(true);
      expect(reported).toMatchObject(refusedWith('BETA_LINK_UNAVAILABLE'));
      await expect(world.queue()).resolves.toMatchObject({ totalCount: 0 });
    },
  );

  describe('to a video that somebody adds at the same moment', () => {
    let right: Climb;
    let upTo: string;
    beforeEach(async () => {
      right = await world.addClimb();
      // From a sync. A row that a climber added would refuse the second one by itself.
      await db.update(schema.boardBetaLinks).set({ link: OTHER_SPELLING, videoIdentity: null, createdByUserId: null });
    });

    it.each(['SPAM', 'NOT_THE_CLIMB'] as const)('keeps it out when the answer is first: %s', async (reason) => {
      await world.report(reporter, { reason });
      ({ upTo } = (await world.inQueue())!);
      const all: Promise<unknown>[] = [];
      await db.transaction(async (tx) => {
        // The answer has begun, and nobody can see that yet: the link passes every check.
        await tx.select().from(schema.users).where(eq(schema.users.id, reporter)).for('update');
        all.push(world.resolve({ upTo }));
        await untilWaiting(1);
        all.push(failure(attach(world.owner, world.on, LINK)), saveLog(world.owner, world.on, LINK));
        await untilWaiting(3);
      });
      const [answered, added, saved] = await Promise.all(all);
      expect(answered).toBe(true);
      const code = reason === 'SPAM' ? 'BETA_LINK_TAKEN_OFF' : 'BETA_LINK_NOT_THIS_CLIMB';
      expect(added).toMatchObject(refusedWith(code));
      expect(saved).toMatchObject({ climbUuid: world.on.climbUuid });
      await expect(world.rowsOn()).resolves.toMatchObject([{ link: OTHER_SPELLING, tickUuid: null }]);
      if (reason === 'NOT_THE_CLIMB') {
        await expect(attach(world.owner, right, LINK)).resolves.toBe(true);
      }
    });

    it('takes it off like any other when the link is first', async () => {
      const log = await world.addLog();
      await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
      ({ upTo } = (await world.inQueue())!);
      const both: Promise<unknown>[] = [];
      await db.transaction(async (tx) => {
        await tx.select().from(schema.boardseshTicks).where(eq(schema.boardseshTicks.uuid, log)).for('update');
        both.push(attach(world.owner, world.on, LINK, log));
        await untilWaiting(1);
        both.push(world.resolve({ upTo }));
        await untilWaiting(2);
      });
      await expect(Promise.all(both)).resolves.toEqual([true, true]);
      expect(await world.rowsOn()).toMatchObject(Array(2).fill({ tickUuid: null, videoIdentity: null }));
      expect(await world.removals()).toMatchObject([{ tickUuid: log }]);
      await expect(world.typesHeardBy(world.owner)).resolves.toEqual(['beta_link_taken_off']);
      await expect(attach(world.owner, right, LINK)).resolves.toBe(true);
    });
  });

  it('gets through while a reporter and whoever added it delete their accounts', async () => {
    const other = await world.addPerson('other');
    await world.report(reporter);
    await world.report(other);
    const { upTo } = (await world.inQueue())!;
    let answered: Promise<boolean> | undefined;
    await db.transaction(async (tx) => {
      // As a deletion does: first the accounts, and then what is left of them.
      const leaving = sql`${schema.users.id} IN (${reporter}, ${world.owner})`;
      await tx.select().from(schema.users).where(leaving).orderBy(schema.users.id).for('update');
      answered = world.resolve({ upTo });
      await untilWaiting(1);
      await tx.delete(schema.users).where(leaving);
    });
    await expect(answered).resolves.toBe(true);
    expect(await world.reports()).toMatchObject(Array(2).fill({ outcome: 'TAKE_OFF' }));
    await expect(world.typesHeardBy(other)).resolves.toEqual(['beta_link_report_taken_off']);
  });
});

describe('whoever added the link', () => {
  it('hears that it came off and can ask why, and never that somebody reported it', async () => {
    const publish = vi.spyOn(pubsub, 'publishNotificationEvent');
    await world.report(reporter, { reason: 'DID_NOT_AGREE', note: 'That is me' });
    await world.decide();
    const heard = await world.heardBy(world.owner);
    const about = { entityId: entityIdOn(world.on), entityType: null, actorId: null, climbUuid: world.on.climbUuid };
    expect(heard).toMatchObject([{ type: 'beta_link_taken_off', ...about, climbLayoutId: 1 }]);
    for (const secret of [reporter, world.admin, 'That is me', 'DID_NOT_AGREE']) {
      expect(JSON.stringify(heard)).not.toContain(secret);
    }
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish).toHaveBeenCalledWith(world.owner, { notification: expect.objectContaining(about) });
    await expect(reasonFor(world.owner, heard[0].uuid)).resolves.toBe('DID_NOT_AGREE');

    // As the app asks for it, and only for whoever it was sent to.
    const [answer] = await world.heardBy(reporter);
    const source = 'query ($uuid: ID!) { betaLinkTakenOffReason(notificationUuid: $uuid) }';
    const ask = async (contextValue: ReturnType<typeof viewer> | ReturnType<typeof signedOut>, uuid: string) =>
      graphql({ schema: graphqlSchema, source, variableValues: { uuid }, contextValue });
    await expect(ask(viewer(world.owner), heard[0].uuid)).resolves.toMatchObject({
      data: { betaLinkTakenOffReason: 'DID_NOT_AGREE' },
    });
    const nothing = { data: { betaLinkTakenOffReason: null } };
    await expect(ask(viewer(reporter), heard[0].uuid)).resolves.toMatchObject(nothing);
    await expect(ask(viewer(reporter), answer.uuid)).resolves.toMatchObject(nothing);
    await expect(ask(viewer(world.owner), randomUUID())).resolves.toMatchObject(nothing);
    await expect(ask(signedOut(), heard[0].uuid)).resolves.toMatchObject({ ...nothing, errors: [{}] });
    await db.delete(schema.betaLinkRemovals);
    await expect(ask(viewer(world.owner), heard[0].uuid)).resolves.toMatchObject(nothing);
  });

  it('hears it once when they reported it themselves', async () => {
    await world.report(world.owner, { reason: 'DID_NOT_AGREE' });
    await world.decide();
    await expect(world.typesHeardBy(world.owner)).resolves.toEqual(['beta_link_report_taken_off']);
  });

  it('is everybody who had it on a climb, each with their own', async () => {
    const [other, second] = [await world.addClimb(), await world.addPerson('second')];
    await world.addLink(other, { link: OTHER_SPELLING, videoIdentity: null, createdByUserId: second });
    await world.report(reporter);
    await world.decide();
    const [mine] = await world.heardBy(world.owner);
    const [theirs] = await world.heardBy(second);
    expect(mine).toMatchObject({ type: 'beta_link_taken_off', climbUuid: world.on.climbUuid });
    expect(theirs).toMatchObject({ type: 'beta_link_taken_off', climbUuid: other.climbUuid });
    await expect(reasonFor(second, theirs.uuid)).resolves.toBe('SPAM');
  });

  it('hears the reason for their own climb', async () => {
    const [other, second] = [await world.addClimb(), await world.addPerson('second')];
    await world.addLink(other, { link: OTHER_SPELLING, videoIdentity: null, createdByUserId: second });
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await world.decide();
    await world.report(reporter, { on: other, reason: 'ABUSE' });
    await world.decide({ on: other });
    const [[mine], [theirs]] = [await world.heardBy(world.owner), await world.heardBy(second)];
    await expect(reasonFor(world.owner, mine.uuid)).resolves.toBe('NOT_THE_CLIMB');
    await expect(reasonFor(second, theirs.uuid)).resolves.toBe('ABUSE');
  });

  it('gets the climb without its name once they can’t open it', async () => {
    const { owner, wall } = world;
    const onWall = await world.addClimb(world.onWall);
    await world.letOnWall([owner]);
    await world.addLink(onWall, { videoIdentity: null });
    await world.report(world.people.setter, { on: onWall, reason: 'NOT_THE_CLIMB' });
    await world.decide({ on: onWall });
    const feed = async () => {
      const contextValue = viewer(owner);
      const { data, errors } = await graphql({
        schema: graphqlSchema,
        source: GET_GROUPED_NOTIFICATIONS,
        contextValue,
      });
      expect(errors).toBeUndefined();
      return JSON.parse(JSON.stringify(data)).groupedNotifications.groups;
    };
    const about = { type: 'beta_link_taken_off', climbUuid: onWall.climbUuid, boardType: 'spray', actors: [] };
    expect(await feed()).toMatchObject([{ ...about, climbName: 'Climb ' + onWall.climbUuid }]);
    const grants = schema.resourceGrants;
    await db.delete(grants).where(sql`${grants.resourceId} = ${wall} AND ${grants.userId} = ${owner}`);
    expect(await feed()).toMatchObject([{ ...about, climbName: null, climbLayoutId: null, climbFrames: null }]);
  });
});
