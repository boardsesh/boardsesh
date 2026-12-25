import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climberReportMutations } from '../graphql/resolvers/climber-reports';
import { socialFollowQueries } from '../graphql/resolvers/social/follows';
import { logger } from '../utils/logger';
import { refusedWith } from './helpers/climb-video-review-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { climberReportWorld, untilWaiting, type ClimberReportWorld } from './helpers/climber-report-world';

const DAY = 24 * 60 * 60 * 1000;
let world: ClimberReportWorld;
let reporter: string;

const block = (blockerId: string, blockedId: string) => db.insert(schema.userBlocks).values({ blockerId, blockedId });
const failure = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

beforeEach(async () => {
  world = await climberReportWorld();
  reporter = await world.addPerson('reporter');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('reportClimber', () => {
  it('keeps what the reporter says and saw, and does nothing else, however many there are', async () => {
    const { sam } = world;
    const avatarUrl = 'https://img.example.test/sam.png?v=1';
    await db.insert(schema.userProfiles).values({ userId: sam, displayName: 'Sam S.', avatarUrl });
    await db.insert(schema.userFollows).values({ followerId: reporter, followingId: sam });
    const others = await Promise.all(Array.from({ length: 6 }, () => world.addPerson()));
    const everything = async () => ({
      account: await db.select().from(schema.users).where(eq(schema.users.id, sam)),
      profile: await db.select().from(schema.userProfiles).where(eq(schema.userProfiles.userId, sam)),
      seenBy: await Promise.all(
        [viewer(reporter), viewer(others[0]), viewer(sam), signedOut()].map((ctx) =>
          socialFollowQueries.publicProfile(null, { userId: sam }, ctx),
        ),
      ),
      heard: await Promise.all([sam, reporter, world.admin].map(world.heardBy)),
    });
    const before = await everything();
    expect(before.seenBy).toMatchObject(Array(4).fill({ displayName: 'Sam S.' }));

    await expect(world.report(reporter, { reason: 'PRETENDING', note: '  That is me  ' })).resolves.toBe(true);
    for (const other of others) {
      await world.report(other, { reason: 'NAME_OR_PICTURE' });
    }
    const seen = { seenName: 'Sam S.', seenAvatarUrl: avatarUrl, outcome: null, resolvedAt: null };
    expect(await world.reports()).toMatchObject([
      { ...seen, reporterId: reporter, reason: 'PRETENDING', note: 'That is me' },
      ...others.map((reporterId) => ({ ...seen, reporterId, reason: 'NAME_OR_PICTURE', note: null })),
    ]);
    expect(await everything()).toEqual(before);
  });

  it('is not for yourself, and not for somebody signed out', async () => {
    await expect(world.report(world.sam)).rejects.toMatchObject(refusedWith('BAD_USER_INPUT'));
    const args = { userId: world.sam, reason: 'BULLYING' };
    await expect(climberReportMutations.reportClimber(null, args, signedOut())).rejects.toThrow('Authentication');
    await expect(world.reports()).resolves.toEqual([]);
  });

  it('doesn’t tell somebody who blocks you from somebody who isn’t there', async () => {
    await block(world.sam, reporter);
    const [select, transaction] = [vi.spyOn(db, 'select'), vi.spyOn(db, 'transaction')];
    const refuse = async (climberId: string) => {
      select.mockClear();
      const error = await failure(world.report(reporter, { climberId }));
      // As much work for one as for the other, or the time it takes tells them apart.
      return { error, queries: select.mock.calls.length, transactions: transaction.mock.calls.length };
    };
    const blocking = await refuse(world.sam);
    expect(blocking.error).toMatchObject({ message: 'Not found', ...refusedWith('NOT_FOUND') });
    await expect(refuse(randomUUID())).resolves.toEqual(blocking);
    await expect(world.reports()).resolves.toEqual([]);
  });

  it('works for somebody you block, also when they block you, and for a private profile', async () => {
    await block(reporter, world.sam);
    await expect(world.report(reporter)).resolves.toBe(true);
    const other = await world.addPerson();
    await block(other, world.sam);
    await block(world.sam, other);
    await expect(world.report(other)).resolves.toBe(true);
    await db.insert(schema.userProfiles).values({ userId: world.sam, isPrivate: true });
    await expect(world.report(await world.addPerson())).resolves.toBe(true);
    await expect(world.reports()).resolves.toHaveLength(3);
  });

  it('wants a note for something else, and none that is too long', async () => {
    for (const note of [undefined, '', '   ', 'too short']) {
      await expect(world.report(reporter, { reason: 'OTHER', note })).rejects.toThrow('Say what is wrong');
    }
    const other = await world.addPerson();
    await expect(world.report(other, { note: 'x'.repeat(501) })).rejects.toThrow('Say what is wrong');
    await expect(world.reports()).resolves.toEqual([]);
    await expect(world.report(other, { note: 'x'.repeat(500) })).resolves.toBe(true);
    await expect(world.report(reporter, { reason: 'OTHER', note: 'Ten or more' })).resolves.toBe(true);
  });

  it('keeps a note that has a NUL in it, which the database refuses', async () => {
    await expect(world.report(reporter, { reason: 'OTHER', note: 'Sam \0wrote this' })).resolves.toBe(true);
    const [{ id, note }] = await world.reports();
    expect(note).toBe('Sam wrote this');
    await world.resolve({ upTo: String(id), decision: 'DEALT_WITH', note: 'Wrote\0 to Sam' });
    expect(await world.reports()).toMatchObject([{ adminNote: 'Wrote to Sam' }]);
    // And it doesn't count as a letter.
    const other = await world.addPerson();
    await expect(world.report(other, { reason: 'OTHER', note: 'short' + '\0'.repeat(9) })).rejects.toThrow('Say what');
  });

  it('has one that waits per pair, and takes a new one after an answer', async () => {
    await world.report(reporter);
    await expect(world.report(reporter, { reason: 'PRETENDING' })).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([{ reason: 'BULLYING' }]);
    await world.answer();
    await expect(world.report(reporter, { reason: 'PRETENDING' })).resolves.toBe(true);
    expect(await world.reports()).toMatchObject([
      { reason: 'BULLYING', outcome: 'NOTHING_TO_DO' },
      { reason: 'PRETENDING', outcome: null },
    ]);
  });

  it('makes one report of two at once', async () => {
    const info = vi.spyOn(logger, 'info');
    await expect(Promise.all([world.report(reporter), world.report(reporter)])).resolves.toEqual([true, true]);
    await expect(world.reports()).resolves.toHaveLength(1);
    // The log says that there is one, and never who from.
    const logged = info.mock.calls.filter(([message]) => String(message).startsWith('[Reports]'));
    expect(logged).toEqual([['[Reports] Climber reported', { climberId: world.sam, reason: 'BULLYING' }]]);
  });

  it('has a limit per minute and per day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 5, 1) });
    const climbers = await Promise.all(Array.from({ length: 11 }, () => world.addPerson()));
    const report = (index: number) => world.report(reporter, { climberId: climbers[index] });
    for (const index of [0, 1, 2, 3, 4]) {
      await report(index);
    }
    await expect(report(5)).rejects.toThrow('Rate limit');
    for (const index of [5, 6, 7, 8, 9]) {
      vi.setSystemTime(Date.now() + 2 * 60_000);
      await report(index);
    }
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await expect(report(10)).rejects.toThrow('Rate limit');
    vi.setSystemTime(Date.now() + DAY);
    await expect(report(10)).resolves.toBe(true);
  });

  it('gets no report in below the one an admin saw last', async () => {
    const [slow, quick] = [await world.addPerson('slow'), await world.addPerson('quick')];
    const late: Promise<unknown>[] = [];
    const undone = db.transaction(async (tx) => {
      // The same pair, not committed: the slow one has its id by now and has to wait.
      await tx.insert(schema.climberReports).values({ climberId: world.sam, reporterId: slow, reason: 'OTHER' });
      late.push(world.report(slow));
      await untilWaiting(1);
      late.push(world.report(quick));
      await untilWaiting(2);
      tx.rollback();
    });
    await expect(undone).rejects.toThrow('Rollback');
    await Promise.all(late);
    expect((await world.reports()).map(({ reporterId }) => reporterId)).toEqual([slow, quick]);
  });

  it('finds nobody when the account goes at the same moment', async () => {
    let late: Promise<unknown> | undefined;
    await db.transaction(async (tx) => {
      await tx.delete(schema.users).where(eq(schema.users.id, world.sam));
      late = failure(world.report(reporter));
      await untilWaiting(1);
    });
    await expect(late).resolves.toMatchObject(refusedWith('NOT_FOUND'));
  });
});
