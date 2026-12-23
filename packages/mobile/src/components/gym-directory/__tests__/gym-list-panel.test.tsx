// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, fireEvent } from '@testing-library/react';
import { createElement, forwardRef, type ReactNode, type Ref } from 'react';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import type { FinderGym, GymListRow } from '../gym-list-rows';

type Children = { children?: ReactNode };
type PressProps = { children?: ReactNode; onPress?: () => void };

// The gesture hook owns reanimated/gesture-handler worklets; stub it so the panel
// test stays a pure composition test (the detent math is exercised separately).
const ensureVisible = vi.fn();
const snapTo = vi.fn();
const scrollToIndex = vi.fn();
vi.mock('../use-gym-panel-gesture', () => ({
  useGymPanelGesture: () => {
    return {
      gesture: {},
      nativeGesture: {},
      panelAnimatedStyle: {},
      panelHeight: 600,
      scrollEnabled: false,
      settledDetent: 'medium',
      onListScroll: () => {},
      onHeaderLayout: () => {},
      snapTo,
      ensureVisible,
    };
  },
}));

vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  Pressable: ({ children, onPress }: PressProps) => createElement('span', { onClick: onPress }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));

vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: Children) => createElement('div', null, children) },
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: Children) => createElement('div', null, children),
}));

// FlashList renders each row through renderItem so we can assert the panel wires
// the right component per kind.
vi.mock('@shopify/flash-list', () => ({
  FlashList: forwardRef(
    (
      {
        data,
        renderItem,
      }: { data: GymListRow[]; renderItem: (info: { item: GymListRow; index: number }) => ReactNode },
      ref: Ref<unknown>,
    ) => {
      if (ref && typeof ref === 'object') {
        (ref as { current: unknown }).current = { scrollToIndex };
      }
      return createElement(
        'div',
        { 'data-list': 'true' },
        data.map((item, index) => createElement('div', { key: item.key }, renderItem({ item, index }))),
      );
    },
  ),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));

vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i', null) }));
vi.mock('../../StatusPill', () => ({
  StatusPill: ({ label, testID }: { label: string; testID?: string }) =>
    createElement('span', { 'data-testid': testID }, label),
}));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));
vi.mock('../../ShareIconButton', () => ({
  ShareIconButton: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    accessibilityActions,
    onAccessibilityAction,
    testID,
  }: PressProps & {
    accessibilityActions?: { name: string; label: string }[];
    onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
    testID?: string;
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        type: 'button',
        'data-testid': testID,
        // Screen-reader custom actions, surfaced as a clickable marker the test can drive.
        'data-a11y-actions': accessibilityActions?.map((action) => action.label).join('|'),
        onDoubleClick: () =>
          onAccessibilityAction?.({ nativeEvent: { actionName: accessibilityActions?.[0]?.name ?? '' } }),
      },
      children,
    ),
}));

vi.mock('../../../theme/variants/variant-tokens', () => ({
  applySectionCaption: (text: string) => ({ text, style: {} }),
}));

vi.mock('../../../theme/tokens', () => ({
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 },
  borderRadius: { lg: 12, xl: 16, full: 9999 },
  shadows: { lg: {}, sm: {} },
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    selection: { text: '#111111', checkmark: '#00AA55', fill: 'rgba(0, 170, 85, 0.18)' },
    systemColors: {
      secondaryBackground: '#fff',
      separator: '#ccc',
      label: '#000',
      secondaryLabel: '#666',
      tertiaryLabel: '#999',
      background: '#fff',
    },
    brandColors: { primary: '#6D28D9' },
    sheet: { handleStyle: {}, corners: null },
    sectionCaption: { uppercase: false, opacity: 1, letterSpacing: 0 },
    variant: 'liquidGlass',
    m3: { onSurfaceVariant: '#49454F' },
  }),
}));

// Partial mock: the panel's badge formatting is stubbed, but the nested board
// rows resolve their caption through the real toBoardName + bundled tables.
vi.mock('@boardsesh/board-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/board-config')>()),
  formatBoardDisplayName: (boardType: string) => boardType.charAt(0).toUpperCase() + boardType.slice(1),
}));

import { GymListPanel } from '../GymListPanel';

const gym = {
  uuid: 'g1',
  name: 'Movement',
  address: '1 Crag St',
  boardCount: 1,
  boardTypes: ['kilter', 'tension'],
} as unknown as FinderGym & Gym;

type GymRowEntry = Extract<GymListRow, { kind: 'gym' }>;

/** A folded "Movement" row; tests override what they exercise. */
function gymRowEntry(overrides: Partial<GymRowEntry> = {}): GymRowEntry {
  const base = { kind: 'gym', key: 'gym:g1', gym, subtitle: '1 Crag St', distance: null, detail: null } as const;
  return { ...base, expanded: false, selected: false, boards: [], boardsPending: false, ...overrides };
}

function makeData(): GymListRow[] {
  return [{ kind: 'sectionHeader', key: 'sh:gyms', label: 'GYMS' }, gymRowEntry()];
}

const claimableGym = {
  uuid: 'g2',
  name: 'Blackheath Boulders',
  address: '2 Boulder Rd',
  boardCount: 0,
  boardTypes: [],
  canClaim: true,
} as unknown as FinderGym & Gym;

function makeExpandedClaimData(): GymListRow[] {
  const claimable = { key: 'gym:g2', gym: claimableGym, detail: claimableGym, subtitle: '2 Boulder Rd' };
  return [gymRowEntry({ ...claimable, expanded: true })];
}

beforeEach(() => {
  ensureVisible.mockClear();
  snapTo.mockClear();
  scrollToIndex.mockClear();
});

describe('GymListPanel', () => {
  it('shows Share only in an expanded public gym without nesting it in the expand button', () => {
    const publicGym = { ...gym, isPublic: true, slug: 'movement' };
    const onPressGym = vi.fn();
    const entries = makeData().map((row) => (row.kind === 'gym' ? { ...row, gym: publicGym, detail: publicGym } : row));
    const panel = (expanded: boolean) => (
      <GymListPanel
        data={entries.map((row) => (row.kind === 'gym' ? { ...row, expanded } : row))}
        mapAvailable
        onPressGym={onPressGym}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />
    );
    const view = render(panel(false));
    expect(view.queryByRole('button', { name: 'mobile.gyms.shareAriaLabel' })).toBeNull();
    view.rerender(panel(true));
    const share = view.getByRole('button', { name: 'mobile.gyms.shareAriaLabel' });
    expect(share.parentElement?.closest('button')).toBeNull();
    fireEvent.click(share);
    expect(onPressGym).not.toHaveBeenCalled();
  });

  it('renders the pinned search slot and the gym rows', () => {
    const { getByTestId, getByText } = render(
      <GymListPanel
        data={makeData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div data-testid="search">search</div>}
      />,
    );
    expect(getByTestId('search')).toBeTruthy();
    expect(getByText('Movement')).toBeTruthy();
    expect(getByText('1 Crag St')).toBeTruthy();
    // Board-type badges render from Gym.boardTypes.
    expect(getByText('Kilter · Tension')).toBeTruthy();
  });

  it('says who runs each gym on its row', () => {
    const data = makeData().map((row) =>
      row.kind === 'gym' ? { ...row, gym: { ...row.gym, listingState: 'CLIMBER_LISTED' } as FinderGym } : row,
    );
    const { getByTestId } = render(
      <GymListPanel
        data={data}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={null}
      />,
    );
    expect(getByTestId('gym-list-listing-pill').textContent).toBe('runBy.pillClimberListed');
  });

  it('invokes onPressGym with the gym when its row is tapped', () => {
    const onPressGym = vi.fn();
    const { getAllByRole } = render(
      <GymListPanel
        data={makeData()}
        mapAvailable
        onPressGym={onPressGym}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    // The only pressable in this data set is the gym row.
    fireEvent.click(getAllByRole('button')[0]);
    expect(onPressGym).toHaveBeenCalledWith(gym);
  });

  it('renders a claim action inside an expanded claimable row and calls onClaimGym', () => {
    const onClaimGym = vi.fn();
    const { getAllByRole } = render(
      <GymListPanel
        data={makeExpandedClaimData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        onClaimGym={onClaimGym}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    // The expanded, claimable, board-less row yields two pressables: the gym
    // header (index 0) and the claim action (index 1).
    const buttons = getAllByRole('button');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(onClaimGym).toHaveBeenCalledWith(claimableGym);
  });

  it("offers See gym inside an expanded row, before the claim, and opens that gym's page", () => {
    const onOpenGym = vi.fn();
    const onClaimGym = vi.fn();
    const { getAllByRole, getByText } = render(
      <GymListPanel
        data={makeExpandedClaimData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        onClaimGym={onClaimGym}
        onOpenGym={onOpenGym}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    // The gym header, See gym, then the claim action.
    const buttons = getAllByRole('button');
    expect(buttons).toHaveLength(3);
    expect(getByText('mobile.gyms.seeGym')).toBeTruthy();
    fireEvent.click(buttons[1]);
    expect(onOpenGym).toHaveBeenCalledWith(claimableGym);
    expect(onClaimGym).not.toHaveBeenCalled();
  });

  it('offers no claim on a gym its staff run, even with a stale canClaim', () => {
    const onClaimGym = vi.fn();
    const runByStaff = makeExpandedClaimData().map((row) =>
      row.kind === 'gym' ? { ...row, gym: { ...row.gym, listingState: 'RUN_BY_GYM' } as FinderGym } : row,
    );
    const { getAllByRole, queryByText } = render(
      <GymListPanel
        data={runByStaff}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        onClaimGym={onClaimGym}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    // Only the gym header row: no claim action.
    expect(getAllByRole('button')).toHaveLength(1);
    expect(queryByText('mobile.gymClaim.claimAction')).toBeNull();
  });

  it('does not render a claim action when no onClaimGym handler is supplied', () => {
    const { getAllByRole } = render(
      <GymListPanel
        data={makeExpandedClaimData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    // Only the gym header row is pressable without a claim handler.
    expect(getAllByRole('button')).toHaveLength(1);
  });

  it('puts the distance on the row and the failed lookup in place of "no gyms"', () => {
    const onRetry = vi.fn();
    const data: GymListRow[] = [
      gymRowEntry({ distance: '2.3 km' }),
      { kind: 'error', key: 'error', title: 'Couldn’t load gyms', detail: 'Check', retryLabel: 'Retry', onRetry },
      { kind: 'notice', key: 'truncated', label: 'Showing the 50 closest of 112' },
    ];
    const handlers = { onPressGym: vi.fn(), onActivateBoard: vi.fn(), onEditGym: vi.fn(), onEditBoard: vi.fn() };
    const view = render(
      <GymListPanel data={data} mapAvailable noBoardsLabel="No boards yet" searchSlot={null} {...handlers} />,
    );
    expect(view.getByText('2.3 km')).toBeTruthy();
    expect(view.getByText('Showing the 50 closest of 112')).toBeTruthy();
    fireEvent.click(view.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the location prompt in place of the list before a location resolves', () => {
    const { getByTestId, queryByText } = render(
      <GymListPanel
        data={makeData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
        locationPrompt={<div data-testid="loc-prompt">grant location</div>}
      />,
    );
    expect(getByTestId('loc-prompt')).toBeTruthy();
    // The list (and its gym rows) is not rendered while the prompt is shown.
    expect(queryByText('Movement')).toBeNull();
  });
});

describe('GymListPanel board rows', () => {
  // The nested board caption used to render the raw `board.boardType`, so every
  // board inside an expanded gym read a lowercase "kilter". Inside a gym the
  // place is redundant, so the caption shows what the board is.
  const gymBoard = {
    uuid: 'b1',
    name: 'Comp wall',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 7,
    gymName: 'Movement',
  } as unknown as UserBoard;

  function makeExpandedGymData(board: UserBoard): GymListRow[] {
    return [gymRowEntry({ expanded: true, boards: [board] })];
  }

  function renderExpanded(board: UserBoard) {
    return render(
      <GymListPanel
        data={makeExpandedGymData(board)}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
  }

  it('shows the no-boards caption only once an empty roster has settled', () => {
    const render1 = (boardsPending: boolean) =>
      render(
        <GymListPanel
          data={[gymRowEntry({ expanded: true, boardsPending })]}
          mapAvailable
          onPressGym={vi.fn()}
          onActivateBoard={vi.fn()}
          onEditGym={vi.fn()}
          onEditBoard={vi.fn()}
          noBoardsLabel="No boards yet"
          searchSlot={<div>search</div>}
        />,
      );
    expect(render1(true).queryByText('No boards yet')).toBeNull();
    cleanup();
    expect(render1(false).getByText('No boards yet')).toBeTruthy();
  });

  it('captions a board with its config, not the raw board type', () => {
    const { getByText, queryByText } = renderExpanded(gymBoard);
    expect(getByText('Comp wall')).toBeTruthy();
    expect(getByText('Original 12×14')).toBeTruthy();
    expect(queryByText('kilter')).toBeNull();
  });

  it('falls back to the brand name when the config is unknown to the bundled tables', () => {
    const { getByText, queryByText } = renderExpanded({ ...gymBoard, layoutId: 99999, sizeId: 99999 } as UserBoard);
    expect(getByText('Kilter')).toBeTruthy();
    expect(queryByText('kilter')).toBeNull();
  });

  it('publishes Edit as a custom action on an expanded gym the viewer can edit and runs the same handler', () => {
    const onEditGym = vi.fn();
    const editableGym = { ...gym, canEdit: true } as unknown as FinderGym & Gym;
    const data: GymListRow[] = [gymRowEntry({ gym: editableGym, detail: editableGym, expanded: true })];
    const { container } = render(
      <GymListPanel
        data={data}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={onEditGym}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    const row = container.querySelector('[data-a11y-actions="mobile.gyms.editGym"]') as HTMLElement;
    expect(row).not.toBeNull();
    fireEvent.doubleClick(row);
    expect(onEditGym).toHaveBeenCalledWith(editableGym);
  });

  it('adds no custom action to a gym the viewer cannot edit', () => {
    const { container } = render(
      <GymListPanel
        data={makeData()}
        mapAvailable
        onPressGym={vi.fn()}
        onActivateBoard={vi.fn()}
        onEditGym={vi.fn()}
        onEditBoard={vi.fn()}
        noBoardsLabel="No boards yet"
        searchSlot={<div>search</div>}
      />,
    );
    expect(container.querySelector('[data-a11y-actions]')).toBeNull();
  });
});
