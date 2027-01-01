import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Captures the values written to boardBetaLinks from both save entry points
// (attachBetaLink via db.insert, saveTick via tx.insert inside the transaction)
// so we can assert the stored link/shortcode drop the igsh share-attribution
// param. `betaInsert` is set whenever an inserted row carries a `link` field.
const { betaInsert, selectMock } = vi.hoisted(() => ({
  betaInsert: { current: null as Record<string, unknown> | null },
  // Three different SELECTs run through this mock, so `from()` answers every call
  // shape and all resolve empty:
  //   * findCoveringRemoval — from().where(), awaited as it is. Empty = no admin
  //     took the video off.
  //   * findBetaLinkIdentityConflict — from().leftJoin().where(), leftJoining
  //     board_climbs for the conflicting climb's name. Empty = no conflict.
  //   * resolveCanonicalClimbUuid — from().where().limit(); saveTick resolves an
  //     alias-borne climb UUID to the canonical before the insert. Empty = no
  //     alias row, so the UUID passes through unchanged, which is what the
  //     assertions below expect.
  selectMock: vi.fn(() => ({
    from: () => ({
      leftJoin: () => ({ where: () => Promise.resolve([]) }),
      where: () => Object.assign(Promise.resolve([]), { limit: () => Promise.resolve([]) }),
    }),
  })),
}));

function captureBetaInsert(values: Record<string, unknown>): void {
  if (values && typeof values === 'object' && 'link' in values) {
    betaInsert.current = values;
  }
}

const tx = {
  // The lock on the video, then the second look for a take-off.
  execute: () => Promise.resolve(),
  select: selectMock,
  insert: () => ({
    values: (values: Record<string, unknown>) => {
      captureBetaInsert(values);
      // The tick insert now chains `.onConflictDoNothing({ target }).returning()`
      // for idempotent offline re-sync, so onConflictDoNothing must stay chainable
      // to `.returning()`; the beta-link insert awaits it directly (returns the
      // object, unused). Both call shapes are covered here.
      return {
        returning: () => Promise.resolve([values]),
        onConflictDoNothing: () => ({ returning: () => Promise.resolve([values]) }),
      };
    },
  }),
  update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
};

vi.mock('../db/client', () => ({
  db: {
    select: selectMock,
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        captureBetaInsert(values);
        return { onConflictDoNothing: () => Promise.resolve() };
      },
    }),
    transaction: (callback: (txArg: typeof tx) => unknown) => callback(tx),
  },
}));

vi.mock('../events', () => ({ publishSocialEvent: vi.fn() }));
// The contribution-points replan is covered against a real database in
// services/contribution-points/__tests__/beta-hooks.test.ts.
vi.mock('../services/contribution-points/enqueue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/contribution-points/enqueue')>()),
  enqueueBetaReplan: vi.fn(async () => {}),
  enqueueContentPrivacyReplan: vi.fn(async () => {}),
}));
vi.mock('../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));

vi.mock('../utils/instagram-beta-validation', async () => {
  const actual = await vi.importActual<typeof import('../utils/instagram-beta-validation')>(
    '../utils/instagram-beta-validation',
  );
  return {
    ...actual,
    validateInstagramBetaLink: vi.fn(async () => ({ mediaId: 'DZlVfVhxKJZ', username: 'climber', imageUrl: null })),
  };
});

vi.mock('../lib/beta-link-thumbnails', async () => {
  const actual = await vi.importActual<typeof import('../lib/beta-link-thumbnails')>('../lib/beta-link-thumbnails');
  return { ...actual, cacheInstagramThumbnail: vi.fn(), isS3Configured: vi.fn(() => false) };
});

vi.mock('../redis/client', () => ({
  redisClientManager: {
    isRedisConnected: () => false,
    getClients: () => ({ publisher: { get: vi.fn(), set: vi.fn(), del: vi.fn() } }),
  },
}));

vi.mock('../graphql/resolvers/shared/helpers', async () => {
  const actual = await vi.importActual<typeof import('../graphql/resolvers/shared/helpers')>(
    '../graphql/resolvers/shared/helpers',
  );
  return { ...actual, applyRateLimit: vi.fn(async () => {}) };
});

import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { InstagramBetaValidationError } from '../utils/instagram-beta-validation';

const ctx = { userId: 'user-1', isAuthenticated: true } as unknown as Parameters<
  typeof tickMutations.attachBetaLink
>[2];

const REEL_WITH_PARAM = 'https://www.instagram.com/reel/DZlVfVhxKJZ/?igsh=NHB5ZXljZjV3bzB3';
const REEL_CLEAN = 'https://www.instagram.com/reel/DZlVfVhxKJZ/';
// What Instagram's "Copy link" gives: a redirect handle, not the reel shortcode.
const SHARE_LINK = 'https://www.instagram.com/share/BAc2efKhvK';

function stubShareRedirect(): void {
  const response = new Response(null, { status: 302, headers: { location: `${REEL_CLEAN}?jplx=abc` } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );
}

describe('save-side Instagram URL normalization', () => {
  beforeEach(() => {
    betaInsert.current = null;
    selectMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('attachBetaLink stores the link and shortcode stripped of the igsh param', async () => {
    const result = await tickMutations.attachBetaLink(
      undefined,
      {
        input: {
          boardType: 'kilter',
          climbUuid: '00000000-0000-0000-0000-000000000000',
          link: REEL_WITH_PARAM,
        },
      },
      ctx,
    );

    expect(result).toBe(true);
    expect(betaInsert.current).toMatchObject({ link: REEL_CLEAN, shortcode: 'DZlVfVhxKJZ' });
  });

  it('saveTick attaches the beta link with the igsh param stripped on a successful ascent', async () => {
    await tickMutations.saveTick(
      undefined,
      {
        input: {
          boardType: 'kilter',
          climbUuid: '00000000-0000-0000-0000-000000000000',
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
          videoUrl: REEL_WITH_PARAM,
        },
      },
      ctx,
    );

    expect(betaInsert.current).toMatchObject({ link: REEL_CLEAN, shortcode: 'DZlVfVhxKJZ' });
  });

  it('attachBetaLink stores the reel permalink, not the /share/ handle', async () => {
    stubShareRedirect();
    const input = { boardType: 'kilter', climbUuid: '00000000-0000-0000-0000-000000000000', link: SHARE_LINK };
    await expect(tickMutations.attachBetaLink(undefined, { input }, ctx)).resolves.toBe(true);
    expect(betaInsert.current).toMatchObject({ link: REEL_CLEAN, shortcode: 'DZlVfVhxKJZ' });
  });

  it.each(['notice', 'public'])('saveTick in %s skips unconfirmed links and keeps the log', async (mode) => {
    vi.stubEnv('BOARDSESH_PUBLIC_BETA', mode);
    stubShareRedirect();
    const input = {
      boardType: 'kilter',
      climbUuid: '00000000-0000-0000-0000-000000000000',
      angle: 40,
      isMirror: false,
      status: 'send',
      attemptCount: 1,
      isBenchmark: false,
      comment: 'Kept my log',
      climbedAt: new Date().toISOString(),
      videoUrl: SHARE_LINK,
    };
    const save = (extra = {}) => tickMutations.saveTick(undefined, { input: { ...input, ...extra } }, ctx);
    await expect(save()).resolves.toMatchObject({ status: 'send', comment: input.comment });
    const unsupported = { confirmPublicBeta: false, videoUrl: 'unsupported' };
    await expect(save(unsupported)).resolves.toMatchObject({ status: 'send' });
    expect(fetch).not.toHaveBeenCalled();
    expect(betaInsert.current).toBeNull();

    await save({ confirmPublicBeta: true });
    expect(betaInsert.current).toMatchObject({ link: REEL_CLEAN, shortcode: 'DZlVfVhxKJZ' });
  });

  it('saveTick stores the reel permalink when the video URL is a /share/ handle', async () => {
    stubShareRedirect();
    await tickMutations.saveTick(
      undefined,
      {
        input: {
          boardType: 'kilter',
          climbUuid: '00000000-0000-0000-0000-000000000000',
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
          videoUrl: SHARE_LINK,
        },
      },
      ctx,
    );
    expect(betaInsert.current).toMatchObject({ link: REEL_CLEAN, shortcode: 'DZlVfVhxKJZ' });
  });

  it('saveTick fails like a /reel/ link would when a /share/ handle cannot be resolved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    // Same as an Instagram outage on a /reel/ link: the tick is rejected with a
    // retryable message, so an offline replay keeps the video instead of dropping it.
    const save = tickMutations.saveTick(
      undefined,
      {
        input: {
          boardType: 'kilter',
          climbUuid: '00000000-0000-0000-0000-000000000000',
          angle: 40,
          isMirror: false,
          status: 'send',
          attemptCount: 1,
          isBenchmark: false,
          comment: '',
          climbedAt: new Date().toISOString(),
          videoUrl: SHARE_LINK,
        },
      },
      ctx,
    );
    await expect(save).rejects.toBeInstanceOf(InstagramBetaValidationError);
    expect(betaInsert.current).toBeNull();
  });
});
