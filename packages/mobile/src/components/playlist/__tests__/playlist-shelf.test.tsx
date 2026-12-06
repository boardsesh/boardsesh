// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { render, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ShelfListProps {
  data: { uuid: string }[];
  onEndReached: () => void;
  onScrollBeginDrag: () => void;
  onScrollEndDrag: () => void;
  onMomentumScrollBegin: () => void;
  onMomentumScrollEnd: () => void;
  onScroll: (event: {
    nativeEvent: {
      contentOffset: { x: number };
      contentSize: { width: number };
      layoutMeasurement: { width: number };
    };
  }) => void;
  keyExtractor: (item: { uuid: string }) => string;
  renderItem: unknown;
  extraData: unknown;
  drawDistance: number;
  style: { height: number };
}
const list = vi.hoisted(() => ({ current: null as ShelfListProps | null, fontScale: 1 }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: ShelfListProps) => {
    list.current = props;
    return createElement('div', { 'data-count': props.data.length });
  },
}));
vi.mock('react-native', () => ({
  // Layout picks each text line's iOS Dynamic Type ramp from it.
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: list.fontScale, width: 390, height: 844 }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 3: 12, 4: 16 } }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    textStyles: { subheadline: { lineHeight: 20 }, footnote: { lineHeight: 18 }, caption1: { lineHeight: 16 } },
  }),
}));
vi.mock('../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
import { PlaylistShelf, playlistShelfHeight } from '../PlaylistShelf';

const keyExtractor = (item: { uuid: string }) => item.uuid;
const LINE_HEIGHTS: Record<string, number> = { subheadline: 20, footnote: 18, caption1: 16 };
const lineHeightOf = (variant: string) => LINE_HEIGHTS[variant] ?? 0;
const renderItem = () => null;
const nearEnd = {
  nativeEvent: {
    contentOffset: { x: 950 },
    contentSize: { width: 1400 },
    layoutMeasurement: { width: 390 },
  },
};
function callbacks(): ShelfListProps {
  if (!list.current) throw new Error('No list mounted.');
  return list.current;
}
beforeEach(() => {
  list.current = null;
  list.fontScale = 1;
});
describe('playlist shelf pagination', () => {
  it('loads one page per user end-reach and never drains appended data', () => {
    const loadMore = vi.fn();
    const initial = [{ uuid: 'first' }];
    const props = {
      title: 'Owned',
      items: initial,
      renderItem,
      keyExtractor,
      hasMore: true,
      onEndReached: loadMore,
      cardSize: 'large' as const,
    };
    const view = render(<PlaylistShelf {...props} />);
    act(() => callbacks().onEndReached());
    expect(loadMore).not.toHaveBeenCalled();
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
      callbacks().onEndReached();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
    view.rerender(<PlaylistShelf {...props} items={[...initial, { uuid: 'second' }]} />);
    act(() => {
      callbacks().onEndReached();
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).toHaveBeenCalledTimes(2);
  });
  it('allows another gesture to retry after failure or a duplicate-only page', () => {
    const loadMore = vi.fn();
    const props = {
      title: 'Owned',
      items: [{ uuid: 'first' }],
      renderItem,
      keyExtractor,
      hasMore: true,
      onEndReached: loadMore,
      cardSize: 'large' as const,
    };
    const view = render(<PlaylistShelf {...props} />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onEndReached();
    });
    view.rerender(<PlaylistShelf {...props} isLoadingMore />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
    view.rerender(<PlaylistShelf {...props} items={[{ uuid: 'first' }]} />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).toHaveBeenCalledTimes(2);
  });
  it('does not rearm while a page is pending or fetch solely from its append', () => {
    const loadMore = vi.fn();
    const props = {
      title: 'Owned',
      items: [{ uuid: 'first' }],
      renderItem,
      keyExtractor,
      hasMore: true,
      onEndReached: loadMore,
      cardSize: 'large' as const,
    };
    const view = render(<PlaylistShelf {...props} />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onEndReached();
    });
    view.rerender(<PlaylistShelf {...props} isLoadingMore />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
      callbacks().onScrollEndDrag();
      callbacks().onMomentumScrollBegin();
    });
    view.rerender(<PlaylistShelf {...props} items={[...props.items, { uuid: 'second' }]} />);
    act(() => callbacks().onEndReached());
    expect(loadMore).toHaveBeenCalledTimes(1);
  });
  it('does not fetch an exhausted stream or fetch after a settled gesture', () => {
    const loadMore = vi.fn();
    const props = {
      title: 'Owned',
      items: [{ uuid: 'first' }],
      renderItem,
      keyExtractor,
      hasMore: false,
      onEndReached: loadMore,
      cardSize: 'large' as const,
    };
    const view = render(<PlaylistShelf {...props} />);
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).not.toHaveBeenCalled();
    view.rerender(<PlaylistShelf {...props} hasMore />);
    act(() => {
      callbacks().onScrollEndDrag();
      callbacks().onMomentumScrollEnd();
      callbacks().onScroll(nearEnd);
    });
    expect(loadMore).not.toHaveBeenCalled();
  });
  it('loads at the end of momentum using the same gesture budget', () => {
    const loadMore = vi.fn();
    render(
      <PlaylistShelf
        title="Owned"
        items={[{ uuid: 'first' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        hasMore
        onEndReached={loadMore}
        cardSize="large"
      />,
    );
    act(() => {
      callbacks().onScrollBeginDrag();
      callbacks().onScrollEndDrag();
      callbacks().onMomentumScrollBegin();
      callbacks().onScroll(nearEnd);
      callbacks().onEndReached();
    });
    expect(loadMore).toHaveBeenCalledTimes(1);
  });
  it.each([20, 100, 200])('retains all %i items and passes a bounded draw window to FlashList', (count) => {
    const items = Array.from({ length: count }, (_, index) => ({ uuid: String(index) }));
    const extraData = { pinned: true };
    render(
      <PlaylistShelf
        title="Owned"
        items={items}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        extraData={extraData}
        hasMore
        onEndReached={vi.fn()}
        cardSize="small"
      />,
    );
    expect(callbacks().data).toBe(items);
    expect(callbacks().drawDistance).toBe(240);
    expect(callbacks().renderItem).toBe(renderItem);
    expect(callbacks().extraData).toBe(extraData);
    expect(callbacks().keyExtractor(items[count - 1])).toBe(String(count - 1));
  });
  // React Native's iOS fontScale at the default size, xxxLarge and AX3.
  it.each([1, 1.353, 2.643])('sets the native list viewport height at font scale %s', (fontScale) => {
    list.fontScale = fontScale;
    render(
      <PlaylistShelf
        title="For You"
        items={[{ uuid: 'projects' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        hasMore={false}
        onEndReached={vi.fn()}
        cardSize="large"
      />,
    );
    expect(callbacks().style.height).toBe(playlistShelfHeight('large', fontScale, lineHeightOf));
    expect(callbacks().style.height).toBeGreaterThan(160);
  });
  it('reserves the art, two title lines and the muted line, each on its own ramp, up to the 1.5× stop', () => {
    // 160 art, 8 + 2 gaps, two 20pt subheadline lines and a 16pt caption1 line.
    expect(playlistShelfHeight('large', 1, lineHeightOf)).toBe(160 + 10 + 56);
    // The small card's title is footnote (18pt).
    expect(playlistShelfHeight('small', 1, lineHeightOf)).toBe(104 + 10 + 52);
    // xxxLarge: the subheadline title at 21/15, the caption1 muted line at 18/12.
    expect(playlistShelfHeight('large', 1.353, lineHeightOf)).toBe(
      160 + 10 + Math.ceil(2 * 20 * (21 / 15) + 16 * (18 / 12)),
    );
    // AX3: every line held at 1.5×.
    expect(playlistShelfHeight('large', 2.643, lineHeightOf)).toBe(160 + 10 + 56 * 1.5);
  });
});
