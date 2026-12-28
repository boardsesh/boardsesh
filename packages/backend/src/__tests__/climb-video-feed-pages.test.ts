import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import type { Ranker } from '../services/climb-video-feed/ranker';
import { onTrial, pickRanker, rankerFlagKey } from '../services/climb-video-feed/rankers';
import { decodeFeedCursor, encodeFeedCursor } from '../utils/climb-video-feed-cursor';
import { climbVideoFeedWorld, BOARD, minutesAgo, type ClimbVideoFeedWorld } from './helpers/climb-video-feed-world';
import { ago } from './helpers/climb-video-watch-world';
import { signedOut, viewer } from './helpers/climb-video-world';
import { fakeFlagRollout, posthogOrigin } from './helpers/fake-flag-rollout';

vi.mock('../services/climb-video-feed/rankers', async (importOriginal) => {
  const original = await importOriginal<typeof import('../services/climb-video-feed/rankers')>();
  return { ...original, pickRanker: vi.fn(original.pickRanker) };
});

const { hostedBetaVideos: videos } = schema;
const invalid = { message: 'Invalid cursor', extensions: { code: 'BAD_USER_INPUT' } };
let world: ClimbVideoFeedWorld;
type Named = { id: string; boardName: string; climbUuid: string };
let named: Named[];

/** Gives every row there is, without a look at who may watch it. */
const careless: Ranker = {
  name: 'careless',
  rank: async () => (await db.select({ id: videos.id }).from(videos)).map(({ id }) => ({ id, reason: 'TRIED' })),
};

beforeEach(async () => {
  world = await climbVideoFeedWorld();
  await world.fillBar();
  named = [];
  for (let nth = 0; nth < 12; nth++) {
    named.push(await world.post('v' + nth, { postedAt: minutesAgo(nth + 1) }));
  }
});

afterEach(() => {
  vi.mocked(pickRanker).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const idsOf = (items: { video: { id: string } }[]) => items.map(({ video }) => video.id);

describe('pages', () => {
  it('are 10 long, or what is asked for up to 20, and add up to one feed', async () => {
    const { page, readOn } = world;
    const whole = idsOf(await readOn(null));
    expect(whole).toHaveLength(42);
    expect(new Set(whole).size).toBe(42);
    for (const [first, length] of [
      [undefined, 10],
      [null, 10],
      [3, 3],
      [0, 1],
      [-5, 1],
      [500, 20],
    ] as const) {
      const start = await page({ first });
      expect(idsOf(start.items)).toEqual(whole.slice(0, length));
      expect(start.hasMore).toBe(true);
    }
    const start = await page({ first: 7 });
    expect(idsOf([...start.items, ...(await readOn(start.endCursor))])).toEqual(whole);
    const end = await readToEnd();
    expect(end).toMatchObject({ hasMore: false, endCursor: null, openForHome: true });
    expect(end.items).toHaveLength(2);
  });

  async function readToEnd() {
    let last = await world.page({ first: 20 });
    while (last.endCursor) {
      last = await world.page({ first: 20, after: last.endCursor });
    }
    return last;
  }

  it('hold while somebody posts, watches, logs, follows and grades', async () => {
    const { page, readOn, post, log, grade, follow, send, look, clear, people } = world;
    const seenBefore = named[9];
    await log(await world.addClimb({ layoutId: 8 }), 'send', 40, 22);
    await send([look(seenBefore.id, ago(60))]);
    const whole = idsOf(await readOn(null));
    const start = await page({ first: 5 });
    // Newest of all, on a climb they tried: it would come first.
    await log(await post('late', { postedAt: new Date() }), 'attempt');
    // They watched these, one with a phone that says it was an hour ago.
    await send([look(named[0].id, new Date()), look(named[1].id, ago(60)), look(named[7].id, new Date())]);
    // One from the first page and one that is still to come.
    await log(named[2], 'attempt');
    await log(named[8], 'attempt');
    await grade(named[3], 22);
    await grade(named[10], 22);
    await follow(people.owner);
    const middle = await page({ first: 5, after: start.endCursor });
    await clear();
    const rest = await readOn(middle.endCursor);
    expect(idsOf([...start.items, ...middle.items, ...rest])).toEqual(whole);
    // And a fresh start has all of it.
    const [[first, reason]] = await world.feed();
    expect([first, reason]).toEqual(['late', 'TRIED']);
  });

  it('hold when another ranker is picked half way', async () => {
    const { page, readOn } = world;
    const oldestFirst: Ranker = {
      name: 'oldest-first',
      rank: async () =>
        (await db.select({ id: videos.id }).from(videos).orderBy(videos.postedAt)).map(({ id }) => ({
          id,
          reason: 'YOUR_BOARD_TYPE',
        })),
    };
    const whole = idsOf(await readOn(null));
    const start = await page();
    vi.mocked(pickRanker).mockResolvedValue(oldestFirst);
    expect(idsOf([...start.items, ...(await readOn(start.endCursor))])).toEqual(whole);
    // The other way round: the order of a ranker that is gone goes on as well.
    const reversed = idsOf(await readOn(null));
    expect(reversed.slice(0, 30)).not.toEqual(whole.slice(0, 30));
    const other = await page();
    vi.mocked(pickRanker).mockReset();
    const calls = vi.mocked(pickRanker).mock.calls.length;
    expect(idsOf([...other.items, ...(await readOn(other.endCursor))])).toEqual(reversed);
    // The order is made once, not again for every page.
    expect(vi.mocked(pickRanker).mock.calls).toHaveLength(calls);
  });

  it('lose what may not be watched any more, and are filled up from the rest', async () => {
    const { page, people } = world;
    const start = await page({ first: 2 });
    const now = new Date();
    await db.update(videos).set({ hiddenAt: now, takenDownAt: now }).where(eq(videos.id, named[2].id));
    await db.delete(videos).where(eq(videos.id, named[3].id));
    const next = await page({ first: 3, after: start.endCursor });
    expect(world.named(next).map(([name]) => name)).toEqual(['v4', 'v5', 'v6']);
    // The climber of all these blocks them: nothing is left but the others.
    await db.insert(schema.userBlocks).values({ blockerId: people.owner, blockedId: people.stranger });
    const after = await page({ first: 3, after: next.endCursor });
    expect(after.items).toHaveLength(3);
    expect(world.named(after)).toEqual([]);
  });

  it('stop at 200, and their own and what they may not watch take none of the places', async () => {
    const { people, addClimb, readOn } = world;
    await db.insert(schema.userProfiles).values({ userId: people.setter, isPrivate: true });
    const on = await addClimb();
    const row = (userId: string) => ({
      ...on,
      id: randomUUID(),
      userId,
      angle: 40,
      isMirror: false,
      bytes: 1,
      status: 'READY' as const,
      postedAt: new Date(),
      generation: randomUUID(),
      width: 1080,
      height: 1920,
      durationMs: 9000,
      hasAudio: true,
    });
    await db
      .insert(videos)
      .values(Array.from({ length: 410 }, (_, nth) => row(nth % 2 ? people.setter : people.stranger)));
    await expect(readOn(null)).resolves.toHaveLength(42);
    await db.insert(videos).values(Array.from({ length: 205 }, () => row(people.insider)));
    await expect(readOn(null)).resolves.toHaveLength(200);
  });
});

describe('the gate', () => {
  it('stops whatever a ranker gives, and keeps it out of the cursor', async () => {
    const { page, post, people, me } = world;
    await db.insert(schema.userProfiles).values({ userId: people.setter, isPrivate: true });
    const now = new Date();
    const refused: string[] = [
      await post('private', { userId: people.setter }),
      await post('mine', { userId: people.stranger }),
      await post('taken down', { hiddenAt: now, takenDownAt: now }),
      await post('pilot', { postedAt: null }),
      await post('other board', {}, { boardType: 'tension' }),
    ].map(({ id }) => id);
    vi.mocked(pickRanker).mockResolvedValue(careless);
    const start = await page({ first: 1 });
    const rest = decodeFeedCursor({ ...BOARD, viewerId: world.watcher }, start.endCursor!)!;
    const given = [...idsOf(start.items), ...rest.map(({ id }) => id)];
    expect(given).toHaveLength(42);
    expect(given.filter((id) => refused.includes(id))).toEqual([]);
    // Nor what a phone makes up.
    const forged = encodeFeedCursor(
      { ...BOARD, viewerId: world.watcher },
      [...refused, named[0].id].map((id) => ({ id, reason: 'TRIED' })),
    );
    expect(idsOf((await page({ after: forged }, me)).items)).toEqual([named[0].id]);
  });

  it('takes a cursor only from the viewer and the board it was made for', async () => {
    const { page, people } = world;
    const { endCursor: after } = await page();
    await expect(page({ after })).resolves.toMatchObject({ openForHome: true });
    await expect(page({ after }, viewer(people.insider))).rejects.toMatchObject(invalid);
    // Signed out there is no feed, so there is nothing for a cursor to be refused by.
    await expect(page({ after }, signedOut())).resolves.toEqual({
      items: [],
      endCursor: null,
      hasMore: false,
      openForHome: false,
    });
    for (const change of [{ boardName: 'tension' }, { layoutId: 8 }, { angle: 45 }]) {
      await expect(page({ after, ...change })).rejects.toMatchObject(invalid);
    }
  });

  it('refuses whatever is no cursor, also while there is no feed', async () => {
    const { page, watcher } = world;
    const scope = { ...BOARD, viewerId: watcher };
    const one = encodeFeedCursor(scope, [{ id: named[0].id, reason: 'TRIED' }]);
    const bytes = Buffer.from(one, 'base64url');
    const changed = (place: number, value: number) => {
      const copy = Buffer.from(bytes);
      copy[place] = value;
      return copy.toString('base64url');
    };
    const many = (count: number) =>
      encodeFeedCursor(
        scope,
        Array.from({ length: count }, () => ({ id: randomUUID(), reason: 'TRIED' as const })),
      );
    const bad = {
      empty: '',
      nonsense: 'nonsense',
      nul: 'x\0',
      padded: one + '=',
      spaced: one + ' ',
      cutOff: one.slice(0, -4),
      headerOnly: bytes.subarray(0, 9).toString('base64url'),
      otherVersion: changed(0, 2),
      unknownReason: changed(9, 5),
      tooLong: many(201),
      ofAnotherList: Buffer.from(JSON.stringify({ v: 1 })).toString('base64url'),
    };
    await expect(page({ after: one })).resolves.toMatchObject({ hasMore: false });
    await expect(page({ after: many(200) })).resolves.toMatchObject({ items: [], hasMore: false });
    for (const cursor of Object.values(bad)) {
      await expect(page({ after: cursor })).rejects.toMatchObject(invalid);
    }
    await db.delete(videos);
    await expect(page({ after: bad.nonsense })).rejects.toMatchObject(invalid);
    await expect(page({ after: one })).resolves.toMatchObject({ items: [], openForHome: false });
  });
});

describe('a ranker on trial', () => {
  it('is for the climbers its flag names, and the five groups are for everybody else', async () => {
    const posthog = fakeFlagRollout();
    vi.stubGlobal('fetch', posthog.fetch);
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', '');
    vi.stubEnv('POSTHOG_PROJECT_KEY', 'phc_test');
    vi.stubEnv('POSTHOG_HOST', posthogOrigin);
    const rankers = await vi.importActual<typeof import('../services/climb-video-feed/rankers')>(
      '../services/climb-video-feed/rankers',
    );
    const picked = async (userId: string | null) => (await rankers.pickRanker(userId, [onTrial(careless)])).name;
    const { member, insider } = world.people;
    await expect(picked(member)).resolves.toBe('five-groups');
    posthog.flags[rankerFlagKey(careless)] = { testers: [member] };
    await expect(picked(member)).resolves.toBe('careless');
    await expect(picked(insider)).resolves.toBe('five-groups');
    await expect(picked(null)).resolves.toBe('five-groups');
    posthog.fetch.mockRejectedValue(new Error('unreachable'));
    await expect(picked(member)).resolves.toBe('five-groups');
    vi.stubEnv('FEATURE_FLAG_OVERRIDES', 'climb-video-ranker-careless');
    await expect(picked(insider)).resolves.toBe('careless');
    // Nothing is on trial now, so nobody is asked about.
    const asked = posthog.asked.length;
    expect((await rankers.pickRanker(member)).name).toBe('five-groups');
    expect(posthog.asked).toHaveLength(asked);
  });
});

it('gives the newest of the board type first when nothing else is known', async () => {
  const newest = await db.select({ id: videos.id }).from(videos).orderBy(desc(videos.postedAt));
  const [newcomer] = await world.addPeople(1);
  expect(idsOf(await world.readOn(null, viewer(newcomer), { layoutId: 99 }))).toEqual(newest.map(({ id }) => id));
});
