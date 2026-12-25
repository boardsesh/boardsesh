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
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { flattenStyle } from '../../../../test/flatten-style';
import { layOutRendered } from '../../../../test/yoga-rendered-layout';

type Box = { style?: unknown; children?: ReactNode; testID?: string };

vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  View: ({ style, children, testID }: Box) =>
    createElement('div', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles, flatten: flattenStyle, hairlineWidth: 1 },
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ style, children, testID }: Box) =>
    createElement('button', { 'data-style': JSON.stringify(flattenStyle(style)), 'data-testid': testID }, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ style, children }: Box) =>
    createElement('span', { 'data-style': JSON.stringify(flattenStyle(style)) }, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ size }: { size: number }) => createElement('i', { 'data-size': size }) }));

const translation = { t: (key: string) => key, i18n: { language: 'en-US' } };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: {},
    brandColors: { success: '#00aa77', warning: '#ffaa00' },
    chartColors: { secondaryLabel: '#888888' },
  }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => ({}), useNavigationContainerRef: () => ({}) }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({}));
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
    <div data-style={JSON.stringify({ flex: 1, flexDirection: 'row', justifyContent: 'flex-end' })}>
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
vi.mock('../../climb-actions/ClimbActionsMenu', () => ({ useClimbMenu: () => null }));
vi.mock('../../PressableAvatar', () => ({ PressableAvatar: () => createElement('i', { 'data-size': 28 }) }));
vi.mock('../../ClimbAttributeIcons', () => ({ ClimbAttributeIcons: () => null }));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: () => 'V4', formatGradeByDifficultyId: () => 'V4' }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ getClimbActions: () => ({ climb: {} }) }),
}));

import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import { NewClimbHeroView } from '../../feed/NewClimbHeroView';
import { SessionTickRow } from '../../session/SessionTickRow';
import { LogbookRow } from '../../you/LogbookRow';
import { LogbookSessionTickRow } from '../../you/logbook-sessions/LogbookSessionTickRow';
import { ClimbLaterCardBookmark } from '../ClimbLaterBookmark';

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

type RowProps = { climberId: string; changes?: Partial<SessionDetailTick>; isMultiUser?: boolean };
const sessionRow = ({ climberId, changes, isMultiUser = false }: RowProps) => (
  <SessionTickRow tick={{ ...tick, ...changes, userId: climberId }} isMultiUser={isMultiUser} onPress={vi.fn()} />
);
// The lists say "someone else's" here, as while your own profile is still loading.
const logbook = ({ climberId, changes }: RowProps) => ({
  ascent: { ...tick, ...changes } as unknown as AscentFeedItem,
  climberId,
  canSaveForLater: true,
  onActivate: vi.fn(),
});
const flatRow = (props: RowProps) => <LogbookRow {...logbook(props)} />;
const cardRow = (props: RowProps) => <LogbookSessionTickRow {...logbook(props)} showTime={false} />;

function leafSize(element: Element) {
  if (element.tagName === 'SPAN') {
    return { width: (element.textContent ?? '').length * 8, height: 20 };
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
  { name: 'a session', draw: sessionRow, ownPadding: 12 },
  { name: 'a session, as text', draw: sessionRow, changes: TEXT_ONLY, ownPadding: 16 },
  { name: 'a logbook by day', draw: flatRow, ownPadding: 16 },
  { name: 'a logbook by session', draw: cardRow, ownPadding: 12 },
  { name: 'a logbook by session, as text', draw: cardRow, changes: TEXT_ONLY, ownPadding: 12 },
] as const;

describe.each(rows)('a climb in $name', ({ draw, ownPadding, ...rest }) => {
  const changes = 'changes' in rest ? rest.changes : undefined;

  it('ends 44 pt from the edge on every kind of row that has a bookmark', () => {
    expect(gradeInset(draw({ climberId: 'someone', changes }))).toBe(44);
    expect(screen.getByTestId('climb-later-bookmark')).toBeDefined();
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
    expect(gradeInset(draw({ climberId: 'someone', changes: nameless }))).toBe(44);
    expect(screen.queryByTestId('climb-later-bookmark')).toBeNull();
  });
});

it.each([undefined, TEXT_ONLY])('lines your own climbs in a shared session up with the rest: %o', (changes) => {
  expect(gradeInset(sessionRow({ climberId: 'viewer', changes, isMultiUser: true }))).toBe(44);
  expect(screen.queryByTestId('climb-later-bookmark')).toBeNull();
});

it("gives a card's bookmark 44 pt inside the card, clear of the climb's press area", () => {
  const { container } = render(
    <NewClimbHeroView
      climbName="Left Hand First"
      grade="V4"
      gradeColor="#fff"
      angle="35°"
      boardName="Kilter"
      onPress={vi.fn()}
      bookmark={
        <ClimbLaterCardBookmark
          target={{ boardType: 'kilter', climbUuid: 'climb-1', angle: 35, isMirror: false }}
          source="feed"
          climberId="someone"
          climbName="Left Hand First"
        />
      }
    />,
  );
  const { boxOf, free } = layOutRendered(container, WIDTH, leafSize);
  const bookmark = screen.getByTestId('climb-later-bookmark');
  const area = boxOf(bookmark);
  const glyph = boxOf(bookmark.querySelector('i') as Element);
  const climb = boxOf(container.querySelector('button') as Element);
  free();
  // A page of the batch carousel is as wide as this and cuts off what sticks out.
  expect(area).toMatchObject({ width: 44, height: 44, right: WIDTH });
  expect(glyph.right).toBe(WIDTH);
  expect(climb.right).toBeLessThanOrEqual(area.left);
});
