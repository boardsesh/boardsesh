// @vitest-environment jsdom
import { createElement, Fragment, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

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
vi.mock('../../boards/BoardThumbnail', () => ({
  BoardThumbnail: ({ shape }: { shape: string }) => createElement('img', { alt: '', 'data-shape': shape }),
}));

import { coverWidthFor } from '../GymBoardCovers';
import { PickerGymRowSection } from '../PickerGymRowSection';
import type { PickerGymRow } from '../use-picker-gym-row';

const SLAB = { uuid: 'slab' } as UserBoard;
const CAVE = { uuid: 'cave' } as UserBoard;
const ROW: PickerGymRow = {
  gymUuid: 'crux',
  gymName: 'Crux',
  covers: [
    { board: SLAB, name: 'The slab', size: null, angle: '40°', isCurrent: true },
    { board: CAVE, name: 'The cave', size: '10x12', angle: '55°', isCurrent: false },
  ],
  isLoading: false,
  holdsHeight: false,
  boardUuids: new Set(['slab', 'cave']),
};
const onPick = vi.fn();
const onSeeGym = vi.fn();
const show = (more: Partial<PickerGymRow> = {}) =>
  render(createElement(PickerGymRowSection, { row: { ...ROW, ...more }, onPick, onSeeGym }));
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
  expect(covers().map((cover) => cover.getAttribute('aria-label'))).toEqual(['The slab, 40°', 'The cave, 10x12 · 55°']);
  fireEvent.click(covers()[1]);
  expect(onPick.mock.calls).toEqual([[CAVE, { pickSource: 'gym_walls', section: 'gym_row', position: 1 }]]);
});

it('shows every board whole', () => {
  show();
  expect([...document.querySelectorAll('img')].map((art) => art.dataset.shape)).toEqual(['cover', 'cover']);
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
