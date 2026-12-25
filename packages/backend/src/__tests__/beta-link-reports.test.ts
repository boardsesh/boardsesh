import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { betaLinkReportMutations } from '../graphql/resolvers/beta-link-reports';
import { getStoredPublicBetaLinks } from '../graphql/resolvers/beta-videos/queries';
import { logger } from '../utils/logger';
import {
  betaLinkReportWorld,
  LINK,
  OTHER_SPELLING,
  VIDEO,
  type BetaLinkReportWorld,
} from './helpers/beta-link-report-world';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut } from './helpers/climb-video-world';
import { untilWaiting } from './helpers/climber-report-world';

const DAY = 24 * 60 * 60 * 1000;
const gone = { message: 'This link is already gone', ...refusedWith('BETA_LINK_UNAVAILABLE') };
let world: BetaLinkReportWorld;
let reporter: string;

const block = (blockerId: string, blockedId: string) => db.insert(schema.userBlocks).values({ blockerId, blockedId });
const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);
const takeOff = (reason: (typeof schema.BETA_LINK_REPORT_REASONS)[number], climb = world.on) =>
  db
    .insert(schema.betaLinkRemovals)
    .values({ videoIdentity: VIDEO, boardType: climb.boardName, climbUuid: climb.climbUuid, reason });

beforeEach(async () => {
  world = await betaLinkReportWorld();
  reporter = await world.addPerson('reporter');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reportBetaLink', () => {
  it('takes the link from the reporter, and from nobody else, however many there are', async () => {
    const { owner, on, people } = world;
    const others = await Promise.all(Array.from({ length: 6 }, () => world.addPerson()));
    const link = await world.rowsOn();
    await expect(world.report(reporter, { reason: 'ABUSE', note: '  Look at this  ' })).resolves.toBe(true);
    for (const other of others) {
      await world.report(other, { reason: 'CHILD_OR_PRIVATE' });
    }
    for (const viewerId of [reporter, ...others]) {
      await expect(world.isShownTo(viewerId)).resolves.toBe(false);
    }
    for (const viewerId of [owner, people.stranger, world.admin, null]) {
      await expect(world.isShownTo(viewerId)).resolves.toBe(true);
    }
    await expect(getStoredPublicBetaLinks(on.boardName, on.climbUuid)).resolves.toMatchObject({ links: [{}] });
    await expect(world.rowsOn()).resolves.toEqual(link);
    for (const userId of [owner, reporter, world.admin]) {
      await expect(world.heardBy(userId)).resolves.toEqual([]);
    }
    const where = { boardType: 'kilter', climbUuid: on.climbUuid, videoIdentity: VIDEO, link: LINK };
    const waits = { outcome: null, resolvedAt: null, resolvedBy: null };
    expect(await world.reports()).toMatchObject([
      { ...where, ...waits, reporterId: reporter, reason: 'ABUSE', note: 'Look at this' },
      ...others.map((reporterId) => ({ ...where, ...waits, reporterId, reason: 'CHILD_OR_PRIVATE', note: null })),
    ]);
  });

  it('finds the link under another spelling, and keeps the one of the climb', async () => {
    await expect(world.report(reporter, { link: OTHER_SPELLING })).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([{ link: LINK, videoIdentity: VIDEO }]);
    // Also a row of a sync, which doesn't say which video it is.
    const synced = await world.addClimb();
    await world.addSyncedLink(synced);
    await expect(world.report(await world.addPerson(), { on: synced })).resolves.toBe(true);
    expect((await world.reports()).at(-1)).toMatchObject({ link: OTHER_SPELLING, videoIdentity: VIDEO });
  });

  it('is once per climber, link and climb, and a repeat doesn’t say what became of it', async () => {
    await world.report(reporter);
    await expect(world.report(reporter, { reason: 'ABUSE', link: OTHER_SPELLING })).resolves.toBe(true);
    await world.decide({ decision: 'LEAVE_ON' });
    await expect(world.report(reporter)).resolves.toBe(true);
    await takeOff('SPAM');
    await expect(world.report(reporter)).resolves.toBe(true);
    await db.delete(schema.boardBetaLinks);
    await expect(world.report(reporter)).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([{ reason: 'SPAM', outcome: 'LEAVE_ON' }]);
  });

  it('is for one climb when it only is the wrong one', async () => {
    const other = await world.addClimb();
    await world.addSyncedLink(other);
    await world.report(reporter, { reason: 'NOT_THE_CLIMB' });
    await expect(world.isShownTo(reporter)).resolves.toBe(false);
    await expect(world.isShownTo(reporter, other)).resolves.toBe(true);
    await expect(world.report(reporter, { on: other, reason: 'NOT_THE_CLIMB' })).resolves.toBe(true);
    await expect(world.reports()).resolves.toHaveLength(2);
  });

  it('has one answer for a link that is private, blocked, taken off or was never there', async () => {
    const { owner, people } = world;
    const [onWall, hidden, blocked, off, elsewhere] = [
      await world.addClimb(world.onWall),
      ...(await Promise.all(Array.from({ length: 4 }, () => world.addClimb()))),
    ];
    const blocker = await world.addPerson();
    const linkTo = (video: string) => `https://vm.tiktok.com/${video}/`;
    for (const [climb, video, createdByUserId] of [
      [onWall, 'wall', owner],
      [hidden, 'hidden', owner],
      [blocked, 'blocked', blocker],
      [off, 'off', owner],
    ] as const) {
      await world.addLink(climb, { link: linkTo(video), videoIdentity: `raw:${linkTo(video)}`, createdByUserId });
    }
    await block(blocker, reporter);
    await db.insert(schema.contentPrivacy).values({
      entityType: 'beta',
      entityId: `kilter:${hidden.climbUuid}:${linkTo('hidden')}`,
      ownerId: owner,
      audience: 'only_me',
    });
    await db.insert(schema.betaLinkRemovals).values({
      videoIdentity: `raw:${linkTo('off')}`,
      boardType: 'kilter',
      climbUuid: elsewhere.climbUuid,
      reason: 'ABUSE',
    });
    const report = (userId: string, on: typeof onWall, video: string) =>
      world.report(userId, { on, link: linkTo(video) });
    await expect(report(reporter, blocked, 'blocked')).rejects.toMatchObject(gone);
    await expect(report(reporter, onWall, 'wall')).rejects.toMatchObject(gone);
    await expect(report(reporter, hidden, 'hidden')).rejects.toMatchObject(gone);
    await expect(report(reporter, off, 'off')).rejects.toMatchObject(gone);
    await expect(report(people.stranger, off, 'wall')).rejects.toMatchObject(gone);
    const nowhere = { boardName: 'kilter', climbUuid: randomUUID() };
    await expect(report(people.stranger, nowhere, 'wall')).rejects.toMatchObject(gone);
    await expect(world.reports()).resolves.toEqual([]);
    // It is the rule that refuses, not the link: whoever may see one can report it.
    await expect(report(people.stranger, blocked, 'blocked')).resolves.toBe(true);
    await expect(report(people.member, onWall, 'wall')).resolves.toBe(true);
    await expect(report(owner, hidden, 'hidden')).resolves.toBe(true);
  });

  it('does as much for each of these refusals', async () => {
    const [onWall, onOther] = [await world.addClimb(world.onWall), await world.addClimb(world.onWall)];
    await world.addLink(onWall, { videoIdentity: null });
    const work: string[][] = [];
    const transaction = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementation((run, config) =>
      transaction((tx) => {
        const steps: string[] = [];
        work.push(steps);
        for (const step of ['select', 'execute', 'insert'] as const) {
          const original = tx[step].bind(tx) as (...args: unknown[]) => unknown;
          vi.spyOn(tx, step).mockImplementation(((...args: unknown[]) => {
            steps.push(step);
            return original(...args);
          }) as never);
        }
        return run(tx);
      }, config),
    );
    // On a wall they can't see, and on a climb of that wall without the link.
    for (const on of [onWall, onOther]) {
      await expect(world.report(reporter, { on })).rejects.toMatchObject(gone);
    }
    // The lock, the account, an earlier report and the links of the climb.
    expect(work).toEqual(Array(2).fill(['execute', 'select', 'select', 'select']));
  });

  it('is open to whoever added the link: nothing else takes it off for them', async () => {
    await expect(world.report(world.owner, { reason: 'DID_NOT_AGREE' })).resolves.toBe(true);
    await expect(world.isShownTo(world.owner)).resolves.toBe(false);
  });

  it('is not for somebody signed out', async () => {
    const input = { boardType: 'kilter', climbUuid: world.on.climbUuid, link: LINK, reason: 'SPAM' };
    await expect(betaLinkReportMutations.reportBetaLink(null, { input }, signedOut())).rejects.toThrow(
      'Authentication',
    );
    await expect(world.reports()).resolves.toEqual([]);
  });

  it('wants a note for something else, and an address that can be one', async () => {
    for (const note of [undefined, '   ', 'too short', 'short' + '\0'.repeat(9)]) {
      await expect(world.report(reporter, { reason: 'OTHER', note })).rejects.toThrow('Say what is wrong');
    }
    const long = 'https://vm.tiktok.com/';
    // 700 of these are 2100 bytes, more than an index can be sure to take.
    for (const link of ['https://example.com/x', LINK + '?\0', long + 'x'.repeat(2048), long + '€'.repeat(700)]) {
      const other = await world.addPerson();
      await expect(world.report(other, { link })).rejects.toThrow('Invalid input');
    }
    const other = await world.addPerson();
    const on = { boardName: 'kilter', climbUuid: '\0' };
    await expect(world.report(other, { on })).rejects.toThrow('Invalid input');
    await expect(world.report(other, { reason: 'OTHER', note: 'Sam \0wrote this' })).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([{ note: 'Sam wrote this' }]);
  });

  it('makes one report of two at once, and the log never says who from', async () => {
    const info = vi.spyOn(logger, 'info');
    await expect(Promise.all([world.report(reporter), world.report(reporter)])).resolves.toEqual([true, true]);
    await expect(world.reports()).resolves.toHaveLength(1);
    const about = { boardType: 'kilter', climbUuid: world.on.climbUuid, videoIdentity: VIDEO, reason: 'SPAM' };
    expect(info.mock.calls).toEqual([['[Reports] Beta link reported', about]]);
  });

  it('has a limit per minute and per day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 5, 1) });
    for (let report = 0; report < 5; report += 1) {
      await world.report(reporter);
    }
    await expect(world.report(reporter)).rejects.toThrow('Rate limit');
    for (let report = 5; report < 30; report += 1) {
      vi.setSystemTime(Date.now() + 2 * 60_000);
      await world.report(reporter);
    }
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await expect(world.report(reporter)).rejects.toThrow('Rate limit');
    vi.setSystemTime(Date.now() + DAY);
    await expect(world.report(reporter)).resolves.toBe(true);
  });

  it('gets no report in below the one an admin saw last', async () => {
    const [slow, quick] = [await world.addPerson('slow'), await world.addPerson('quick')];
    const late: Promise<unknown>[] = [];
    await db.transaction(async (tx) => {
      // The account of the slow one is being changed, so their report has to wait.
      await tx.select().from(schema.users).where(eq(schema.users.id, slow)).for('update');
      late.push(world.report(slow));
      await untilWaiting(1);
      late.push(world.report(quick));
      await untilWaiting(2);
    });
    await Promise.all(late);
    expect((await world.reports()).map(({ reporterId }) => reporterId)).toEqual([slow, quick]);
  });

  it('is refused, without a failed query, when the reporter’s account goes at the same moment', async () => {
    let late: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(schema.users).where(eq(schema.users.id, reporter));
      late = failure(world.report(reporter));
      await untilWaiting(1);
    });
    await expect(late).resolves.toMatchObject(gone);
  });
});
