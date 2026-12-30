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
  bodies: [] as (string | undefined)[],
  /** What happened to the open sheets and the player, in order. */
  happened: [] as string[],
}));
const server = vi.hoisted(() => ({ climbVideo: vi.fn(), climbVideos: vi.fn(), climbVideoAccess: vi.fn() }));

vi.mock('react-native', () => ({
  Alert: {
    alert: (title: string, body?: string) => {
      app.alerts.push(title);
      app.bodies.push(body);
    },
  },
}));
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
vi.mock('../../../providers/sheet-presentation-provider', () => {
  const dismissAllAndWait = async () => void app.happened.push('sheets closed');
  return { useSheetPresentation: () => ({ dismissAllAndWait }) };
});
vi.mock('../../video-player/open-video', () => ({
  openVideo: ({ leaveClimb: _leave, ...toWatch }: { leaveClimb: unknown }) => {
    app.happened.push('video opened');
    app.opened.push(toWatch);
  },
}));
vi.mock('../use-leave-player-below', () => ({ useLeavePlayerBelow: () => () => {} }));
vi.mock('../use-explain-link-off', () => ({ useExplainLinkOff: () => () => {} }));

import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { climbVideosKey } from '../../../lib/climb-videos/video-lists';
import { shouldRetryQuery } from '../../../lib/graphql/query-retry';
import { useNotificationNavigation } from '../use-notification-navigation';
import { VIDEO_NOTICE_TYPES, type VideoNoticeType } from '../video-notice';

type Type = VideoNoticeType | 'vote_on_climb_video' | 'comment_on_climb_video' | 'comment_reply';
const notice = (type: Type, changes: object = {}) =>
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
  Object.assign(app, {
    account: 1,
    opened: [],
    climbs: [],
    pushed: [],
    read: [],
    alerts: [],
    bodies: [],
    happened: [],
  });
  server.climbVideo.mockReset();
  server.climbVideo.mockResolvedValue(DOWN);
  server.climbVideos.mockReset();
  server.climbVideos.mockResolvedValue([DOWN]);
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
    expect([server.climbVideo.mock.calls, server.climbVideos.mock.calls]).toEqual([
      [['video-1']],
      [['kilter', 'climb-1']],
    ]);
    const video = expect.objectContaining({ id: 'video-1', stage: expect.objectContaining({ because: 'ABUSE' }) });
    const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' };
    expect(app.opened).toEqual([{ video, list: { videos: [video], from }, source: 'notice', whyFirst: true }]);
    expect([app.climbs, app.pushed, app.read]).toEqual([[], [], [type]]);
    expect(app.happened).toEqual(['sheets closed', 'video opened']);
    // The player starts from the same answer.
    expect(client.getQueryData(climbVideosKey(1, 'kilter', 'climb-1'))).toEqual([DOWN]);
  });

  it.each<[string, () => void]>([
    ['newer ones pushed it off the climb’s list', () => server.climbVideos.mockResolvedValue(others(50))],
    ['the climb’s list does not come', () => server.climbVideos.mockRejectedValue(new Error('no'))],
    ['the notice does not name the climb', () => {}],
  ])('still opens it when %s', async (why, happens) => {
    happens();
    const { result } = notifications();
    result.current(notice('climb_video_taken_down', why.includes('name') ? { climbUuid: null } : {}));
    await settled();
    expect([app.opened, app.alerts]).toEqual([
      [expect.objectContaining({ video: expect.objectContaining({ id: 'video-1' }) })],
      [],
    ]);
  });

  it('never calls it deleted while they can’t watch videos: then it has no answer', async () => {
    server.climbVideo.mockResolvedValue(null);
    server.climbVideoAccess.mockResolvedValue({ canWatch: false });
    const { result } = notifications();
    result.current(notice('climb_video_taken_down'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ["We can't show this video right now"]]);
  });

  it('says so when they deleted it since', async () => {
    server.climbVideo.mockResolvedValue(null);
    const { result } = notifications();
    result.current(notice('climb_video_hidden'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ['This video is gone']]);
    expect(app.happened).toEqual([]);
  });

  it('says so when it could not be asked for', async () => {
    server.climbVideo.mockRejectedValue(new Error('offline'));
    const { result } = notifications();
    result.current(notice('climb_video_hidden'));
    await settled();
    expect([app.opened, app.alerts]).toEqual([[], ["That didn't open"]]);
  });

  it('says so at once when the signal is lost on the way, and opens nothing when it is back', async () => {
    server.climbVideo.mockImplementationOnce(async () => {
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
    // The sheet that is open is not about this tap any more.
    expect([app.opened, app.alerts, app.happened]).toEqual([[], [], []]);
  });

  it.each(LEAVING)('says nothing when the answer fails after %s', async (_what, happens) => {
    let fail = () => {};
    server.climbVideo.mockImplementation(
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
});

describe('a tap on a like on their video', () => {
  const like = (changes?: object) => notice('vote_on_climb_video', { actorCount: 1, ...changes });

  it('opens that video in the player', async () => {
    server.climbVideo.mockResolvedValue(myRow());
    const { result } = notifications();
    result.current(like());
    await settled();
    const video = expect.objectContaining({ id: 'video-1' });
    expect(app.opened).toEqual([expect.objectContaining({ video })]);
    expect(app.opened[0]).not.toHaveProperty('commentsAt');
    expect([app.climbs, app.alerts, app.read]).toEqual([[], [], ['vote_on_climb_video']]);
  });

  it.each<[string, () => void]>([
    ['they deleted it since', () => server.climbVideo.mockResolvedValue(null)],
    [
      'they can’t watch videos right now',
      () => {
        server.climbVideo.mockResolvedValue(null);
        server.climbVideoAccess.mockResolvedValue({ canWatch: false });
      },
    ],
    ['the server can’t be reached', () => server.climbVideo.mockRejectedValue(new Error('offline'))],
  ])('opens the climb, and says nothing, when %s', async (_why, happens) => {
    happens();
    const { result } = notifications();
    result.current(like());
    await settled();
    expect([app.climbs, app.opened, app.alerts]).toEqual([['climb-1'], [], []]);
  });

  it('opens neither when the answer fails after they left the page', async () => {
    let fail = () => {};
    server.climbVideo.mockImplementation(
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
    server.climbVideo.mockResolvedValue(null);
    const { result } = notifications();
    result.current(like());
    result.current(like({ climbUuid: null }));
    await settled();
    expect([app.climbs, app.opened]).toEqual([[], []]);
  });
});

const COMMENTS: [string, GroupedNotification, object][] = [
  [
    'a comment on their video',
    notice('comment_on_climb_video', { actorCount: 1, commentUuid: 'comment-1' }),
    { commentUuid: 'comment-1', parentCommentUuid: null },
  ],
  [
    'a reply to what they wrote',
    notice('comment_reply', { actorCount: 1, commentUuid: 'reply-1', parentCommentUuid: 'comment-1' }),
    { commentUuid: 'reply-1', parentCommentUuid: 'comment-1' },
  ],
  [
    'a comment that has gone since',
    notice('comment_on_climb_video', { actorCount: 1 }),
    { commentUuid: null, parentCommentUuid: null },
  ],
];

describe('a tap on a notice about a comment', () => {
  it.each(COMMENTS)('opens the video at %s', async (_what, row, commentsAt) => {
    server.climbVideo.mockResolvedValue(myRow());
    const { result } = notifications();
    result.current(row);
    await settled();
    expect(server.climbVideo).toHaveBeenCalledWith('video-1');
    expect(app.opened).toEqual([
      expect.objectContaining({ video: expect.objectContaining({ id: 'video-1' }), commentsAt }),
    ]);
    expect(app.opened[0]).not.toHaveProperty('whyFirst');
    expect([app.climbs, app.pushed, app.alerts, app.read]).toEqual([[], [], [], [row.uuid]]);
  });

  it.each([
    ['is gone, or not for them to see', null],
    ['was taken down', DOWN],
    ['is still being prepared again', myRow({ state: 'PROCESSING' })],
  ])('says it is gone and opens nothing when the video %s', async (_why, row) => {
    server.climbVideo.mockResolvedValue(row);
    for (const [, notification] of COMMENTS) {
      Object.assign(app, { alerts: [], bodies: [] });
      const { result, unmount } = notifications();
      result.current(notification);
      await settled();
      expect([app.opened, app.climbs, app.pushed, app.happened]).toEqual([[], [], [], []]);
      expect([app.alerts, app.bodies]).toEqual([
        ['This video is gone'],
        ["It was deleted or taken down, or you can't see it any more."],
      ]);
      unmount();
    }
  });

  it('never opens a video for a reply about something else', async () => {
    const { result } = notifications();
    result.current(notice('comment_reply', { entityType: 'climb', entityId: 'climb-1', actorCount: 1 }));
    await settled();
    expect([server.climbVideo.mock.calls, app.opened]).toEqual([[], []]);
  });
});

describe('a tap on what became of a report', () => {
  it('opens the climb and never the video, which they do not see any more', async () => {
    const { result } = notifications();
    result.current(notice('climb_video_report_resolved'));
    await settled();
    expect([app.climbs, app.opened, server.climbVideo.mock.calls.length]).toEqual([['climb-1'], [], 0]);
  });

  it('opens nothing when they can not open the climb any more', async () => {
    const { result } = notifications();
    result.current({ ...notice('climb_video_report_resolved'), climbName: null, climbLayoutId: null });
    await settled();
    expect(app.climbs).toEqual([]);
  });
});
