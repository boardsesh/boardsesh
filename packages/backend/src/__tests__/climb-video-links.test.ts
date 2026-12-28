import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { betaLinkQueries } from '../graphql/resolvers/beta-videos/queries';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { listVideos } from '../graphql/resolvers/climb-videos/list';
import { climbVideoLogs } from './helpers/climb-video-logs';
import { climbVideoWorld, signedOut, switchVideosOn, viewer, type ClimbVideoWorld } from './helpers/climb-video-world';

const videos = schema.hostedBetaVideos;
const links = schema.boardBetaLinks;
type On = { boardName: string; climbUuid: string };
let world: ClimbVideoWorld;
let on: On;

const reel = (code: string) => `https://www.instagram.com/reel/${code}/`;
const { fetchMeta, cachedMeta } = vi.hoisted(() => ({
  fetchMeta: vi.fn<(url: string) => Promise<{ status: string }>>(),
  cachedMeta: vi.fn<(url: string) => { status: string } | undefined>(),
}));
vi.mock('../lib/instagram-meta', async (original) => ({
  ...(await original<typeof import('../lib/instagram-meta')>()),
  fetchInstagramMeta: fetchMeta,
  cachedInstagramMeta: cachedMeta,
}));

const TIKTOK = 'https://www.tiktok.com/@ada/video/7312345678901234567';
const stranger = () => viewer(world.people.stranger);
const climber = () => viewer(world.people.owner);

/** As `attachBetaLink` leaves it, on a log of whoever added it, and with a picture so that nothing asks Instagram. */
async function addLink(link: string, change: Partial<typeof links.$inferInsert> = {}, climb = on) {
  const userId = change.createdByUserId === undefined ? world.people.owner : change.createdByUserId;
  const wantsLog = userId !== null && change.tickUuid === undefined;
  const tickUuid = wantsLog ? await climbVideoLogs(world).addLog(climb, { userId }) : null;
  await db.insert(links).values({
    boardType: climb.boardName,
    climbUuid: climb.climbUuid,
    link,
    thumbnail: '/static/beta-link-thumbnails/instagram/x.jpg',
    isListed: true,
    createdAt: new Date().toISOString(),
    createdByUserId: userId,
    tickUuid,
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
  fetchMeta.mockReset();
  cachedMeta.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the links a climb video stands in for', () => {
  it('are those its climber added to the same climb, before or after the video', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Older'), { createdAt: '2025-01-01T00:00:00.000Z' });
    await addLink(TIKTOK, { createdAt: '2099-01-01T00:00:00.000Z' });
    const both = [reel('Older'), TIKTOK];
    await expect(named()).resolves.toEqual({ [id]: both });
    await expect(named(viewer(world.people.member))).resolves.toEqual({ [id]: both });
    await expect(named(climber())).resolves.toEqual({ [id]: both });
    // Signed out there is no video, and so nothing for it to stand in for.
    await expect(named(signedOut())).resolves.toEqual({});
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

  it.each<[string, string | null, string, string | null, boolean]>([
    ['the account on their profile', 'https://www.instagram.com/ada.climbs/', reel('A'), 'ada.climbs', true],
    ['that account in capitals', 'https://www.instagram.com/ada.climbs/', reel('A'), 'Ada.Climbs', true],
    ['an account typed without https', 'Instagram.com/Ada.Climbs?hl=en', reel('A'), 'ada.climbs', true],
    ['another account', 'https://www.instagram.com/ada.climbs/', reel('A'), 'a.pro', false],
    ['an account we do not know', 'https://www.instagram.com/ada.climbs/', reel('A'), null, false],
    ['somebody, with no account on the profile', null, reel('A'), 'ada.climbs', false],
    ['nobody we know, with no account on the profile', null, reel('A'), null, false],
    ['a TikTok account', 'https://www.instagram.com/ada/', TIKTOK, 'ada', false],
  ])('without a log are the reels from their own account: %s', async (_whose, instagramUrl, link, from, isIn) => {
    const id = await world.addVideo(on);
    await db.insert(schema.userProfiles).values({ userId: world.people.owner, instagramUrl });
    await addLink(link, { foreignUsername: from, tickUuid: null });
    await expect(named()).resolves.toEqual({ [id]: isIn ? [link] : [] });
  });

  it.each([reel('Gym'), TIKTOK])('on a log are theirs, whichever account it is from: %s', async (link) => {
    const id = await world.addVideo(on);
    await db
      .insert(schema.userProfiles)
      .values({ userId: world.people.owner, instagramUrl: 'https://www.instagram.com/ada.climbs/' });
    await addLink(link, { foreignUsername: 'the.gym' });
    await expect(named()).resolves.toEqual({ [id]: [link] });
  });

  it('leave out a post that we know is gone, as betaLinks does, and keep one that the site was slow about', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Gone'), { thumbnail: null });
    await addLink(reel('Slow'), { thumbnail: null });
    // We have its picture, so its card stays whatever Instagram says.
    await addLink(reel('Kept'));
    const answer = (url: string) => ({ status: url.includes('Slow') ? 'transient_error' : 'gone' });
    fetchMeta.mockImplementation(async (url) => answer(url));
    cachedMeta.mockImplementation(answer);
    const cards = [reel('Kept'), reel('Slow')];
    expect((await listed()).sort()).toEqual(cards);
    expect([...((await named())[id] ?? [])].sort()).toEqual(cards);
  });

  it('are there without asking another site, when nothing is known about the post', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Unknown'), { thumbnail: null, createdAt: '2025-01-01T00:00:00.000Z' });
    await addLink(TIKTOK, { thumbnail: null });
    const request = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', request);
    fetchMeta.mockReturnValue(new Promise(() => {}));
    await expect(named()).resolves.toEqual({ [id]: [reel('Unknown'), TIKTOK] });
    await expect(climbVideoQueries.userVideos(null, { userId: world.people.owner }, stranger())).resolves.toMatchObject(
      [{ linksElsewhere: [reel('Unknown'), TIKTOK] }],
    );
    expect([fetchMeta.mock.calls, request.mock.calls]).toEqual([[], []]);
  });

  it('are not looked up for answers that never have them', async () => {
    const id = await world.addVideo(on);
    await addLink(reel('Mine'));
    const select = vi.spyOn(db, 'select');
    const [{ linksElsewhere }] = await listVideos(null, eq(videos.id, id), { limit: 1 });
    const without = select.mock.calls.length;
    await listVideos(null, eq(videos.id, id), { limit: 1, withLinks: true });
    expect([linksElsewhere, select.mock.calls.length - without]).toEqual([[], without + 1]);
    select.mockRestore();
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
    await expect(named(viewer(world.people.member))).resolves.toEqual({ [id]: [reel('Mine')] });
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
