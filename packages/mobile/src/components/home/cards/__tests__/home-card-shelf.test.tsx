// @vitest-environment jsdom
import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

type FakeListProps = {
  data: readonly unknown[];
  renderItem: (info: { item: unknown }) => ReactElement;
  keyExtractor: (item: unknown) => string;
};
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({ data, renderItem, keyExtractor }: FakeListProps) =>
    data.map((item) => createElement('section', { key: keyExtractor(item) }, renderItem({ item }))),
  useMappingHelper: () => ({ getMappingKey: (_itemKey: string, index: number) => index }),
}));

import { HomeCardShelf, shelfColumns } from '../HomeCardShelf';

const keyOf = (climb: string) => climb;
const columnsOf = (climbs: string, rows: 1 | 2) =>
  shelfColumns(Array.from(climbs), keyOf, rows).map(({ start, items }) => `${start}:${items.join('')}`);

afterEach(cleanup);

describe('HomeCardShelf', () => {
  it('fills two rows column by column, and an odd one ends alone', () => {
    expect(columnsOf('abcde', 2)).toEqual(['0:ab', '2:cd', '4:e']);
    expect(columnsOf('abcd', 1)).toEqual(['0:a', '1:b', '2:c', '3:d']);
  });

  it('stays in one row under four climbs', () => {
    expect(columnsOf('abc', 2)).toEqual(['0:a', '1:b', '2:c']);
    expect(columnsOf('', 2)).toEqual([]);
  });

  it('hands each card its place on the shelf, whatever column it is in', () => {
    const onOpen = vi.fn();
    const renderCard = (climb: string, position: number) =>
      createElement('button', { onClick: () => onOpen(climb, position) }, climb);
    render(createElement(HomeCardShelf<string>, { items: Array.from('abcde'), keyOf, renderCard, rows: 2 }));
    expect(screen.getAllByRole('button').map((card) => card.textContent)).toEqual(Array.from('abcde'));
    fireEvent.click(screen.getByText('d'));
    fireEvent.click(screen.getByText('e'));
    expect(onOpen.mock.calls).toEqual([
      ['d', 3],
      ['e', 4],
    ]);
  });
});
