// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
    ListFooterComponent,
  }: {
    data: string[];
    renderItem: (row: { item: string }) => ReactNode;
    keyExtractor: (item: string) => string;
    ListFooterComponent?: ReactNode;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'shelf-scroll' },
      data.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
      ListFooterComponent,
    ),
}));
vi.mock('../SectionHeader', () => ({
  SectionHeader: ({ title, disclosure }: { title: string; disclosure?: { expanded: boolean } }) =>
    createElement(
      'div',
      {
        'data-testid': 'section-header',
        'data-expanded': disclosure === undefined ? undefined : String(disclosure.expanded),
      },
      title,
    ),
}));
vi.mock('../ActivityIndicator', () => ({
  ActivityIndicator: () => createElement('div', { 'data-testid': 'spinner' }),
}));

import { HorizontalScrollSection } from '../HorizontalScrollSection';

const CARD = 'SHELF_CARD';

function renderShelf(props: Record<string, unknown>) {
  return render(
    createElement(HorizontalScrollSection<string>, {
      title: 'Beta videos',
      items: [CARD],
      renderItem: ({ item }: { item: string }) => createElement('span', null, item),
      keyExtractor: (item: string) => item,
      height: 96,
      ...props,
    }),
  );
}

describe('HorizontalScrollSection collapse', () => {
  it('renders its scroller when no disclosure props are given', () => {
    const { getByTestId, getByText } = renderShelf({});
    expect(getByTestId('shelf-scroll')).toBeTruthy();
    expect(getByText(CARD)).toBeTruthy();
  });

  it('renders the scroller while expanded', () => {
    const { getByTestId } = renderShelf({ disclosure: { expanded: true, onToggle: vi.fn() } });
    expect(getByTestId('shelf-scroll')).toBeTruthy();
  });

  it('drops the scroller but keeps the header when collapsed', () => {
    // The header is the only way back — it must outlive the collapse (#4229).
    const { queryByTestId, getByTestId, queryByText } = renderShelf({
      disclosure: { expanded: false, onToggle: vi.fn() },
    });

    expect(getByTestId('section-header')).toBeTruthy();
    expect(queryByTestId('shelf-scroll')).toBeNull();
    expect(queryByText(CARD)).toBeNull();
  });

  it('suppresses the loading spinner while collapsed', () => {
    // A folded shelf that still spins would advertise work the user opted out of.
    const { queryByTestId } = renderShelf({ disclosure: { expanded: false, onToggle: vi.fn() }, loading: true });
    expect(queryByTestId('spinner')).toBeNull();
  });

  it('forwards the disclosure state to the header', () => {
    const { getByTestId } = renderShelf({ disclosure: { expanded: false, onToggle: vi.fn() } });
    expect(getByTestId('section-header').getAttribute('data-expanded')).toBe('false');
  });
});
