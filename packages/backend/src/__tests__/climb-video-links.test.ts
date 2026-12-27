import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { betaLinkQueries } from '../graphql/resolvers/beta-videos/queries';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { climbVideoWorld, signedOut, switchVideosOn, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

const videos = schema.hostedBetaVideos;
const links = schema.boardBetaLinks;
type On = { boardName: string; climbUuid: string };
let world: ClimbVideoWorld;
let on: On;

const reel = (code: string) => `https://www.instagram.com/reel/${code}/`;
const TIKTOK = 'https://www.tiktok.com/@ada/video/7312345678901234567';
const stranger = () => viewer(world.people.stranger);
const climber = () => viewer(world.people.owner);

/** As `attachBetaLink` leaves it, with a picture, or reading it would ask the internet for one. */
async function addLink(link: string, change: Partial<typeof links.$inferInsert> = {}, climb = on) {
  await db.insert(links).values({
    boardType: climb.boardName,
    climbUuid: climb.climbUuid,
    link,
    thumbnail: '/static/beta-link-thumbnails/instagram/x.jpg',
    isListed: true,
    createdAt: new Date().toISOString(),
    createdByUserId: world.people.owner,
    ...change,
  });
}

/** What each video on the climb stands in for, by its id, as this viewer gets it. */
async function named(ctx: ConnectionContext = stranger(), climb = on) {
  const list = await climbVideoQueries.climbVideos(null, climb, ctx);
  return Object.fromEntries(list.map(({ id, linksElsewhere }) => [id, linksElsewhere]));
}
const listed = async (ctx: ConnectionContext = stranger()) =>
  (await betaLinkQueries.betaLinks(null, { boardType: on.boardName, climbUuid: on.climbUuid }, ctx)).map(
    ({ link }) => link,
  );

beforeEach(async () => {
  await db.delete(videos);
  await db.delete(links);
  world = await climbVideoWorld();
  on = await world.addClimb();
  switchVideosOn();
});

afterEach(() => vi.unstubAllEnvs());

describe('the links a climb video stands in for', () => {
  it('are those its climber added to the same climb, on a log or not, before or after the video', async () => {
    const id = await world.addVideo(on);
    const log = await climbVideoLogs(world).addLog(on);
    await addLink(reel('Older'), { createdAt: '2025-01-01T00:00:00.000Z' });
    await addLink(TIKTOK, { createdAt: '2099-01-01T00:00:00.000Z', tickUuid: log });
    const both = [reel('Older'), TIKTOK];
    await expect(named()).resolves.toEqual({ [id]: both });
    await expect(named(signedOut())).resolves.toEqual({ [id]: both });
    await expect(named(climber())).resolves.toEqual({ [id]: both });
    await expect(climbVideoQueries.userVideos(null, { userId: world.people.owner }, stranger())).resolves.toMatchObject(
      [{ id, linksElsewhere: both }],
    );
    await expect(climbVideoQueries.climbVideo(null, { id }, stranger())).resolves.toMatchObject({
      linksElsewhere: both,
    });
  });

  it('are never those of another climber, of nobody, or of another climb', async () => {
    const id = await world.addVideo(on);
    const theirs = await world.addVideo(on, { userId: world.people.setter });
    const elsewhere = await world.addClimb();
    await addLink(reel('Setters'), { createdByUserId: world.people.setter });
    await addLink(reel('Synced'), { createdByUserId: null });
    await addLink(reel('Elsewhere'), {}, elsewhere);
    await expect(named()).resolves.toEqual({ [id]: [], [theirs]: [reel('Setters')] });
  });

  it('leave out a post from an account that is not the one on their profile, unless it is on their log', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Pros'), { foreignUsername: 'a.pro' });
    await addLink(reel('Unknown'), { foreignUsername: null });
    // Without an account on their profile there is nothing to compare it with.
    expect((await named())[id]).toHaveLength(2);
    await db
      .insert(schema.userProfiles)
      .values({ userId: world.people.owner, instagramUrl: 'https://www.instagram.com/ada.climbs/' });
    await expect(named()).resolves.toEqual({ [id]: [reel('Unknown')] });
    await db
      .update(links)
      .set({ foreignUsername: 'Ada.Climbs' })
      .where(eq(links.link, reel('Pros')));
    expect((await named())[id]).toHaveLength(2);
    const log = await climbVideoLogs(world).addLog(on);
    await db
      .update(links)
      .set({ foreignUsername: 'the.gym', tickUuid: log })
      .where(eq(links.link, reel('Pros')));
    expect((await named())[id]).toHaveLength(2);
  });

  it('are not named to somebody who may not have the link', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Mine'));
    const entityId = [on.boardName, on.climbUuid, reel('Mine')].join(':');
    await climbVideoLogs(world).setAudience(entityId, 'followers', 'beta');
    await expect(named()).resolves.toEqual({ [id]: [] });
    await expect(named(viewer(world.people.follower))).resolves.toEqual({ [id]: [reel('Mine')] });
  });
});

describe('a video that others can not watch', () => {
  it.each<[string, Partial<typeof videos.$inferInsert>]>([
    ['is hidden while we check', { hiddenAt: new Date() }],
    ['is taken down', { hiddenAt: new Date(), takenDownAt: new Date() }],
    ['is not ready', { status: 'PROCESSING' }],
    ['failed', { status: 'FAILED', failureReason: 'NO_VIDEO' }],
  ])('stands in for nothing when it %s, for its climber too', async (_why, change) => {
    const id = await world.addVideo(on, change);
    await addLink(reel('Mine'));
    await expect(named()).resolves.toEqual({});
    await expect(named(climber())).resolves.toEqual({ [id]: [] });
    await expect(listed()).resolves.toEqual([reel('Mine')]);
  });

  it('gives a viewer the link of a video they reported, and only them', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Mine'));
    const reporterId = world.people.stranger;
    await db.insert(schema.climbVideoReports).values({ videoId: id, reporterId, reason: 'NOT_THE_CLIMB' });
    await expect(named()).resolves.toEqual({});
    await expect(listed()).resolves.toEqual([reel('Mine')]);
    await expect(named(signedOut())).resolves.toEqual({ [id]: [reel('Mine')] });
  });

  it.each(['the climber', 'the viewer'])('says nothing about either after %s blocked the other', async (who) => {
    await world.addVideo(on);
    await addLink(reel('Mine'));
    const { owner, stranger: other } = world.people;
    const [blockerId, blockedId] = who === 'the climber' ? [owner, other] : [other, owner];
    await db.insert(schema.userBlocks).values({ blockerId, blockedId });
    await expect(named()).resolves.toEqual({});
    await expect(listed()).resolves.toEqual([]);
  });
});

it('keeps every link in betaLinks and on the profile, for apps and pages without a player', async () => {
  await world.addVideo(on);
  await addLink(reel('Mine'));
  await expect(listed()).resolves.toEqual([reel('Mine')]);
  await expect(betaLinkQueries.userBetaLinks(null, { userId: world.people.owner }, stranger())).resolves.toMatchObject([
    { betaLink: { link: reel('Mine') } },
  ]);
});

it('gives each climber on a page their own links', async () => {
  const other = await world.addClimb();
  const setter = world.people.setter;
  const here = await world.addVideo(on);
  const there = await world.addVideo(other);
  const theirs = await world.addVideo(other, { userId: setter });
  await addLink(reel('Here'));
  await addLink(reel('Theirs'), { createdByUserId: setter }, other);
  const page = await climbVideoQueries.userVideos(null, { userId: world.people.owner }, stranger());
  expect(new Map(page.map(({ id, linksElsewhere }) => [id, linksElsewhere.length]))).toEqual(
    new Map([
      [here, 1],
      [there, 0],
    ]),
  );
  await expect(named(stranger(), other)).resolves.toEqual({ [there]: [], [theirs]: [reel('Theirs')] });
});
