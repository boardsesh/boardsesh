// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VideoFeed } from '../../climb-videos/use-video-feed';

type Video = {
  climbName: string | null;
  boardType: string;
  layoutId: number | null;
  betaLink: { link: string; climb_uuid: string | null; angle: number | null };
};

const state = vi.hoisted(() => ({
  calls: [] as Array<[number, string | null, number | null, boolean]>,
  query: {
    data: undefined as Video[] | undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  },
  offline: { isBlocked: false, reason: null as string | null },
}));
const linkGrades = vi.hoisted(() => ({ known: new Map<string, string>() }));
const openClimb = vi.hoisted(() => vi.fn());
const posted = vi.hoisted(() => ({
  asked: [] as unknown[][],
  /** What there is of videos posted here. Null is no feed on Home. */
  feed: null as VideoFeed | null,
  isWaiting: false,
  openVideo: vi.fn(),
}));
type ItemLayout = { length: number; offset: number; index: number };
const list = vi.hoisted(() => ({
  getItemLayout: null as ((data: unknown, index: number) => ItemLayout) | null,
}));

vi.mock('react-native', () => ({
  Image: { getSize: (_uri: string, found: () => void) => found() },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children, testID, style }: { children?: ReactNode; testID?: string; style?: unknown }) =>
    createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(style) }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
    getItemLayout,
  }: {
    data: Video[];
    renderItem: (entry: { item: Video; index: number }) => ReactNode;
    keyExtractor: (item: Video) => string;
    getItemLayout: (data: unknown, index: number) => ItemLayout;
  }) => {
    list.getItemLayout = getItemLayout;
    return createElement(
      'ul',
      { 'data-testid': 'beta-list' },
      ...data.map((item, index) => createElement('li', { key: keyExtractor(item) }, renderItem({ item, index }))),
    );
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));
vi.mock('@boardsesh/shared-schema', () => ({ betaLinkIdentity: (link: string) => link }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children) }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    style,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    style?: unknown;
  }) =>
    createElement(
      'button',
      { onClick: onPress, disabled, 'aria-label': accessibilityLabel, 'data-style': JSON.stringify(style) },
      children,
    ),
}));
vi.mock('../../climb-videos/VideoCardFace', () => ({ videoCardSize: () => ({ width: 130, height: 231 }) }));
vi.mock('../../profile/ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('b', null, grade),
}));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty }),
}));
vi.mock('../../play-drawer/BetaVideoCard', () => ({
  BetaVideoCard: ({ link }: { link: { link: string } }) => createElement('a', { href: link.link }, 'video'),
}));
vi.mock('../../climb-videos/use-video-feed', () => ({
  useVideoFeed: (...asked: unknown[]) => {
    posted.asked.push(asked);
    return { isOpen: posted.feed !== null, isKnown: !posted.isWaiting, feed: posted.feed, isWaiting: posted.isWaiting };
  },
}));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ video, onOpen }: { video: ShownVideo; onOpen: (video: ShownVideo) => void }) =>
    createElement('button', { onClick: () => onOpen(video) }, `watch ${video.id}`),
}));
vi.mock('../../../dev/stories/VideoPageScene', () => ({ useAllThere: () => () => {} }));
vi.mock('../../../providers/toast-provider', () => ({
  ToastProvider: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('../Home.stories', () => ({ HomeStory: ({ sections }: { sections: ReactNode }) => sections }));
vi.mock('../../video-player/open-video', () => ({ openVideo: posted.openVideo }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useRecentBetaLinks: (limit: number, boardType: string | null, layoutId: number | null, enabled: boolean) => {
    state.calls.push([limit, boardType, layoutId, enabled]);
    return state.query;
  },
}));
vi.mock('../use-link-grades', () => ({ useLinkGrades: () => linkGrades.known }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: openClimb }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => state.offline }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos, linkId } from '../../../lib/climb-videos/gone-videos';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import stories from '../HomeBeta.stories';
import { HomeBetaSection } from '../HomeBetaSection';
import { LINKS_WAIT_MS } from '../use-links-first';
import { refreshFreshBeta } from '../../../lib/climb-videos/refresh-fresh-beta';

const VIDEO: Video = {
  climbName: 'Slab Dog',
  boardType: 'kilter',
  layoutId: 1,
  betaLink: { link: 'https://www.instagram.com/p/abc', climb_uuid: 'climb-1', angle: 40 },
};

beforeEach(() => {
  state.calls = [];
  state.query = { data: undefined, isPending: false, isError: false, refetch: vi.fn() };
  state.offline = { isBlocked: false, reason: null };
  openClimb.mockClear();
  linkGrades.known = new Map();
  Object.assign(posted, { asked: [], feed: null, isWaiting: false });
  posted.openVideo.mockClear();
  list.getItemLayout = null;
});

afterEach(() => {
  cleanup();
  goneVideos.clear();
});

describe('HomeBetaSection', () => {
  it("asks for one page of the selected board's layout, and says so in its title", () => {
    state.query.data = [VIDEO];
    render(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, enabled: true }));
    expect(state.calls.at(-1)).toEqual([20, 'kilter', 1, true]);
    expect(screen.getByText('mobile.home.sections.beta.titleNamed {"board":"Kilter"}')).toBeTruthy();
    expect(screen.getByTestId('beta-list').children).toHaveLength(1);
  });

  it('is every board, with the plain title, when Home has no board', () => {
    state.query.data = [VIDEO];
    render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    expect(state.calls.at(-1)).toEqual([20, null, null, true]);
    expect(screen.getByText('mobile.home.sections.beta.title')).toBeTruthy();
  });

  it('places each card after the shelf inset, one card and gap apart', () => {
    state.query.data = [VIDEO];
    render(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, enabled: true }));
    const getItemLayout = list.getItemLayout;
    if (!getItemLayout) {
      throw new Error('the shelf gave no item layout');
    }
    // 16 of inset, then 130 of card and 12 of gap per step.
    expect(getItemLayout(null, 0)).toEqual({ length: 142, offset: 16, index: 0 });
    expect(getItemLayout(null, 2)).toEqual({ length: 142, offset: 300, index: 2 });
  });

  it('opens the climb under a card in the player', () => {
    state.query.data = [VIDEO];
    render(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, enabled: true }));
    fireEvent.click(screen.getByRole('button', { name: /openClimb \{"climb":"Slab Dog"\}/ }));
    expect(openClimb).toHaveBeenCalledWith(
      { kind: 'ref', climbUuid: 'climb-1', boardType: 'kilter', layoutId: 1, angle: 40 },
      expect.anything(),
    );
  });

  it('has the grade of a linked climb once it is known, on the card and in its label', () => {
    state.query.data = [VIDEO];
    linkGrades.known = new Map([['kilter climb-1 40', '6c/V5']]);
    render(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, enabled: true }));
    expect(screen.getByText('6c/V5')).toBeTruthy();
    expect(screen.getByRole('button', { name: /openClimb .*, 6c\/V5/ })).toBeTruthy();
  });

  it('loses a link that was reported on its climb, and says there is nothing once that was the only one', () => {
    const elsewhere = { ...VIDEO, betaLink: { ...VIDEO.betaLink, climb_uuid: 'climb-2' } };
    state.query.data = [VIDEO];
    const { rerender } = render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    act(() => goneVideos.hide([linkId({ climb_uuid: 'climb-1', link: VIDEO.betaLink.link })]));
    expect(screen.queryByTestId('beta-list')).toBeNull();
    expect(screen.getByText('mobile.home.sections.beta.empty')).toBeTruthy();
    state.query = { ...state.query, data: [elsewhere] };
    rerender(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: null, enabled: true }));
    expect(screen.getByTestId('beta-list').children).toHaveLength(1);
  });

  it('holds a skeleton, and asks for nothing, until the scope settles', () => {
    state.query.isPending = true;
    render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: false }));
    expect(state.calls.at(-1)?.[3]).toBe(false);
    expect(screen.queryByTestId('beta-list')).toBeNull();
  });

  it('is as high as the cards that come, so nothing under it moves', () => {
    const styleOf = (element: Element | null | undefined) => JSON.parse(element?.getAttribute('data-style') ?? '{}');
    state.query.data = [VIDEO];
    const { unmount } = render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    const name = screen.getByRole('button', { name: /openClimb/ });
    const height = 231 + styleOf(name.parentElement).gap + styleOf(name).minHeight;
    unmount();
    state.query = { ...state.query, data: undefined, isPending: true };
    render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    const [skeleton] = Array.from(document.querySelectorAll('[data-style]')).filter(
      (element) => element.children.length === 3,
    );
    expect(styleOf(skeleton).height).toBe(height);
  });

  it('says there is no signal instead of a list, offline', () => {
    state.offline = { isBlocked: true, reason: 'offline' };
    render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    expect(screen.getByText('mobile.home.sections.beta.offline')).toBeTruthy();
    expect(screen.queryByText('actions.retry')).toBeNull();
  });

  it('offers Retry when the server fails, and an empty line when there is nothing', () => {
    state.query.isError = true;
    const { unmount } = render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    expect(screen.getByText('mobile.home.sections.beta.error')).toBeTruthy();
    fireEvent.click(screen.getByText('actions.retry'));
    expect(state.query.refetch).toHaveBeenCalledTimes(1);
    unmount();
    state.query = { data: [], isPending: false, isError: false, refetch: vi.fn() };
    render(createElement(HomeBetaSection, { boardType: null, layoutId: null, enabled: true }));
    expect(screen.getByText('mobile.home.sections.beta.empty')).toBeTruthy();
  });
});

describe('HomeBetaSection where there is a feed of videos posted here', () => {
  const board = { boardName: 'kilter', layoutId: 1, angle: 40 };
  const feedOf = (...ids: string[]): VideoFeed => ({
    videos: ids.map((id) => shownRow(row({ id, climbUuid: `climb of ${id}`, layoutId: 1 }))),
    feed: { board, reasons: new Map(), after: 'next', hasMore: true },
  });
  const show = () =>
    render(createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, angle: 40, enabled: true }));
  const WATCH_ALL = 'mobile.home.sections.beta.watchAll';
  const cards = () =>
    Array.from(screen.getByTestId('beta-list').children, (card) => card.querySelector('button, a')?.textContent);

  it('leads with those, and the links come after them', () => {
    posted.feed = feedOf('one', 'two');
    state.query.data = [VIDEO];
    show();
    expect(posted.asked.at(-1)).toEqual([{ boardType: 'kilter', layoutId: 1, angle: 40 }, true]);
    expect(cards()).toEqual(['watch one', 'watch two', 'video']);
  });

  it('opens the player on the whole feed, from Watch all at its start and from a card at that one', () => {
    posted.feed = feedOf('one', 'two');
    show();
    const [first, second] = posted.feed.videos;
    const list = { videos: posted.feed.videos, from: { kind: 'feed', feed: posted.feed.feed } };
    fireEvent.click(screen.getByText(WATCH_ALL));
    fireEvent.click(screen.getByText('watch two'));
    expect(posted.openVideo.mock.calls.map(([opened]) => opened)).toEqual([
      expect.objectContaining({ video: first, list }),
      expect.objectContaining({ video: second, list }),
    ]);
  });

  it('opens the climb under a card', () => {
    posted.feed = feedOf('one');
    show();
    fireEvent.click(screen.getByRole('button', { name: /openClimb .*Floats Your Boat/ }));
    expect(openClimb.mock.calls[0]?.[0]).toEqual({
      kind: 'ref',
      climbUuid: 'climb of one',
      boardType: 'kilter',
      layoutId: 1,
      angle: 40,
    });
  });

  it('shows them without waiting for the links, and also when those fail', () => {
    posted.feed = feedOf('one');
    state.query.isPending = true;
    const { unmount } = show();
    expect(cards()).toEqual(['watch one']);
    unmount();
    state.query = { ...state.query, isPending: false, isError: true };
    show();
    expect(cards()).toEqual(['watch one']);
  });

  it('names the type of board and not their layout, because the videos are of every layout', () => {
    posted.feed = feedOf('one');
    show();
    expect(screen.getByText('mobile.home.sections.beta.titleNamed {"board":"Kilter"}')).toBeTruthy();
  });

  it('writes the grade, the climber, the angle, the likes and the replies under a card', () => {
    const video = row({ id: 'one', difficulty: '6c/V5', angle: 40, likeCount: 12, commentCount: 3 });
    posted.feed = { ...feedOf(), videos: [shownRow(video)] };
    show();
    const caption = screen.getByRole('button', { name: /openClimb/ });
    expect(caption.getAttribute('aria-label')).toContain('6c/V5');
    expect(caption.textContent).toContain('compare.angle {"angle":40}');
    expect(caption.textContent).toContain(
      'mobile.home.sections.beta.likes {"count":12} · mobile.home.sections.beta.replies {"count":3}',
    );
  });

  it('leaves the likes and replies out when there are none', () => {
    posted.feed = feedOf('one');
    show();
    expect(screen.getByRole('button', { name: /openClimb/ }).textContent).not.toMatch(/beta\.(likes|replies)/);
  });

  describe('that comes after the links', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      posted.isWaiting = true;
      state.query.data = [VIDEO];
    });
    afterEach(() => void vi.useRealTimers());
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    const section = (angle = 40) =>
      createElement(HomeBetaSection, { boardType: 'kilter', layoutId: 1, angle, enabled: true });
    const arrives = () => Object.assign(posted, { isWaiting: false, feed: feedOf('one') });
    /** The shelf is a memo, so it takes something it listens to. */
    const redraws = () => act(() => goneVideos.hide(['nobody']));

    it('leads when it is quick, and the links wait that long', () => {
      render(section());
      wait(LINKS_WAIT_MS - 1);
      expect(screen.queryByTestId('beta-list')).toBeNull();
      arrives();
      redraws();
      wait(LINKS_WAIT_MS);
      expect(cards()).toEqual(['watch one', 'video']);
    });

    it('goes behind the links when they are on screen by then, until the board changes', () => {
      const { rerender } = render(section());
      wait(LINKS_WAIT_MS);
      expect(cards()).toEqual(['video']);
      arrives();
      redraws();
      expect(cards()).toEqual(['video', 'watch one']);
      expect(screen.getByText(WATCH_ALL)).toBeTruthy();
      rerender(section(55));
      expect(cards()).toEqual(['watch one', 'video']);
      // Also when they come back: those links went out of sight.
      rerender(section());
      expect(cards()).toEqual(['watch one', 'video']);
    });

    it('goes in front of them after a pull to refresh', async () => {
      render(section());
      wait(LINKS_WAIT_MS);
      arrives();
      redraws();
      expect(cards()).toEqual(['video', 'watch one']);
      await act(() => refreshFreshBeta({ invalidateQueries: async () => {} }));
      expect(cards()).toEqual(['watch one', 'video']);
    });

    it('is waited for again after a pull, and not for longer than the first time', async () => {
      render(section());
      wait(LINKS_WAIT_MS);
      await act(() => refreshFreshBeta({ invalidateQueries: async () => {} }));
      wait(LINKS_WAIT_MS - 1);
      expect(screen.queryByTestId('beta-list')).toBeNull();
      wait(1);
      expect(cards()).toEqual(['video']);
    });

    it('goes behind them as well after a first try that failed', () => {
      posted.isWaiting = false;
      render(section());
      expect(cards()).toEqual(['video']);
      arrives();
      redraws();
      expect(cards()).toEqual(['video', 'watch one']);
    });
  });

  it.each([
    ['there is no feed', () => null],
    ['the feed has nothing for them', () => feedOf()],
  ])('is only the links, without Watch all, when %s', (_when, feed) => {
    posted.feed = feed();
    state.query.data = [VIDEO];
    show();
    expect(cards()).toEqual(['video']);
    expect(screen.queryByText(WATCH_ALL)).toBeNull();
  });

  it.each([
    ['onHome', ['watch story-one', 'watch story-two', 'watch story-three', 'watch story-four']],
    ['withLinks', ['watch story-one', 'video']],
  ])('has the story %s', (key, shown) => {
    render(stories.stories[key].render({ onReady: () => {}, onError: () => {} }));
    expect([cards(), screen.queryByText(WATCH_ALL) !== null]).toEqual([shown, true]);
  });
});
