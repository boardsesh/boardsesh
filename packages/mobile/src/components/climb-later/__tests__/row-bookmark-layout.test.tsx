// @vitest-environment jsdom
// Where the grade sits on every row that can carry a bookmark: the real rows, the
// real bookmark and the real store, laid out by Yoga. Without a bookmark a row
// keeps its own padding, with one the grades of every kind of row line up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { SessionDetailTick, SessionFeedParticipant, SessionFeedTickHighlight } from '@boardsesh/shared-schema';
import '../../you/__tests__/helpers/no-log-videos';
import { flattenStyle } from '../../../../test/flatten-style';
import { layOutRendered } from '../../../../test/yoga-rendered-layout';

type Box = { style?: unknown; children?: ReactNode; testID?: string };

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  View: ({ style, children, testID }: Box) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, flatten: flattenStyle, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ style, children, testID }: Box) =>
    createElement('button', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': testID }, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ style, children, variant }: Box & { variant?: string }) =>
    createElement('span', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-variant': variant }, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ size }: { size: number }) => createElement('i', { 'data-size': size }) }));

// The last word of a key is about as wide as its text.
const translation = {
  t: (key: string) => (key === 'compare.angle' ? '35°' : key.split('.').at(-1)),
  i18n: { language: 'en-US' },
};
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    textStyles: { title3: { fontSize: 20 }, caption2: { fontSize: 11 } },
    systemColors: {},
    brandColors: { success: '#00aa77', warning: '#ffaa00' },
    chartColors: { secondaryLabel: '#888888' },
  }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({}), useNavigationContainerRef: () => ({}) }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/favorite-offline-writes', () => ({}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: vi.fn() }) }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticLight: vi.fn() }));

// The rows' surroundings. The climb is drawn as far as its grade.
vi.mock('../../ClimbListItemContent', () => ({
  ClimbGradeView: () => null,
  ClimbSubtitleView: () => null,
  ClimbListItemContent: () => (
    <div data-style={JSON.stringify({ flex: 1, minHeight: 60, flexDirection: 'row', justifyContent: 'flex-end' })}>
      <div>
        <span>V4</span>
      </div>
    </div>
  ),
}));
vi.mock('../../climb-actions/ClimbActionsPressable', () => ({
  ClimbActionsPressable: ({ style, children }: Box) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
}));
vi.mock('../../you/LogbookSwipeShell', () => ({
  LogbookSwipeShell: ({ rowStyle, children }: { rowStyle: unknown; children?: ReactNode }) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(rowStyle)) }, children),
}));
vi.mock('../../climb-actions/ClimbActionsMenu', () => ({ useClimbMenu: () => ({ rows: [] }) }));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ size }: { size: object }) => createElement('div', { 'data-style': JSON.stringify(size) }),
}));
vi.mock('../../session/climbs/ClimbRowGrade', () => ({ LiveClimbRowGrade: () => <span>V4</span> }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../session/beta/SessionStill', () => ({
  SessionVideoStill: ({ style }: Box) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': 'still' }),
}));
vi.mock('../../PressableAvatar', () => ({ PressableAvatar: () => createElement('i', { 'data-size': 28 }) }));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../profile/ProfileGradePill', () => import('../../../../test/profile-grade-pill-stub'));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V4', formatGradeByDifficultyId: () => 'V4' }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ getClimbActions: () => ({ climb: {} }) }),
}));

import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import type { SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { NewClimbHeroView } from '../../feed/NewClimbHeroView';
import { ListRow } from '../../ListRow';
import { climbEntryOf } from '../../session/climbs/session-climb-entries';
import { SessionClimbRow } from '../../session/climbs/SessionClimbRow';
import { LogbookRow } from '../../you/LogbookRow';
import { LogbookSessionTickRow } from '../../you/logbook-sessions/LogbookSessionTickRow';
import { SESSION_HERO_BOOKMARK_TOP } from '../../you/feed-hero-media';
import { SessionFeedHeroView } from '../../you/SessionFeedHeroView';
import { ClimbLaterCardBookmark } from '../ClimbLaterBookmark';
import { CardClimbWithBookmark } from '../ClimbLaterBookmarkView';

const WIDTH = 375;
const tick = {
  uuid: 'tick-1',
  userId: 'someone',
  climbUuid: 'climb-1',
  climbName: 'Left Hand First',
  boardType: 'kilter',
  layoutId: 1,
  angle: 35,
  status: 'send',
  attemptCount: 3,
  difficulty: 16,
  difficultyName: '6a/V3',
  isMirror: false,
  frames: 'p1r12',
  climbedAt: '2026-06-01 18:30:00',
} as unknown as SessionDetailTick;
const TEXT_ONLY = { frames: null };

type RowProps = { climberId: string; changes?: Partial<SessionDetailTick> };
// The lists say "someone else's" here, as while your own profile is still loading.
const logbook = ({ climberId, changes }: RowProps) => ({
  ascent: { ...tick, ...changes } as unknown as AscentFeedItem,
  climberId,
  canSaveForLater: true,
  onActivate: vi.fn(),
});
const flatRow = (props: RowProps) => <LogbookRow {...logbook(props)} />;
const cardRow = (props: RowProps) => <LogbookSessionTickRow {...logbook(props)} showTime={false} />;

const LINE_HEIGHTS: Record<string, number> = { title3: 25, body: 22, footnote: 18 };

function leafSize(element: Element) {
  if (element.tagName === 'SPAN') {
    const lines = (element.textContent ?? '').split('\n');
    const lineHeight = LINE_HEIGHTS[element.getAttribute('data-variant') ?? ''] ?? 20;
    return { width: Math.max(...lines.map(({ length }) => length)) * 8, height: lines.length * lineHeight };
  }
  const size = Number(element.getAttribute('data-size'));
  return size ? { width: size, height: size } : null;
}

/** How far the grade, or the pill it is in, ends from the edge of the phone. */
function gradeInset(row: ReactElement): number {
  const { container } = render(row);
  const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
  const { right } = boxOf(screen.getByText('V4').parentElement as Element);
  free();
  return WIDTH - right;
}

const climb = { grade: 'V4', difficulty: '6a/V3', angle: 35, boardName: 'Kilter', onPress: vi.fn() };
const cardBookmark = (
  <ClimbLaterCardBookmark
    target={{ boardType: 'kilter', climbUuid: 'climb-1', angle: 35, isMirror: false }}
    source="feed"
    climberId="someone"
    climbName="Left Hand First"
  />
);

let end: () => void;
beforeEach(() => {
  end = startClimbLaterSession({ userId: 'viewer', queryClient: new QueryClient(), offlineEnabled: () => false });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  cleanup();
  end();
});

const rows = [
  { name: 'a logbook by day', draw: flatRow, ownPadding: 16 },
  { name: 'a logbook by session', draw: cardRow, ownPadding: 12 },
  { name: 'a logbook by session, as text', draw: cardRow, changes: TEXT_ONLY, ownPadding: 12 },
] as const;

describe.each(rows)('a climb in $name', ({ draw, ownPadding, ...rest }) => {
  const changes = 'changes' in rest ? rest.changes : undefined;

  it('ends 52 pt from the edge on every kind of row that has a bookmark', () => {
    expect(gradeInset(draw({ climberId: 'someone', changes }))).toBe(52);
    expect(screen.getByTestId('climb-later-bookmark')).toBeDefined();
  });

  it('is as tall with a bookmark as without', () => {
    const heightFor = (climberId: string) => {
      const { container, unmount } = render(draw({ climberId, changes }));
      const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
      const { height } = boxOf(container);
      free();
      unmount();
      return height;
    };
    expect(heightFor('someone')).toBe(heightFor('viewer'));
  });

  it('keeps 8 pt after the grade in the body a hold lifts, and nothing of the bookmark beside that copy', () => {
    const { container } = render(draw({ climberId: 'someone', changes }));
    const bookmark = screen.getByTestId('climb-later-bookmark');
    const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
    const body = boxOf(bookmark.previousElementSibling?.firstElementChild as Element);
    const grade = boxOf(screen.getByText('V4').parentElement as Element);
    const area = boxOf(bookmark);
    const glyph = boxOf(bookmark.querySelector('i') as Element);
    free();
    expect(body.right - grade.right).toBe(8);
    // Side by side, or a tap on the one runs the other as well on Android.
    expect(area.left).toBe(body.right);
    expect(area.width).toBe(44);
    expect(area.right).toBe(WIDTH);
    // iOS lifts the body 8% larger from its leading edge. The drawing leaves 4 pt of the glyph's box empty.
    expect(glyph.right - 4).toBeLessThan(body.right * 1.08);
    expect(glyph.left).toBeGreaterThanOrEqual(area.left);
  });

  it('has one line under it, which runs below the bookmark to the edge', () => {
    const { container } = render(draw({ climberId: 'someone', changes }));
    const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
    const lines = [...container.querySelectorAll('div')].map(boxOf).filter(({ height }) => height === 1);
    free();
    expect(lines.map(({ right }) => right)).toEqual([WIDTH]);
  });

  it('has no bookmark on your own climb and keeps its own padding, also when the list has not worked out it is yours', () => {
    expect(gradeInset(draw({ climberId: 'viewer', changes }))).toBe(ownPadding);
    expect(screen.queryByTestId('climb-later-bookmark')).toBeNull();
  });

  it.each([
    ['signed out or while the list loads', () => climbLaterStore.reset()],
    ['on a server without Climb later', () => climbLaterStore.markUnsupported()],
  ])('keeps its own padding %s', (_name, arrange) => {
    arrange();
    expect(gradeInset(draw({ climberId: 'someone', changes }))).toBe(ownPadding);
  });

  it('has no bookmark on a climb without a name, and lines up with the ones beside it', () => {
    const nameless = { ...changes, ...TEXT_ONLY, climbName: 'Unknown Climb' };
    expect(gradeInset(draw({ climberId: 'someone', changes: nameless }))).toBe(52);
    expect(screen.queryByTestId('climb-later-bookmark')).toBeNull();
  });
});

describe('a climb on the page of a session', () => {
  const STILLS = new Map([['tick-1', [{ kind: 'video', key: 'one' }] as unknown as SessionBetaItem[]]]);
  const videoActions = { onOpenVideo: vi.fn(), onOpenLink: vi.fn(), onPosterError: vi.fn() };
  const CREW: ReadonlyMap<string, SessionFeedParticipant> = new Map();

  function measure(climberId: string, { isShared = false, hasVideo = false } = {}) {
    const entry = climbEntryOf([{ ...tick, userId: climberId }], false);
    const { container } = render(
      <SessionClimbRow
        entry={entry as NonNullable<typeof entry>}
        set={null}
        isVariant={false}
        logsByClimb={new Map()}
        participantById={isShared ? CREW : null}
        stillsByTick={hasVideo ? STILLS : new Map()}
        videoActions={videoActions}
        onOpenClimb={vi.fn()}
      />,
    );
    const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
    const boxFor = (testID: string) => {
      const element = screen.queryByTestId(testID);
      return element && boxOf(element);
    };
    const boxes = {
      row: boxOf(container),
      body: boxOf(container.firstElementChild?.firstElementChild as Element),
      still: boxFor('still'),
      bookmark: boxFor('climb-later-bookmark'),
    };
    free();
    return boxes;
  }

  it('has its bookmark at the edge, beside what opens the climb', () => {
    const { body, bookmark } = measure('someone');
    expect(bookmark).toMatchObject({ left: body.right, right: WIDTH, width: 44 });
  });

  it('has its video between the two', () => {
    const { body, still, bookmark } = measure('someone', { hasVideo: true });
    expect(still?.left).toBe(body.right);
    expect(still).toMatchObject({ width: 52, height: 84 });
    expect(bookmark?.left).toBeGreaterThanOrEqual(still?.right ?? WIDTH);
    expect(bookmark?.right).toBe(WIDTH);
  });

  it('is as tall with a video and a bookmark as without', () => {
    const { row } = measure('someone', { hasVideo: true });
    cleanup();
    expect(measure('viewer').row.height).toBe(row.height);
  });

  it('ends 16 pt from the edge when it is your own, and in line with the rest in a shared session', () => {
    expect(measure('viewer', { hasVideo: true })).toMatchObject({ still: { right: WIDTH - 16 }, bookmark: null });
    cleanup();
    const shared = measure('viewer', { isShared: true });
    cleanup();
    expect(shared.body.right).toBe(measure('someone', { isShared: true }).body.right);
  });
});

it('leaves the 16 pt at the end of any other list row', () => {
  const { container } = render(<ListRow title="Kilter" trailing={<span>V4</span>} />);
  const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
  const { right } = boxOf(screen.getByText('V4'));
  free();
  expect(WIDTH - right).toBe(16);
});

// A name on two lines moves its first line up, beside art of the same height.
const NAMES = { 'one line': 'Left Hand First', 'two lines': 'The long way\nround' };
const cards = [
  {
    card: 'a new climb',
    draw: (climbName: string, bookmark?: ReactNode) => (
      <NewClimbHeroView {...climb} climbName={climbName} angle={35} bookmark={bookmark} />
    ),
  },
  {
    card: 'a new climb without an angle',
    draw: (climbName: string, bookmark?: ReactNode) => (
      <NewClimbHeroView {...climb} climbName={climbName} angle={null} bookmark={bookmark} />
    ),
  },
  {
    card: "someone's session",
    draw: (climbName: string, bookmark?: ReactNode) => (
      <CardClimbWithBookmark bookmark={bookmark} bookmarkTop={SESSION_HERO_BOOKMARK_TOP}>
        <SessionFeedHeroView tick={{ ...tick, climbName } as SessionFeedTickHighlight} displayGrade="V4" />
      </CardClimbWithBookmark>
    ),
  },
];

describe.each(cards)('the bookmark on $card', ({ draw }) => {
  it.each(Object.entries(NAMES))('stands by the first line of a name on %s', (_name, climbName) => {
    const measure = (bookmark?: ReactNode) => {
      const { container, unmount } = render(draw(climbName, bookmark));
      const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
      const button = screen.queryByTestId('climb-later-bookmark');
      const boxes = {
        card: boxOf(container),
        name: boxOf(
          screen.getByText((_text, element) => element?.textContent === climbName && element.tagName === 'SPAN'),
        ),
        climb: button && boxOf(button.parentElement?.previousElementSibling as Element),
        area: button && boxOf(button),
        glyph: button && boxOf(button.querySelector('i') as Element),
      };
      free();
      unmount();
      return boxes;
    };
    const { card, name, climb: body, area, glyph } = measure(cardBookmark);
    const middle = (box: { top: number; bottom: number } | null) => ((box?.top ?? 0) + (box?.bottom ?? 0)) / 2;
    expect(Math.abs(middle(area) - (name.top + LINE_HEIGHTS.title3 / 2))).toBeLessThanOrEqual(8);
    expect(card.height).toBe(measure().card.height);
    // A page of the batch carousel is as large as this and cuts off what sticks out.
    expect(area).toMatchObject({ width: 44, height: 44, right: WIDTH });
    expect(area?.top).toBeGreaterThanOrEqual(0);
    expect(area?.bottom).toBeLessThanOrEqual(card.height);
    expect(glyph?.right).toBe(WIDTH);
    // The climb's press area reaches 4 pt past the climb.
    expect((area?.left ?? 0) - (body?.right ?? 0)).toBe(4);
  });
});

it('takes no room on a card while there is nothing to offer', () => {
  climbLaterStore.reset();
  const { container } = render(<NewClimbHeroView {...climb} climbName="Left Hand First" bookmark={cardBookmark} />);
  const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
  const details = boxOf(screen.getByText('Left Hand First').parentElement as Element);
  free();
  expect(details.right).toBe(WIDTH);
});
