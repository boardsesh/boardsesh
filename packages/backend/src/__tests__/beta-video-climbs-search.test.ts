import { beforeAll, describe, expect, it } from 'vite-plus/test';
import type { BetaVideoFilter, ConnectionContext } from '@boardsesh/shared-schema';
import {
  boardBetaLinks,
  boardClimbs,
  boardClimbStats,
  boardseshTicks,
  userProfiles,
  users,
} from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbQueries } from '../graphql/resolvers/climbs/queries';
import { climbFieldResolvers } from '../graphql/resolvers/climbs/field-resolvers';

const viewerId = 'beta-filter-viewer';
const otherId = 'beta-filter-other';
const privateId = 'beta-filter-private';
const layoutId = 99782;
const climbUuid = (suffix: string) => `beta-filter-${suffix}`;
const suffixes = [
  'none',
  'mine',
  'other',
  'imported',
  'hidden',
  'private',
  'private-tick',
  'unknown-angle',
  'null-listed',
];
const input = { boardName: 'kilter', layoutId, sizeId: 1, setIds: '1', angle: 40 };
const ctx: ConnectionContext = {
  userId: viewerId,
  isAuthenticated: true,
  connectionId: 'beta-filter-test',
} as ConnectionContext;

async function search(betaVideoFilter: BetaVideoFilter, angle = 40) {
  const parent = await climbQueries.searchClimbs(null, { input: { ...input, angle, betaVideoFilter } }, ctx);
  const context = parent as Parameters<typeof climbFieldResolvers.climbs>[0];
  const [climbs, count] = await Promise.all([
    climbFieldResolvers.climbs(context),
    climbFieldResolvers.totalCount(context),
  ]);
  expect(count).toBe(climbs.length);
  return climbs.map((climb) => climb.uuid).sort();
}

const uuids = (...names: string[]) => names.map(climbUuid).sort();

describe('beta-video climb search', () => {
  beforeAll(async () => {
    await db
      .insert(users)
      .values([viewerId, otherId, privateId].map((id) => ({ id, email: `${id}@test.com`, name: id })));
    await db.insert(userProfiles).values([
      { userId: viewerId, instagramUrl: 'https://www.instagram.com/beta_filter_viewer/' },
      { userId: privateId, isPrivate: true },
    ]);
    await db.insert(boardClimbs).values(
      suffixes.map((suffix) => ({
        uuid: climbUuid(suffix),
        boardType: 'kilter',
        layoutId,
        name: suffix,
        setterUsername: 'beta-filter-setter',
        isListed: true,
        isDraft: false,
        compatibleSizeIds: [1],
        requiredSetIds: [1],
        frames: 'p1r1',
      })),
    );
    await db.insert(boardClimbStats).values(
      suffixes.flatMap((suffix) =>
        [25, 40].map((angle) => ({
          boardType: 'kilter',
          climbUuid: climbUuid(suffix),
          angle,
          displayDifficulty: 16,
          ascensionistCount: 3,
          qualityAverage: 3,
        })),
      ),
    );
    await db.insert(boardseshTicks).values({
      uuid: 'beta-filter-private-tick',
      userId: privateId,
      boardType: 'kilter',
      climbUuid: climbUuid('private-tick'),
      angle: 40,
      status: 'send',
      climbedAt: '2026-12-01T12:00:00',
    });
    await db.insert(boardBetaLinks).values([
      {
        boardType: 'kilter',
        climbUuid: climbUuid('mine'),
        link: 'https://instagram.com/p/beta-filter-mine',
        createdByUserId: viewerId,
        isListed: true,
        angle: 25,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('other'),
        link: 'https://instagram.com/p/beta-filter-other',
        createdByUserId: otherId,
        isListed: true,
        angle: 40,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('imported'),
        link: 'https://instagram.com/p/beta-filter-imported',
        foreignUsername: 'beta_filter_viewer',
        isListed: true,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('hidden'),
        link: 'https://instagram.com/p/beta-filter-hidden',
        createdByUserId: viewerId,
        isListed: false,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('private'),
        link: 'https://instagram.com/p/beta-filter-private',
        createdByUserId: privateId,
        isListed: true,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('private-tick'),
        link: 'https://instagram.com/p/beta-filter-private-tick',
        createdByUserId: otherId,
        tickUuid: 'beta-filter-private-tick',
        isListed: true,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('unknown-angle'),
        link: 'https://instagram.com/p/beta-filter-unknown-angle',
        isListed: true,
        angle: null,
      },
      {
        boardType: 'kilter',
        climbUuid: climbUuid('null-listed'),
        link: 'https://instagram.com/p/beta-filter-null-listed',
        isListed: null,
      },
      {
        boardType: 'tension',
        climbUuid: climbUuid('none'),
        link: 'https://instagram.com/p/beta-filter-other-board',
        createdByUserId: viewerId,
        isListed: true,
      },
    ]);
  });

  it('Any keeps the complete list', async () => {
    expect(await search('any')).toEqual(uuids(...suffixes));
  });

  it('With beta includes readable links without thumbnails, null listing flags and unknown angles', async () => {
    expect(await search('with_beta')).toEqual(uuids('mine', 'other', 'imported', 'unknown-angle', 'null-listed'));
  });

  it('Without beta ignores hidden links, inaccessible authors and inaccessible attached ticks', async () => {
    expect(await search('without_beta')).toEqual(uuids('none', 'hidden', 'private', 'private-tick'));
  });

  it('Without my beta excludes uploads and Instagram-attributed imports, across angles', async () => {
    expect(await search('without_my_beta')).toEqual(
      uuids('none', 'other', 'hidden', 'private', 'private-tick', 'unknown-angle', 'null-listed'),
    );
    expect(await search('with_beta', 25)).toEqual(await search('with_beta', 40));
  });

  it('a newly attached beta changes both the next missing-beta result and its count', async () => {
    await db.insert(boardBetaLinks).values({
      boardType: 'kilter',
      climbUuid: climbUuid('none'),
      link: 'https://instagram.com/p/beta-filter-added',
      createdByUserId: viewerId,
      isListed: true,
    });
    expect(await search('without_beta')).toEqual(uuids('hidden', 'private', 'private-tick'));
    expect(await search('without_my_beta')).not.toContain(climbUuid('none'));
  });
});
