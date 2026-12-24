// @vitest-environment jsdom
// The panels behind a climb row and a Logbook row stay mounted, so a screen
// reader could land on Play next or Delete with nothing on screen (#9013).
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import { act, cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { AccessibilityActionEvent } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

type SwipeProps = {
  children?: ReactNode;
  renderLeftActions?: (progress: unknown, translation: unknown) => ReactNode;
  renderRightActions?: (progress: unknown, translation: unknown) => ReactNode;
  onSwipeableOpenStartDrag: () => void;
  onSwipeableOpen: (direction: 'left' | 'right') => void;
  onSwipeableClose: () => void;
};
type RowProps = {
  accessibilityActions?: { name: string; label?: string }[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
};
const live = vi.hoisted(() => ({ swipe: null as unknown, row: null as unknown }));
const swipe = () => live.swipe as SwipeProps;
const row = () => live.row as RowProps;

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
  View: ({ children, ...props }: { children?: ReactNode } & RowProps) => {
    if (props.onAccessibilityAction) {
      live.row = props;
    }
    return createElement('div', null, children);
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
  Extrapolation: { CLAMP: 'clamp' },
  interpolate: () => 0,
  runOnJS: (callback: unknown) => callback,
  useAnimatedReaction: () => {},
  useAnimatedStyle: () => ({}),
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  useExclusiveGestures: () => ({}),
  useLongPressGesture: () => ({}),
  useSimultaneousGestures: () => ({}),
  useTapGesture: () => ({}),
}));
vi.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  default: (props: SwipeProps) => {
    live.swipe = props;
    return createElement(
      'div',
      null,
      props.renderLeftActions?.({ value: 0 }, { value: 0 }),
      props.renderRightActions?.({ value: 0 }, { value: 0 }),
      props.children,
    );
  },
}));
vi.mock('../use-full-swipe', () => ({
  useFullSwipe: () => ({ gesture: {}, onOpened: () => {}, onClosed: () => {} }),
}));
vi.mock('../use-swipe-direction-lock', () => ({ useSwipeDirectionLock: () => ({}) }));
vi.mock('../PressableSurface', () => {
  const surface = (props: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessible?: boolean;
    accessibilityElementsHidden?: boolean;
    importantForAccessibility?: string;
  }) =>
    createElement(
      'button',
      {
        'aria-label': props.accessibilityLabel,
        'data-reach': [props.accessible, props.accessibilityElementsHidden, props.importantForAccessibility].join(),
      },
      props.children,
    );
  return { PressableSurface: surface, StaticPressableSurface: surface };
});
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../Text', () => ({ Text: () => null }));
vi.mock('../ClimbListItemContent', () => ({ ClimbListItemContent: () => null }));
vi.mock('../climb-actions/ClimbActionsMenu', () => ({ useClimbMenu: () => null }));
vi.mock('../climb-actions/ClimbMenu', () => ({ ClimbMenu: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../climb-actions/ClimbListRowMenu', () => ({
  ClimbListRowMenu: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('../../lib/climb-row-display-preference', () => ({ useClimbRowField: () => true }));
vi.mock('../../lib/haptics', () => ({
  hapticLight: () => {},
  hapticMedium: () => {},
  hapticSelection: () => {},
  hapticSuccess: () => {},
}));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: {}, systemColors: {}, colorScheme: 'dark' }),
}));
vi.mock('../climb-list-row-colors', () => ({ selectedRowColors: () => ({ fill: '#eee', accent: '#6D28D9' }) }));
vi.mock('../climb-list-thumbnail-metrics', () => ({
  climbListThumbnailSize: () => ({ width: 76, height: 96 }),
  useClimbListThumbnailSize: () => ({ width: 76, height: 96 }),
}));
vi.mock('../climb-list-row-styles', () => ({
  CLIMB_ROW_GUTTER: 16,
  climbListRowStyles: {},
  climbRowSeparatorInsetStyle: () => ({}),
}));

import { ClimbListRowView, type ClimbListRowViewProps } from '../ClimbListRow';
import { LogbookSwipeShell } from '../you/LogbookSwipeShell';

const HIDDEN = 'false,true,no-hide-descendants';
const REACHABLE = 'true,false,auto';
const PLAY_NEXT = 'mobile.climbActions.playNext';
const PLAYLIST = 'actions.playlist.popover.title';

type RowMenu = ClimbListRowViewProps['menu'];
const menuPublishing = (...names: RowMenu['accessibilityActions'][number]['name'][]): RowMenu => ({
  rows: [],
  onSelectIndex: () => {},
  menuKey: 'climb',
  accessibilityActions: names.map((name) => ({ name, label: name })),
  onAccessibilityAction: vi.fn(),
});

const climbRow = (uuid: string, overrides: Partial<ClimbListRowViewProps> = {}) => (
  <ClimbListRowView
    climb={{ uuid, name: 'Test Climb' } as Climb}
    boardName="kilter"
    layoutId={1}
    sizeId={10}
    setIds="1"
    angle={40}
    onPlayNext={() => {}}
    onOpenPlaylist={() => {}}
    renderContent={() => null}
    quickActionsEnabled
    thumbnailEnabled
    menu={menuPublishing()}
    {...overrides}
  />
);
const logbookRow = (uuid: string) => (
  <LogbookSwipeShell
    ascent={{ uuid } as AscentFeedItem}
    menu={menuPublishing()}
    onActivate={() => {}}
    onEdit={() => {}}
    onDeleteRequest={() => {}}
    actionable
    accessibilityLabel="Sent Test Climb"
    rowStyle={{}}
  >
    {null}
  </LogbookSwipeShell>
);

const runAction = (actionName: string) =>
  row().onAccessibilityAction?.({ nativeEvent: { actionName } } as AccessibilityActionEvent);

afterEach(cleanup);

describe.each([
  { name: 'a climb row', element: climbRow, leading: PLAY_NEXT, trailing: PLAYLIST },
  {
    name: 'a Logbook row',
    element: logbookRow,
    leading: 'mobile.logbook.row.editAction',
    trailing: 'mobile.logbook.row.deleteAction',
  },
])('the swipe panels behind $name', ({ element, leading, trailing }) => {
  const setup = () => {
    const screen = render(element('one'));
    const reach = (label: string) =>
      screen.container.querySelector(`[aria-label="${label}"]`)?.getAttribute('data-reach');
    return { ...screen, panels: () => [reach(leading), reach(trailing)] };
  };

  it('are out of reach at rest and during a drag', () => {
    const { panels } = setup();
    expect(panels()).toEqual([HIDDEN, HIDDEN]);
    act(() => swipe().onSwipeableOpenStartDrag());
    expect(panels()).toEqual([HIDDEN, HIDDEN]);
  });

  it('expose only the side the row is open on, and hide again once it shuts', () => {
    const { panels } = setup();
    act(() => swipe().onSwipeableOpenStartDrag());
    act(() => swipe().onSwipeableOpen('right'));
    expect(panels()).toEqual([REACHABLE, HIDDEN]);
    act(() => swipe().onSwipeableClose());
    expect(panels()).toEqual([HIDDEN, HIDDEN]);
    act(() => swipe().onSwipeableOpenStartDrag());
    act(() => swipe().onSwipeableOpen('left'));
    expect(panels()).toEqual([HIDDEN, REACHABLE]);
  });

  it('hide again when the open row recycles', () => {
    const { panels, rerender } = setup();
    act(() => swipe().onSwipeableOpenStartDrag());
    act(() => swipe().onSwipeableOpen('right'));
    rerender(element('two'));
    expect(panels()).toEqual([HIDDEN, HIDDEN]);
  });

  it('are both offered as actions of the row', () => {
    setup();
    expect(row().accessibilityActions?.map((action) => action.label)).toEqual([undefined, leading, trailing]);
  });
});

describe('a climb row whose menu publishes some of the swipes', () => {
  it('adds the missing one, runs it itself and leaves the rest to the menu', () => {
    const onPlayNext = vi.fn();
    const onOpenPlaylist = vi.fn();
    const menu = menuPublishing('playlist', 'share');
    render(climbRow('one', { onPlayNext, onOpenPlaylist, menu }));
    expect(row().accessibilityActions?.map((action) => action.name)).toEqual([
      'activate',
      'playNext',
      'playlist',
      'share',
    ]);
    runAction('playNext');
    expect(onPlayNext).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'one' }));
    expect(menu.onAccessibilityAction).not.toHaveBeenCalled();
    runAction('playlist');
    expect(menu.onAccessibilityAction).toHaveBeenCalledOnce();
    expect(onOpenPlaylist).not.toHaveBeenCalled();
  });

  it('opens the playlist picker itself on a row with no menu', () => {
    const onOpenPlaylist = vi.fn();
    render(climbRow('one', { onPlayNext: undefined, onOpenPlaylist }));
    expect(row().accessibilityActions?.map((action) => action.name)).toEqual(['activate', 'playlist']);
    runAction('playlist');
    expect(onOpenPlaylist).toHaveBeenCalledOnce();
  });
});
