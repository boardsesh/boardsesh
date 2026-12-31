// @vitest-environment jsdom
//
// The shelf on Climbs with its real view and cards: what is drawn for how many
// saves, and what a tap does. The player, the grade settings and the native
// list are stood in for.

import { createElement, type ReactElement, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/queue';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { UsePlaylistActivationOptions } from '../../../lib/playlists/use-playlist-activation';

const mocks = vi.hoisted(() => ({
  activation: null as UsePlaylistActivationOptions | null,
  activate: vi.fn(),
  request: vi.fn(),
  push: vi.fn(),
  track: vi.fn(),
  exposure: vi.fn(),
  isShared: false,
  fontScale: 1,
}));

type Box = { children?: ReactNode; testID?: string; accessibilityLabel?: string; onPress?: () => void };
const box = ({ children, testID, accessibilityLabel, style }: Box & { style?: unknown }) => {
  const { minHeight } = Object.assign({}, ...[style].flat()) as { minHeight?: number };
  return createElement(
    'div',
    { 'data-testid': testID, 'aria-label': accessibilityLabel, 'data-min-height': minHeight },
    children,
  );
};

vi.mock('react-native', () => ({
  PixelRatio: { get: () => 3 },
  View: box,
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ fontScale: mocks.fontScale }),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem }: { data: unknown[]; renderItem: (info: { item: unknown }) => ReactElement }) =>
    createElement(
      'div',
      null,
      data.map((item, index) => createElement('div', { key: index }, renderItem({ item }))),
    ),
}));
vi.mock('react-i18next', () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${Object.values(options).join(' ')}` : key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, borderRadius: { lg: 12 } }));
vi.mock('../../../theme/variants/select-by-variant', () => ({ selectByVariant: () => null }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    systemColors: {},
    m3SurfaceContainers: {},
    textStyles: { caption1: { fontSize: 12, lineHeight: 16 } },
  }),
}));
vi.mock('../../../providers/queue-provider', () => ({ useIsSharedSession: () => mocks.isShared }));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: 'V5', color: '#abc' }) }),
}));
vi.mock('../../../hooks/climbs/use-fitting-climb-later', () => ({
  FITTING_CLIMB_LATER_VIEW: { onlyActiveBoard: true, hideCompleted: true },
  unsentAsSaved: (climbs: readonly Climb[]) =>
    climbs.filter(({ uuid }) => uuid !== 'climb-21').map((climb) => ({ ...climb, angle: 40 })),
}));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/graphql/offline-request', () => ({ offlineAwareRequest: mocks.request }));
vi.mock('../../../lib/offline-nudges/use-viewport-exposure', () => ({
  useViewportExposure: (enabled: boolean, onExposed: () => void) => {
    mocks.exposure(enabled, onExposed);
    return { viewRef: { current: null }, onLayout: vi.fn() };
  },
}));
vi.mock('../../../lib/playlists/use-playlist-activation', () => ({
  usePlaylistActivation: (options: UsePlaylistActivationOptions) => {
    mocks.activation = options;
    return { activate: mocks.activate, addToQueue: { pendingPlacement: null } };
  },
}));
vi.mock('../../../lib/smart-playlists', () => ({
  smartPlaylistHref: (type: string, source: string) => ({ type, source }),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ climbUuid, mirrored }: { climbUuid: string; mirrored: boolean }) =>
    createElement('div', { 'data-testid': `art-${climbUuid}`, 'data-mirrored': String(mirrored) }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../Text', () => ({
  Text: ({ children, numberOfLines }: Box & { numberOfLines?: number }) =>
    createElement('span', { 'data-lines': numberOfLines }, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, testID, accessibilityLabel, onPress }: Box) =>
    createElement('button', { 'data-testid': testID, 'aria-label': accessibilityLabel, onClick: onPress }, children),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({
    title,
    caption,
    trailing,
    children,
  }: {
    title: string;
    caption?: string;
    trailing: ReactNode;
    children: ReactNode;
  }) => createElement('section', { 'aria-label': title }, createElement('p', null, caption), trailing, children),
}));
vi.mock('../../profile/ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('b', null, grade),
}));

const { ClimbsClimbLaterShelf } = await import('../ClimbsClimbLaterShelf');

const board = {
  name: 'Garage',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 7,
  setIds: '1,20',
  angle: 40,
} as UserBoard;
const boardInput = {
  activeBoardName: 'kilter',
  activeAngle: 40,
  activeLayoutId: 1,
  activeSizeId: 7,
  activeSetIds: '1,20',
};
const climb = (index: number) =>
  ({ uuid: `climb-${index}`, name: `Climb ${index}`, frames: 'p1r12', boardType: 'kilter' }) as Climb;
const range = (count: number) => Array.from({ length: count }, (_, index) => index);

function save(index: number, extra: Partial<ClimbLaterSave> = {}): ClimbLaterSave {
  return {
    boardType: 'kilter',
    climbUuid: `climb-${index}`,
    angle: 40,
    isMirror: false,
    savedAt: new Date(2026, 11, 24, 12, 59 - (index % 60)).toISOString(),
    ...extra,
  };
}

function renderShelf(fitting: number, saves: ClimbLaterSave[], totalCount = fitting) {
  climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp());
  const props = { onSeen: vi.fn(), onHide: vi.fn() };
  render(
    <ClimbsClimbLaterShelf
      board={board}
      userId="ana"
      fitting={{ boardInput, angle: 40, climbs: range(fitting).map(climb), totalCount }}
      awaitingSight
      {...props}
    />,
  );
  return props;
}

const cards = () => screen.queryAllByTestId(/^climb-later-shelf-card-/);

describe('ClimbsClimbLaterShelf', () => {
  beforeEach(() => climbLaterStore.reset());
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    mocks.isShared = false;
    mocks.fontScale = 1;
  });

  it('draws one card per save that fits, and no See all when they are all there', () => {
    renderShelf(
      3,
      range(3).map((index) => save(index)),
    );
    expect(cards()).toHaveLength(3);
    expect(screen.queryByTestId('climb-later-shelf-see-all')).toBeNull();
    expect(screen.getByText('climbLater.shelf.caption 3 Garage')).toBeTruthy();
  });

  it('draws one of three with See all 3 when the others are for another board', () => {
    renderShelf(1, [save(0), save(1, { boardType: 'tension' }), save(2, { boardType: 'tension' })]);
    expect(cards()).toHaveLength(1);
    expect(screen.getByTestId('climb-later-shelf-see-all').textContent).toBe('climbLater.shelf.seeAll 3');
  });

  it('stops at six of sixty and leads to the whole list', () => {
    renderShelf(
      12,
      range(60).map((index) => save(index)),
    );
    expect(cards()).toHaveLength(6);
    const seeAll = screen.getByTestId('climb-later-shelf-see-all');
    expect(seeAll.textContent).toBe('climbLater.shelf.seeAll 60');
    fireEvent.click(seeAll);
    expect(mocks.push).toHaveBeenCalledWith({ type: 'CLIMB_LATER', source: 'climbs_shelf' }, { withAnchor: true });
  });

  it('says where a climb was saved only when the wall is at another angle', () => {
    renderShelf(3, [save(0), save(1, { angle: 25 }), save(2, { angle: null })]);
    const labels = cards().map((card) => card.getAttribute('aria-label'));
    expect(labels).toEqual(['Climb 0, V5', 'Climb 1, V5, climbLater.shelf.savedAt 25', 'Climb 2, V5']);
  });

  const savedLineRoom = () =>
    cards().map((card) => card.querySelector('[data-min-height]')?.getAttribute('data-min-height') ?? null);

  it('keeps the same room for the saved angle on every card, and never cuts it', () => {
    renderShelf(3, [save(0), save(1, { angle: 25 }), save(2, { angle: null })]);
    const [one, ...others] = savedLineRoom();
    expect(Number(one)).toBeGreaterThan(0);
    expect(others).toEqual([one, one]);
    expect(screen.getByText('climbLater.shelf.savedAt 25').hasAttribute('data-lines')).toBe(false);
    cleanup();

    mocks.fontScale = 1.353;
    renderShelf(3, [save(0), save(1, { angle: 25 }), save(2, { angle: null })]);
    const [larger, ...rest] = savedLineRoom();
    expect(Number(larger)).toBeGreaterThan(Number(one));
    expect(rest).toEqual([larger, larger]);
  });

  it('keeps no room for it when every climb was saved at the wall’s angle', () => {
    renderShelf(2, [save(0), save(1)]);
    expect(savedLineRoom()).toEqual([null, null]);
  });

  it('plays a tapped climb from the list that fits, and counts its place', () => {
    renderShelf(
      3,
      range(3).map((index) => save(index)),
    );
    fireEvent.click(cards()[1]!);
    expect(mocks.activate).toHaveBeenCalledWith(climb(1));
    expect(mocks.track).toHaveBeenCalledWith('Climb Later Shelf Tapped', { target: 'climb', position: 1 });
    expect(mocks.activation).toMatchObject({ previewOnly: false, label: 'climbLater.title' });
    expect(mocks.activation?.allClimbs).toHaveLength(3);
  });

  it('only looks at a climb while a crew is on the wall', () => {
    mocks.isShared = true;
    renderShelf(1, [save(0)]);
    expect(mocks.activation?.previewOnly).toBe(true);
  });

  it('pages the same list the cards come from, without the climbs sent already', async () => {
    renderShelf(1, [save(0)]);
    mocks.request.mockResolvedValue({
      smartPlaylist: { climbs: [climb(20), climb(21)], hasMore: true, totalCount: 40 },
    });
    const { signal } = new AbortController();
    const elsewhere = { boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8', angle: 20 };
    const page = await mocks.activation?.fetchPage({ page: 1, pageSize: 20, board: elsewhere, signal });
    expect(mocks.request.mock.calls[0]?.[1]).toEqual({
      input: {
        type: 'CLIMB_LATER',
        userId: 'ana',
        boardName: 'kilter',
        page: 1,
        pageSize: 20,
        ...boardInput,
        view: { onlyActiveBoard: true, hideCompleted: true },
      },
    });
    expect(page).toEqual({ climbs: [{ ...climb(20), angle: 40 }], hasMore: true, totalCount: 40 });
  });

  it('measures itself until seen, and hides from the ✕', () => {
    const { onSeen, onHide } = renderShelf(1, [save(0)]);
    expect(mocks.exposure).toHaveBeenLastCalledWith(true, onSeen);
    fireEvent.click(screen.getByTestId('climb-later-shelf-dismiss'));
    expect(onHide).toHaveBeenCalledTimes(1);
  });
});
