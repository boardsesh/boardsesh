import { afterEach, expect, it, vi } from 'vitest';

// Only what is kept in memory about videos is real here. The rest has suites of its own.
vi.mock('../../offline/download-request-telemetry', () => ({ clearDownloadRequestAttribution: vi.fn() }));
vi.mock('../../settings', () => ({ clearSprayWallArchives: vi.fn() }));
vi.mock('../discover/playlist-search', () => ({ clearRecentPlaylistSearches: vi.fn() }));
vi.mock('../gym-map/gym-search-recents', () => ({ clearGymSearchRecents: vi.fn() }));
vi.mock('../home-sections', () => ({ showFreshBetaByDefault: vi.fn() }));
vi.mock('../profile-summary/cache', () => ({ clearProfileSummaryCache: vi.fn() }));
vi.mock('../profile-summary/choice-store', () => ({ clearRememberedProfileSummary: vi.fn() }));
vi.mock('../profile-summary/points-shelf-memory', () => ({ clearPointsShelfMemory: vi.fn() }));
vi.mock('../video-post/kept-access', () => ({ forgetKeptAccess: vi.fn() }));
vi.mock('../video-watches/video-watches', () => ({ videoWatches: { forget: vi.fn() } }));

import { clearAccountScopedCaches } from '../account-scoped-caches';
import { myRow } from '../climb-videos/__tests__/fixture';
import { logExtras } from '../climb-videos/log-extras';
import { postFates } from '../climb-videos/post-fates';

afterEach(clearAccountScopedCaches);

it('leaves nothing about the videos on logs for the next account on this phone', () => {
  const extras = { likeCount: 1, viewerLiked: true, commentCount: 0, videoCount: 1, audience: 'only_me' } as const;
  logExtras.hear(['one'], [{ tickUuid: 'one', videos: [myRow()], ...extras }], logExtras.now());
  postFates.hear([myRow({ id: 'send', logUuid: 'one' })]);
  expect([logExtras.get('one')?.videoCount, postFates.get('send')?.kind]).toEqual([1, 'there']);
  clearAccountScopedCaches();
  expect([logExtras.get('one'), postFates.get('send')]).toEqual([undefined, undefined]);
});
