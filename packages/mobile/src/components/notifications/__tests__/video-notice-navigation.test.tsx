// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupedNotification } from '@boardsesh/shared-schema';

const app = vi.hoisted(() => ({
  account: 1,
  opened: [] as unknown[],
  climbs: [] as string[],
  pushed: [] as unknown[],
  read: [] as string[],
  alerts: [] as string[],
}));
const server = vi.hoisted(() => ({ climbVideos: vi.fn() }));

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
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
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
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => app.opened.push(toWatch) }));

import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { useNotificationNavigation } from '../use-notification-navigation';
import { VIDEO_NOTICE_TYPES, type VideoNoticeType } from '../video-notice';

const notice = (type: VideoNoticeType, changes: object = {}) =>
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

const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
function notifications() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useNotificationNavigation(() => {}), { wrapper });
}

beforeEach(() => {
  Object.assign(app, { account: 1, opened: [], climbs: [], pushed: [], read: [], alerts: [] });
  server.climbVideos.mockReset();
  server.climbVideos.mockResolvedValue([myRow({ removedReason: 'ABUSE', appeal: 'AVAILABLE' })]);
});

describe('a tap on a notice about their own video', () => {
  const OWN = VIDEO_NOTICE_TYPES.filter((type) => type !== 'climb_video_report_resolved');

  it.each(OWN)('%s opens that video as it is now, on the reason when there is one', async (type) => {
    const { result } = notifications();
    result.current(notice(type));
    await settled();
    expect(server.climbVideos).toHaveBeenCalledWith('kilter', 'climb-1');
    expect(app.opened).toEqual([
      {
        video: expect.objectContaining({ id: 'video-1', stage: expect.objectContaining({ because: 'ABUSE' }) }),
        whyFirst: true,
      },
    ]);
    expect([app.climbs, app.pushed, app.read]).toEqual([[], [], [type]]);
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

  it.each([
    [
      'they tapped another row',
      ({ result }: ReturnType<typeof notifications>) => result.current(notice('climb_video_report_resolved')),
    ],
    ['they left the page', ({ unmount }: ReturnType<typeof notifications>) => unmount()],
    ['they signed out', () => void (app.account = 2)],
  ])('opens nothing any more after %s', async (_what, happens) => {
    const page = notifications();
    page.result.current(notice('climb_video_hidden'));
    act(() => happens(page));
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

describe('a tap on what became of a report', () => {
  it('opens the climb and never the video, which they do not see any more', async () => {
    const { result } = notifications();
    result.current(notice('climb_video_report_resolved'));
    await settled();
    expect([app.climbs, app.opened, server.climbVideos.mock.calls.length]).toEqual([['climb-1'], [], 0]);
  });
});
