import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import {
  PUBLIC_CLIMB_LINK_BOARD_NAMES,
  getBoardLayouts,
  getBoardSetsForLayoutAndSize,
  getBoardSizesForLayoutId,
} from '@boardsesh/board-config';
import * as schema from '@boardsesh/db/schema';
import { parseSharePath, parseShortLink, type ShareTarget } from '@boardsesh/play-view/short-links';
import { db } from '../db/client';
import { issuePublicShare, resolvePublicShare } from '../services/public-share-links';
import { getPublicShareTarget } from '../services/public-share-target';
import { flushPublicShareUsage } from '../services/public-share-usage';
import { logger } from '../utils/logger';

const ownerId = randomUUID();
const setup = { boardType: 'kilter', sizeId: 7, layoutId: 1, setIds: '1,20', angle: 40 };
const board = { ...setup, name: 'Basement', slug: 'basement', uuid: randomUUID(), ownerId };

beforeAll(async () => {
  await db.insert(schema.users).values({ id: ownerId, name: 'Owner', email: `${ownerId}@test.com` });
});

async function addClimb(overrides: Partial<typeof schema.boardClimbs.$inferInsert> = {}) {
  const uuid = randomUUID();
  await db.insert(schema.boardClimbs).values({
    uuid,
    name: 'Blue Traverse',
    boardType: 'kilter',
    layoutId: 1,
    isListed: true,
    isDraft: false,
    frames: 'p1145r15p1146r12',
    ...overrides,
  });
  return uuid;
}

async function expectDestination(target: ShareTarget, path: string) {
  const destination = await getPublicShareTarget(target);
  expect(destination?.path).toBe(path);
  expect(parseSharePath(path)?.kind).toBe(target.kind);
  return destination!.target;
}

describe('catalogue climb short codes', () => {
  const commercial = '/kilter/original/12x14-commercial/screw_bolt';

  function climbTarget(path: string) {
    const target = parseSharePath(path);
    if (target?.kind !== 'climb') {
      throw new Error(`Expected a valid climb path: ${path}`);
    }
    return target;
  }

  async function issue(path: string) {
    const url = await issuePublicShare(climbTarget(path));
    const shortPath = url && parseShortLink(url);
    if (!shortPath?.startsWith('/c/')) {
      throw new Error(`Expected a short climb link for ${path}, received ${url}`);
    }
    return shortPath;
  }

  it('reuses one code across concurrent shares, reordered sets and a rename', async () => {
    const uuid = await addClimb();
    const original = `${commercial}/40/view/blue-traverse-${uuid}`;
    flushPublicShareUsage();
    const [shortPath, reordered, numeric] = await Promise.all([
      issue(original),
      issue(`/kilter/1/7/20,1/40/view/${uuid}`),
      issue(`/kilter/1/7/1,20/40/view/${uuid}`),
    ]);
    expect(reordered).toBe(shortPath);
    expect(numeric).toBe(shortPath);

    const usageLog = vi.spyOn(logger, 'info').mockImplementation(() => logger);
    try {
      flushPublicShareUsage();
      expect(usageLog).toHaveBeenCalledWith('[public-share] code allocations', {
        event: 'public_share.allocations',
        created: 1,
        reused: 2,
      });
    } finally {
      usageLog.mockRestore();
    }

    await db.update(schema.boardClimbs).set({ name: 'Green Traverse' }).where(eq(schema.boardClimbs.uuid, uuid));
    const renamed = `${commercial}/40/view/green-traverse-${uuid}`;
    expect(await issue(renamed)).toBe(shortPath);
    expect(await resolvePublicShare(shortPath)).toEqual({ path: renamed });
  });

  it('preserves each angle, compatible board size and installed set in its own link', async () => {
    const uuid = await addClimb({ compatibleSizeIds: [10, 27], requiredSetIds: [1] });
    const paths = [
      `/kilter/original/12x12-square/screw_bolt/40/view/blue-traverse-${uuid}`,
      `/kilter/original/12x12-square/screw_bolt/30/view/blue-traverse-${uuid}`,
      `/kilter/original/12x12-square-without-kickboard/screw_bolt/40/view/blue-traverse-${uuid}`,
      `/kilter/original/12x12-square/bolt/40/view/blue-traverse-${uuid}`,
    ];
    const shortPaths = await Promise.all(paths.map(issue));
    expect(new Set(shortPaths).size).toBe(paths.length);
    expect(await Promise.all(shortPaths.map(resolvePublicShare))).toEqual(paths.map((path) => ({ path })));
    expect(await issuePublicShare(climbTarget(`${commercial}/40/view/${uuid}`))).toBeNull();
    expect(await issuePublicShare(climbTarget(`/kilter/1/10/20/40/view/${uuid}`))).toBeNull();
  });

  it('rejects a Homewall setup for an Original climb even without size or set restrictions', async () => {
    const uuid = await addClimb();
    expect(await issuePublicShare(climbTarget(`/kilter/8/25/26,27,28,29/40/view/${uuid}`))).toBeNull();
  });

  it('keeps both pre-merge codes working and reuses the surviving climb’s code for new shares', async () => {
    const aliasUuid = await addClimb({ name: 'Duplicate' });
    const canonicalUuid = await addClimb();
    const duplicate = `${commercial}/30/view/duplicate-${aliasUuid}`;
    const survivor = `${commercial}/30/view/blue-traverse-${canonicalUuid}`;
    const oldCode = await issue(duplicate);
    const survivingCode = await issue(survivor);
    expect(oldCode).not.toBe(survivingCode);
    expect(await resolvePublicShare(oldCode)).toEqual({ path: duplicate });

    await db.insert(schema.boardClimbAliases).values({ boardType: 'kilter', aliasUuid, canonicalUuid, source: 'test' });
    // A listed ID still wins over a stale alias. The merge retires it.
    expect(await resolvePublicShare(oldCode)).toEqual({ path: duplicate });
    await db.update(schema.boardClimbs).set({ isListed: false }).where(eq(schema.boardClimbs.uuid, aliasUuid));
    expect(await resolvePublicShare(oldCode)).toEqual({ path: survivor });
    expect(await resolvePublicShare(survivingCode)).toEqual({ path: survivor });
    expect(await issue(duplicate)).toBe(survivingCode);
    expect(await issue(survivor)).toBe(survivingCode);
  });
});

describe('public share links recheck current access without the sender’s privileges', () => {
  it.each(PUBLIC_CLIMB_LINK_BOARD_NAMES.filter((boardName) => boardName !== 'spray'))(
    'round-trips a released %s climb to the original board setup',
    async (boardName) => {
      const [layout] = getBoardLayouts(boardName);
      const [size] = getBoardSizesForLayoutId(boardName, layout.id);
      const setIds = getBoardSetsForLayoutAndSize(boardName, layout.id, size.id)
        .map((set) => set.id)
        .sort((left, right) => left - right)
        .join(',');
      const climbUuid = await addClimb({ boardType: boardName, layoutId: layout.id, frames: null });
      const target = {
        kind: 'climb',
        boardName,
        layoutId: layout.id,
        sizeId: size.id,
        setIds,
        angle: 40,
        climbUuid,
      } as const;
      const destination = await getPublicShareTarget(target);
      expect(destination).not.toBeNull();
      expect(parseSharePath(destination!.path)).toEqual(target);
      if (boardName === 'moonboard') {
        const retired = randomUUID();
        const intermediate = await addClimb({
          boardType: boardName,
          layoutId: layout.id,
          isListed: false,
          frames: null,
        });
        await db.insert(schema.boardClimbAliases).values([
          { boardType: boardName, aliasUuid: retired, canonicalUuid: intermediate, source: 'test' },
          { boardType: boardName, aliasUuid: intermediate, canonicalUuid: climbUuid, source: 'test' },
        ]);
        expect((await getPublicShareTarget({ ...target, climbUuid: retired }))?.target).toEqual(target);
      }
    },
  );

  it('resolves a merged climb, preserves the angle and rejects hidden, draft or unlisted content', async () => {
    const aliasUuid = randomUUID();
    const canonicalUuid = await addClimb({ compatibleSizeIds: [7], requiredSetIds: [20] });
    await db.insert(schema.boardClimbAliases).values({
      boardType: 'kilter',
      aliasUuid,
      canonicalUuid,
      source: 'test',
    });
    const climb = {
      kind: 'climb',
      boardName: 'kilter',
      sizeId: 7,
      layoutId: 1,
      setIds: '1,20',
      angle: 30,
      climbUuid: aliasUuid,
    } as const;
    const target = await expectDestination(
      climb,
      `/kilter/original/12x14-commercial/screw_bolt/30/view/blue-traverse-${canonicalUuid}`,
    );
    expect(target).toEqual({ ...climb, climbUuid: canonicalUuid });
    for (const badSetup of [
      { setIds: '1' },
      { setIds: '1,20,999' },
      { sizeId: 10 },
      { layoutId: 2 },
      { angle: -5 },
      { boardName: 'spray' },
    ]) {
      expect(await getPublicShareTarget({ ...climb, ...badSetup })).toBeNull();
    }
    for (const state of [{ isHidden: true }, { isDraft: true }, { isListed: false }]) {
      await db
        .update(schema.boardClimbs)
        .set({ isHidden: false, isDraft: false, ...state })
        .where(eq(schema.boardClimbs.uuid, canonicalUuid));
      expect(await getPublicShareTarget(target)).toBeNull();
    }
  });

  it('requires a publicly listable climb for the exact setter name', async () => {
    const id = 'José Pérez';
    await addClimb({ setterUsername: id, isDraft: null });
    expect(await getPublicShareTarget({ kind: 'setter', id })).toBeNull();
    const uuid = await addClimb({ setterUsername: id });
    const target = await expectDestination({ kind: 'setter', id }, '/setter/Jos%C3%A9%20P%C3%A9rez');
    await db.update(schema.boardClimbs).set({ isHidden: true }).where(eq(schema.boardClimbs.uuid, uuid));
    expect(await getPublicShareTarget(target)).toBeNull();
  });

  it('requires a public, listed gym and follows its UUID after a rename', async () => {
    const uuid = randomUUID();
    await db.insert(schema.gyms).values({ uuid, name: 'North', slug: 'north', ownerId });
    const requested = { kind: 'gym', slug: 'north' } as const;
    const target = await expectDestination(requested, '/gym/north');
    expect(target).toEqual({ ...requested, placeUuid: uuid });
    await db.update(schema.gyms).set({ slug: 'south' }).where(eq(schema.gyms.uuid, uuid));
    await expectDestination(target, '/gym/south');
    await db.update(schema.gyms).set({ isListed: false }).where(eq(schema.gyms.uuid, uuid));
    expect(await getPublicShareTarget(target)).toBeNull();
    await db.update(schema.gyms).set({ isListed: true, isPublic: false }).where(eq(schema.gyms.uuid, uuid));
    expect(await getPublicShareTarget(target)).toBeNull();
  });

  it('uses the board UUID after its slug is reused and respects a new privacy override', async () => {
    await db.insert(schema.userBoards).values(board);
    const request = { kind: 'board', slug: board.slug, angle: 20 } as const;
    const target = await expectDestination(request, '/b/basement/20/list');
    expect(target).toEqual({ ...request, placeUuid: board.uuid });
    await db.update(schema.userBoards).set({ slug: 'garage' }).where(eq(schema.userBoards.uuid, board.uuid));
    await db.insert(schema.userBoards).values({ ...board, uuid: randomUUID() });
    await expectDestination(target, '/b/garage/20/list');
    await db
      .insert(schema.resourcePrivacy)
      .values({ kind: 'board', resourceId: board.uuid, ownerId, audience: 'unlisted' });
    expect(await getPublicShareTarget(target)).toBeNull();
    expect(await getPublicShareTarget({ kind: 'board', slug: 'garage' })).toBeNull();
  });

  it('requires a published, public Spraywall and its own listed climb at the wall angle', async () => {
    const layoutId = 61234;
    const wall = {
      ...board,
      uuid: randomUUID(),
      boardType: 'spray',
      layoutId,
      sizeId: layoutId,
      slug: 'loft',
      setIds: '1',
    };
    await db.insert(schema.userBoards).values(wall);
    const [{ id: wallId }] = await db
      .insert(schema.sprayWalls)
      .values({ layoutId, boardUuid: wall.uuid })
      .returning({ id: schema.sprayWalls.id });
    const climbUuid = await addClimb({ boardType: 'spray', layoutId });
    const request = { kind: 'spray', slug: wall.slug, angle: 40, climbUuid } as const;
    expect(await getPublicShareTarget(request)).toBeNull();
    const [{ id: versionId }] = await db
      .insert(schema.sprayWallVersions)
      .values({ wallId, status: 'published', versionNumber: 1 })
      .returning({ id: schema.sprayWallVersions.id });
    await db
      .update(schema.sprayWalls)
      .set({ publicPhotoKey: 'loft/photo.jpg', currentVersionId: versionId })
      .where(eq(schema.sprayWalls.id, wallId));
    const target = await expectDestination(request, `/b/loft/40/view/blue-traverse-${climbUuid}`);
    expect(target).toEqual({ ...request, boardUuid: wall.uuid });
    const place = await expectDestination({ kind: 'board', slug: wall.slug }, '/b/loft');
    expect(await getPublicShareTarget({ ...request, angle: 30 })).toBeNull();
    expect(await getPublicShareTarget({ ...request, climbUuid: await addClimb() })).toBeNull();
    await db.update(schema.boardClimbs).set({ isDraft: true }).where(eq(schema.boardClimbs.uuid, climbUuid));
    expect(await getPublicShareTarget(target)).toBeNull();
    await db.update(schema.boardClimbs).set({ isDraft: false }).where(eq(schema.boardClimbs.uuid, climbUuid));
    await db.update(schema.sprayWalls).set({ hiddenAt: new Date() }).where(eq(schema.sprayWalls.id, wallId));
    expect(await getPublicShareTarget(target)).toBeNull();
    expect(await getPublicShareTarget(place)).toBeNull();
  });

  it('checks the playlist owner’s audience even for a public playlist', async () => {
    const uuid = randomUUID();
    const [{ id: playlistId }] = await db
      .insert(schema.playlists)
      .values({ uuid, name: 'Projects', boardType: 'kilter', isPublic: true })
      .returning({ id: schema.playlists.id });
    await db.insert(schema.playlistOwnership).values({ playlistId, userId: ownerId });
    const target = await expectDestination({ kind: 'playlist', id: uuid }, `/playlists/${uuid}`);
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'playlist', entityId: uuid, audience: 'only_me', ownerId });
    expect(await getPublicShareTarget(target)).toBeNull();
  });

  it('requires a public session that has at least one tick visible to a stranger', async () => {
    const id = randomUUID();
    await db.insert(schema.boardSessions).values({
      id,
      boardPath: '/kilter/1/7/1,20/40',
      createdByUserId: ownerId,
      isPublic: false,
      status: 'ended',
    });
    const target = { kind: 'session', id } as const;
    const tickId = randomUUID();
    await db.insert(schema.boardseshTicks).values({
      uuid: tickId,
      userId: ownerId,
      sessionId: id,
      climbUuid: await addClimb(),
      boardType: 'kilter',
      status: 'send',
      angle: 40,
      climbedAt: new Date().toISOString(),
    });
    expect(await getPublicShareTarget(target)).toBeNull();
    await db.update(schema.boardSessions).set({ isPublic: true }).where(eq(schema.boardSessions.id, id));
    await expectDestination(target, `/session/${id}`);
    await db
      .insert(schema.contentPrivacy)
      .values({ entityType: 'tick', entityId: tickId, audience: 'only_me', ownerId });
    expect(await getPublicShareTarget(target)).toBeNull();
  });

  it('withdraws a profile when the user goes private', async () => {
    const id = randomUUID();
    const target = { kind: 'profile', id } as const;
    expect(await getPublicShareTarget(target)).toBeNull();
    await db.insert(schema.users).values({ id, email: `${id}@test.com`, name: 'Profile' });
    await expectDestination(target, `/profile/${id}`);
    await db.insert(schema.userProfiles).values({ userId: id, isPrivate: true });
    expect(await getPublicShareTarget(target)).toBeNull();
  });
});
