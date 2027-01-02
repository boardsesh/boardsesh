// @vitest-environment jsdom
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const look = vi.hoisted(() => ({ fontScale: 1, variant: 'liquidGlass', os: 'ios', sheet: null as unknown }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../../../test/flatten-style');
  type ListProps = {
    data: unknown[];
    renderItem: (info: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
    ListFooterComponent?: ReactNode;
    style?: unknown;
    testID?: string;
  };
  return {
    Platform: {
      get OS() {
        return look.os;
      },
    },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: look.fontScale }),
    View: ({ children, testID, style }: { children?: ReactNode; testID?: string; style?: unknown }) =>
      createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flattenStyle(style)) }, children),
    FlatList: ({ data, renderItem, keyExtractor, ListFooterComponent, style, testID }: ListProps) =>
      createElement(
        'div',
        { 'data-testid': testID, 'data-style': JSON.stringify(flattenStyle(style)) },
        data.map((item) => createElement(Fragment, { key: keyExtractor(item) }, renderItem({ item }))),
        ListFooterComponent,
      ),
  };
});
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: look.variant, systemColors: { accent: 'accent', label: 'label', fill: 'fill' } }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../../../ModalSheet', () => ({
  ModalSheet: ({ header, children, ...props }: { header: ReactNode; children: ReactNode }) => {
    look.sheet = props;
    return createElement('div', null, header, children);
  },
}));
vi.mock('../../../sheet-presentation', async () => ({
  BottomSheetFlatList: (await import('react-native')).FlatList,
}));
vi.mock('../../../SheetTopBar', () => ({
  SheetTopBar: ({
    title,
    leading,
    trailingAccessory,
  }: {
    title: string;
    leading: { kind: string; onPress: () => void };
    trailingAccessory: ReactNode;
  }) =>
    createElement(
      'header',
      null,
      createElement('button', { onClick: leading.onPress }, leading.kind),
      title,
      trailingAccessory,
    ),
}));
vi.mock('../../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, accessibilityLabel),
}));
vi.mock('../../../InlineSheetError', () => ({
  InlineSheetError: ({ message, visible }: { message: string | null; visible: boolean }) =>
    visible ? createElement('p', { role: 'alert' }, message) : null,
}));
vi.mock('../../../EmptyState', () => ({
  EmptyState: ({ title, actions }: { title: string; actions?: ReactNode }) => createElement('p', null, title, actions),
}));
vi.mock('../../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../../Text', () => ({
  Text: ({ children, color }: { children?: ReactNode; color?: string }) =>
    createElement('span', { 'data-color': color }, children),
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityState: { selected: boolean };
    testID: string;
  }) =>
    createElement(
      'button',
      {
        onClick: props.onPress,
        'aria-label': props.accessibilityLabel,
        'aria-pressed': props.accessibilityState.selected,
        'data-testid': props.testID,
      },
      props.children,
    ),
}));
vi.mock('../../../boards/BoardThumbnail', () => ({ BoardThumbnail: () => null }));

import { homeSwitcherBoards } from '../home-switcher-boards';
import { HomeBoardSwitcherSheetView } from '../HomeBoardSwitcherSheetView';
import { coverWidthFor } from '../SwitcherCovers';
import { switcherDetent, switcherListMaxHeight } from '../switcher-sheet-height';

const board = (uuid: string, name: string, gymName: string | null, angle: number) =>
  ({
    uuid,
    name,
    gymName,
    gymUuid: gymName,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle,
  }) as UserBoard;
const HERE = board('here', 'The slab', 'Blochaus', 40);
const NEXT = board('next', 'The cave', 'Blochaus', 55);
const FAR = board('far', 'The far one', 'Klättercentret', 30);
const taps = { select: vi.fn(), close: vi.fn(), picker: vi.fn(), signIn: vi.fn(), retry: vi.fn() };

const show = (more: Partial<ComponentProps<typeof HomeBoardSwitcherSheetView>> = {}) =>
  render(
    createElement(HomeBoardSwitcherSheetView, {
      visible: true,
      boards: homeSwitcherBoards({
        anchor: HERE,
        currentUuid: 'here',
        currentAngle: 40,
        gymBoards: [HERE, NEXT],
        isGymLoading: false,
        ownBoards: [FAR],
        rememberedAngles: {},
      }),
      isLoadingOwn: false,
      hasMoreOwn: false,
      note: null,
      error: null,
      onSelect: taps.select,
      onClose: taps.close,
      onOpenPicker: taps.picker,
      onSignIn: taps.signIn,
      onRetry: taps.retry,
      onFullyDismissed: vi.fn(),
      ...more,
    }),
  );
const covers = () => screen.queryAllByTestId('home-board-switcher-cover');
const rows = () => screen.queryAllByTestId('home-board-switcher-row');

beforeEach(() => {
  look.fontScale = 1;
  look.os = 'ios';
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('has the close leading, and search and add trailing', () => {
  show();
  const bar = within(document.querySelector('header') as HTMLElement);
  expect(bar.getAllByRole('button').map((button) => button.textContent)).toEqual([
    'close',
    'mobile.home.boardSwitcher.search',
    'mobile.addBoard.aria',
  ]);
  for (const button of bar.getAllByRole('button')) {
    fireEvent.click(button);
  }
  expect(taps.close).toHaveBeenCalledOnce();
  expect(taps.picker).toHaveBeenCalledTimes(2);
});

it('marks the board they’re on with a check and in words, not by colour alone', () => {
  show();
  expect(covers().map((cover) => cover.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  expect(covers().map((cover) => cover.querySelectorAll('[data-icon="check.small"]').length)).toEqual([1, 0]);
});

it('says each board in full, and switches with a tap', () => {
  show();
  expect([...covers(), ...rows()].map((each) => each.getAttribute('aria-label'))).toEqual([
    'The slab, 40°',
    'The cave, 55°',
    'The far one, Klättercentret · 30°',
  ]);
  fireEvent.click(covers()[1]);
  fireEvent.click(rows()[0]);
  expect(taps.select.mock.calls).toEqual([[NEXT], [FAR]]);
});

it('lists every board as a row at large text, with the same mark', () => {
  look.fontScale = 2;
  show();
  expect(covers()).toHaveLength(0);
  expect(rows().map((row) => row.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
  expect(rows()[0].querySelectorAll('[data-icon="check.small"]')).toHaveLength(1);
});

it('says why boards are missing, and what to do', () => {
  show({ note: { kind: 'failed' } });
  fireEvent.click(screen.getByText('mobile.errorRetry'));
  expect(taps.retry).toHaveBeenCalledOnce();
  cleanup();
  show({ note: { kind: 'signedOut' } });
  fireEvent.click(screen.getByText('mobile.signInCta'));
  expect(taps.signIn).toHaveBeenCalledOnce();
  cleanup();
  show({ note: { kind: 'downloaded', notice: 'pickerNoticeOfflineMode' } });
  expect(screen.getByText('mobile.offline.pickerNoticeOfflineMode')).toBeTruthy();
});

it('ends with the way to all their boards when there are more than it lists', () => {
  show();
  expect(screen.queryByText('mobile.home.boardSwitcher.allBoards')).toBeNull();
  cleanup();
  show({ hasMoreOwn: true });
  const more = screen.getByText('mobile.home.boardSwitcher.allBoards');
  expect(rows()[0].compareDocumentPosition(more)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(more);
  expect(taps.picker).toHaveBeenCalledOnce();
});

it('opens on the gym’s boards and two others, and drags to the large height', () => {
  show();
  // 57% of 844, and iOS adds the 34 under it.
  expect(look.sheet).toMatchObject({ snapPoints: [447, '90%'], androidContentSized: true });
  expect(screen.getByTestId('home-board-switcher').dataset.style).toBe('{}');
  cleanup();
  look.os = 'android';
  show();
  // Without the drag handle and the top bar.
  expect(screen.getByTestId('home-board-switcher').dataset.style).toBe(JSON.stringify({ maxHeight: 481 - 48 - 56 }));
});

it('opens as tall as two boards need on a small phone, and large on a phone on its side', () => {
  const small = switcherDetent({ width: 375, height: 667 }, 0) ?? 0;
  expect(small / 667).toBeGreaterThan(0.6);
  expect(small / 667).toBeLessThan(0.75);
  expect(switcherDetent({ width: 874, height: 402 }, 21)).toBeNull();
  expect(switcherListMaxHeight({ width: 915, height: 412 })).toBeLessThan(412 * 0.8);
});

it('shows a failed switch', () => {
  show({ error: 'Couldn’t move' });
  expect(screen.getByRole('alert').textContent).toBe('Couldn’t move');
});

it('fits three covers, and shows a part of the next one when there are more', () => {
  const gutters = 32;
  expect(3 * coverWidthFor(390, 3) + 2 * 12 + gutters).toBeLessThanOrEqual(390);
  expect(coverWidthFor(390, 3)).toBe(111);
  const narrower = coverWidthFor(390, 4);
  const shownOfFourth = 390 - 16 - 3 * (narrower + 12);
  expect(shownOfFourth).toBeGreaterThan(20);
  expect(shownOfFourth).toBeLessThan(narrower / 2);
  // A tablet’s covers stay covers.
  expect(coverWidthFor(900, 3)).toBe(132);
});
