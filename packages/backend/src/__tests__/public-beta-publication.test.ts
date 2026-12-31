import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { boardBetaLinks, boardseshTicks, userProfiles, userBlocks, userBoards } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { getStoredPublicBetaLinks } from '../graphql/resolvers/beta-videos/queries';
import { climbVideoQueries } from '../graphql/resolvers/climb-videos';
import { privacyMutations, privacyQueries } from '../graphql/resolvers/privacy';
import { publicBetaOnTick } from '../graphql/resolvers/shared/beta-privacy';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { fetchBetaLinksByTick } from '../graphql/resolvers/social/session-beta-rows';
import { onLog, onVideo, threadOf } from '../services/hosted-beta/log-thread';
import { climbVideoLogWorld, type ClimbVideoLogWorld } from './helpers/climb-video-log-world';
import { everybody, watchedBy } from './helpers/climb-video-sight';
import { signedOut, viewer } from './helpers/climb-video-world';

let world: ClimbVideoLogWorld;
const videoOf = (id: string) => climbVideoQueries.climbVideo(null, { id }, signedOut());
const at = (tickUuid: string, hosted: boolean) =>
  db
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(and(eq(boardseshTicks.uuid, tickUuid), publicBetaOnTick(boardseshTicks, null, hosted)));

beforeEach(async () => {
  world = await climbVideoLogWorld();
  vi.stubEnv('BOARDSESH_PRIVACY_ENABLED', '1');
  vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'public');
  await db.insert(userProfiles).values({ userId: world.people.owner, isPrivate: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('posted beta and its log', () => {
  it('opens existing posted videos after notice without opening the attached log or conversation', async () => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'notice');
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const id = await world.addVideo({ tickUuid });
    expect(await videoOf(id)).toBeNull();
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'public');
    await world.expectSight(id, world.on, watchedBy(...everybody));
    expect(await videoOf(id)).toMatchObject({ logUuid: null });
    expect(await threadOf(onVideo(id), null)).toEqual([onVideo(id)]);
    expect(await threadOf(onLog(tickUuid), null)).toEqual([]);
    expect(await world.logSeenBy(id)).toBe(tickUuid);
    await world.setAudience(tickUuid, 'public', 'tick', world.people.owner, 0);
    expect(await videoOf(id)).toMatchObject({ logUuid: tickUuid });
    expect(await threadOf(onVideo(id), null)).toContainEqual(onLog(tickUuid));
    expect(await at(tickUuid, false)).toEqual([]);
    expect(await at(tickUuid, true)).toEqual([{ uuid: tickUuid }]);
    await world.setAudience(tickUuid, 'followers');
    expect(await videoOf(id)).toMatchObject({ logUuid: null });
    expect(await world.logSeenBy(id, viewer(world.people.follower))).toBe(tickUuid);
  });

  it('keeps a restricted log off a public external link, including where the session knows its id', async () => {
    const { boardName: boardType, climbUuid } = world.on;
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const link = 'https://www.instagram.com/p/public-climb/';
    await db.insert(boardBetaLinks).values({
      boardType,
      climbUuid,
      tickUuid,
      link,
      angle: 40,
      isListed: true,
      createdByUserId: world.people.owner,
    });
    const read = async () => (await getStoredPublicBetaLinks(boardType, climbUuid)).links;
    expect(await read()).toMatchObject([{ tickUuid: null, boardId: null, angle: null }]);
    expect((await fetchBetaLinksByTick([tickUuid], null)).size).toBe(0);
    await world.setAudience(tickUuid, 'public', 'tick', world.people.owner, 0);
    expect(await read()).toMatchObject([{ tickUuid, angle: 40 }]);
    expect(await at(tickUuid, false)).toEqual([{ uuid: tickUuid }]);
  });

  it('hides copied fields on old detached links while keeping a standalone link’s own angle', async () => {
    const { boardName: boardType, climbUuid } = world.on;
    const [board] = await db.select({ id: userBoards.id }).from(userBoards).where(eq(userBoards.uuid, world.wall));
    const item = { boardType, climbUuid, createdByUserId: world.people.owner, tickUuid: null, isListed: true };
    const detached = 'https://www.instagram.com/reel/Detached/';
    const standalone = 'https://www.instagram.com/reel/Standalone/';
    await db.insert(boardBetaLinks).values([
      { ...item, link: detached, boardId: board.id, angle: 40 },
      { ...item, link: standalone, boardId: null, angle: 30 },
    ]);
    const { links } = await getStoredPublicBetaLinks(boardType, climbUuid);
    expect(links.find(({ link }) => link === detached)).toMatchObject({ tickUuid: null, boardId: null, angle: null });
    expect(links.find(({ link }) => link === standalone)).toMatchObject({ tickUuid: null, boardId: null, angle: 30 });
  });

  it('only matches a private Instagram handle for authorized viewers, but honors a readable log', async () => {
    const { boardName: boardType, climbUuid } = world.on;
    const id = await world.addVideo();
    const link = 'https://www.instagram.com/reel/Ada/';
    await db
      .update(userProfiles)
      .set({ instagramUrl: 'https://www.instagram.com/ada.climbs/' })
      .where(eq(userProfiles.userId, world.people.owner));
    await db.insert(boardBetaLinks).values({
      boardType,
      climbUuid,
      link,
      foreignUsername: 'ada.climbs',
      createdByUserId: world.people.owner,
      thumbnail: '/static/beta-link-thumbnails/instagram/x.jpg',
      isListed: true,
    });
    const read = (userId: string) => climbVideoQueries.climbVideo(null, { id }, viewer(userId));
    expect(await videoOf(id)).toMatchObject({ linksElsewhere: [] });
    expect(await read(world.people.stranger)).toMatchObject({ linksElsewhere: [] });
    expect(await read(world.people.follower)).toMatchObject({ linksElsewhere: [link] });
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'public', 'tick', world.people.owner, 0);
    await db.update(boardBetaLinks).set({ tickUuid }).where(eq(boardBetaLinks.climbUuid, climbUuid));
    expect(await videoOf(id)).toMatchObject({ linksElsewhere: [link] });
  });

  it('requires the notice for links and clears log metadata when a private log is removed', async () => {
    const { boardName: boardType, climbUuid } = world.on;
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const input = { boardType, climbUuid, tickUuid, link: 'https://www.tiktok.com/@ada/video/123456789' };
    const attach = (options = {}) =>
      tickMutations.attachBetaLink(null, { input: { ...input, ...options } }, world.climber);
    const refusal = { extensions: { code: 'PUBLIC_BETA_CONFIRMATION_REQUIRED' } };
    await expect(attach()).rejects.toMatchObject(refusal);
    await expect(
      attach({ confirmPublicBeta: true, privacy: { audience: 'followers', privacyRevision: 0 } }),
    ).rejects.toMatchObject(refusal);
    await expect(attach({ confirmPublicBeta: true })).resolves.toBe(true);
    const read = async () => (await getStoredPublicBetaLinks(boardType, climbUuid)).links;
    expect(await read()).toMatchObject([{ tickUuid: null, angle: null, boardId: null }]);
    await world.deleteLog(tickUuid);
    expect(await read()).toMatchObject([{ tickUuid: null, angle: null, boardId: null }]);
  });

  it('keeps the connection to a restricted log private after a video moves to it', async () => {
    const first = await world.addLog(world.on);
    const second = await world.addLog(world.on, { angle: 45 });
    await world.setAudience(first, 'public', 'tick', world.people.owner, 0);
    await world.setAudience(second, 'only_me');
    const id = await world.addVideo({ tickUuid: first });
    expect(await videoOf(id)).toMatchObject({ logUuid: first });
    await world.setLog(id, second);
    expect(await videoOf(id)).toMatchObject({ logUuid: null });
    expect(await threadOf(onVideo(id), null)).toEqual([onVideo(id)]);
    expect(await threadOf(onLog(second), null)).toEqual([]);
    expect(await world.logSeenBy(id)).toBe(second);
  });

  it('does not grant public access through moderation, blocks, an invite-only wall or an unfinished upload', async () => {
    const id = await world.addVideo();
    await db.insert(userBlocks).values({ blockerId: world.people.owner, blockedId: world.people.stranger });
    expect(await world.canWatch(id, viewer(world.people.stranger))).toBe(false);
    expect(await videoOf(await world.addVideo({ hiddenAt: new Date() }))).toBeNull();
    expect(await videoOf(await world.addVideo({ postedAt: null }))).toBeNull();
    expect(await videoOf(await world.addVideo({ status: 'UPLOADING' }))).toBeNull();
    const wall = await world.addClimb(world.onWall);
    expect(await videoOf(await world.addVideo({}, wall))).toBeNull();
  });

  it('a beta privacy edit never writes through to an Only me log', async () => {
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const id = await world.addVideo({ tickUuid });
    const entity = { entityType: 'beta' as const, entityId: id };
    expect(await privacyQueries.contentAudience(null, entity, world.climber)).toMatchObject({
      audience: 'public',
      canEdit: false,
    });
    const input = { ...entity, audience: 'public', privacyRevision: 0 };
    await expect(privacyMutations.setContentAudience(null, { input }, world.climber)).rejects.toMatchObject({
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(await videoOf(id)).toMatchObject({ logUuid: null });
  });

  it('requires confirmation before reserving a new video in the notice period too', async () => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', 'notice');
    await expect(world.post()).rejects.toMatchObject({ extensions: { code: 'PUBLIC_BETA_CONFIRMATION_REQUIRED' } });
    expect(world.worker.calls).toEqual([]);
    const tickUuid = await world.addLog(world.on);
    await world.setAudience(tickUuid, 'only_me');
    const id = await world.post({ confirmPublicBeta: true, tickUuid });
    expect(await world.storedLog(id)).toBe(tickUuid);
    await expect(world.post({ id, tickUuid })).rejects.toMatchObject({
      extensions: { code: 'PUBLIC_BETA_CONFIRMATION_REQUIRED' },
    });
    expect(await threadOf(onLog(tickUuid), null)).toEqual([]);
  });
});
