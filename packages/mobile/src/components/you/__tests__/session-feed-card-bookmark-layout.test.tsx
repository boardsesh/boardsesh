// @vitest-environment jsdom
// Where the bookmark stands on the real session card, laid out by Yoga. The card
// shows a video or a send, and a video has up to two lines under the name.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { SessionFeedItem } from '@boardsesh/shared-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flattenStyle } from '../../../../test/flatten-style';
import { layOutRendered } from '../../../../test/yoga-rendered-layout';

type Box = { style?: unknown; children?: ReactNode; variant?: string; testID?: string };
const state = vi.hoisted(() => ({ hasBookmark: true }));
/** A view as an element that carries its style, for `layOutRendered`. */
const box = vi.hoisted(
  () =>
    (tag: string) =>
    ({ style, children, variant, testID }: Box) =>
      createElement(
        tag,
        { 'data-style': JSON.stringify(flattenStyle(style)), 'data-variant': variant, 'data-testid': testID },
        children,
      ),
);

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  View: box('div'),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
// Its videos have a suite of their own: `session-videos.test.tsx`.
vi.mock('../SessionVideos', () => ({ SessionVideos: () => null }));
vi.mock('../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: box('div') }));
vi.mock('../../climb-actions/ClimbActionsPressable', () => ({ ClimbActionsPressable: box('div') }));
vi.mock('../../Card', () => ({ Card: box('div') }));
vi.mock('../../Text', () => ({ Text: box('span') }));
vi.mock('../../profile/ProfileGradePill', () => import('../../../../test/profile-grade-pill-stub'));
vi.mock('../../Icon', () => ({ Icon: ({ size }: { size: number }) => createElement('i', { 'data-size': size }) }));
vi.mock('expo-image', () => ({ Image: () => null }));
// Short, as it is: a key as wide as its name would put the angle under the grade.
const translation = { t: (key: string) => (key === 'compare.angle' ? '35°' : key) };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ getClimbActions: vi.fn() }) }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V4' }) }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-external-link', () => ({ openValidatedUrl: vi.fn() }));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2h' }));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: () => null }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ renderBoardToPlaylistConfig: () => null }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../AvatarGroup', () => ({ AvatarGroup: () => null }));
vi.mock('../FeedSocialRow', () => ({ FeedSocialRow: () => null }));
vi.mock('../SessionGradeStrip', () => ({ SessionGradeStrip: () => null }));
vi.mock('../profile-chart-colors', () => ({ gradeBadgeColor: () => '#000' }));
// Whether there is a bookmark is tested with the store. Here it is the real drawing of one.
vi.mock('../../climb-later/ClimbLaterBookmark', async () => {
  const { ClimbLaterBookmarkView } = await import('../../climb-later/ClimbLaterBookmarkView');
  return {
    ClimbLaterCardBookmark: () =>
      state.hasBookmark ? <ClimbLaterBookmarkView place="card" isSaved={false} onPress={vi.fn()} /> : null,
  };
});

import { FEED_HERO_MEDIA } from '../feed-hero-media';
import { SessionFeedCard } from '../SessionFeedCard';

/** What a card has inside its padding on a 375 pt phone. */
const WIDTH = 311;
const LINE_HEIGHTS: Record<string, number> = { title3: 25, subheadline: 20, footnote: 18, caption1: 16 };

function leafSize(element: Element) {
  const { width, height } = JSON.parse(element.getAttribute('data-style') ?? '{}') as Record<string, number>;
  if (width === FEED_HERO_MEDIA.width && height === FEED_HERO_MEDIA.height) {
    // The art or the video, with what is drawn over it.
    return { width, height };
  }
  if (element.tagName === 'SPAN') {
    const lines = (element.textContent ?? '').split('\n');
    const lineHeight = LINE_HEIGHTS[element.getAttribute('data-variant') ?? ''] ?? 20;
    return { width: Math.max(...lines.map(({ length }) => length)) * 8, height: lines.length * lineHeight };
  }
  const size = Number(element.getAttribute('data-size'));
  return size ? { width: size, height: size } : null;
}

type Content = { climbName: string; video?: { uploader: boolean; handle: boolean } };

function measure({ climbName, video }: Content) {
  const tick = { userId: 'someone', climbUuid: 'one', climbName, boardType: 'kilter', angle: 35, status: 'send' };
  const session = {
    sessionId: 's1',
    // The name of whoever posted the video comes from the people in the session.
    participants: [{ userId: video?.uploader ? 'someone' : 'next', displayName: 'Lena' }],
    gradeDistribution: [],
    boardTypes: ['kilter'],
    hardestSend: { ...tick, difficultyName: '6a/V4', attemptCount: 1 },
    featuredBeta: video && {
      tick: { ...tick, difficultyName: '6a/V4' },
      betaLink: {
        link: 'https://www.instagram.com/reel/abc123/',
        foreignUsername: video.handle ? 'lena.climbs' : null,
      },
    },
  } as unknown as SessionFeedItem;
  const { container, unmount } = render(
    <SessionFeedCard session={session} onOpenComments={vi.fn()} onPress={vi.fn()} />,
  );
  const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
  const button = screen.queryByTestId('climb-later-bookmark');
  const boxes = {
    height: boxOf(container).height,
    text: container.textContent,
    name: boxOf(screen.getByText((_text, element) => element?.textContent === climbName && element.tagName === 'SPAN')),
    climb: button && boxOf(button.parentElement?.parentElement as Element),
    area: button && boxOf(button),
  };
  free();
  unmount();
  return boxes;
}

beforeEach(() => {
  state.hasBookmark = true;
});
afterEach(cleanup);

const heroes = [
  { hero: 'a send', video: undefined },
  { hero: 'a video with its climber and handle', video: { uploader: true, handle: true } },
  { hero: 'a video with its climber', video: { uploader: true, handle: false } },
  { hero: 'a video with a handle', video: { uploader: false, handle: true } },
  { hero: 'a video with neither', video: { uploader: false, handle: false } },
];

describe.each(heroes)('the bookmark beside $hero', ({ video }) => {
  it.each([
    ['one line', 'Crimp ladder'],
    ['two lines', 'The long way\nround'],
  ])('stands by the first line of a name on %s', (_lines, climbName) => {
    const { height, text, name, climb, area } = measure({ climbName, video });
    expect(text?.includes('sessionFeedCard.betaEyebrow'.toUpperCase())).toBe(video !== undefined);
    expect(text?.includes('sessionFeedCard.betaBy')).toBe(video?.uploader ?? false);
    expect(text?.includes('@lena.climbs')).toBe(video?.handle ?? false);

    const middle = (part: { top: number; bottom: number } | null) => ((part?.top ?? 0) + (part?.bottom ?? 0)) / 2;
    expect(Math.abs(middle(area) - (name.top + LINE_HEIGHTS.title3 / 2))).toBeLessThanOrEqual(8);

    // The whole touch area is beside the climb, and the card is as tall as without it.
    expect(area).toMatchObject({ width: 44, height: 44, right: climb?.right });
    expect(area?.bottom).toBeLessThanOrEqual(climb?.bottom ?? 0);
    state.hasBookmark = false;
    expect(measure({ climbName, video }).height).toBe(height);
  });
});
