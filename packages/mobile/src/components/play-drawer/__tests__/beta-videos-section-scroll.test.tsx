// @vitest-environment jsdom
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLink, Climb } from '@boardsesh/shared-schema';

// Regression guard for the Android nested-scroll fix (issue #3506): the play
// drawer's outer scroll is a react-native-gesture-handler ScrollView, so the
// horizontal beta strip must scroll with RNGH's lists too — a plain
// react-native ScrollView isn't in RNGH's gesture tree and Android's outer scroll
// swallows its horizontal pans. Two distinct stubs let us assert which module the
// strip came from, so a refactor back to the RN ScrollView fails here.
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, style, onLayout }: ViewProps) =>
    createElement(
      'div',
      {
        'data-style': JSON.stringify(Object.assign({}, ...[style].flat())),
        ref: (row: Element | null) => void (row && onLayout && here.rows.set(row, onLayout)),
      },
      children,
    ),
  Pressable: ({ children, onPress, accessibilityLabel }: PressableProps) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
  ScrollView: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-testid': 'rn-scroll' }, children),
  useWindowDimensions: () => ({ fontScale: 1 }),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
  },
}));

vi.mock('react-native-gesture-handler', () => ({
  ScrollView: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-testid': 'rngh-scroll' }, children),
  FlatList: ({ data, renderItem, keyExtractor }: ListProps) =>
    createElement(
      'div',
      { 'data-testid': 'rngh-scroll' },
      data.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
    ),
}));
type ViewProps = { children?: ReactNode; style?: object; onLayout?: (event: LayoutEvent) => void };
type LayoutEvent = { nativeEvent: { layout: { height: number } } };
type ListProps = {
  data: unknown[];
  renderItem: (row: { item: unknown }) => ReactNode;
  keyExtractor: (item: unknown) => string;
};

const betaLinks = vi.hoisted(() => ({
  data: undefined as BetaLink[] | undefined,
  isLoading: false,
  isError: false,
  isRefetching: false,
}));

type PressableProps = { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string };
const here = vi.hoisted(() => ({
  posts: [] as unknown[],
  addVideo: null as { press: () => void; isPicking: boolean } | null,
  access: { canWatch: true, postingStopped: false },
  opened: [] as unknown[],
  /** The rows that ask the phone how tall they are. */
  rows: new Map<Element, (event: LayoutEvent) => void>(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({
  useHostedOnClimb: () => ({
    rows: [],
    canWatch: false,
    isWaiting: false,
    isKnown: true,
    isError: false,
    isRefetching: false,
  }),
}));
vi.mock('../../climb-videos/use-add-video', () => ({ useAddVideo: () => here.addVideo }));
vi.mock('../../climb-videos/HostedVideoCard', () => ({
  HostedVideoCard: ({ video, onOpen }: { video: { id: string }; onOpen: (video: unknown) => void }) =>
    createElement('button', { onClick: () => onOpen(video) }, video.id),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => here.posts, videoPostActions: {} }));
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => here.opened.push(toWatch) }));
vi.mock('../../video-post/ReelLinkLine', () => ({ ReelLinkLine: () => createElement('p', null, 'the reel link') }));
vi.mock('../../video-post/use-climb-video-access', () => ({ useClimbVideoAccess: () => here.access }));
vi.mock('@boardsesh/shared-schema', () => ({ betaLinkIdentity: (url: string) => url }));
vi.mock('../../Text', () => ({
  Text: ({ children, color }: { children?: ReactNode; color?: string }) =>
    createElement('span', { 'data-color': color }, children),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name, color }: { name: string; color?: string }) =>
    createElement('i', { 'data-icon': name, 'data-color': color }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBetaLinks: () => ({
    data: betaLinks.data,
    isLoading: betaLinks.isLoading,
    isError: betaLinks.isError,
    isRefetching: betaLinks.isRefetching,
    refetch: vi.fn(),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    brandColors: { primary: '#000' },
    systemColors: { secondaryLabel: 'theme-secondary-label', fill: 'theme-fill', error: 'theme-error' },
  }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12 },
  borderRadius: { md: 8, full: 999 },
}));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: () => createElement('button', null, 'Change audience'),
}));
vi.mock('../BetaVideoCard', () => ({ BETA_CARD_WIDTH: 108, BETA_CARD_HEIGHT: 192 }));
vi.mock('../../video-compare/ReelCard', () => ({
  ReelCard: ({ link }: { link: BetaLink }) =>
    createElement('div', { 'data-testid': 'beta-card', 'data-link': link.link }),
}));

import { VideoPostingContext } from '../../video-post/video-posting';
import { BetaVideosSection } from '../BetaVideosSection';

const climb = { uuid: 'climb-1', name: 'Proud Mary' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const leaveClimb = () => {};
const section = () => createElement(BetaVideosSection, { climb, ...board, isMirrored: false, leaveClimb });

function betaLink(url: string): BetaLink {
  return {
    climb_uuid: 'climb-1',
    link: url,
    foreign_username: null,
    angle: 40,
    thumbnail: null,
    is_listed: true,
    created_at: '2026-06-12T00:00:00.000Z',
    tick_uuid: null,
    board_id: null,
  };
}

beforeEach(() => {
  betaLinks.data = undefined;
  betaLinks.isLoading = false;
  betaLinks.isError = false;
  betaLinks.isRefetching = false;
  here.posts = [];
  here.addVideo = null;
  here.access = { canWatch: true, postingStopped: false };
  here.opened = [];
  here.rows.clear();
});

afterEach(cleanup);

describe('BetaVideosSection', () => {
  it('scrolls the loaded beta strip with a gesture-handler list (Android nested-scroll fix)', () => {
    betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/'), betaLink('https://www.tiktok.com/@u/video/1')];

    const { getByTestId, queryByTestId, getAllByTestId } = render(section());

    expect(getByTestId('rngh-scroll')).toBeTruthy();
    expect(queryByTestId('rn-scroll')).toBeNull();
    expect(getAllByTestId('beta-card')).toHaveLength(2);
  });

  it('shows linked videos without a per-link audience picker', () => {
    betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];

    const { getByTestId, queryByRole } = render(section());

    expect(getByTestId('beta-card')).toBeTruthy();
    expect(queryByRole('button', { name: 'Change audience' })).toBeNull();
  });

  it('renders the video count in the scheme-aware secondary label', () => {
    betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];

    const { getByText } = render(section());

    expect(getByText('mobile.betaVideos.videoCount').getAttribute('data-color')).toBe('theme-secondary-label');
  });

  it('paints the load error glyph in the error role and its copy in the secondary label', () => {
    betaLinks.isError = true;

    const { container, getByText } = render(section());

    expect(container.querySelector('i[data-icon="error"]')?.getAttribute('data-color')).toBe('theme-error');
    expect(getByText('mobile.betaVideos.errorTitle').getAttribute('data-color')).toBe('theme-secondary-label');
  });

  describe("with the climber's own video on its way", () => {
    beforeEach(() => {
      here.posts = [
        {
          id: 'video-1',
          climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Proud Mary', angle: 40, isMirror: false },
          edit: { trim: { startMs: 0, endMs: 5000 }, muted: true, coverAtMs: null },
          status: { kind: 'uploading', safeToLeave: true, pausedWhileAway: false },
          percent: 43,
        },
      ];
    });

    it('puts it before the links and says how far it is where the count was', () => {
      betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];
      const { getByText, queryByText, getByTestId } = render(section());
      expect(getByText('card.posting').getAttribute('data-color')).toBe('theme-secondary-label');
      expect(queryByText('mobile.betaVideos.videoCount')).toBeNull();
      expect([...getByTestId('rngh-scroll').children].map((child) => child.textContent)).toEqual(['video-1', '']);
    });

    it('shows it at once, also while the links load or can not come', () => {
      betaLinks.isLoading = true;
      const { getByRole, rerender } = render(section());
      expect(getByRole('button', { name: 'video-1' })).toBeTruthy();
      Object.assign(betaLinks, { isLoading: false, isError: true });
      rerender(section());
      expect(getByRole('button', { name: 'video-1' })).toBeTruthy();
    });

    it('opens the player with what the climb knows about it, and with the other videos posted here', () => {
      const { getByRole } = render(section());
      fireEvent.click(getByRole('button', { name: 'video-1' }));
      const video = expect.objectContaining({ id: 'video-1' });
      const from = { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Proud Mary', isMirrored: false };
      expect(here.opened).toEqual([
        { video, list: { videos: [video], from }, climb, board, leaveClimb, whyFirst: false },
      ]);
    });
  });

  describe('while the phone hands over the video they picked', () => {
    const posting = (picking: boolean, takesLong: boolean) =>
      createElement(
        VideoPostingContext,
        { value: { picking, takesLong, pick: () => {}, addLink: () => {} } },
        section(),
      );
    const picking = (takesLong: boolean) => posting(true, takesLong);
    const notPicking = () => posting(false, false);

    it('says so in place of the count, and later on why it takes long, under the cards', () => {
      betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];
      const { container, queryByText, getByTestId, rerender } = render(picking(false));
      expect(queryByText('mobile.betaVideos.videoCount')).toBeNull();
      expect(container.textContent).toBe('post.gettingFromPhotosthe reel link');
      rerender(picking(true));
      const cards = getByTestId('rngh-scroll');
      const whyLong = queryByText('post.gettingLongFromPhotos')!;
      expect(cards.compareDocumentPosition(whyLong)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(queryByText('post.gettingFromPhotos')).toBeTruthy();
      // Instead of the reel link, not in a row of its own.
      expect(queryByText('the reel link')).toBeNull();
    });

    /** The row that has these words in it, and asks the phone how tall it is. */
    const rowOf = (words: Element) => [...here.rows.keys()].find((row) => row.contains(words))!;
    const isLaidOut = (row: Element, height: number) =>
      act(() => here.rows.get(row)?.({ nativeEvent: { layout: { height } } }));
    const styleOf = (row: Element) => JSON.parse(row.getAttribute('data-style') ?? '{}');

    it('keeps the line under the cards as tall as the reel link was', () => {
      betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];
      const { getByText, rerender } = render(picking(false));
      const row = rowOf(getByText('the reel link'));
      isLaidOut(row, 36);
      expect(styleOf(row)).toEqual({});
      rerender(picking(true));
      expect(row.contains(getByText('post.gettingLongFromPhotos'))).toBe(true);
      expect(styleOf(row)).toMatchObject({ minHeight: 36 });
      rerender(notPicking());
      expect(styleOf(row)).toEqual({});
    });

    it.each([
      ['there are none yet', { data: [] }, 'card.empty'],
      ['the others did not load', { isError: true }, 'mobile.betaVideos.errorTitle'],
    ])('says so in the row that is there when %s, which stays as tall', (_what, links, usual) => {
      Object.assign(betaLinks, links);
      here.addVideo = { press: () => {}, isPicking: true };
      const { container, getByText, queryByText, rerender } = render(notPicking());
      const row = rowOf(getByText(usual));
      isLaidOut(row, 64);
      rerender(picking(false));
      expect(row.contains(getByText('post.gettingFromPhotos'))).toBe(true);
      expect(styleOf(row)).toMatchObject({ minHeight: 64 });
      expect(queryByText(usual)).toBeNull();
      expect(container.querySelector('button')).toBeNull();
      rerender(notPicking());
      expect(styleOf(row)).toEqual({});
    });
  });

  it('tells a climber who was stopped from posting why there is no "Add video", with and without cards', () => {
    betaLinks.data = [];
    expect(render(section()).queryByText('sent.reason.stopped')).toBeNull();
    cleanup();
    here.access = { canWatch: true, postingStopped: true };
    const stopped = render(section());
    expect(stopped.queryByText('sent.reason.stopped')).toBeTruthy();
    cleanup();
    betaLinks.data = [betaLink('https://www.instagram.com/reel/aaa/')];
    expect(render(section()).queryByText('sent.reason.stopped')).toBeTruthy();
    cleanup();
    // Nobody can add one while videos are switched off.
    here.access = { canWatch: false, postingStopped: true };
    expect(render(section()).queryByText('sent.reason.stopped')).toBeNull();
  });

  it('asks whoever can post here for the first video, and nobody else', () => {
    betaLinks.data = [];
    const { getByText, queryByText, rerender } = render(section());
    expect(getByText('mobile.betaVideos.empty')).toBeTruthy();
    const press = vi.fn();
    here.addVideo = { press, isPicking: false };
    rerender(createElement(BetaVideosSection, { climb, ...board, isMirrored: true, leaveClimb }));
    expect(getByText('card.empty')).toBeTruthy();
    expect(queryByText('mobile.betaVideos.empty')).toBeNull();
    fireEvent.click(getByText('offer.addVideo'));
    expect(press).toHaveBeenCalledTimes(1);
  });
});
