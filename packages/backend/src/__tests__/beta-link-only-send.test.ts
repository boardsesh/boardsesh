import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { climbVideoLogs, type ClimbVideoLogs } from './helpers/climb-video-logs';
import { climbVideoWorld, switchVideosOn, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

const links = schema.boardBetaLinks;
let world: ClimbVideoWorld;
let logs: ClimbVideoLogs;
let on: { boardName: string; climbUuid: string };

/** Nothing asks another site about a TikTok when it is added. */
const clip = (id: number) => `https://www.tiktok.com/@ada/video/${id}`;
const attach = (link: string, change: { tickUuid?: string; angle?: number; isOwnVideo?: boolean } = {}) =>
  tickMutations.attachBetaLink(
    null,
    { input: { boardType: on.boardName, climbUuid: on.climbUuid, link, angle: 40, ...change } },
    viewer(world.people.owner),
  );
const stored = async (link: string) => {
  const [row] = await db.select().from(links).where(eq(links.link, link));
  return row && { tickUuid: row.tickUuid, angle: row.angle };
};

beforeEach(async () => {
  await db.delete(schema.hostedBetaVideos);
  await db.delete(links);
  world = await climbVideoWorld();
  logs = climbVideoLogs(world);
  on = await world.addClimb();
  switchVideosOn();
});
afterEach(() => vi.unstubAllEnvs());

it('puts a link to their own video on the only send of the climb, so that one card is left', async () => {
  const id = await world.addVideo(on);
  const send = await logs.addLog(on);
  await logs.addLog(on, { status: 'attempt' });
  await logs.addLog(on, { userId: world.people.stranger });
  await logs.addLog(await world.addClimb());
  await attach(clip(1), { isOwnVideo: true });
  await expect(stored(clip(1))).resolves.toEqual({ tickUuid: send, angle: 40 });
  await expect(climbVideoQueries.climbVideos(null, on, viewer(world.people.stranger))).resolves.toMatchObject([
    { id, linksElsewhere: [clip(1)] },
  ]);
});

it.each([undefined, false])(
  'leaves a link that can be of somebody else off their only send: %s',
  async (isOwnVideo) => {
    const id = await world.addVideo(on);
    await logs.addLog(on);
    await attach(clip(1), { isOwnVideo });
    await expect(stored(clip(1))).resolves.toEqual({ tickUuid: null, angle: 40 });
    await expect(climbVideoQueries.climbVideos(null, on, viewer(world.people.stranger))).resolves.toMatchObject([
      { id, linksElsewhere: [] },
    ]);
  },
);

it('keeps the angle the link was added at, whatever the send was at', async () => {
  const send = await logs.addLog(on, { angle: 25 });
  await attach(clip(1), { isOwnVideo: true });
  await expect(stored(clip(1))).resolves.toEqual({ tickUuid: send, angle: 40 });
});

it('finds the send under another name of the climb', async () => {
  const other = await world.addClimb();
  const [boardType, aliasUuid, canonicalUuid] = [on.boardName, other.climbUuid, on.climbUuid];
  await db.insert(schema.boardClimbAliases).values({ boardType, aliasUuid, canonicalUuid, source: 'backfill' });
  const send = await logs.addLog(other);
  await attach(clip(1), { isOwnVideo: true });
  await expect(stored(clip(1))).resolves.toMatchObject({ tickUuid: send });
});

it.each<[string, () => Promise<unknown>]>([
  ['there is no send', () => logs.addLog(on, { status: 'attempt' })],
  ['there are several', async () => [await logs.addLog(on), await logs.addLog(on, { angle: 25, status: 'flash' })]],
  ['fewer people see the send than the link', async () => logs.setAudience(await logs.addLog(on), 'followers', 'tick')],
])('leaves it off every log when %s', async (_why, given) => {
  await given();
  await attach(clip(1), { isOwnVideo: true });
  await expect(stored(clip(1))).resolves.toEqual({ tickUuid: null, angle: 40 });
});

it('takes a second link too, which the send has no room for', async () => {
  const send = await logs.addLog(on);
  await attach(clip(1), { isOwnVideo: true });
  await attach(clip(2), { isOwnVideo: true });
  await expect(Promise.all([stored(clip(1)), stored(clip(2))])).resolves.toEqual([
    { tickUuid: send, angle: 40 },
    { tickUuid: null, angle: 40 },
  ]);
});

it('puts it on the log it came with, one of several, at the angle of that log', async () => {
  await logs.addLog(on);
  const send = await logs.addLog(on, { angle: 25 });
  await attach(clip(1), { tickUuid: send, angle: undefined });
  await expect(stored(clip(1))).resolves.toEqual({ tickUuid: send, angle: 25 });
});
