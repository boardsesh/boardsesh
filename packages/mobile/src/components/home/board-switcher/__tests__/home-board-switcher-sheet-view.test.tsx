// @vitest-environment jsdom
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const look = vi.hoisted(() => ({
  fontScale: 1,
  variant: 'liquidGlass',
  os: 'ios',
  version: '26.1',
  sheet: null as unknown,
}));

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
      get Version() {
        return look.version;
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
  look.version = '26.1';
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('asks which board when the app opened it, and has its own heading otherwise', () => {
  show({ isAsking: true });
  expect(document.querySelector('header')?.textContent).toContain('mobile.gymArrival.whichBoard');
  cleanup();
  show();
  expect(document.querySelector('header')?.textContent).toContain('mobile.home.boardSwitcher.title');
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

it('opens over a bit more than half of the screen, and drags to the large height', () => {
  show();
  const { snapPoints } = look.sheet as { snapPoints: [number, string] };
  expect(look.sheet).toMatchObject({ snapPoints: [expect.any(Number), '90%'], androidContentSized: true });
  // iOS 26 adds the inset of 34, scales the sheet to the card between its margins, and floats it 8 off the bottom.
  const card = (snapPoints[0] + 34) * ((390 - 16) / 390);
  expect((card + 8) / 844).toBeCloseTo(0.57, 2);
  expect(screen.getByTestId('home-board-switcher').dataset.style).toBe('{}');
  cleanup();
  look.version = '18.5';
  show();
  expect(look.sheet).toMatchObject({ snapPoints: [Math.round(844 * 0.57 - 34), '90%'] });
});

it('is as tall on Android with all around its list, also once a switch failed', () => {
  look.os = 'android';
  show();
  const listHeight = () => screen.getByTestId('home-board-switcher').dataset.style;
  // Around it: the drag handle, the header, and the navigation bar that Material keeps free.
  expect(listHeight()).toBe(JSON.stringify({ maxHeight: 481 - 48 - 56 - 34 }));
  const { onHeaderLayout } = look.sheet as { onHeaderLayout: (height: number) => void };
  act(() => onHeaderLayout(56 + 40));
  expect(listHeight()).toBe(JSON.stringify({ maxHeight: 481 - 48 - 96 - 34 }));
});

it('opens higher in a short window, where the climber’s other boards would be out of sight', () => {
  // A phone on its side only has room for the large height.
  expect(switcherDetent({ width: 874, height: 402 }, 21)).toBeNull();
  const listIn = (width: number, height: number) => switcherListMaxHeight({ width, height }, 24, 56);
  expect(listIn(411, 915) + 48 + 56 + 24).toBe(Math.round(915 * 0.57));
  // A short phone opens further, for most of the first other board and not only its heading.
  expect(listIn(411, 731) + 48 + 56 + 24).toBe(460);
  // On its side, half of a split screen, and a strip that has no room for more than two rows.
  expect(listIn(915, 412)).toBeGreaterThan(226);
  expect(listIn(411, 300)).toBeGreaterThanOrEqual(136);
  expect(listIn(411, 200)).toBe(136);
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
