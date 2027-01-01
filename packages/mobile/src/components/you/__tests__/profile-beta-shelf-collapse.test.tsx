// @vitest-environment jsdom
import type { BetaLink } from '@boardsesh/shared-schema';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const collapse = vi.hoisted(() => ({ expanded: true }));
const videos = vi.hoisted(() => ({
  items: [] as unknown[],
  calls: 0,
  restricted: false,
}));
const opened = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/beta-shelf-collapse', () => ({
  useBetaShelfCollapse: () => ({ expanded: collapse.expanded, toggle: vi.fn(), loaded: true }),
}));
vi.mock('../../climb-videos/use-user-videos', () => ({
  useUserVideos: (_id: string, _limit: number | undefined, restricted: boolean) => {
    videos.restricted = restricted;
    videos.calls += 1;
    return { items: videos.items, isLoading: false, isLoadingMore: false, loadMore: vi.fn() };
  },
}));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ video, size, on, onOpen }: HostedCardProps) =>
    createElement('button', { 'data-size': size, 'data-on': on.page, onClick: () => onOpen(video) }, video.id),
}));
vi.mock('../../video-player/open-video', () => ({ openVideo: opened }));
vi.mock('../../play-drawer/BetaVideoCardView', () => ({ BETA_CARD_COMPACT_HEIGHT: 96 }));
vi.mock('../../play-drawer/BetaVideoCard', () => ({
  BETA_CARD_COMPACT_HEIGHT: 96,
  BetaVideoCard: ({ link }: { link: BetaLink }) =>
    createElement('div', { 'data-testid': 'beta-card', 'data-link': link.link }),
}));
// Mirrors the real wrapper's contract: header always, scroller only when open.
vi.mock('../../HorizontalScrollSection', () => ({
  HorizontalScrollSection: ({
    title,
    items,
    renderItem,
    keyExtractor,
    disclosure,
    actionLabel,
  }: {
    title: string;
    items: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
    disclosure?: { expanded: boolean };
    actionLabel?: string;
  }) =>
    createElement(
      'div',
      null,
      createElement('div', { 'data-testid': 'section-header', 'data-action': actionLabel }, title),
      disclosure?.expanded === false
        ? null
        : createElement(
            'div',
            { 'data-testid': 'shelf-scroll' },
            items.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
          ),
    ),
}));

import { ProfileBetaShelf } from '../ProfileBetaShelf';

type HostedCardProps = {
  video: { id: string };
  size: string;
  on: { page: string };
  onOpen: (video: { id: string }) => void;
};

const linkItem = (link: string) => ({ kind: 'link', key: link, link: { betaLink: { link } } });
const videoItem = (id: string) => ({ kind: 'video', key: id, video: { id, stage: { kind: 'live' } } });

describe('ProfileBetaShelf collapse', () => {
  beforeEach(() => {
    collapse.expanded = true;
    videos.items = [linkItem('https://www.instagram.com/reel/aaa/')];
    videos.calls = 0;
    opened.mockClear();
  });

  it('renders its cards while expanded', () => {
    const { getAllByTestId } = render(createElement(ProfileBetaShelf, { userId: 'user-1' }));
    expect(getAllByTestId('beta-card')).toHaveLength(1);
  });

  it('drops the cards but keeps the header when collapsed', () => {
    collapse.expanded = false;
    const { getByTestId, queryByTestId } = render(createElement(ProfileBetaShelf, { userId: 'user-1' }));

    expect(getByTestId('section-header')).toBeTruthy();
    expect(queryByTestId('shelf-scroll')).toBeNull();
    expect(queryByTestId('beta-card')).toBeNull();
  });

  it('keeps fetching while collapsed so the header survives', () => {
    // Load-bearing: the shelf self-hides when a climber has no beta, so gating
    // the query on `expanded` would strip the header too and leave no way to
    // unfold it. If this ever starts skipping the fetch, that guard is broken.
    collapse.expanded = false;
    render(createElement(ProfileBetaShelf, { userId: 'user-1' }));
    expect(videos.calls).toBeGreaterThan(0);
  });

  it('still hides itself entirely for a climber with no beta', () => {
    // The self-hide predates this change and must survive it — no stray header
    // on profiles that have nothing to show.
    videos.items = [];
    const { queryByTestId } = render(createElement(ProfileBetaShelf, { userId: 'user-1' }));
    expect(queryByTestId('section-header')).toBeNull();
  });

  it('keeps the private profile video restriction when the player opens', () => {
    videos.items = [videoItem('public')];
    const view = render(createElement(ProfileBetaShelf, { userId: 'user-1', restrictedProfile: true }));
    expect(videos.restricted).toBe(true);
    fireEvent.click(view.getByRole('button', { name: 'public' }));
    expect(opened.mock.calls[0][0].list.from).toMatchObject({ userId: 'user-1', restrictedProfile: true });
  });

  it('shows the videos posted here in the same shelf, and opens them in the player', () => {
    videos.items = [videoItem('video-1'), linkItem('https://www.instagram.com/reel/aaa/')];
    const { getByRole, getByTestId } = render(createElement(ProfileBetaShelf, { userId: 'user-1' }));
    const card = getByRole('button', { name: 'video-1' });
    expect([card.getAttribute('data-size'), card.getAttribute('data-on')]).toEqual(['compact', 'climber']);
    expect(getByTestId('shelf-scroll').children).toHaveLength(2);
    fireEvent.click(card);
    expect(opened).toHaveBeenCalledWith({
      video: { id: 'video-1', stage: { kind: 'live' } },
      list: {
        videos: [{ id: 'video-1', stage: { kind: 'live' } }],
        from: { kind: 'climber', userId: 'user-1', pageSize: undefined, restrictedProfile: false },
      },
      source: 'profile',
    });
  });
});
