// @vitest-environment jsdom
import { createElement, Fragment, type ComponentProps, type ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoveryBoardItem } from '../../board-discovery/BoardDiscoveryCardView';

const look = vi.hoisted(() => ({ fontScale: 1, width: 390 }));
type ButtonProps = { title?: string; accessibilityLabel: string; onPress: () => void; testID?: string };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      [key.split('.').at(-1), ...Object.values(values ?? {})].join(' '),
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: look.width, height: 844, fontScale: look.fontScale }),
  View: ({
    children,
    testID,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityLabel?: string;
  }) => createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  FlatList: (props: {
    data: object[];
    renderItem: (info: object) => ReactNode;
    keyExtractor: (item: object) => string;
  }) =>
    props.data.map((item, index) =>
      createElement(Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index })),
    ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: 'liquidGlass', systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, borderRadius: {} }));
const button = vi.hoisted(() => async () => {
  const { createElement: create } = await import('react');
  return ({ title, accessibilityLabel, onPress, testID }: ButtonProps) =>
    create('button', { onClick: onPress, 'aria-label': accessibilityLabel, 'data-testid': testID }, title);
});
vi.mock('../../Button', async () => ({ Button: await button() }));
vi.mock('../../ChromeIconButton', async () => ({ ChromeIconButton: await button() }));
vi.mock('../../CardActionRow', async () => {
  const { createElement: create } = await import('react');
  const Action = await button();
  return {
    CardActionRow: ({ primary }: { primary: ButtonProps }) =>
      create('footer', { 'data-testid': 'action-row' }, create(Action, primary)),
  };
});
vi.mock('../../Card', () => ({ Card: ({ children }: { children?: ReactNode }) => children }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, ...props }: ButtonProps & { children?: ReactNode }) =>
    createElement(
      'button',
      { onClick: props.onPress, 'aria-label': props.accessibilityLabel, 'data-testid': props.testID },
      children,
    ),
}));
vi.mock('../../board-discovery/BoardRow', () => ({
  BoardRow: ({ item, onPress }: { item: DiscoveryBoardItem; onPress: (item: DiscoveryBoardItem) => void }) =>
    createElement('button', { onClick: () => onPress(item), 'aria-label': `${item.title}, ${item.subtitle}` }),
}));
vi.mock('../../board-discovery/DiscoveryBoardArt', () => ({ DiscoveryBoardArt: () => null }));
vi.mock('../../boards/BoardThumbnail', () => ({
  BoardThumbnail: () => createElement('img', { 'data-testid': 'art', alt: '' }),
}));

import { arrivalCovers } from '../arrival-covers';
import { GymArrivalCardView } from '../GymArrivalCardView';
import { FIRST, SECOND } from './arrival-card-fixture';

const taps = { onSwitch: vi.fn(), onDismiss: vi.fn() };
const show = (more: Partial<ComponentProps<typeof GymArrivalCardView>> = {}) =>
  render(
    createElement(GymArrivalCardView, {
      gymName: 'Bravo',
      covers: arrivalCovers([FIRST], { b1: 25 }),
      evidence: 'serial',
      ...taps,
      ...more,
    }),
  );
const several = arrivalCovers([FIRST, SECOND], {});

beforeEach(() => Object.assign(look, { fontScale: 1, width: 390 }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('one board', () => {
  it('names the gym, the board and its angle, and reads as one sentence', () => {
    show();
    expect(screen.getByTestId('gym-arrival-card').textContent).toBe('youAreAtBravoKilter Original\u00a0· 25°switch');
    expect(screen.getByLabelText('youAreAtPlace Bravo. Kilter Original, 25°')).toBeTruthy();
    expect(screen.getAllByTestId('art')).toHaveLength(1);
  });

  it('switches to it, or is waved away', () => {
    show();
    fireEvent.click(screen.getByLabelText('switchTo Kilter Original'));
    expect(taps.onSwitch.mock.calls).toEqual([[FIRST]]);
    fireEvent.click(screen.getByTestId('gym-arrival-dismiss'));
    expect(taps.onDismiss).toHaveBeenCalledOnce();
  });

  it('says the board’s own name once for a wall at no gym', () => {
    show({ gymName: null });
    expect(screen.getByTestId('gym-arrival-card').textContent).toBe('youAreAtKilter Original25°switch');
    expect(screen.getByLabelText('youAreAtPlace Kilter Original. 25°')).toBeTruthy();
  });

  it.each([
    ['large text', { fontScale: 1.5 }],
    ['a narrow phone', { width: 320 }],
  ])('puts Switch under the words with %s', (_what, changes) => {
    Object.assign(look, changes);
    show();
    expect(screen.getByTestId('action-row').textContent).toBe('switch');
    expect(screen.getAllByTestId('gym-arrival-switch')).toHaveLength(1);
  });

  it.each([
    ['serial', 'bluetooth'],
    ['known_box', 'bluetooth'],
    ['box_and_gps', 'bluetooth'],
    ['gps', 'location.fill'],
    ['wifi', 'location.fill'],
  ] as const)('shows how it knows: %s', (evidence, icon) => {
    const { container } = show({ evidence });
    expect(container.querySelector('i')?.dataset.icon).toBe(icon);
  });
});

describe('several boards', () => {
  it('has each of them to tap, and no Switch', () => {
    show({ covers: several });
    expect(screen.queryByTestId('gym-arrival-switch')).toBeNull();
    expect(screen.getByLabelText('youAreAtPlace Bravo. whichBoard')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('The cave, 40°'));
    expect(taps.onSwitch.mock.calls.map(([board]) => board)).toEqual([SECOND]);
  });

  it('has them under each other with large text', () => {
    look.fontScale = 2;
    show({ covers: several });
    expect(screen.queryByTestId('gym-board-cover')).toBeNull();
    fireEvent.click(screen.getByLabelText('The cave, 40°'));
    expect(taps.onSwitch.mock.calls.map(([board]) => board)).toEqual([SECOND]);
  });
});
