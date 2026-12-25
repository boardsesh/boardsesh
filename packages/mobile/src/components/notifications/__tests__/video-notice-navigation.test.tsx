// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider, type QueryClientConfig } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

const app = vi.hoisted(() => ({
  account: 1,
  opened: [] as unknown[],
  climbs: [] as string[],
  pushed: [] as unknown[],
  read: [] as string[],
  alerts: [] as string[],
}));
const server = vi.hoisted(() => ({ climbVideos: vi.fn(), userVideos: vi.fn(), climbVideoAccess: vi.fn() }));

vi.mock('react-native', () => ({ Alert: { alert: (title: string) => app.alerts.push(title) } }));
vi.mock('expo-router', () => {
  const router = { push: (href: unknown) => app.pushed.push(href) };
  return { useRouter: () => router };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/boards/use-activate-board', () => ({ useActivateBoard: () => async () => {} }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {}, reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/fetch-board-by-uuid', () => ({ fetchBoardByUuid: async () => null }));
vi.mock('../../../lib/graphql/hooks/use-notifications', () => ({
  useMarkGroupAsRead: () => ({ mutate: ({ uuid }: { uuid: string }) => app.read.push(uuid) }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { boardType: 'kilter', angle: 45, layoutId: 8, sizeId: 25, setIds: '1,20' } }),
  getActiveBoardWriteGeneration: () => 0,
}));
vi.mock('../../../lib/local-user-id', () => ({ readLocalUserId: async () => 'alex' }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({
  openClimbInPlayDrawer: ({ climbUuid }: { climbUuid: string }) => app.climbs.push(climbUuid),
}));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => 0 }));
vi.mock('../../../lib/video-post/climb-video-requests', () => server);
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: () => {} }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useClimbModerationEnabled: () => true,
  useDirectoryReportsEnabled: () => true,
}));
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => app.opened.push(toWatch) }));
vi.mock('../use-explain-link-off', () => ({ useExplainLinkOff: () => () => {} }));

import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { climbVideosKey } from '../../../lib/climb-videos/video-lists';
import { shouldRetryQuery } from '../../../lib/graphql/query-retry';
import { useNotificationNavigation } from '../use-notification-navigation';
import { VIDEO_NOTICE_TYPES, type VideoNoticeType } from '../video-notice';

const notice = (type: VideoNoticeType | 'vote_on_climb_video', changes: object = {}) =>
  ({
    uuid: type,
    type,
    entityType: 'climb_video',
    entityId: 'video-1',
    actorCount: 0,
    actors: [],
    climbName: 'Floats Your Boat',
    climbUuid: 'climb-1',
    boardType: 'kilter',
    climbLayoutId: 8,
    climbAngle: 40,
    createdAt: '2026-12-25T10:00:00.000Z',
    ...changes,
  }) as unknown as GroupedNotification;

const DOWN = myRow({ removedReason: 'ABUSE', appeal: 'AVAILABLE' });
const others = (count: number) => Array.from({ length: count }, (_, index) => myRow({ id: `another-${index}` }));

const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
let client = new QueryClient();
function notifications(queries: NonNullable<QueryClientConfig['defaultOptions']>['queries'] = { retry: false }) {
  client = new QueryClient({ defaultOptions: { queries } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useNotificationNavigation(() => {}), { wrapper });
}

beforeEach(() => {
  Object.assign(app, { account: 1, opened: [], climbs: [], pushed: [], read: [], alerts: [] });
  server.climbVideos.mockReset();
  server.climbVideos.mockResolvedValue([DOWN]);
  server.userVideos.mockReset();
  server.userVideos.mockResolvedValue([]);
  server.climbVideoAccess.mockReset();
  server.climbVideoAccess.mockResolvedValue({ canWatch: true });
});
afterEach(() => onlineManager.setOnline(true));

describe('a tap on a notice about their own video', () => {
  const OWN = VIDEO_NOTICE_TYPES.filter((type) => type !== 'climb_video_report_resolved');

  it.each(OWN)('%s opens that video as it is now, on the reason when there is one', async (type) => {
    const { result } = notifications();
    result.current(notice(type));
    await settled();
    expect(server.climbVideos).toHaveBeenCalledWith('kilter', 'climb-1');
    const video = expect.objectContaining({ id: 'video-1', stage: expect.objectContaining({ because: 'ABUSE' }) });
    const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' };
    expect(app.opened).toEqual([{ video, list: { videos: [video], from }, whyFirst: true }]);
    expect([app.climbs, app.pushed, app.read]).toEqual([[], [], [type]]);
    // The player starts from the same answer.
    expect(client.getQueryData(climbVideosKey(1, 'kilter', 'climb-1'))).toEqual([DOWN]);
  });

  it('finds one that newer videos pushed off the end of the climb’s list', async () => {
    server.climbVideos.mockResolvedValue(others(50));
    server.userVideos.mockResolvedValueOnce(others(100)).mockResolvedValueOnce([...others(3), DOWN]);
    const { result } = notifications();
    result.current(notice('climb_video_taken_down'));
    await settled();
    expect(server.userVideos.mock.calls).toEqual([
      ['alex', 100, 0],
      ['alex', 100, 100],
    ]);
    expect([app.opened.length, app.alerts]).toEqual([1, []]);
  });

  it('never calls it deleted while they can’t watch videos: then both lists are empty', async () => {
    server.climbVideos.mockResolvedValue([]);
    server.climbVideoAccess.mockResolvedValue({ canWatch: false });
    const { result } = notifications();
    result.current(notice('climb_video_taken_down'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ["We can't show this video right now"]]);
  });

  it('says so when they deleted it since', async () => {
    server.climbVideos.mockResolvedValue([myRow({ id: 'another' })]);
    const { result } = notifications();
    result.current(notice('climb_video_hidden'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ['This video is gone']]);
  });

  it('says so when it could not be asked for', async () => {
    server.climbVideos.mockRejectedValue(new Error('offline'));
    const { result } = notifications();
    result.current(notice('climb_video_hidden'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ["That didn't open"]]);
  });

  it('says so at once when the signal is lost on the way, and opens nothing when it is back', async () => {
    server.climbVideos.mockImplementationOnce(async () => {
      onlineManager.setOnline(false);
      throw new TypeError('Network request failed');
    });
    // As the app sets them up: a query like this waits for the signal before it tries again.
    const { result } = notifications({ networkMode: 'offlineFirst', retry: shouldRetryQuery, retryDelay: 0 });
    result.current(notice('climb_video_hidden'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ["That didn't open"]]);
    onlineManager.setOnline(true);
    await settled();
    expect(app.opened).toEqual([]);
  });

  const LEAVING: [string, (page: ReturnType<typeof notifications>) => void][] = [
    ['they tapped another row', ({ result }) => result.current(notice('climb_video_report_resolved'))],
    ['they left the page', ({ unmount }) => unmount()],
    ['they signed out', () => void (app.account = 2)],
  ];
  it.each(LEAVING)('opens nothing any more after %s', async (_what, happens) => {
    const page = notifications();
    page.result.current(notice('climb_video_hidden'));
    act(() => happens(page));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], []]);
  });

  it.each(LEAVING)('says nothing when the answer fails after %s', async (_what, happens) => {
    let fail = () => {};
    server.climbVideos.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = () => reject(new Error('no')))),
    );
    const page = notifications();
    page.result.current(notice('climb_video_hidden'));
    await settled();
    act(() => happens(page));
    fail();
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], []]);
  });

  it('does nothing without the climb it is on', async () => {
    const { result } = notifications();
    result.current(notice('climb_video_hidden', { climbUuid: null }));
    await settled();
    expect(server.climbVideos).not.toHaveBeenCalled();
  });
});

describe('a tap on a like on their video', () => {
  const like = (changes?: object) => notice('vote_on_climb_video', { actorCount: 1, ...changes });

  it('opens that video in the player', async () => {
    server.climbVideos.mockResolvedValue([...others(2), myRow()]);
    const { result } = notifications();
    result.current(like());
    await settled();
    const video = expect.objectContaining({ id: 'video-1' });
    expect(app.opened).toEqual([expect.objectContaining({ video })]);
    expect([app.climbs, app.alerts, app.read]).toEqual([[], [], ['vote_on_climb_video']]);
  });

  it.each<[string, () => void]>([
    ['they deleted it since', () => server.climbVideos.mockResolvedValue([])],
    [
      'they can’t watch videos right now',
      () => {
        server.climbVideos.mockResolvedValue([]);
        server.climbVideoAccess.mockResolvedValue({ canWatch: false });
      },
    ],
    ['the server can’t be reached', () => server.climbVideos.mockRejectedValue(new Error('offline'))],
  ])('opens the climb, and says nothing, when %s', async (_why, happens) => {
    happens();
    const { result } = notifications();
    result.current(like());
    await settled();
    expect([app.climbs, app.opened, app.alerts]).toEqual([['climb-1'], [], []]);
  });

  it('opens neither when the answer fails after they left the page', async () => {
    let fail = () => {};
    server.climbVideos.mockImplementation(
      () => new Promise((_resolve, reject) => (fail = () => reject(new Error('no')))),
    );
    const { result, unmount } = notifications();
    result.current(like());
    await settled();
    unmount();
    fail();
    await settled();
    expect([app.climbs, app.opened, app.alerts]).toEqual([[], [], []]);
  });

  it('opens neither once they tapped another row', async () => {
    server.climbVideos.mockResolvedValue([]);
    const { result } = notifications();
    result.current(like());
    result.current(like({ climbUuid: null }));
    await settled();
    expect([app.climbs, app.opened]).toEqual([[], []]);
  });
});

describe('a tap on what became of a report', () => {
  it('opens the climb and never the video, which they do not see any more', async () => {
    const { result } = notifications();
    result.current(notice('climb_video_report_resolved'));
    await settled();
    expect([app.climbs, app.opened, server.climbVideos.mock.calls.length]).toEqual([['climb-1'], [], 0]);
  });

  it('opens nothing when they can not open the climb any more', async () => {
    const { result } = notifications();
    result.current({ ...notice('climb_video_report_resolved'), climbName: null, climbLayoutId: null });
    await settled();
    expect(app.climbs).toEqual([]);
  });
});
