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
    textStyles: {
      subheadline: { fontSize: 15, lineHeight: 20 },
      footnote: { fontSize: 13, lineHeight: 18 },
      caption1: { fontSize: 12, lineHeight: 16 },
    },
  }),
}));
const shelfHeader = vi.hoisted(() => ({ current: null as { title: string; action?: { label: string } } | null }));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({
    children,
    ...header
  }: {
    children?: ReactNode;
    title: string;
    action?: { label: string; onPress: () => void };
  }) => {
    shelfHeader.current = header;
    return createElement('section', null, children);
  },
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
import { PlaylistShelf } from '../PlaylistShelf';
import { playlistCardMetrics, playlistShelfHeight, type CardLineMetrics } from '../playlist-card-layout';

const keyExtractor = (item: { uuid: string }) => item.uuid;
const STYLES: Record<string, CardLineMetrics> = {
  subheadline: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption1: { fontSize: 12, lineHeight: 16 },
};
const styleOf = (variant: string) => STYLES[variant] ?? { fontSize: 0, lineHeight: 0 };
/** A short title and a short grade: one line of each at the default text size. */
const cardText = () => ({ title: 'Projects', grade: 'V4–V6', detail: 'Sam' });
const renderItem = () => null;
const nearEnd = {
  nativeEvent: {
    contentOffset: { x: 950 },
    contentSize: { width: 1400 },
    layoutMeasurement: { width: 390 },
  },
};
function callbacks(): ShelfListProps {
  if (!list.current) {
    throw new Error('No list mounted.');
  }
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
      cardText,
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
      cardText,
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
      cardText,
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
      cardText,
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
        cardText={cardText}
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
        cardText={cardText}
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
        cardText={cardText}
        hasMore={false}
        onEndReached={vi.fn()}
        cardSize="large"
      />,
    );
    const metrics = playlistCardMetrics('large', fontScale, 'ios', styleOf);
    expect(callbacks().style.height).toBeGreaterThanOrEqual(
      playlistShelfHeight('large', { titleLines: 1, mutedLines: 1 }, metrics),
    );
    expect(callbacks().style.height).toBeGreaterThan(160);
  });

  it('makes room for a second title line only when a title needs it', () => {
    const shortTitles = render(
      <PlaylistShelf
        title="Popular"
        items={[{ uuid: 'a' }, { uuid: 'b' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        cardText={cardText}
        hasMore={false}
        onEndReached={vi.fn()}
        cardSize="large"
      />,
    );
    // 160 art, 8 gap, one 20pt subheadline line, 2 gap, one 16pt caption1 line.
    expect(callbacks().style.height).toBe(160 + 8 + 20 + 2 + 16);
    shortTitles.unmount();

    render(
      <PlaylistShelf
        title="Popular"
        items={[{ uuid: 'a' }, { uuid: 'b' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        cardText={(item) => ({
          title: item.uuid === 'b' ? 'Power endurance for the long winter' : 'Kids',
          grade: 'V0–V1',
        })}
        hasMore={false}
        onEndReached={vi.fn()}
        cardSize="large"
      />,
    );
    expect(callbacks().style.height).toBe(160 + 8 + 40 + 2 + 16);
  });

  it('grows with the text at the largest size, so a grade is never clipped', () => {
    // AX5 (3.571) has no cap: caption1 is 43pt there, and "V10–V14" wraps on a 104pt card.
    list.fontScale = 3.571;
    render(
      <PlaylistShelf
        title="New"
        items={[{ uuid: 'dream' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        cardText={() => ({ title: 'dream x4', grade: 'V10–V14', detail: 'MH49X2' })}
        hasMore={false}
        onEndReached={vi.fn()}
        cardSize="small"
      />,
    );
    const metrics = playlistCardMetrics('small', 3.571, 'ios', styleOf);
    expect(metrics.muted.fontSize).toBeCloseTo(43, 0);
    expect(callbacks().style.height).toBeGreaterThanOrEqual(
      104 + 8 + metrics.title.lineHeight + 2 + 2 * metrics.muted.lineHeight,
    );
  });

  it('heads the shelf with a shelf title and its See all', () => {
    render(
      <PlaylistShelf
        title="Popular"
        items={[{ uuid: 'a' }]}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        cardText={cardText}
        hasMore={false}
        onEndReached={vi.fn()}
        actionLabel="See all"
        onActionPress={vi.fn()}
        cardSize="large"
      />,
    );
    expect(shelfHeader.current).toMatchObject({ title: 'Popular', action: { label: 'See all' } });
  });
});
