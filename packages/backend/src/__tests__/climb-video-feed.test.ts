import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoFeedWorld, HOUR, minutesAgo, type ClimbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { signedOut, viewer } from './helpers/climb-video-world';

const { climbVideoWatches: watches, climbVideoWatchSettings, hostedBetaVideos, userProfiles, userBlocks } = schema;
let world: ClimbVideoFeedWorld;

beforeEach(async () => {
  world = await climbVideoFeedWorld();
  await world.fillBar();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const watched = (id: string, userId = world.watcher) =>
  db.insert(watches).values({ userId, videoId: id, firstWatchedAt: new Date(), lastWatchedAt: new Date() });

describe('the order', () => {
  it('goes through the five groups, the newest first in each', async () => {
    const { post, log, grade, follow, feed, people } = world;
    await follow(people.setter);
    // Sends 7a, so 6a to 7a+ is their level.
    await log(await world.addClimb({ layoutId: 8 }), 'send', 40, 22);
    // Posted in this order, so newest first alone would turn all of it around.
    const tried = await post('tried', { postedAt: minutesAgo(9 * HOUR) }, { layoutId: 8 });
    await log(tried, 'attempt', 25);
    await post('followed', { userId: people.setter, postedAt: minutesAgo(8 * HOUR) }, { layoutId: 8 });
    await grade(await post('level', { postedAt: minutesAgo(7 * HOUR) }), 20);
    await post('layout, older', { postedAt: minutesAgo(6 * HOUR) });
    await post('layout, newer', { postedAt: minutesAgo(5 * HOUR) });
    await post('board type', { postedAt: minutesAgo(4 * HOUR) }, { layoutId: 8 });
    await post('other board type', {}, { boardType: 'tension' });
    await expect(feed()).resolves.toEqual([
      ['tried', 'TRIED'],
      ['followed', 'FOLLOWED'],
      ['level', 'YOUR_LEVEL'],
      ['layout, newer', 'YOUR_LAYOUT'],
      ['layout, older', 'YOUR_LAYOUT'],
      ['board type', 'YOUR_BOARD_TYPE'],
    ]);
  });

  it('gives a video once, in the first group that fits', async () => {
    const { post, log, grade, follow, feed, people } = world;
    await follow(people.setter);
    await log(await world.addClimb({ layoutId: 8 }), 'send', 40, 22);
    const everything = await post('everything', { userId: people.setter, postedAt: minutesAgo(3) });
    await log(everything, 'attempt');
    await grade(everything, 22);
    await grade(await post('followed and level', { userId: people.setter, postedAt: minutesAgo(2) }), 22);
    await expect(feed()).resolves.toEqual([
      ['everything', 'TRIED'],
      ['followed and level', 'FOLLOWED'],
    ]);
  });

  it('counts a climb as tried until it was sent, at any angle and under an older uuid too', async () => {
    const { post, log, feed } = world;
    const sent = await post('sent at another angle', { postedAt: minutesAgo(4) });
    await log(sent, 'attempt');
    await log(sent, 'send', 25);
    const merged = await post('tried as another climb', { postedAt: minutesAgo(3) });
    const alias = randomUUID();
    await db
      .insert(schema.boardClimbAliases)
      .values({ boardType: 'kilter', aliasUuid: alias, canonicalUuid: merged.climbUuid, source: 'test' });
    await log({ boardName: 'kilter', climbUuid: alias }, 'attempt');
    const flashed = await post('flashed', { postedAt: minutesAgo(2) });
    await log(flashed, 'flash');
    // Somebody else's try is not theirs.
    const byOther = await post('tried by somebody else', { postedAt: minutesAgo(1) });
    await log(byOther, 'attempt');
    await db
      .update(schema.boardseshTicks)
      .set({ userId: world.people.insider })
      .where(inArray(schema.boardseshTicks.climbUuid, [byOther.climbUuid]));
    await expect(feed()).resolves.toEqual([
      ['tried as another climb', 'TRIED'],
      ['tried by somebody else', 'YOUR_LAYOUT'],
      ['flashed', 'YOUR_LAYOUT'],
      ['sent at another angle', 'YOUR_LAYOUT'],
    ]);
  });

  it('means their level by grade, angle and layout, and knows none without a send', async () => {
    const { post, log, grade, feed } = world;
    const cases: [string, number, number, number][] = [
      ['V2', 15, 40, 1],
      ['V3', 16, 40, 1],
      ['V7', 23, 40, 1],
      ['V8', 24, 40, 1],
      ['35 degrees', 20, 35, 1],
      ['45 degrees', 20, 45, 1],
      ['50 degrees', 20, 50, 1],
      ['other layout', 20, 40, 8],
    ];
    for (const [nth, [name, difficulty, angle, layoutId]] of cases.entries()) {
      const video = await post(name, { angle, postedAt: minutesAgo(nth) }, { layoutId });
      await grade(video, difficulty, angle);
    }
    const atLevel = async () => (await feed()).flatMap(([name, reason]) => (reason === 'YOUR_LEVEL' ? [name] : []));
    await expect(atLevel()).resolves.toEqual([]);
    await log(await world.addClimb({ layoutId: 8 }), 'send', 40, 22);
    await expect(atLevel()).resolves.toEqual(['V3', 'V7', '35 degrees', '45 degrees']);
  });

  it('goes on without a grade that is not a number', async () => {
    const { post, log, grade, feed } = world;
    await grade(await post('V7'), 23);
    const broken = await world.addClimb({ layoutId: 8 });
    await grade(broken, NaN);
    await log(broken, 'send');
    await expect(feed()).resolves.toEqual([['V7', 'YOUR_LAYOUT']]);
    await log(await world.addClimb({ layoutId: 8 }), 'send', 40, 22);
    await expect(feed()).resolves.toEqual([['V7', 'YOUR_LEVEL']]);
  });

  it('puts whatever they watched after everything they have not, in the same groups', async () => {
    const { post, log, feedNames } = world;
    const tried = await post('tried and watched');
    await log(tried, 'attempt');
    const layout = await post('layout and watched');
    await post('new', { postedAt: minutesAgo(HOUR) });
    await watched(tried.id);
    await watched(layout.id);
    await expect(feedNames()).resolves.toEqual(['new', 'tried and watched', 'layout and watched']);
    const all = await world.readOn(null);
    expect(all.slice(-2).map(({ video }) => video.id)).toEqual([tried.id, layout.id]);
    // What somebody else watched changes nothing.
    await expect(feedNames(viewer(world.people.insider))).resolves.toEqual([
      'layout and watched',
      'tried and watched',
      'new',
    ]);
  });

  it('makes nothing of what they watched once the history is off', async () => {
    const { post, feedNames, turn } = world;
    await post('older', { postedAt: minutesAgo(2) });
    const newer = await post('newer', { postedAt: minutesAgo(1) });
    await watched(newer.id);
    await expect(feedNames()).resolves.toEqual(['older', 'newer']);
    await turn(false);
    await expect(feedNames()).resolves.toEqual(['newer', 'older']);
    // Also not of a row that is there all the same.
    await watched(newer.id);
    await expect(feedNames()).resolves.toEqual(['newer', 'older']);
    await db.update(climbVideoWatchSettings).set({ keepsHistory: true });
    await expect(feedNames()).resolves.toEqual(['older', 'newer']);
  });

  it('knows only the layout and the board type of somebody who is signed out', async () => {
    const { post, log, grade, follow, feed, people } = world;
    await follow(people.setter);
    const tried = await post('tried', { postedAt: minutesAgo(3) });
    await log(tried, 'attempt');
    await grade(tried, 22);
    await post('other layout', { userId: people.setter, postedAt: minutesAgo(1) }, { layoutId: 8 });
    await post('layout', { postedAt: minutesAgo(2) });
    const expected = [
      ['layout', 'YOUR_LAYOUT'],
      ['tried', 'YOUR_LAYOUT'],
      ['other layout', 'YOUR_BOARD_TYPE'],
    ];
    await expect(feed(signedOut())).resolves.toEqual(expected);
    // A claimed id counts for nothing without a session.
    await expect(feed({ ...world.me, isAuthenticated: false })).resolves.toEqual(expected);
  });
});

describe('who gets to see what', () => {
  it('leaves out their own videos', async () => {
    const { post, feedNames, people } = world;
    await post('mine', { userId: people.stranger });
    await post('theirs');
    await expect(feedNames()).resolves.toEqual(['theirs']);
    await expect(feedNames(signedOut())).resolves.toEqual(['theirs', 'mine']);
  });

  it('leaves out everything this climber may not watch, whatever brought it up', async () => {
    const { post, log, follow, feedNames, people } = world;
    const { setter, pending, member, owner, insider, stranger } = people;
    const now = new Date();
    await db.insert(userProfiles).values({ userId: setter, isPrivate: true });
    await db.insert(userBlocks).values([
      { blockerId: pending, blockedId: stranger },
      { blockerId: stranger, blockedId: member },
    ]);
    const reported = await post('reported by me');
    const videos = [
      reported,
      await post('private account', { userId: setter }),
      await post('blocks me', { userId: pending }),
      await post('blocked by me', { userId: member }),
      await post('being checked', { hiddenAt: now }),
      await post('taken down', { hiddenAt: now, takenDownAt: now }),
      await post('unfinished', { status: 'PROCESSING', generation: null }),
      await post('failed', { status: 'FAILED', failureReason: 'TOO_LONG' }),
      await post('pilot', { postedAt: null }),
      await post('account gone', { userId: null }),
      await post('draft', {}, { isDraft: true }),
      await post('unlisted climb', {}, { isListed: false }),
      await post('hidden climb', {}, { isHidden: true }),
    ];
    await post('open');
    await world.report(reported.id, 'NOT_THE_CLIMB', world.me);
    // They tried all of them, so every one of them would come first.
    for (const video of videos) {
      await log(video, 'attempt');
    }
    await expect(feedNames()).resolves.toEqual(['open']);
    await expect(feedNames(signedOut()).then((names) => names.sort())).resolves.toEqual(
      ['blocked by me', 'blocks me', 'open', 'reported by me'].sort(),
    );
    // Following the private account opens it, and nothing else.
    await follow(setter);
    await expect(feedNames()).resolves.toEqual(['private account', 'open']);
    // A climber's own videos stay out in every state.
    await expect(feedNames(viewer(owner)).then((names) => names.sort())).resolves.toEqual([
      'blocked by me',
      'blocks me',
    ]);
    await expect(feedNames(viewer(insider))).resolves.toContain('open');
  });

  it('shows videos on a private wall only to who can see the wall', async () => {
    const { addPeople, addVideo, addClimb, onWall, people, page } = world;
    // Enough on public walls for the feed to open.
    const open = randomUUID();
    const openLayout = onWall.layoutId + 1;
    await db.insert(schema.userBoards).values({
      uuid: open,
      slug: open,
      ownerId: people.setter,
      boardType: 'spray',
      layoutId: openLayout,
      sizeId: openLayout,
      setIds: '1',
      name: 'Gym wall',
      isPublic: true,
    });
    await db.insert(schema.sprayWalls).values({ boardUuid: open, layoutId: openLayout });
    const climbers = await addPeople(8);
    const onOpenWall = await addClimb({ boardType: 'spray', layoutId: openLayout });
    for (let nth = 0; nth < 30; nth++) {
      await addVideo({ userId: climbers[nth % 8], postedAt: minutesAgo(nth) }, onOpenWall);
    }
    const hidden = await addVideo({}, await addClimb(onWall));
    const firstOf = async (ctx: Parameters<typeof page>[1]) => {
      const { items, openForHome } = await page({ boardName: 'spray', layoutId: onWall.layoutId }, ctx);
      expect(openForHome).toBe(true);
      return items[0];
    };
    await expect(firstOf(viewer(people.member))).resolves.toMatchObject({
      video: { id: hidden },
      reason: 'YOUR_LAYOUT',
    });
    for (const ctx of [viewer(people.stranger), signedOut()]) {
      expect((await firstOf(ctx)).video.id).not.toBe(hidden);
    }
  });

  it('gives each video as the lists give it', async () => {
    const { post, page, me } = world;
    const { id } = await post('one');
    const { items } = await page({ first: 1 });
    expect(items).toEqual([{ video: await climbVideoQueries.climbVideo(null, { id }, me), reason: 'YOUR_LAYOUT' }]);
    expect(items[0].video.posterUrl).toContain(id);
  });

  it('gives nothing while watching is switched off, and never for an unknown board', async () => {
    const { page, me } = world;
    const closed = { items: [], endCursor: null, hasMore: false, openForHome: false };
    await expect(page()).resolves.toMatchObject({ openForHome: true });
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching=false');
    const select = vi.spyOn(db, 'select');
    await expect(page()).resolves.toEqual(closed);
    await expect(page({}, signedOut())).resolves.toEqual(closed);
    expect(select).not.toHaveBeenCalled();
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching');
    await expect(page({ boardName: 'nothing' }, me)).rejects.toThrow();
  });

  it('answers 120 pages a minute', async () => {
    const gym = { ...signedOut(), clientIp: '203.0.113.93' };
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-watching');
    await db.delete(hostedBetaVideos);
    for (let nth = 0; nth < 120; nth++) {
      await world.page({}, gym);
    }
    await expect(world.page({}, gym)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
  });
});
