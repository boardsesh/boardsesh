import { afterEach, expect, it, vi } from 'vitest';

// Only what is kept in memory about videos is real here. The rest has suites of its own.
vi.mock('../../offline/download-request-telemetry', () => ({ clearDownloadRequestAttribution: vi.fn() }));
vi.mock('../../settings', () => ({ clearSprayWallArchives: vi.fn() }));
vi.mock('../discover/playlist-search', () => ({ clearRecentPlaylistSearches: vi.fn() }));
vi.mock('../gym-map/gym-search-recents', () => ({ clearGymSearchRecents: vi.fn() }));
vi.mock('../home-sections', () => ({ showFreshBetaByDefault: vi.fn() }));
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => disk.get(key),
    // The `long-tasks` flag: only a launch with it on writes.
    getBoolean: () => true,
    set: (key: string, saved: string) => void disk.set(key, saved),
    remove: (key: string) => disk.delete(key),
    getAllKeys: () => [...disk.keys()],
  }),
}));
vi.mock('../profile-summary/cache', () => ({ clearProfileSummaryCache: vi.fn() }));
vi.mock('../profile-summary/choice-store', () => ({ clearRememberedProfileSummary: vi.fn() }));
vi.mock('../profile-summary/points-shelf-memory', () => ({ clearPointsShelfMemory: vi.fn() }));
vi.mock('../video-post/kept-access', () => ({ forgetKeptAccess: vi.fn() }));
vi.mock('../video-watches/video-watches', () => ({ videoWatches: { forget: vi.fn() } }));

import { clearAccountScopedCaches } from '../account-scoped-caches';
import { hiddenImportCard } from '../attempts/hidden-import-card';
import { myRow } from '../climb-videos/__tests__/fixture';
import { logExtras } from '../climb-videos/log-extras';
import { postFates } from '../climb-videos/post-fates';
import { videoCommentCounts } from '../climb-videos/video-comment-counts';
import { videoLikes } from '../climb-videos/video-likes';
import { videoLogs } from '../climb-videos/video-logs';
import { failed } from '../long-tasks/__tests__/task-fixture';
import { longTasks } from '../long-tasks/registry';
import { lastPlaylist, rememberLastPlaylist } from '../playlists/last-playlist-memory';

afterEach(clearAccountScopedCaches);

it('leaves nothing about the videos on logs for the next account on this phone', () => {
  const extras = { likeCount: 1, viewerLiked: true, commentCount: 0, videoCount: 1, audience: 'only_me' } as const;
  logExtras.hear(['one'], [{ tickUuid: 'one', videos: [myRow()], ...extras }], logExtras.now());
  postFates.hear([myRow({ id: 'send', logUuid: 'one' })]);
  expect([logExtras.get('one')?.videoCount, postFates.get('send')?.kind]).toEqual([1, 'there']);
  clearAccountScopedCaches();
  expect([logExtras.get('one'), postFates.get('send')]).toEqual([undefined, undefined]);
});

it('forgets which log a video is on, with the likes and comments of both', async () => {
  videoLogs.learn([{ id: 'send', state: 'READY', logUuid: 'one' }]);
  await videoLikes.wish('send', true, { liked: false, count: 0 }, async () => ({ liked: true, count: 1 }));
  videoCommentCounts.hear([{ id: 'send', commentCount: 2 }], videoCommentCounts.now());
  const kept = () => [videoLogs.logOf('send'), videoLikes.get('one')?.count, videoCommentCounts.get('one')];
  expect(kept()).toEqual(['one', 1, 2]);
  clearAccountScopedCaches();
  expect([...kept(), videoLikes.get('send'), videoCommentCounts.get('send')]).toEqual(Array(5).fill(undefined));
});

it('leaves no long task in memory or on the phone', () => {
  const kept = () => [...disk.keys()].filter((key) => key.startsWith('account:'));
  longTasks.setOwner('alex');
  longTasks.upsert(failed('one', { endedAt: Date.now() }));
  expect([longTasks.ids(), kept()]).toEqual([['one'], ['account:alex']]);
  clearAccountScopedCaches();
  longTasks.setOwner('sam');
  expect([longTasks.ids(), kept()]).toEqual([[], []]);
});

it("never has the last account's playlist on Home, in memory or on the phone", () => {
  rememberLastPlaylist('mine', { uuid: 'one', name: 'Secret project', cover: {} });
  expect([...disk.values()].join()).toContain('Secret project');
  clearAccountScopedCaches();
  expect(lastPlaylist('mine')).toBeNull();
  expect([...disk.values()].join()).not.toContain('Secret project');
});

it('shows the next climber their own import card on Home', () => {
  hiddenImportCard.hide('mine', 'run');
  expect(hiddenImportCard.of('mine')).not.toBeNull();
  clearAccountScopedCaches();
  expect(hiddenImportCard.of('mine')).toBeNull();
});
