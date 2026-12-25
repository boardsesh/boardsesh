import { randomUUID } from 'node:crypto';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { ClimbVideoFeed, ClimbVideoFeedReason } from '@boardsesh/shared-schema/generated';
import { db } from '../../db/client';
import { climbVideoQueries } from '../../graphql/resolvers/climb-videos';
import { climbVideoWatchWorld } from './climb-video-watch-world';
import { viewer } from './climb-video-world';

type FeedArgs = Partial<{
  boardName: string;
  layoutId: number;
  angle: number;
  first: number | null;
  after: string | null;
}>;
type Video = Partial<typeof schema.hostedBetaVideos.$inferInsert>;

export const HOUR = 60;
export const DAY = 24 * HOUR;
export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
/** What the feed is asked for in these tests, unless they say so. */
export const BOARD = { boardName: 'kilter', layoutId: 1, angle: 40 };
const OTHER_LAYOUT = 8;

/**
 * `climbVideoWatchWorld` with a feed: `stranger` scrolls it. `fillBar` posts just enough
 * for the feed to open, on another layout, so those come last.
 */
export async function climbVideoFeedWorld() {
  const world = await climbVideoWatchWorld();
  const me = viewer(world.watcher);
  const names = new Map<string, string>();

  async function addPeople(count: number) {
    const ids = Array.from({ length: count }, () => randomUUID());
    await db.insert(schema.users).values(ids.map((id) => ({ id, name: 'Filler', email: id + '@example.test' })));
    return ids;
  }

  async function fillBar(count = 30, climbers = 8, postedMinutesAgo = DAY) {
    const people = await addPeople(climbers);
    const climb = await world.addClimb({ layoutId: OTHER_LAYOUT });
    const added: string[] = [];
    for (let nth = 0; nth < count; nth++) {
      const change = { userId: people[nth % climbers], postedAt: minutesAgo(postedMinutesAgo + nth) };
      added.push(await world.addVideo(change, climb));
    }
    return added;
  }

  /** A video on a climb of its own. The tests call it by this name. */
  async function post(name: string, change: Video = {}, climb: Parameters<typeof world.addClimb>[0] = {}) {
    const on = await world.addClimb(climb);
    const id = await world.addVideo(change, on);
    names.set(id, name);
    return { id, ...on };
  }

  type On = { boardName: string; climbUuid: string };
  const log = ({ boardName, climbUuid }: On, status: 'attempt' | 'send' | 'flash', angle = 40, difficulty?: number) =>
    db.insert(schema.boardseshTicks).values({
      uuid: randomUUID(),
      userId: world.watcher,
      boardType: boardName,
      climbUuid,
      angle,
      status,
      difficulty,
      climbedAt: new Date().toISOString(),
    });
  const grade = ({ boardName, climbUuid }: On, displayDifficulty: number, angle = 40) =>
    db.insert(schema.boardClimbStats).values({ boardType: boardName, climbUuid, angle, displayDifficulty });
  const follow = (followingId: string) =>
    db.insert(schema.userFollows).values({ followerId: world.watcher, followingId });

  const page = (args: FeedArgs = {}, ctx: ConnectionContext = me): Promise<ClimbVideoFeed> =>
    climbVideoQueries.climbVideoFeed(null, { ...BOARD, ...args }, ctx);
  const named = ({ items }: Pick<ClimbVideoFeed, 'items'>): [string, ClimbVideoFeedReason][] =>
    items.flatMap(({ video, reason }) => {
      const name = names.get(video.id);
      return name ? [[name, reason]] : [];
    });

  /** The rest of the feed, page by page. */
  async function readOn(after: string | null | undefined, ctx: ConnectionContext = me, args: FeedArgs = {}) {
    const items: ClimbVideoFeed['items'] = [];
    let cursor = after ?? null;
    do {
      const next = await page({ first: 20, ...args, after: cursor }, ctx);
      items.push(...next.items);
      cursor = next.endCursor ?? null;
    } while (cursor);
    return items;
  }
  /** Every video with a name and why it is there, in order. */
  const feed = async (ctx: ConnectionContext = me, args: FeedArgs = {}) =>
    named({ items: await readOn(null, ctx, args) });
  const feedNames = async (ctx: ConnectionContext = me) => (await feed(ctx)).map(([name]) => name);

  return { ...world, me, addPeople, fillBar, post, log, grade, follow, page, named, readOn, feed, feedNames };
}

export type ClimbVideoFeedWorld = Awaited<ReturnType<typeof climbVideoFeedWorld>>;
