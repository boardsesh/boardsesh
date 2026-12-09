import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';

const {
  selectMock,
  authorizeCandidatesMock,
  canViewActivityMock,
  recentSelectMock,
  offsetSpy,
  executeMock,
  updateMock,
  fetchInstagramMetaMock,
  fetchTikTokMetaMock,
  cacheInstagramMock,
  cacheTikTokMock,
  isS3ConfiguredMock,
  getPublicUrlMock,
  redisConnectedMock,
  redisGetMock,
  redisSetMock,
  redisDelMock,
  redisIncrMock,
} = vi.hoisted(() => ({
  selectMock: vi.fn(),
  authorizeCandidatesMock: vi.fn(),
  canViewActivityMock: vi.fn(),
  recentSelectMock: vi.fn(),
  offsetSpy: vi.fn(),
  executeMock: vi.fn(),
  updateMock: vi.fn(),
  fetchInstagramMetaMock: vi.fn(),
  fetchTikTokMetaMock: vi.fn(),
  cacheInstagramMock: vi.fn(),
  cacheTikTokMock: vi.fn(),
  isS3ConfiguredMock: vi.fn(() => true),
  getPublicUrlMock: vi.fn((_bucket: string, key: string) => `https://bucket.example.com/${key}`),
  // Default `redisConnectedMock` to false so existing tests run without
  // setting up redis stubs — the cache layer falls through to executeMock
  // (the underlying CTE) and the test ergonomics are unchanged.
  redisConnectedMock: vi.fn(() => false),
  redisGetMock: vi.fn<(key: string) => Promise<string | null>>(),
  redisSetMock: vi.fn(),
  redisDelMock: vi.fn(),
  redisIncrMock: vi.fn(),
}));

vi.mock('../db/client', () => ({
  db: {
    select: (selection?: Record<string, unknown>) => {
      // Route by the shape of the projection so a future query that doesn't
      // match a known path fails loudly instead of resolving via the wrong
      // mock. Known shapes:
      // - `betaLinks` calls `db.select()` with no projection, then
      //   `.from(...).where(...)`.
      // - `recentBetaLinks` / `userBetaLinks` main join calls
      //   `db.select({ ..., climbName, ... }).from(...).leftJoin(...).where(...).orderBy(...).limit(...)`.
      // - `userBetaLinks` profile lookup calls
      //   `db.select({ instagramUrl }).from(...).where(...).limit(...)`.
      // The two projected paths share a chain shape (no orderBy on the
      // profile lookup is fine — chain methods are idempotent) and FIFO-
      // consume `recentSelectMock` so a single test can stage multiple
      // return values in order.
      if (selection === undefined) {
        return {
          from: () => ({
            where: () => Promise.resolve(selectMock()),
          }),
        };
      }
      if ('boardType' in selection && 'climbUuid' in selection && 'link' in selection) {
        return { from: () => ({ where: authorizeCandidatesMock }) };
      }
      if ('climbName' in selection || 'instagramUrl' in selection) {
        const chain = {
          from: () => chain,
          leftJoin: () => chain,
          where: () => chain,
          orderBy: () => chain,
          offset: (value: number) => {
            offsetSpy(value);
            return chain;
          },
          limit: () => Promise.resolve(recentSelectMock()),
        };
        return chain;
      }
      throw new Error(
        `Unhandled db.select() projection in beta-link-queries test mock: ${JSON.stringify(Object.keys(selection))}`,
      );
    },
    execute: (...args: unknown[]) => Promise.resolve(executeMock(...args)),
    update: () => ({
      set: () => ({
        where: (...args: unknown[]) => {
          updateMock(...args);
          return Promise.resolve();
        },
      }),
    }),
  },
}));

vi.mock('../services/privacy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/privacy')>()),
  canViewUserActivity: canViewActivityMock,
}));

// This harness models the fresh authorization read separately from the cache.
// Real SQL audience behavior is exercised in privacy-read-boundaries.test.ts.
beforeEach(() => {
  canViewActivityMock.mockReset().mockResolvedValue(true);
  authorizeCandidatesMock.mockReset().mockImplementation((predicate: SQL) => {
    const { params } = new PgDialect().sqlToQuery(predicate);
    const rows: Array<{ boardType: unknown; climbUuid: unknown; link: unknown }> = [];
    for (let index = 0; ['kilter', 'tension', 'moonboard', 'spray'].includes(String(params[index])); index += 3) {
      rows.push({ boardType: params[index], climbUuid: params[index + 1], link: params[index + 2] });
    }
    return Promise.resolve(rows);
  });
});

vi.mock('../lib/instagram-meta', async () => {
  const shared = await vi.importActual<typeof import('@boardsesh/shared-schema')>('@boardsesh/shared-schema');
  return {
    fetchInstagramMeta: fetchInstagramMetaMock,
    isInstagramUrl: shared.isInstagramUrl,
    getInstagramMediaId: shared.getInstagramMediaId,
    normalizeBetaVideoUrl: shared.normalizeBetaVideoUrl,
  };
});

vi.mock('../lib/tiktok-meta', async () => {
  const shared = await vi.importActual<typeof import('@boardsesh/shared-schema')>('@boardsesh/shared-schema');
  return {
    fetchTikTokMeta: fetchTikTokMetaMock,
    isTikTokUrl: shared.isTikTokUrl,
    getTikTokCacheId: (url: string) => shared.getTikTokVideoId(url) ?? null,
  };
});

vi.mock('../storage/s3', () => ({
  isS3Configured: isS3ConfiguredMock,
  getPublicUrl: getPublicUrlMock,
  uploadToS3: vi.fn(),
}));

vi.mock('../redis/client', () => ({
  redisClientManager: {
    isRedisConnected: () => redisConnectedMock(),
    getClients: () => ({
      publisher: { get: redisGetMock, set: redisSetMock, del: redisDelMock, incr: redisIncrMock },
    }),
  },
}));

vi.mock('../lib/beta-link-thumbnails', async () => {
  const actual = await vi.importActual<typeof import('../lib/beta-link-thumbnails')>('../lib/beta-link-thumbnails');
  return {
    ...actual,
    cacheInstagramThumbnail: cacheInstagramMock,
    cacheTikTokThumbnail: cacheTikTokMock,
    isS3Configured: isS3ConfiguredMock,
  };
});

import {
  betaLinkQueries,
  warmRecentBetaLinksCache,
  invalidateRecentBetaLinksCache,
  dropRecentBetaLinksFallback,
} from '../graphql/resolvers/beta-videos/queries';
import { resetSingleFlightForTests } from '../utils/single-flight';

/**
 * `recentBetaLinks` takes a context now, so it can apply the spray wall
 * visibility rule. Every fixture in this file is a catalogue board, where that
 * rule is a no-op, so an anonymous reader is the honest caller to test as.
 */
const ANON_CTX = { connectionId: 'test', isAuthenticated: false, userId: null } as unknown as ConnectionContext;

type Row = {
  boardType: string;
  climbUuid: string;
  link: string;
  foreignUsername: string | null;
  angle: number | null;
  thumbnail: string | null;
  isListed: boolean | null;
  createdAt: string | null;
  tickUuid: string | null;
  boardId: number | null;
};

function row(overrides: Partial<Row>): Row {
  return {
    boardType: 'kilter',
    climbUuid: 'climb-1',
    link: 'https://www.instagram.com/p/ABC/',
    foreignUsername: null,
    angle: null,
    thumbnail: null,
    isListed: true,
    createdAt: '2026-04-26T00:00:00Z',
    tickUuid: null,
    boardId: null,
    ...overrides,
  };
}

const OUR_S3_THUMB = 'https://bucket.example.com/beta-link-thumbnails/instagram/ABC.jpg';

describe('betaLinks resolver', () => {
  beforeEach(() => {
    selectMock.mockReset();
    updateMock.mockReset();
    fetchInstagramMetaMock.mockReset();
    fetchTikTokMetaMock.mockReset();
    cacheInstagramMock.mockReset();
    cacheTikTokMock.mockReset();
    isS3ConfiguredMock.mockReset();
    isS3ConfiguredMock.mockReturnValue(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('drops KayaClimb rows entirely without enriching', async () => {
    selectMock.mockReturnValueOnce([
      row({ link: 'https://app.kayaclimb.com/share/post?id=1' }),
      row({ link: 'https://app.kayaclimb.com/share/post?id=2' }),
    ]);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });

    expect(result).toEqual([]);
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(fetchTikTokMetaMock).not.toHaveBeenCalled();
  });

  it('drops Instagram rows that come back as gone with no cached thumbnail', async () => {
    selectMock.mockReturnValueOnce([row({ link: 'https://www.instagram.com/p/GONE/' })]);
    fetchInstagramMetaMock.mockResolvedValueOnce({ status: 'gone' });

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result).toEqual([]);
  });

  it('short-circuits the live fetch as soon as a cached thumbnail is on our S3 (even without username)', async () => {
    // Once we've cached the thumbnail we have everything the slider needs.
    // Skipping the live fetch keeps us from re-poking IG every read for
    // rows that get stuck on `gone` (false positives during login-wall
    // responses) or `transient_error` (active rate-limiting).
    selectMock.mockReturnValueOnce([
      row({ link: 'https://www.instagram.com/p/ABC/', thumbnail: OUR_S3_THUMB, foreignUsername: null }),
    ]);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ thumbnail: OUR_S3_THUMB, foreignUsername: null });
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });

  it.each([
    ['https://www.instagram.com/p/ABC/', 'instagram/ABC.jpg'],
    ['https://www.tiktok.com/@climber/video/123456789', 'tiktok/123456789.jpg'],
    ['https://www.youtube.com/watch?v=ABC', 'instagram/ABC.jpg'],
  ])('serves a retired bucket thumbnail for %s from current media without enrichment', async (link, thumbnailKey) => {
    const persistedThumbnail = `https://t3.storageapi.dev/structured-parcel-ei3jl8g/beta-link-thumbnails/${thumbnailKey}`;
    const storedRow = row({ link, thumbnail: persistedThumbnail });
    selectMock.mockReturnValueOnce([storedRow]);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });

    expect(result[0]?.thumbnail).toBe(`/static/beta-link-thumbnails/${thumbnailKey}`);
    expect(storedRow.thumbnail).toBe(persistedThumbnail);
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(fetchTikTokMetaMock).not.toHaveBeenCalled();
    expect(cacheInstagramMock).not.toHaveBeenCalled();
    expect(cacheTikTokMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('passes through transient_error rows with no cached thumbnail (keeps them in the slider with thumbnail: null)', async () => {
    selectMock.mockReturnValueOnce([row({ link: 'https://www.instagram.com/p/ABC/', thumbnail: null })]);
    fetchInstagramMetaMock.mockResolvedValueOnce({ status: 'transient_error' });

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ thumbnail: null });
  });

  it('persists the S3 thumbnail on first read when S3 is configured', async () => {
    selectMock.mockReturnValueOnce([row({ link: 'https://www.instagram.com/p/ABC/', thumbnail: null })]);
    fetchInstagramMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
    });
    cacheInstagramMock.mockResolvedValueOnce(OUR_S3_THUMB);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]).toMatchObject({ thumbnail: OUR_S3_THUMB, foreignUsername: 'climber' });
    expect(cacheInstagramMock).toHaveBeenCalledWith('ABC', 'https://scontent.cdninstagram.com/raw.jpg');
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it('returns the dev proxy URL when S3 is not configured', async () => {
    isS3ConfiguredMock.mockReturnValue(false);
    selectMock.mockReturnValueOnce([row({ link: 'https://www.instagram.com/p/ABC/' })]);
    fetchInstagramMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
    });

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]?.thumbnail).toBe(
      `/api/internal/beta-link-thumbnail?url=${encodeURIComponent('https://scontent.cdninstagram.com/raw.jpg')}`,
    );
    expect(cacheInstagramMock).not.toHaveBeenCalled();
  });

  it('short-circuits the live fetch when row is fully enriched', async () => {
    selectMock.mockReturnValueOnce([
      row({
        link: 'https://www.instagram.com/p/ABC/',
        thumbnail: OUR_S3_THUMB,
        foreignUsername: 'climber',
      }),
    ]);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]).toMatchObject({ thumbnail: OUR_S3_THUMB, foreignUsername: 'climber' });
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });

  it('strips the Instagram share-attribution param on the cached-thumbnail (short-circuit) path', async () => {
    selectMock.mockReturnValueOnce([
      row({ link: 'https://www.instagram.com/reel/ABC/?igsh=NHB5ZXljZjV3bzB3', thumbnail: OUR_S3_THUMB }),
    ]);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]?.link).toBe('https://www.instagram.com/reel/ABC/');
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });

  it('strips the Instagram share-attribution param on the fresh-fetch path', async () => {
    selectMock.mockReturnValueOnce([row({ link: 'https://www.instagram.com/reel/ABC/?igsh=x', thumbnail: null })]);
    fetchInstagramMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
    });
    cacheInstagramMock.mockResolvedValueOnce(OUR_S3_THUMB);

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]?.link).toBe('https://www.instagram.com/reel/ABC/');
    expect(fetchInstagramMetaMock).toHaveBeenCalled();
  });

  it('routes TikTok URLs through the TikTok enricher', async () => {
    const tikUrl = 'https://www.tiktok.com/@climber/video/9999999999';
    selectMock.mockReturnValueOnce([row({ link: tikUrl })]);
    fetchTikTokMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://p16-common-sign.tiktokcdn.com/x.jpg?x-expires=1',
      username: 'climber',
    });
    cacheTikTokMock.mockResolvedValueOnce('https://bucket.example.com/beta-link-thumbnails/tiktok/9999999999.jpg');

    const result = await betaLinkQueries.betaLinks(undefined, { boardType: 'kilter', climbUuid: 'climb-1' });
    expect(result[0]).toMatchObject({
      link: tikUrl,
      foreignUsername: 'climber',
      thumbnail: 'https://bucket.example.com/beta-link-thumbnails/tiktok/9999999999.jpg',
    });
    expect(cacheTikTokMock).toHaveBeenCalledWith(
      '9999999999',
      'https://p16-common-sign.tiktokcdn.com/x.jpg?x-expires=1',
    );
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });
});

describe('recentBetaLinks resolver', () => {
  beforeEach(() => {
    executeMock.mockReset();
    fetchInstagramMetaMock.mockReset();
    fetchTikTokMetaMock.mockReset();
    redisConnectedMock.mockReset();
    redisGetMock.mockReset();
    redisSetMock.mockReset();
    redisDelMock.mockReset();
    redisIncrMock.mockReset();
    // Default: Redis disconnected so the cache layer falls through to the
    // underlying CTE on every call. Individual tests opt-in to a connected
    // mock when they want to exercise cache hit/miss behaviour.
    redisConnectedMock.mockReturnValue(false);
    // With no Redis the resolver keeps a process-local copy for 10 minutes
    // (#4463), which would otherwise answer the next test from the previous
    // test's fixture instead of hitting `executeMock`.
    dropRecentBetaLinksFallback();
  });

  // The CTE-based resolver returns flat snake_case rows from `db.execute` and
  // the cap-3 partition+filter happens inside the SQL. The test fixture only
  // has to mimic that shape — we don't try to re-implement the window function
  // here. Tests that assert cap behaviour mock the post-cap result set.
  type CteRow = {
    board_type: string;
    climb_uuid: string;
    link: string;
    foreign_username: string | null;
    angle: number | null;
    thumbnail: string | null;
    is_listed: boolean | null;
    created_at: string | null;
    climb_name: string | null;
    layout_id: number | null;
  };

  function cteRow(overrides: Partial<CteRow> = {}, climbName: string | null = 'Test Climb'): CteRow {
    return {
      board_type: 'kilter',
      climb_uuid: 'climb-1',
      link: 'https://www.instagram.com/p/ABC/',
      foreign_username: null,
      angle: null,
      thumbnail: '/static/beta-link-thumbnails/instagram/ABC.jpg',
      is_listed: true,
      created_at: '2026-04-26T00:00:00Z',
      climb_name: climbName,
      layout_id: 1,
      ...overrides,
    };
  }

  it('returns wrapped rows with the joined climb name and source boardType', async () => {
    executeMock.mockReturnValueOnce([
      cteRow({ link: 'https://www.instagram.com/p/A/' }, 'Crimpy Mantle'),
      cteRow({ link: 'https://www.instagram.com/p/B/', board_type: 'tension' }, 'Steep Compression'),
    ]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      climbName: 'Crimpy Mantle',
      boardType: 'kilter',
      betaLink: { link: 'https://www.instagram.com/p/A/' },
    });
    expect(result[1]).toMatchObject({ climbName: 'Steep Compression', boardType: 'tension' });
  });

  it('drops KayaClimb URLs', async () => {
    executeMock.mockReturnValueOnce([
      cteRow({ link: 'https://app.kayaclimb.com/share/post?id=1' }),
      cteRow({ link: 'https://www.instagram.com/p/A/' }, 'Project'),
    ]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(result[0]?.climbName).toBe('Project');
  });

  it('strips the Instagram share-attribution param from the returned link', async () => {
    executeMock.mockReturnValueOnce([cteRow({ link: 'https://www.instagram.com/reel/ABC/?igsh=x' }, 'Project')]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result[0]?.betaLink.link).toBe('https://www.instagram.com/reel/ABC/');
  });

  it('tolerates a null name on an authorized climb', async () => {
    executeMock.mockReturnValueOnce([cteRow({}, null)]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(result[0]?.climbName).toBeNull();
  });

  it('passes thumbnails through unchanged when they are already on our static prefix', async () => {
    const ourThumb = '/static/beta-link-thumbnails/instagram/ABC.jpg';
    executeMock.mockReturnValueOnce([cteRow({ thumbnail: ourThumb })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result[0]?.betaLink.thumbnail).toBe(ourThumb);
  });

  it('never enriches via the live IG/TikTok APIs', async () => {
    executeMock.mockReturnValueOnce([
      cteRow({ link: 'https://www.instagram.com/p/A/' }),
      cteRow({ link: 'https://www.tiktok.com/@u/video/1' }),
    ]);

    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(fetchTikTokMetaMock).not.toHaveBeenCalled();
  });

  it('accepts the boardType filter without throwing', async () => {
    executeMock.mockReturnValueOnce([cteRow({ board_type: 'kilter' })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20, boardType: 'kilter' }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(result[0]?.boardType).toBe('kilter');
  });

  it('applies board and layout scope before ranking and the total limit', async () => {
    executeMock.mockReturnValueOnce([cteRow({ board_type: 'kilter', layout_id: 12 })]);

    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20, boardType: 'kilter', layoutId: 12 }, ANON_CTX);

    const sqlToText = (query: unknown): string => {
      if (typeof query === 'string') {
        return query;
      }
      if (!query || typeof query !== 'object') {
        return '';
      }
      const queryChunks = (query as { queryChunks?: unknown[] }).queryChunks;
      if (!Array.isArray(queryChunks)) {
        return '';
      }
      return queryChunks
        .map((chunk) => {
          if (typeof chunk === 'string') {
            return chunk;
          }
          if (!chunk || typeof chunk !== 'object') {
            return '';
          }
          const typedChunk = chunk as { value?: string | string[]; queryChunks?: unknown[] };
          if (typeof typedChunk.value === 'string') {
            return typedChunk.value;
          }
          if (Array.isArray(typedChunk.value)) {
            return typedChunk.value.join('');
          }
          if (Array.isArray(typedChunk.queryChunks)) {
            return sqlToText(chunk);
          }
          return '';
        })
        .join('');
    };
    const queryText = sqlToText(executeMock.mock.calls[0]?.[0]);
    const rankedIndex = queryText.indexOf('ROW_NUMBER()');
    expect(queryText).toContain('bl.board_type =');
    expect(queryText).toContain('bc.layout_id =');
    expect(queryText.indexOf('bl.board_type =')).toBeLessThan(rankedIndex);
    expect(queryText.indexOf('bc.layout_id =')).toBeLessThan(rankedIndex);
  });

  it('rejects layoutId without boardType', async () => {
    await expect(
      betaLinkQueries.recentBetaLinks(undefined, { limit: 20, layoutId: 12 }, ANON_CTX),
    ).rejects.toMatchObject({
      message: 'layoutId requires boardType',
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(executeMock).not.toHaveBeenCalled();
  });
});

describe('userBetaLinks resolver', () => {
  beforeEach(() => {
    recentSelectMock.mockReset();
    offsetSpy.mockReset();
    fetchInstagramMetaMock.mockReset();
    fetchTikTokMetaMock.mockReset();
  });

  function joinedRow(overrides: Partial<Row> = {}, climbName: string | null = 'Test Climb') {
    return {
      betaLink: row({
        thumbnail: '/static/beta-link-thumbnails/instagram/ABC.jpg',
        ...overrides,
      }),
      climbName,
      layoutId: 1,
    };
  }

  it("returns the user's beta links and short-circuits when they have no IG handle", async () => {
    // First select: profile lookup → no IG URL set. Second select: the
    // beta-link join. The OR-by-handle branch is unreachable because the
    // handle is null, so the WHERE collapses to created_by_user_id = userId.
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: null }])
      .mockReturnValueOnce([
        joinedRow({ link: 'https://www.instagram.com/p/MINE/', foreignUsername: 'someoneelse' }, 'Project'),
      ]);

    const result = await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ climbName: 'Project', betaLink: { foreignUsername: 'someoneelse' } });
  });

  it('withholds profile beta before looking up links when account access is denied', async () => {
    canViewActivityMock.mockResolvedValueOnce(false);
    expect(await betaLinkQueries.userBetaLinks(undefined, { userId: 'private-owner' }, ANON_CTX)).toEqual([]);
    expect(recentSelectMock).not.toHaveBeenCalled();
  });

  it('falls back gracefully when the user has no profile row at all', async () => {
    recentSelectMock
      .mockReturnValueOnce([])
      .mockReturnValueOnce([joinedRow({ link: 'https://www.instagram.com/p/A/' })]);

    const result = await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);
    expect(result).toHaveLength(1);
  });

  it('extracts an IG handle from instagramUrl and merges OR-matched rows', async () => {
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: 'https://www.instagram.com/marco/' }])
      .mockReturnValueOnce([joinedRow({ link: 'https://www.instagram.com/p/A/', foreignUsername: 'marco' })]);

    const result = await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);
    expect(result).toHaveLength(1);
    expect(result[0]?.betaLink.foreignUsername).toBe('marco');
  });

  it('drops KayaClimb URLs', async () => {
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: null }])
      .mockReturnValueOnce([
        joinedRow({ link: 'https://app.kayaclimb.com/share/post?id=1' }),
        joinedRow({ link: 'https://www.instagram.com/p/A/' }, 'Real'),
      ]);

    const result = await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);
    expect(result).toHaveLength(1);
    expect(result[0]?.climbName).toBe('Real');
  });

  it('never enriches via the live IG/TikTok APIs', async () => {
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: null }])
      .mockReturnValueOnce([
        joinedRow({ link: 'https://www.instagram.com/p/A/' }),
        joinedRow({ link: 'https://www.tiktok.com/@u/video/1' }),
      ]);

    await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);

    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(fetchTikTokMetaMock).not.toHaveBeenCalled();
  });

  it('forwards the offset to the paged query for the next page', async () => {
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: null }])
      .mockReturnValueOnce([joinedRow({ link: 'https://www.instagram.com/p/PAGE2/' }, 'Page Two')]);

    const result = await betaLinkQueries.userBetaLinks(
      undefined,
      { userId: 'user-1', limit: 20, offset: 20 },
      ANON_CTX,
    );

    expect(offsetSpy).toHaveBeenCalledWith(20);
    expect(result).toHaveLength(1);
    expect(result[0]?.climbName).toBe('Page Two');
  });

  it('defaults a missing offset to 0', async () => {
    recentSelectMock
      .mockReturnValueOnce([{ instagramUrl: null }])
      .mockReturnValueOnce([joinedRow({ link: 'https://www.instagram.com/p/A/' })]);

    await betaLinkQueries.userBetaLinks(undefined, { userId: 'user-1', limit: 50 }, ANON_CTX);

    expect(offsetSpy).toHaveBeenCalledWith(0);
  });
});

describe('recentBetaLinks Redis cache', () => {
  // Match the snake_case shape the resolver stores in Redis (and returns from
  // the CTE). Keep this in sync with CachedRecentBetaLinkRow in the resolver.
  type CachedRow = {
    board_type: string;
    climb_uuid: string;
    link: string;
    foreign_username: string | null;
    angle: number | null;
    thumbnail: string | null;
    is_listed: boolean | null;
    created_at: string | null;
    climb_name: string | null;
    layout_id: number | null;
  };

  function cachedRow(overrides: Partial<CachedRow> = {}): CachedRow {
    return {
      board_type: 'kilter',
      climb_uuid: 'climb-1',
      link: 'https://www.instagram.com/p/ABC/',
      foreign_username: null,
      angle: null,
      thumbnail: '/static/beta-link-thumbnails/instagram/ABC.jpg',
      is_listed: true,
      created_at: '2026-04-26T00:00:00Z',
      climb_name: 'Test Climb',
      layout_id: 1,
      ...overrides,
    };
  }

  beforeEach(() => {
    executeMock.mockReset();
    redisConnectedMock.mockReset();
    redisGetMock.mockReset();
    redisSetMock.mockReset();
    redisDelMock.mockReset();
    redisIncrMock.mockReset();
    redisConnectedMock.mockReturnValue(true);
    // The first Redis GET reads the invalidation generation; an absent key is
    // the canonical initial generation, `0`.
    redisGetMock.mockResolvedValue(null);
    // The Redis-less branch keeps a process-local copy for 10 minutes (#4463);
    // clear it so the one test here that disconnects Redis still reaches the CTE.
    dropRecentBetaLinksFallback();
    // Same reason, one layer up: a case that leaves a flight pending would
    // otherwise hand its promise to the next case instead of hitting the CTE.
    resetSingleFlightForTests();
  });

  it('returns cached rows without running the CTE on hit', async () => {
    redisGetMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify([cachedRow({ link: 'https://www.instagram.com/p/CACHE/' })]));

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(result[0]?.betaLink.link).toBe('https://www.instagram.com/p/CACHE/');
    expect(executeMock).not.toHaveBeenCalled();
    expect(redisSetMock).not.toHaveBeenCalled();
  });

  it('reauthorizes cached candidates and replaces a newly private clip', async () => {
    redisGetMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify([cachedRow({ link: 'https://www.instagram.com/p/PRIVATE/' })]));
    authorizeCandidatesMock.mockResolvedValueOnce([]);
    executeMock.mockReturnValueOnce([cachedRow({ link: 'https://www.instagram.com/p/PUBLIC/' })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 1 }, ANON_CTX);

    expect(result.map((entry) => entry.betaLink.link)).toEqual(['https://www.instagram.com/p/PUBLIC/']);
    expect(authorizeCandidatesMock).toHaveBeenCalledTimes(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it('runs the CTE on miss and writes the result back to Redis', async () => {
    executeMock.mockReturnValueOnce([cachedRow({ link: 'https://www.instagram.com/p/MISS/' })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(redisSetMock).toHaveBeenCalledTimes(1);
    // The cached value is JSON-stringified, with TTL set via 'EX' option.
    const [key, json, opt, ttl] = redisSetMock.mock.calls[0];
    expect(key).toBe('boardsesh:recent-beta-links:global:v0');
    expect(typeof json).toBe('string');
    expect(opt).toBe('EX');
    expect(typeof ttl).toBe('number');
  });

  it('uses distinct cache keys for global, board, and board-layout scopes', async () => {
    executeMock.mockReturnValue([cachedRow({ board_type: 'kilter', layout_id: 12 })]);

    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);
    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20, boardType: 'kilter' }, ANON_CTX);
    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20, boardType: 'kilter', layoutId: 12 }, ANON_CTX);

    expect(redisSetMock.mock.calls.map(([key]) => key)).toEqual([
      'boardsesh:recent-beta-links:global:v0',
      'boardsesh:recent-beta-links:board:kilter:v0',
      'boardsesh:recent-beta-links:board:kilter:layout:12:v0',
    ]);
    expect(executeMock).toHaveBeenCalledTimes(3);
  });

  it('uses the scoped cache row without JavaScript board or layout filtering', async () => {
    redisGetMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(JSON.stringify([cachedRow({ board_type: 'tension', layout_id: 3 })]));

    const result = await betaLinkQueries.recentBetaLinks(
      undefined,
      { limit: 20, boardType: 'tension', layoutId: 3 },
      ANON_CTX,
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ boardType: 'tension', layoutId: 3 });
    expect(executeMock).not.toHaveBeenCalled();
  });

  it('falls through to the CTE when Redis is unavailable', async () => {
    redisConnectedMock.mockReturnValue(false);
    executeMock.mockReturnValueOnce([cachedRow({ link: 'https://www.instagram.com/p/NORDB/' })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(redisGetMock).not.toHaveBeenCalled();
    expect(redisSetMock).not.toHaveBeenCalled();
  });

  // The other half of the home page's cold read (#4463). Same hazard as
  // popularBoardConfigs: with no concurrency control, N simultaneous visitors
  // during a cold window meant N copies of the CTE, each holding one of the
  // pool's ten connections until it finished — after which every other query
  // in the process queued behind them forever.
  it('runs one CTE for callers that arrive while the first is still running', async () => {
    redisConnectedMock.mockReturnValue(false);
    let releaseCte!: (rows: unknown) => void;
    executeMock.mockReturnValue(
      new Promise((resolve) => {
        releaseCte = resolve;
      }),
    );

    const concurrent = [
      betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX),
      betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX),
      betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX),
      betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX),
    ];
    expect(executeMock).toHaveBeenCalledTimes(1);

    releaseCte([cachedRow({ link: 'https://www.instagram.com/p/HERD/' })]);
    const results = await Promise.all(concurrent);

    expect(executeMock).toHaveBeenCalledTimes(1);
    for (const result of results) {
      expect(result).toHaveLength(1);
    }
  });

  it('does not join concurrent reads from different board-layout scopes', async () => {
    redisConnectedMock.mockReturnValue(false);
    let releaseKilter!: (rows: unknown) => void;
    let releaseTension!: (rows: unknown) => void;
    executeMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          releaseKilter = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          releaseTension = resolve;
        }),
      );

    const kilterRead = betaLinkQueries.recentBetaLinks(
      undefined,
      { limit: 20, boardType: 'kilter', layoutId: 12 },
      ANON_CTX,
    );
    const tensionRead = betaLinkQueries.recentBetaLinks(
      undefined,
      { limit: 20, boardType: 'tension', layoutId: 12 },
      ANON_CTX,
    );

    expect(executeMock).toHaveBeenCalledTimes(2);
    releaseKilter([cachedRow({ board_type: 'kilter', layout_id: 12 })]);
    releaseTension([cachedRow({ board_type: 'tension', layout_id: 12 })]);
    await expect(Promise.all([kilterRead, tensionRead])).resolves.toHaveLength(2);
  });

  it('still serves a result when the Redis read throws', async () => {
    redisGetMock.mockRejectedValueOnce(new Error('redis down mid-flight'));
    executeMock.mockReturnValueOnce([cachedRow({ link: 'https://www.instagram.com/p/REDISFAIL/' })]);

    const result = await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);

    expect(result).toHaveLength(1);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it('warmRecentBetaLinksCache: re-runs the CTE and overwrites the key in place on lock win', async () => {
    redisSetMock.mockResolvedValueOnce('OK'); // lock acquired
    executeMock.mockReturnValueOnce([cachedRow()]);

    await warmRecentBetaLinksCache();

    // Lock first, then run the CTE and SET over the current global-scope key.
    // No DEL: readers keep the previous copy while the CTE runs.
    expect(redisSetMock.mock.calls[0][0]).toBe('boardsesh:recent-beta-links:lock');
    expect(redisDelMock).not.toHaveBeenCalled();
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(redisSetMock.mock.calls[1][0]).toBe('boardsesh:recent-beta-links:global:v0');
  });

  it('warmRecentBetaLinksCache: skips the query when another node holds the lock', async () => {
    redisSetMock.mockResolvedValueOnce(null); // lock NOT acquired

    await warmRecentBetaLinksCache();

    expect(redisDelMock).not.toHaveBeenCalled();
    expect(executeMock).not.toHaveBeenCalled();
  });

  it('invalidateRecentBetaLinksCache: advances the shared generation', async () => {
    redisIncrMock.mockResolvedValueOnce(1);

    await invalidateRecentBetaLinksCache();

    expect(redisIncrMock).toHaveBeenCalledWith('boardsesh:recent-beta-links:generation');
  });

  it('invalidateRecentBetaLinksCache: silent on Redis unavailable', async () => {
    redisConnectedMock.mockReturnValue(false);

    await invalidateRecentBetaLinksCache();

    expect(redisIncrMock).not.toHaveBeenCalled();
  });

  it('invalidateRecentBetaLinksCache: a read already in flight cannot restore the pre-write strip', async () => {
    redisConnectedMock.mockReturnValue(false);
    let releaseFirstRead!: (rows: unknown) => void;
    executeMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          releaseFirstRead = resolve;
        }),
      )
      .mockReturnValueOnce([cachedRow({ link: 'https://www.instagram.com/p/AFTER/' })]);

    const readStartedFirst = betaLinkQueries.recentBetaLinks(
      undefined,
      {
        limit: 20,
        boardType: 'kilter',
        layoutId: 12,
      },
      ANON_CTX,
    );
    // The climber saves their link while that CTE is still running, so its rows
    // are the pre-save strip.
    await invalidateRecentBetaLinksCache();
    // The next scoped read must start a fresh CTE instead of joining the
    // pre-write flight. It arrives before that first SQL call completes.
    const readStartedAfter = betaLinkQueries.recentBetaLinks(
      undefined,
      {
        limit: 20,
        boardType: 'kilter',
        layoutId: 12,
      },
      ANON_CTX,
    );
    expect(executeMock).toHaveBeenCalledTimes(2);
    releaseFirstRead([cachedRow({ link: 'https://www.instagram.com/p/BEFORE/' })]);
    await readStartedFirst;

    const freshResult = await readStartedAfter;
    expect(freshResult[0]?.betaLink.link).toBe('https://www.instagram.com/p/AFTER/');
  });

  it('invalidateRecentBetaLinksCache: drops the Redis-less copy so a new link shows up', async () => {
    redisConnectedMock.mockReturnValue(false);
    executeMock.mockReturnValue([cachedRow({ link: 'https://www.instagram.com/p/BEFORE/' })]);

    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);
    expect(executeMock).toHaveBeenCalledTimes(1);

    // Without the drop, a dev/CI server serves the pre-save strip for up to
    // REDISLESS_FALLBACK_TTL_MS (10 min) after a climber posts a beta link.
    await invalidateRecentBetaLinksCache();

    await betaLinkQueries.recentBetaLinks(undefined, { limit: 20 }, ANON_CTX);
    expect(executeMock).toHaveBeenCalledTimes(2);
  });
});

describe('betaLinkPreview resolver', () => {
  // requireAuthenticated + applyRateLimit run for real here (helpers isn't
  // mocked); the redis mock defaults to disconnected so applyRateLimit falls
  // back to the in-memory limiter and never needs a real Redis.
  const ctx = (isAuthenticated: boolean) =>
    ({ isAuthenticated, userId: 'user-1', connectionId: 'conn-1', clientIp: '127.0.0.1' }) as unknown as Parameters<
      typeof betaLinkQueries.betaLinkPreview
    >[2];

  beforeEach(() => {
    fetchInstagramMetaMock.mockReset();
    fetchTikTokMetaMock.mockReset();
    redisConnectedMock.mockReset();
    redisConnectedMock.mockReturnValue(false);
  });

  it('returns thumbnail + caption for an authenticated Instagram preview', async () => {
    fetchInstagramMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
      caption: 'Sent Purple Nurple 🧗',
    });

    const result = await betaLinkQueries.betaLinkPreview(
      undefined,
      { link: 'https://www.instagram.com/reel/ABC123/' },
      ctx(true),
    );

    expect(result).toEqual({
      link: 'https://www.instagram.com/reel/ABC123/',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
      caption: 'Sent Purple Nurple 🧗',
    });
  });

  it('strips the Instagram share-attribution param from the echoed link', async () => {
    fetchInstagramMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://scontent.cdninstagram.com/raw.jpg',
      username: 'climber',
      caption: 'Sent it',
    });

    const result = await betaLinkQueries.betaLinkPreview(
      undefined,
      { link: 'https://www.instagram.com/reel/ABC123/?igsh=NHB5ZXljZjV3bzB3' },
      ctx(true),
    );

    expect(result.link).toBe('https://www.instagram.com/reel/ABC123/');
  });

  it('throws when unauthenticated and never calls out to Instagram', async () => {
    await expect(
      betaLinkQueries.betaLinkPreview(undefined, { link: 'https://www.instagram.com/reel/ABC123/' }, ctx(false)),
    ).rejects.toThrow(/auth/i);
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });

  it('returns null fields (no error, no outbound call) for a non-IG/TikTok URL', async () => {
    const result = await betaLinkQueries.betaLinkPreview(
      undefined,
      { link: 'https://example.com/whatever' },
      ctx(true),
    );

    expect(result).toEqual({
      link: 'https://example.com/whatever',
      thumbnail: null,
      username: null,
      caption: null,
    });
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(fetchTikTokMetaMock).not.toHaveBeenCalled();
  });

  it('previews TikTok (thumbnail + username; caption stays null)', async () => {
    fetchTikTokMetaMock.mockResolvedValueOnce({
      status: 'ok',
      thumbnail: 'https://p16-common-sign.tiktokcdn.com/x.jpg',
      username: 'climber',
    });
    const url = 'https://www.tiktok.com/@climber/video/9999999999';

    const result = await betaLinkQueries.betaLinkPreview(undefined, { link: url }, ctx(true));

    expect(result).toMatchObject({
      link: url,
      thumbnail: 'https://p16-common-sign.tiktokcdn.com/x.jpg',
      username: 'climber',
      caption: null,
    });
    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
  });

  it('best-effort: an unavailable IG post yields null media fields, not an error', async () => {
    fetchInstagramMetaMock.mockResolvedValueOnce({ status: 'gone' });

    const result = await betaLinkQueries.betaLinkPreview(
      undefined,
      { link: 'https://www.instagram.com/p/GONE/' },
      ctx(true),
    );

    expect(result).toMatchObject({
      link: 'https://www.instagram.com/p/GONE/',
      thumbnail: null,
      username: null,
      caption: null,
    });
  });
});
