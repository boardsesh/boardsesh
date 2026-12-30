// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionFeedItem } from '@boardsesh/shared-schema';

const { phone } = vi.hoisted(() => ({
  phone: { breaks: new Map<string, () => void>(), opened: [] as unknown[], canWatch: true },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-image', () => ({
  Image: ({ source, onError }: { source: { uri: string }; onError: () => void }) => {
    phone.breaks.set(source.uri, onError);
    return <img alt="" data-testid="picture" data-uri={source.uri} />;
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {}, hapticSelection: () => {} }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: () => {} }) }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ getClimbActions: () => null }) }));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return phone.canWatch;
  },
}));
vi.mock('../../../lib/open-external-link', () => ({ openValidatedUrl: async () => true }));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2h ago' }));
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => phone.opened.push(toWatch) }));
vi.mock('../../climb-actions/ClimbActionsPressable', () => import('../../../../test/climb-menu-stub'));
vi.mock('../../climb-later/ClimbLaterBookmark', () => import('../../../../test/climb-later-bookmark-stub'));
vi.mock('../../climb-later/ClimbLaterBookmarkView', () => ({
  CardClimbWithBookmark: ({ children, bookmark }: { children: ReactNode; bookmark: ReactNode }) => (
    <div data-testid="hero">
      {children}
      {bookmark}
    </div>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid={`icon-${name}`} /> }));
vi.mock('../../Card', () => ({ Card: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => <i data-testid="board" /> }));
vi.mock('../../session/workout/WorkoutHeadlineChip', () => ({ WorkoutHeadlineChip: () => null }));
vi.mock('../AvatarGroup', () => ({ AvatarGroup: () => null }));
vi.mock('../FeedSocialRow', () => ({ FeedSocialRow: () => null }));
vi.mock('../SessionGradeStrip', () => ({ SessionGradeStrip: () => null }));

import { bookmarkProps } from '../../../../test/climb-later-bookmark-stub';
import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow } from '../../../lib/climb-videos/shown-video';
import { styleOf } from '../../video-post/__tests__/fake-native';
import { SessionFeedCard } from '../SessionFeedCard';
import { SESSION_VIDEOS_HEIGHT } from '../SessionVideosView';

const video = (id: string, changes = {}) =>
  row({ id, climbName: `Climb ${id}`, climbUuid: `climb-${id}`, posterUrl: `https://videos/${id}?1`, ...changes });
const THREE = [video('a'), video('b'), video('c')];

const session = (changes: Partial<SessionFeedItem> = {}): SessionFeedItem => ({
  sessionId: 'session-1',
  sessionType: 'party',
  participants: [{ userId: 'kim', displayName: 'Kim', avatarUrl: null, sends: 1, flashes: 0, attempts: 1 }],
  totalSends: 1,
  totalFlashes: 0,
  totalAttempts: 1,
  tickCount: 1,
  gradeDistribution: [],
  boardTypes: ['kilter'],
  hardestGrade: null,
  hardestSend: {
    uuid: 'tick',
    userId: 'kim',
    climbUuid: 'hardest',
    climbName: 'Hardest Send',
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    status: 'send',
    attemptCount: 1,
    isMirror: false,
    isBenchmark: false,
    isNoMatch: false,
    frames: 'p1r1',
    climbedAt: '2026-12-20T10:00:00Z',
  },
  featuredBeta: null,
  socialEntityType: 'session',
  socialEntityId: 'session-1',
  firstTickAt: '2026-12-20T10:00:00Z',
  lastTickAt: '2026-12-20T11:00:00Z',
  upvotes: 0,
  downvotes: 0,
  voteScore: 0,
  commentCount: 0,
  ...changes,
});
const withVideos = (videos: typeof THREE, videoCount = videos.length, changes: Partial<SessionFeedItem> = {}) =>
  session({ videos: videos as SessionFeedItem['videos'], videoCount, ...changes });

const client = new QueryClient();
const pressed = vi.fn();
const noop = () => {};
const card = (item: SessionFeedItem) => (
  <QueryClientProvider client={client}>
    <SessionFeedCard session={item} onOpenComments={noop} onPress={pressed} />
  </QueryClientProvider>
);
const stills = () =>
  within(screen.getByTestId('session-videos'))
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-label'));
const labels = () => stills().map((button) => button.getAttribute('aria-label'));
const words = () => screen.getByTestId('session-videos').textContent;
const pictures = () => screen.queryAllByTestId('picture').map((picture) => picture.getAttribute('data-uri'));

beforeEach(() => {
  phone.breaks.clear();
  phone.opened = [];
  phone.canWatch = true;
  pressed.mockClear();
});
afterEach(() => {
  cleanup();
  goneVideos.clear();
  client.clear();
});

describe("a session's card without videos", () => {
  it.each([
    ['a feed that never asked for them', session()],
    ['no video on its logs', withVideos([], 0)],
  ])('shows the hardest send as before: %s', (_why, item) => {
    render(card(item));
    expect(screen.queryByTestId('session-videos')).toBeNull();
    expect(screen.getByTestId('hero').textContent).toContain('Hardest Send');
  });

  it('is what an app without the video player gets', () => {
    phone.canWatch = false;
    render(card(withVideos(THREE)));
    expect(screen.queryByTestId('session-videos')).toBeNull();
    expect(screen.getByTestId('hero')).toBeTruthy();
  });
});

describe("a session's card with videos", () => {
  it.each([1, 2, 3])('shows a still for each of %i, all masked, at one height', (count) => {
    render(card(withVideos(THREE.slice(0, count))));
    expect(pictures()).toEqual(THREE.slice(0, count).map(({ posterUrl }) => posterUrl));
    expect(screen.getAllByTestId('masked')).toHaveLength(count);
    // The large one only.
    expect(screen.getAllByTestId('icon-play.fill')).toHaveLength(1);
    expect(styleOf(screen.getByTestId('session-videos').firstElementChild).height).toBe(SESSION_VIDEOS_HEIGHT);
    expect(screen.queryByTestId('hero')).toBeNull();
    expect(words()).not.toContain('+');
  });

  it('is as tall before a still is in as after', () => {
    render(card(withVideos([video('a', { posterUrl: null })])));
    expect(pictures()).toEqual([]);
    expect(styleOf(screen.getByTestId('session-videos').firstElementChild).height).toBe(SESSION_VIDEOS_HEIGHT);
  });

  it('counts the ones it has no room for, on the last still and out loud', () => {
    render(card(withVideos(THREE, 7)));
    expect(words()).toContain('+4');
    expect(labels()).toEqual([
      "Play Kim's video of Climb a, V3 · 40°, 12 seconds",
      "Play Kim's video of Climb b, V3 · 40°, 12 seconds",
      "Play Kim's video of Climb c, V3 · 40°, 12 seconds, +4 more videos",
    ]);
  });

  it('says whose it is when it is theirs, or when nobody knows the name', () => {
    render(card(withVideos([video('a', { isMine: true }), video('b', { climber: { id: 'x', displayName: null } })])));
    expect(labels()).toEqual([
      'Play your video of Climb a, V3 · 40°, 12 seconds',
      'Play the video of Climb b, V3 · 40°, 12 seconds',
    ]);
  });

  it('plays the one they tapped, with the others around it, and leaves the session closed', () => {
    render(card(withVideos(THREE)));
    fireEvent.click(stills()[1]);
    expect(phone.opened).toEqual([
      { video: shownRow(THREE[1]), list: { videos: THREE.map(shownRow), from: { kind: 'climber', userId: 'kim' } } },
    ]);
    expect(pressed).not.toHaveBeenCalled();
  });

  it('still opens the session from its own part', () => {
    const item = withVideos(THREE);
    render(card(item));
    fireEvent.click(screen.getByLabelText(/^Kim/));
    expect(pressed).toHaveBeenCalledExactlyOnceWith(item);
    expect(phone.opened).toEqual([]);
  });

  it('saves the climb of the large video', () => {
    render(card(withVideos([video('a', { angle: 25, isMirror: true }), video('b')])));
    expect(bookmarkProps(screen.getByTestId('bookmark'))).toEqual({
      target: { boardType: 'kilter', climbUuid: 'climb-a', angle: 25, isMirror: true },
      source: 'feed',
      climberId: 'kim',
      climbName: 'Climb a',
    });
  });

  it('drops one that was deleted or reported here at once, and the last one gives way to the hardest send', () => {
    render(card(withVideos(THREE.slice(0, 2))));
    act(() => goneVideos.hide(['a']));
    expect(pictures()).toEqual([THREE[1].posterUrl]);
    expect(words()).not.toContain('+');
    act(() => goneVideos.hide(['b']));
    expect(screen.queryByTestId('session-videos')).toBeNull();
    expect(screen.getByTestId('hero')).toBeTruthy();
  });
});

describe('a cell that goes to another session', () => {
  it('shows nothing of the one before, not even that a still did not load', () => {
    const { rerender } = render(card(withVideos(THREE, 9)));
    act(() => phone.breaks.get('https://videos/a?1')?.());
    expect(pictures()).toEqual([THREE[1].posterUrl, THREE[2].posterUrl]);

    rerender(card(withVideos([video('d')], 1, { sessionId: 'session-2' })));
    expect(pictures()).toEqual(['https://videos/d?1']);
    expect(words()).toContain('Climb d');
    expect(words()).not.toContain('+');

    rerender(card(session({ sessionId: 'session-3' })));
    expect(screen.queryByTestId('session-videos')).toBeNull();
    expect(screen.getByTestId('hero')).toBeTruthy();
  });

  it('tries a still again once it has another link', () => {
    const { rerender } = render(card(withVideos([video('a')])));
    act(() => phone.breaks.get('https://videos/a?1')?.());
    expect(pictures()).toEqual([]);
    rerender(card(withVideos([video('a', { posterUrl: 'https://videos/a?2' })])));
    expect(pictures()).toEqual(['https://videos/a?2']);
  });
});
