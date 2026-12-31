// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClimbArtCardProps } from '../../ClimbArtCard';

const phone = vi.hoisted(() => ({ fontScale: 1, isBold: false }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: () => null,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: phone.fontScale }),
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: <Item,>({
    data,
    horizontal,
    renderItem,
    keyExtractor,
  }: {
    data: readonly Item[];
    horizontal?: boolean;
    renderItem: (row: { item: Item; index: number }) => ReactNode;
    keyExtractor: (item: Item) => string;
  }) =>
    createElement(
      'ul',
      { 'data-horizontal': horizontal },
      data.map((item, index) => createElement('li', { key: keyExtractor(item) }, renderItem({ item, index }))),
    ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ textStyles: { caption1: { fontSize: 12, lineHeight: 16 } } }),
}));
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => phone.isBold }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../ClimbArtCard', () => ({
  CLIMB_ART: { width: 148, height: 188 },
  climbArtForWidth: (width: number) => ({ width, height: 132 }),
  ClimbArtCard: (card: ClimbArtCardProps) => (
    <button
      onClick={card.onPress}
      data-testid={card.testID}
      data-width={card.art?.width}
      data-detail-height={card.detailHeight}
      data-board={card.boardName ?? 'none'}
      aria-label={card.accessibilityLabel}
    >
      {[card.name, card.gradeLabel, card.meta, card.detail].filter(Boolean).join(' | ')}
    </button>
  ),
}));

import { HomeClimbCards, type HomeClimbCard } from '../HomeClimbCards';

const cardFor = (climbUuid: string, change: Partial<HomeClimbCard> = {}): HomeClimbCard => ({
  key: climbUuid,
  climbUuid,
  name: `Climb ${climbUuid}`,
  frames: 'p1r12',
  board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' },
  grade: 'V5',
  accessibilityLabel: `Climb ${climbUuid}, V5`,
  testID: climbUuid,
  ...change,
});
const show = (cards: HomeClimbCard[], size: 'large' | 'compact' = 'large') => {
  const onOpen = vi.fn();
  return { onOpen, ...render(<HomeClimbCards cards={cards} size={size} onOpen={onOpen} />) };
};
const roomFor = (testId: string) => Number(screen.getByTestId(testId).dataset.detailHeight);

beforeEach(() => {
  phone.fontScale = 1;
  phone.isBold = false;
});
afterEach(cleanup);

describe('a Home shelf of climbs', () => {
  it('is a virtualized row that says which card was tapped', () => {
    const { container, onOpen } = show([cardFor('a'), cardFor('b')]);
    expect(container.querySelector('ul')?.dataset.horizontal).toBe('true');
    fireEvent.click(screen.getByLabelText('Climb b, V5'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('draws nothing in the list without climbs', () => {
    expect(show([]).container.querySelectorAll('li')).toHaveLength(0);
  });

  it('has a smaller card for climbs they picked themselves', () => {
    show([cardFor('a')]);
    expect(screen.getByTestId('a').dataset.width).toBe('148');
    cleanup();
    show([cardFor('a')], 'compact');
    expect(screen.getByTestId('a').dataset.width).toBe('104');
  });

  it('keeps no room under the grade when no card has more to say', () => {
    show([cardFor('a'), cardFor('b', { detail: [] })]);
    expect([roomFor('a'), roomFor('b')]).toEqual([0, 0]);
  });

  it('keeps every card as tall as the one with the most lines, a long one wrapped', () => {
    show([cardFor('a'), cardFor('b', { detail: ['In your range', '9 climbers'] })]);
    const twoLines = roomFor('a');
    expect(roomFor('b')).toBe(twoLines);
    cleanup();
    show([cardFor('a'), cardFor('b', { detail: ['In your range', 'Alexandria, Samantha, Kimberley +2 logged it'] })]);
    expect(roomFor('a')).toBeGreaterThan(twoLines);
  });

  it('keeps more room at a large text size and with bold text', () => {
    const cards = [cardFor('a', { detail: ['9 climbers this week'] })];
    show(cards);
    const usual = roomFor('a');
    cleanup();
    phone.fontScale = 3.1;
    show(cards);
    expect(roomFor('a')).toBeGreaterThan(usual);
  });

  it('asks for no art on a climb that has none', () => {
    show([cardFor('a', { frames: null })]);
    expect(screen.getByTestId('a').dataset.board).toBe('none');
  });
});
