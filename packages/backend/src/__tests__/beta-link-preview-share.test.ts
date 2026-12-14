import { beforeEach, describe, expect, it, vi } from 'vitest';

// betaLinkPreview powers the mobile share sheet (thumbnail + caption-based climb
// match). Instagram's "Copy link" gives a /share/ handle, so the preview has to
// resolve it before the metadata fetch, or the sheet shows nothing.
const { fetchInstagramMetaMock, resolveShareMock } = vi.hoisted(() => ({
  fetchInstagramMetaMock: vi.fn(),
  resolveShareMock: vi.fn(),
}));

vi.mock('../db/client', () => ({ db: {} }));
vi.mock('../redis/client', () => ({
  redisClientManager: { isRedisConnected: () => false, getClients: () => ({ publisher: {} }) },
}));
vi.mock('../lib/instagram-meta', async () => {
  const shared = await vi.importActual<typeof import('@boardsesh/shared-schema')>('@boardsesh/shared-schema');
  return {
    fetchInstagramMeta: fetchInstagramMetaMock,
    isInstagramUrl: shared.isInstagramUrl,
    getInstagramMediaId: shared.getInstagramMediaId,
    normalizeBetaVideoUrl: shared.normalizeBetaVideoUrl,
  };
});
vi.mock('../graphql/resolvers/beta-videos/instagram-share-link', () => ({
  resolveInstagramShareUrl: resolveShareMock,
}));

import { betaLinkQueries } from '../graphql/resolvers/beta-videos/queries';

const SHARE = 'https://www.instagram.com/share/BAc2efKhvK';
const REEL = 'https://www.instagram.com/reel/Dg6Z-7hRH7c/';
const ctx = { isAuthenticated: true, userId: 'user-1', connectionId: 'conn-1' } as unknown as Parameters<
  typeof betaLinkQueries.betaLinkPreview
>[2];

describe('betaLinkPreview with an Instagram /share/ link', () => {
  beforeEach(() => {
    fetchInstagramMetaMock.mockReset();
    resolveShareMock.mockReset();
  });

  it('resolves the handle and previews the reel it points at', async () => {
    resolveShareMock.mockResolvedValue(REEL);
    fetchInstagramMetaMock.mockResolvedValue({
      status: 'ok',
      thumbnail: 't.jpg',
      username: 'climber',
      caption: 'Sent it',
    });

    const result = await betaLinkQueries.betaLinkPreview(undefined, { link: SHARE }, ctx);

    expect(fetchInstagramMetaMock).toHaveBeenCalledWith(REEL);
    expect(result).toEqual({ link: REEL, thumbnail: 't.jpg', username: 'climber', caption: 'Sent it' });
  });

  it('falls back to an empty preview when the handle cannot be resolved', async () => {
    resolveShareMock.mockResolvedValue(null);

    const result = await betaLinkQueries.betaLinkPreview(undefined, { link: SHARE }, ctx);

    expect(fetchInstagramMetaMock).not.toHaveBeenCalled();
    expect(result).toEqual({ link: SHARE, thumbnail: null, username: null, caption: null });
  });
});
