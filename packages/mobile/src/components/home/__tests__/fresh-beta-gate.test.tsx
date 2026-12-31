// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ClimbVideoFeed } from '../../../lib/video-post/climb-video-requests';

const phone = vi.hoisted(() => ({
  access: { canPost: true, canWatch: true, isAsking: false },
  generation: 1,
  stored: null as unknown,
}));
const server = vi.hoisted(() => ({ climbVideoFeed: vi.fn() }));
vi.mock('../../../lib/video-post/climb-video-requests', () => server);
vi.mock('../../video-post/use-climb-video-access', () => ({ useClimbVideoAccess: () => phone.access }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../settings/hooks', () => ({
  subscribeSettings: () => () => {},
  hasSetting: () => true,
  getSetting: () => phone.stored,
  setSetting: (_key: string, value: unknown) => {
    phone.stored = value;
  },
}));
vi.mock('../../../offline/download-request-telemetry', () => ({ clearDownloadRequestAttribution: () => {} }));
vi.mock('../../../settings', () => ({ clearSprayWallArchives: () => {} }));
vi.mock('../../../lib/discover/playlist-search', () => ({ clearRecentPlaylistSearches: () => {} }));
vi.mock('../../../lib/gym-map/gym-search-recents', () => ({ clearGymSearchRecents: () => {} }));
vi.mock('../../../lib/profile-summary/cache', () => ({ clearProfileSummaryCache: () => {} }));
vi.mock('../../../lib/profile-summary/choice-store', () => ({ clearRememberedProfileSummary: () => {} }));
vi.mock('../../../lib/profile-summary/points-shelf-memory', () => ({ clearPointsShelfMemory: () => {} }));
vi.mock('../../../lib/video-post/kept-access', () => ({ forgetKeptAccess: () => {} }));
vi.mock('../../../lib/video-watches/video-watches', () => ({ videoWatches: { forget: () => {} } }));

import { clearAccountScopedCaches } from '../../../lib/account-scoped-caches';
import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { refreshFreshBeta } from '../../../lib/climb-videos/refresh-fresh-beta';
import { HOME_SECTIONS, homeSectionsStore } from '../../../lib/home-sections';
import { useVideoFeed } from '../../climb-videos/use-video-feed';
import { FreshBetaGate } from '../FreshBetaGate';

const BOARD = { boardType: 'kilter', layoutId: 1, angle: 40 };
const answer = (changes: Partial<ClimbVideoFeed> = {}): ClimbVideoFeed => ({
  items: [{ reason: 'TRIED', video: row() }],
  endCursor: 'next',
  hasMore: true,
  openForHome: true,
  ...changes,
});
let client: QueryClient;
let onHome: ReturnType<typeof useVideoFeed>;
/** What the shelf reads, which is only there while it is switched on. */
function Shelf(board: typeof BOARD) {
  onHome = useVideoFeed(board, true);
  return null;
}
const isShown = () => homeSectionsStore.getLayout().visible.beta;
// The clock is faked, so the query's zero-delay notices run here and not on a real
// timer that a loaded machine can be late with.
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(5)));

async function home(board: Partial<Parameters<typeof FreshBetaGate>[0]> = {}) {
  const page = (changes: typeof board) => (
    <QueryClientProvider client={client}>
      <FreshBetaGate {...BOARD} enabled {...changes} />
    </QueryClientProvider>
  );
  const view = render(page(board));
  await settled();
  const on = async (changes: typeof board) => {
    view.rerender(page(changes));
    await settled();
  };
  return { on };
}

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  server.climbVideoFeed.mockReset().mockResolvedValue(answer());
  Object.assign(phone, { access: { canPost: true, canWatch: true, isAsking: false }, generation: 1 });
  homeSectionsStore.restoreDefaults();
  clearAccountScopedCaches();
  phone.stored = null;
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe('Fresh beta on Home', () => {
  it('is there by default once the server has a feed for this board, and nothing is stored about it', async () => {
    await home();
    expect(server.climbVideoFeed.mock.calls).toEqual([[{ boardName: 'kilter', layoutId: 1, angle: 40 }, null]]);
    expect([isShown(), homeSectionsStore.isChosen('beta'), phone.stored]).toEqual([true, false, null]);
  });

  it.each<[string, () => Promise<ClimbVideoFeed>]>([
    ['has none for it', async () => answer({ openForHome: false })],
    ['is down', async () => Promise.reject(new Error('Network request failed'))],
    ['does not know the question', async () => Promise.reject(new Error('Cannot query field "climbVideoFeed"'))],
  ])('leaves Home as it was when the server %s', async (_what, answers) => {
    server.climbVideoFeed.mockImplementation(answers);
    await home();
    expect(server.climbVideoFeed).toHaveBeenCalledTimes(1);
    expect([homeSectionsStore.getLayout(), phone.stored]).toEqual([HOME_SECTIONS.defaults, null]);
  });

  it.each([
    ['no board', { boardType: null, layoutId: null, angle: null }, {}],
    ['a scope that has not settled', { enabled: false }, {}],
    ['somebody who can not watch videos', {}, { canWatch: false }],
  ])('asks nothing for %s', async (_what, board, access) => {
    Object.assign(phone.access, access);
    await home(board);
    expect([server.climbVideoFeed.mock.calls, isShown()]).toEqual([[], false]);
  });

  it('stays off for whoever switched it off, also after a restart, and then nothing is asked', async () => {
    await home();
    act(() => homeSectionsStore.setVisible('beta', false));
    await settled();
    expect(isShown()).toBe(false);
    cleanup();
    client.clear();
    server.climbVideoFeed.mockClear();
    vi.resetModules();
    const { homeSectionsStore: nextLaunch } = await import('../../../lib/home-sections');
    nextLaunch.setDefaultVisible('beta', true);
    expect(nextLaunch.getLayout().visible.beta).toBe(false);
    await home();
    expect([isShown(), server.climbVideoFeed.mock.calls]).toEqual([false, []]);
  });

  it('stays on for whoever switched it on, without a feed', async () => {
    homeSectionsStore.setVisible('beta', true);
    server.climbVideoFeed.mockResolvedValue(answer({ openForHome: false }));
    await home();
    expect(isShown()).toBe(true);
  });

  it('does not fill a Home the climber emptied by hand, and asks nothing for it', async () => {
    act(() => {
      for (const sectionId of HOME_SECTIONS.ids) {
        if (sectionId !== 'beta') {
          homeSectionsStore.setVisible(sectionId, false);
        }
      }
    });
    await home();
    expect([isShown(), server.climbVideoFeed.mock.calls]).toEqual([false, []]);
    // One section back on, and it goes by the server again.
    act(() => homeSectionsStore.setVisible('week', true));
    await settled();
    expect([isShown(), homeSectionsStore.isChosen('beta')]).toEqual([true, false]);
  });

  it('goes by the board they are on', async () => {
    server.climbVideoFeed.mockImplementation(async ({ boardName }) => answer({ openForHome: boardName === 'kilter' }));
    const { on } = await home();
    await on({ boardType: 'tension', layoutId: 9 });
    expect(isShown()).toBe(false);
    await on({});
    expect(isShown()).toBe(true);
  });

  it('stays while the answer for another board or angle is on its way, and goes by an answer or an error', async () => {
    const { on } = await home();
    let end = (_answer: Promise<ClimbVideoFeed>) => {};
    server.climbVideoFeed.mockImplementation(() => new Promise((resolve) => (end = resolve)));
    const shown: boolean[] = [];
    const stop = homeSectionsStore.subscribe(() => shown.push(isShown()));
    await on({ angle: 55 });
    await act(async () => end(Promise.resolve(answer())));
    await settled();
    // Not once off and on again.
    expect([server.climbVideoFeed.mock.calls.length, isShown(), shown]).toEqual([2, true, []]);
    await on({ boardType: 'tension', layoutId: 9 });
    expect(isShown()).toBe(true);
    await act(async () => end(Promise.reject(new Error('no'))));
    await settled();
    expect(isShown()).toBe(false);
    stop();
  });

  it('goes at once with the board, or with the right to watch', async () => {
    const { on } = await home();
    await on({ boardType: null, layoutId: null, angle: null });
    expect(isShown()).toBe(false);
    await on({});
    expect(isShown()).toBe(true);
    phone.access = { ...phone.access, canWatch: false };
    await on({ angle: 45 });
    expect(isShown()).toBe(false);
  });

  it('waits for the answer about who may watch', async () => {
    const { on } = await home();
    phone.access = { ...phone.access, canWatch: false, isAsking: true };
    await on({ angle: 45 });
    expect(isShown()).toBe(true);
  });

  it('is forgotten with the account, and asked again for the next one', async () => {
    await home();
    act(() => clearAccountScopedCaches());
    expect(isShown()).toBe(false);
    cleanup();
    server.climbVideoFeed.mockResolvedValue(answer({ openForHome: false }));
    phone.generation = 2;
    await home();
    expect([isShown(), server.climbVideoFeed.mock.calls.length]).toEqual([false, 2]);
  });
});

describe('the feed the shelf shows', () => {
  const shelf = async () => {
    const view = render(
      <QueryClientProvider client={client}>
        <FreshBetaGate {...BOARD} enabled />
        <Shelf {...BOARD} />
      </QueryClientProvider>,
    );
    expect(onHome.isWaiting).toBe(true);
    await settled();
    return view;
  };

  it('is the same request, with where it goes on and why each video is in it', async () => {
    await shelf();
    expect(server.climbVideoFeed).toHaveBeenCalledTimes(1);
    expect(onHome.isWaiting).toBe(false);
    expect(onHome.feed).toMatchObject({
      videos: [{ id: 'video-1' }],
      feed: { board: { boardName: 'kilter', layoutId: 1, angle: 40 }, after: 'next', hasMore: true },
    });
    expect(onHome.feed?.feed.reasons.get('video-1')).toBe('TRIED');
  });

  it('is nothing after a failure, which is not waited for', async () => {
    server.climbVideoFeed.mockRejectedValue(new Error('no'));
    await shelf();
    expect(onHome).toEqual({ isOpen: false, isKnown: true, feed: null, isWaiting: false });
  });

  it('is not waited for after the first failure, though the retries go on and it may still come', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 50 } } });
    server.climbVideoFeed.mockRejectedValueOnce(new Error('no'));
    await shelf();
    expect(onHome).toEqual({ isOpen: false, isKnown: false, feed: null, isWaiting: false });
    await act(async () => await vi.waitFor(() => expect(server.climbVideoFeed).toHaveBeenCalledTimes(2)));
    await settled();
    expect(onHome.feed?.videos).toMatchObject([{ id: 'video-1' }]);
  });

  it('loses a video that goes off this phone, and is asked for again with a pull', async () => {
    await shelf();
    act(() => goneVideos.hide(['video-1']));
    expect(onHome.feed?.videos).toEqual([]);
    await act(() => refreshFreshBeta(client));
    expect(server.climbVideoFeed).toHaveBeenCalledTimes(2);
  });
});
