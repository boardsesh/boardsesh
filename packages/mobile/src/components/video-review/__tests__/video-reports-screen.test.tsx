// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoReviewItem } from '../../../lib/video-post/climb-video-report-requests';

const app = vi.hoisted(() => ({
  isAdmin: true,
  isAsking: false,
  isOffline: false,
  told: [] as string[],
  asked: [] as { title: string; message?: string }[],
  answer: true,
  opened: [] as unknown[],
  reported: 0,
}));
const server = vi.hoisted(() => ({
  climbVideoReports: vi.fn(),
  climbVideoPostingStops: vi.fn(),
  resolveClimbVideoReports: vi.fn(),
  setClimbVideoPosting: vi.fn(),
}));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const RefreshControl = ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>pull</button>;
  return { ...reactNative, RefreshControl };
});
vi.mock('posthog-react-native', () => ({ PostHogMaskView: 'div' }));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: ({ data }: { data?: unknown }) => ({
    isBlocked: app.isOffline && !data,
    reason: app.isOffline ? 'offline' : null,
  }),
}));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => (app.reported += 1) }));
vi.mock('../../../lib/graphql/hooks/use-is-admin', () => ({
  useIsAdmin: () => ({ isAdmin: app.isAdmin, isLoading: app.isAsking }),
}));
vi.mock('../../../lib/video-post/climb-video-report-requests', () => server);
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (question: { title: string }) => {
    app.asked.push(question);
    return app.answer;
  },
  useChoose:
    () =>
    async ({ title }: { title: string }) =>
      void app.told.push(title),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ onOpen }: { onOpen: () => void }) => <button onClick={onOpen}>watch</button>,
}));
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => app.opened.push(toWatch) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ListRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ListRow);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason }: { reason: string }) => <p>{`placard: ${reason}`}</p>,
}));
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { reviewItem, videoReport } from '../../../dev/fixtures/video-reviews';
import { climbVideosKey } from '../../../lib/climb-videos/video-lists';
import {
  decideOn,
  onItsWay,
  pageOf,
  refused,
  settled,
  sheet,
  tap,
  text,
} from '../../moderation/__tests__/queue-on-screen';
import { VideoReportsScreen } from '../VideoReportsScreen';

const LIST = climbVideosKey(1, 'kilter', 'story-climb');
const LINKS = { hlsUrl: 'https://videos/one.m3u8', mp4Url: '', posterUrl: '', expiresAt: '2099-01-01T00:00:00.000Z' };
const inQueue = (...given: Parameters<typeof reviewItem>): ClimbVideoReviewItem => ({
  ...reviewItem(...given),
  playback: LINKS,
});
let client = new QueryClient();

async function open() {
  render(
    <QueryClientProvider client={client}>
      <VideoReportsScreen />
    </QueryClientProvider>,
  );
  await settled();
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isAdmin: true,
    isAsking: false,
    isOffline: false,
    told: [],
    asked: [],
    answer: true,
    opened: [],
    reported: 0,
  });
  server.climbVideoReports.mockResolvedValue(pageOf([inQueue()]));
  server.climbVideoPostingStops.mockResolvedValue([]);
  server.resolveClimbVideoReports.mockResolvedValue(true);
  server.setClimbVideoPosting.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(LIST, []);
});
afterEach(cleanup);

describe('who sees the queue', () => {
  it('is only an admin, and nobody else asks the server for it', async () => {
    app.isAdmin = false;
    await open();
    expect(text()).toBe('Only admins can see this.');
    expect([server.climbVideoReports, server.climbVideoPostingStops].map(({ mock }) => mock.calls.length)).toEqual([
      0, 0,
    ]);
  });

  it('is decided before anything is said', async () => {
    Object.assign(app, { isAdmin: false, isAsking: true });
    await open();
    expect(screen.getByRole('progressbar')).toBeDefined();
    expect(text()).toBe('');
  });
});

describe('a video in the queue', () => {
  it('has what was reported, by whom and what they wrote', async () => {
    server.climbVideoReports.mockResolvedValue(
      pageOf([
        inQueue({ reports: [videoReport({ note: 'I never said yes.' }), videoReport({ id: '2', reporter: null })] }),
      ]),
    );
    await open();
    expect(text()).toContain('Hidden while we check');
    expect(text()).toContain('2 reports');
    expect(text()).toContain('I’m in it and didn’t agreeI never said yes.Kim');
    expect(text()).toContain('Deleted account');
  });

  it('says what was done about the ones that were answered', async () => {
    const reports = [videoReport(), videoReport({ id: '2', reason: 'ABUSE', outcome: 'LEAVE_UP' })];
    server.climbVideoReports.mockResolvedValue(pageOf([inQueue({ reports })]));
    await open();
    expect(text()).toMatch(/Nudity, hate or abuseKim · [^·]+ · Left up/);
    expect(text().match(/Left up/g)).toHaveLength(1);
  });

  it('plays from the links of the queue, which are not in the query cache', async () => {
    await open();
    await tap('watch');
    const [toWatch] = app.opened as { video: object; review: { askForLinks: (id: string) => Promise<unknown> } }[];
    // As it is on the climb, and as nobody's own: the player has nothing of the climber's to offer.
    expect(toWatch.video).toMatchObject({ isMine: false, stage: { kind: 'live' } });
    expect(await toWatch.review.askForLinks('video-1')).toEqual(LINKS);
    const cached = client
      .getQueryCache()
      .getAll()
      .map(({ state }) => state.data);
    expect(JSON.stringify(cached)).not.toContain('m3u8');
  });

  it('asks what to tell its climber before it is taken down', async () => {
    await open();
    await tap('Take down');
    expect(server.resolveClimbVideoReports).not.toHaveBeenCalled();
    expect(text()).toContain('What do we tell Morgan?');
    expect(sheet().getByRole('radio', { checked: true }).textContent).toBe('Someone in it didn’t agree.');
    fireEvent.click(sheet().getByRole('radio', { name: 'It breaks the rules for videos.' }));
    await tap('Take down', sheet());
    // The revision they saw goes back with it.
    expect(server.resolveClimbVideoReports).toHaveBeenCalledWith('video-1', 'TAKE_DOWN', 4, 'OTHER');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(text()).toBe('pullNo videos waitingscroll to the end');
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
  });

  it('can’t be decided on without a connection', async () => {
    app.isOffline = true;
    await open();
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole<HTMLButtonElement>('button');
    expect(choices.map(({ disabled }) => disabled)).toEqual([true, true, true]);
  });

  it('goes back up at once', async () => {
    await open();
    await tap('Put it back up');
    expect(server.resolveClimbVideoReports).toHaveBeenCalledWith('video-1', 'LEAVE_UP', 4, null);
    expect(text()).toContain('No videos waiting');
  });

  it('can only be closed once the owner of its Spraywall took it off', async () => {
    server.climbVideoReports.mockResolvedValue(pageOf([inQueue({ video: { removedReason: 'WALL_OWNER' } })]));
    await open();
    const choices = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole('button');
    expect(choices.map((each) => each.textContent)).toEqual(['Close the reports', 'Stop Morgan posting']);
  });

  it('has to be looked at again when something new came in', async () => {
    server.resolveClimbVideoReports.mockRejectedValue(refused('CLIMB_VIDEO_REVIEW_CHANGED'));
    await open();
    server.climbVideoReports.mockResolvedValue(pageOf([inQueue({ revision: 5, waitingReports: 7 })]));
    await tap('Put it back up');
    expect(text()).toContain('Something new came in. Look again, then decide.');
    expect(text()).toContain('7 reports');
    server.resolveClimbVideoReports.mockResolvedValue(true);
    await tap('Put it back up');
    expect(server.resolveClimbVideoReports).toHaveBeenLastCalledWith('video-1', 'LEAVE_UP', 5, null);
  });

  it('leaves the queue when its climber deleted it meanwhile', async () => {
    server.resolveClimbVideoReports.mockRejectedValue(refused('CLIMB_VIDEO_UNAVAILABLE'));
    await open();
    await tap('Put it back up');
    expect([app.told, app.reported]).toEqual([['The climber deleted this video.'], 0]);
    expect(text()).toContain('No videos waiting');
  });

  it('keeps the sheet open when it did not save', async () => {
    server.resolveClimbVideoReports.mockRejectedValue(new Error('offline'));
    await open();
    await tap('Take down');
    await tap('Take down', sheet());
    expect(sheet().getByText('That didn’t save. Try again.')).toBeDefined();
    expect(app.reported).toBe(1);
  });
});

describe('the queue', () => {
  it('has one card for a video that is on two pages, and asks for one page at a time', async () => {
    server.climbVideoReports.mockResolvedValueOnce(pageOf([inQueue()], 'next'));
    server.climbVideoReports.mockResolvedValueOnce(pageOf([inQueue(), inQueue({ video: { id: 'video-2' } })]));
    await open();
    await tap('scroll to the end');
    expect(server.climbVideoReports.mock.calls.map(([, cursor]) => cursor)).toEqual([null, 'next']);
    expect(screen.getAllByRole('button', { name: 'watch' })).toHaveLength(2);
    await tap('scroll to the end');
    expect(server.climbVideoReports).toHaveBeenCalledTimes(2);
  });

  it('does not get an answered video back with the page that was on its way', async () => {
    const others = pageOf([inQueue({ video: { id: 'video-2' } })]);
    server.climbVideoReports.mockResolvedValueOnce(pageOf([inQueue()], 'next'));
    await open();
    const late = onItsWay<object>();
    server.climbVideoReports.mockReturnValueOnce(late.answer);
    server.climbVideoReports.mockResolvedValue(others);
    await tap('scroll to the end');
    await decideOn(0, 'Put it back up');
    await late.arrive(others);
    expect(screen.getAllByRole('button', { name: 'watch' })).toHaveLength(1);
    expect(server.climbVideoReports.mock.calls.map(([, cursor]) => cursor)).toEqual([null, 'next', 'next']);
  });

  it('goes on to the next page once every video on this one was answered', async () => {
    server.climbVideoReports.mockResolvedValueOnce(pageOf([inQueue()], 'next'));
    await open();
    const next = onItsWay<object>();
    server.climbVideoReports.mockReturnValueOnce(next.answer);
    await decideOn(0, 'Put it back up');
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(text()).not.toContain('No videos waiting');
    await next.arrive(pageOf([inQueue({ video: { id: 'video-2' } })]));
    expect(screen.getAllByRole('button', { name: 'watch' })).toHaveLength(1);
    expect(server.climbVideoReports.mock.calls.map(([, cursor]) => cursor)).toEqual([null, 'next']);
  });

  it('is asked for again with who can’t post on a pull', async () => {
    await open();
    await tap('pull');
    expect(server.climbVideoReports).toHaveBeenCalledTimes(2);
    expect(server.climbVideoPostingStops).toHaveBeenCalledTimes(2);
  });

  it('can be asked for again when it did not load', async () => {
    server.climbVideoReports.mockRejectedValueOnce(new Error('broken'));
    await open();
    expect(text()).toContain('The reports didn’t load.');
    await tap('Try again');
    expect(screen.getByRole('button', { name: 'watch' })).toBeDefined();
  });

  it('does not wait for who can’t post when it is asked for again', async () => {
    server.climbVideoReports.mockRejectedValueOnce(new Error('broken'));
    server.climbVideoPostingStops.mockReturnValue(onItsWay().answer);
    await open();
    await tap('Try again');
    expect(screen.getByRole('button', { name: 'watch' })).toBeDefined();
    await tap('pull');
    await tap('pull');
    expect(server.climbVideoReports).toHaveBeenCalledTimes(4);
  });
});

describe('climbers who can’t post', () => {
  it('are stopped after a question, and listed', async () => {
    await open();
    await tap('Stop Morgan posting');
    expect(app.asked).toEqual([
      expect.objectContaining({ title: 'Stop Morgan posting?', message: 'Videos and comments that are up stay up.' }),
    ]);
    expect(server.setClimbVideoPosting).toHaveBeenCalledWith('morgan', false);
    expect(text()).toContain('Morgan can’t post videos');
    expect(screen.getAllByRole('button', { name: 'Let Morgan post' })).toHaveLength(2);
  });

  it('stay as they are when the admin thinks better of it', async () => {
    app.answer = false;
    await open();
    await tap('Stop Morgan posting');
    expect(server.setClimbVideoPosting).not.toHaveBeenCalled();
  });

  it('can post again from the list, also with an empty queue', async () => {
    server.climbVideoReports.mockResolvedValue(pageOf([]));
    const climber = { id: 'robin', displayName: 'Robin', avatarUrl: null };
    server.climbVideoPostingStops.mockResolvedValue([{ climber, stoppedAt: '2026-12-20T10:00:00.000Z' }]);
    await open();
    await tap('Let Robin post');
    expect(server.setClimbVideoPosting).toHaveBeenCalledWith('robin', true);
    expect([app.asked, text().includes('Robin')]).toEqual([[], false]);
  });

  it('come a page at a time, and nobody is skipped after one of them can post again', async () => {
    let stopped = Array.from({ length: 30 }, (_none, index) => ({
      climber: { id: `climber-${index}`, displayName: `Climber ${index}`, avatarUrl: null },
      stoppedAt: '2026-12-20T10:00:00.000Z',
    }));
    server.climbVideoPostingStops.mockImplementation(async (limit: number, offset: number) =>
      stopped.slice(offset, offset + limit),
    );
    server.setClimbVideoPosting.mockImplementation(async (id: string) => {
      stopped = stopped.filter(({ climber }) => climber.id !== id);
      return true;
    });
    // By label: to look for a role, every row is measured, and that is slow with this many.
    const listed = () => screen.getAllByLabelText(/^Let Climber \d+ post$/).length;
    await open();
    expect(listed()).toBe(25);
    fireEvent.click(screen.getByLabelText('Let Climber 3 post'));
    await settled();
    expect(listed()).toBe(24);
    await tap('Show more');
    expect(listed()).toBe(29);
    expect(screen.getByLabelText('Let Climber 25 post')).toBeTruthy();
    expect(text()).not.toContain('Show more');
  });
});
