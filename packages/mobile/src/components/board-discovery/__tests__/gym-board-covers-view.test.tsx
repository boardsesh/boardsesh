// @vitest-environment jsdom
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { AppMenuProps } from '../../AppMenu.types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, { gym = '' } = {}) => [key, gym].filter(Boolean).join(' ') }),
}));
vi.mock('react-native', () => {
  type ListProps = {
    data: unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    keyExtractor: (item: unknown) => string;
    ListFooterComponent?: ReactNode;
  };
  return {
    Platform: { OS: 'ios' },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    View: ({
      children,
      accessibilityElementsHidden,
    }: {
      children?: ReactNode;
      accessibilityElementsHidden?: boolean;
    }) => createElement('div', { 'data-skeletons': accessibilityElementsHidden }, children),
    FlatList: ({ data, renderItem, keyExtractor, ListFooterComponent }: ListProps) =>
      createElement(
        'div',
        null,
        data.map((item, index) => createElement(Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))),
        ListFooterComponent,
      ),
  };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { accent: 'accent', label: 'label', fill: 'fill' } }),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: (props: {
    title: string;
    action?: { accessibilityLabel: string; onPress: () => void };
    children: ReactNode;
  }) =>
    createElement(
      'section',
      { 'aria-label': props.title },
      props.action ? createElement('button', { onClick: props.action.onPress }, props.action.accessibilityLabel) : null,
      props.children,
    ),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityActions?: { name: string }[];
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => void;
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
        'data-actions': props.accessibilityActions?.map(({ name }) => name).join(' '),
        onDoubleClick: () => props.onAccessibilityAction({ nativeEvent: { actionName: 'details' } }),
      },
      props.children,
    ),
}));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ trigger, actions, onSelectIndex, accessibilityLabel, children }: AppMenuProps) =>
    createElement(
      'div',
      { 'data-testid': trigger === 'longPress' ? 'hold-menu' : 'more-menu', 'aria-label': accessibilityLabel },
      children,
      actions.map(({ label }, index) =>
        createElement('i', { key: label, 'data-row': label, onClick: () => onSelectIndex(index) }),
      ),
    ),
}));
vi.mock('../../boards/BoardThumbnail', () => ({
  BoardThumbnail: ({ shape }: { shape: string }) => createElement('img', { alt: '', 'data-shape': shape }),
}));

vi.mock('../DiscoveryBoardArt', () => ({ DiscoveryBoardArt: () => null }));
vi.mock('../BoardRowList', () => ({
  BoardRowList: ({ items, onSelect }: Pick<ComponentProps<typeof BoardRowList>, 'items' | 'onSelect'>) =>
    items.map((item, index) =>
      createElement(
        'button',
        { key: item.key, 'data-testid': 'row', onClick: () => onSelect(item, index) },
        item.title,
      ),
    ),
}));

import type { BoardRowList } from '../BoardRowList';
import { wasPickerQuestionShown } from '../../../lib/boards/picker-question';
import { coverWidthFor } from '../GymBoardCovers';
import { PickerGymRowSection } from '../PickerGymRowSection';
import type { PickerGymRow } from '../use-picker-gym-row';

const wall = (uuid: string, more: Partial<UserBoard> = {}) =>
  ({ uuid, name: uuid, boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40, ...more }) as UserBoard;
const SLAB = wall('slab');
const CAVE = wall('cave');
const ROW: PickerGymRow = {
  gymUuid: 'crux',
  gymName: 'Crux',
  covers: [
    { board: SLAB, name: 'The slab', size: null, angle: '40°', isCurrent: true },
    { board: CAVE, name: 'The cave', size: '10x12', angle: '55°', isCurrent: false },
  ],
  isLoading: false,
  holdsHeight: false,
  isStacked: false,
  question: null,
  boardUuids: new Set(['slab', 'cave']),
};
const onPick = vi.fn();
const onSeeGym = vi.fn();
const onDetails = vi.fn();
const onMenuAction = vi.fn<ComponentProps<typeof PickerGymRowSection>['onMenuAction']>();
const CAN_ALL = { canPin: true, canDownload: true, canOpenDetails: true, canManage: true, canReport: false };
const NO_MENU = { itemOptions: {}, menuCapabilities: undefined };
const show = (
  more: Partial<PickerGymRow> = {},
  menu: Pick<ComponentProps<typeof PickerGymRowSection>, 'itemOptions' | 'menuCapabilities'> = NO_MENU,
) =>
  render(
    createElement(PickerGymRowSection, {
      row: { ...ROW, ...more },
      onPick,
      onDetails,
      onMenuAction,
      onSeeGym,
      ...menu,
    }),
  );
/** The slab is the climber's, the cave somebody else's. */
const MINE = { itemOptions: { climbersBoardKeys: new Set(['slab']), currentUserId: 'me' }, menuCapabilities: CAN_ALL };
const menuRows = (testId: string) =>
  [...screen.getByTestId(testId).querySelectorAll<HTMLElement>(':scope > [data-row]')].map(
    ({ dataset }) => dataset.row,
  );
const covers = () => screen.getAllByTestId('gym-board-cover');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('marks the board they’re on with a check and in words, not by colour alone', () => {
  show();
  expect(covers().map((cover) => cover.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
  expect(covers().map((cover) => cover.querySelectorAll('[data-icon="check.small"]').length)).toEqual([1, 0]);
});

it('says each board in full, and a tap picks it with its place in the row', () => {
  show();
  expect(covers().map((cover) => cover.getAttribute('aria-label'))).toEqual([
    'The slab, mobile.discovery.onIt, 40°',
    'The cave, 10x12 · 55°',
  ]);
  fireEvent.click(covers()[1]);
  expect(onPick.mock.calls).toEqual([[CAVE, { pickSource: 'gym_walls', section: 'gym_row', position: 1 }]]);
});

it('has the picker’s board menu on the climber’s own boards, on a ⋯, a hold and for a screen reader', () => {
  show({}, MINE);
  expect(screen.getAllByTestId('more-menu')).toHaveLength(1);
  expect(screen.getByTestId('more-menu').getAttribute('aria-label')).toBe('mobile.discovery.cardActionsAria');
  expect(menuRows('more-menu')).toEqual([
    'mobile.discovery.menu.climbHere',
    'mobile.discovery.menu.pin',
    'mobile.boardDetail.details',
    'mobile.manage.unfollowRow',
  ]);
  expect(menuRows('hold-menu')).toEqual(menuRows('more-menu'));
  expect(covers().map(({ dataset }) => dataset.actions)).toEqual(['pin details unfollow', undefined]);
  // The ⋯ is beside the cover's own target, or the cover would take its tap.
  expect(covers()[0].contains(screen.getByTestId('more-menu'))).toBe(false);
});

it('runs a menu row with the board’s place, through the row’s own pick and details', () => {
  show({}, MINE);
  const row = (label: string) => screen.getByTestId('more-menu').querySelector(`[data-row="${label}"]`)!;
  fireEvent.click(row('mobile.manage.unfollowRow'));
  expect(onPick).not.toHaveBeenCalled();
  const [item, action, via, section] = onMenuAction.mock.calls[0];
  expect([item.key, action, via, section.section]).toEqual(['slab', 'unfollow', 'menu_button', 'gym_row']);
  const pick = { pickSource: 'gym_walls', section: 'gym_row', position: 0 };
  section.select();
  expect(onPick.mock.calls).toEqual([[SLAB, pick]]);
  section.openDetails(item);
  expect(onDetails.mock.calls).toEqual([[item, pick]]);
  fireEvent.doubleClick(covers()[0]);
  expect(onMenuAction.mock.calls[1].slice(1, 3)).toEqual(['details', 'accessibility']);
});

it('says where an unfinished Spraywall’s import is, not a size and an angle nobody can climb at', () => {
  const sprayImport = { wallUuid: 'slab', versionId: 'v1', stage: 'ready' } as UserBoard['sprayImport'];
  const garage = wall('slab', { boardType: 'spray', sprayImport });
  show({ covers: [{ ...ROW.covers[0], board: garage, name: 'Garage', isCurrent: false }, ROW.covers[1]] }, MINE);
  expect(covers()[0].textContent).toBe('GaragesprayImport.ready');
  expect(covers()[0].getAttribute('aria-label')).toContain('sprayImport.ready');
  expect(menuRows('more-menu')).not.toContain('mobile.discovery.menu.climbHere');
});

it('shows every board whole', () => {
  show();
  expect([...document.querySelectorAll('img')].map((art) => art.dataset.shape)).toEqual(['cover', 'cover']);
});

it('has the boards under each other when asked for rows, and a tap there picks as on a cover', () => {
  show({ isStacked: true });
  expect(screen.queryByTestId('gym-board-cover')).toBeNull();
  const rows = screen.getAllByTestId('row');
  expect(rows.map(({ textContent }) => textContent)).toEqual(['The slab', 'The cave']);
  fireEvent.click(rows[1]);
  expect(onPick.mock.calls).toEqual([[CAVE, { pickSource: 'gym_walls', section: 'gym_row', position: 1 }]]);
});

it('says that a question was on screen, once it is', () => {
  show();
  expect(wasPickerQuestionShown('7')).toBe(false);
  show({ question: '7' });
  expect(wasPickerQuestionShown('7')).toBe(true);
});

it('names the gym, and leads to its page', () => {
  show();
  expect(screen.getByLabelText('mobile.inRange.atGym Crux')).toBeTruthy();
  fireEvent.click(screen.getByText('mobile.gyms.seeGymAria Crux'));
  expect(onSeeGym).toHaveBeenCalledWith('crux');
});

it('has no gym to lead to until its name is known', () => {
  show({ gymName: null, isLoading: true, holdsHeight: true });
  expect(screen.getByLabelText('mobile.addWizard.gymBoardsLoading')).toBeTruthy();
  expect(screen.queryByText(/seeGymAria/)).toBeNull();
  expect(document.querySelectorAll('[data-skeletons="true"]')).toHaveLength(1);
});

it('fits three covers on an iPhone, shows part of a fourth, and stops growing on a wide screen', () => {
  expect(coverWidthFor(390, 3)).toBe(111);
  const withMore = coverWidthFor(390, 4);
  expect(16 + 3 * (withMore + 12)).toBeLessThan(390 - withMore * 0.25);
  expect(coverWidthFor(900, 3)).toBe(132);
});
