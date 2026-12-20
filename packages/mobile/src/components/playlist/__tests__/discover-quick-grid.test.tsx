// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const screen = vi.hoisted(() => ({ fontScale: 1 }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ fontScale: screen.fontScale, width: 402, height: 874 }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: { children?: ReactNode }) => createElement('button', null, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, maxFontSizeMultiplier }: { children?: ReactNode; maxFontSizeMultiplier?: number }) =>
    createElement('span', { 'data-max-scale': maxFontSizeMultiplier }, children),
}));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => undefined }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { secondaryBackground: '#1c1c1e' },
    textStyles: { footnote: { fontSize: 13, lineHeight: 18 } },
  }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 }, cardCorners: {} }));
vi.mock('../../ShelfHeader', () => ({ SHELF_SECTION_GAP: 28 }));
vi.mock('../PlaylistCoverArt', () => ({ PlaylistCoverArt: () => null }));
import { DiscoverQuickGrid, PlaylistQuickTile, type DiscoverQuickGridTile } from '../DiscoverQuickGrid';

const TITLES = ['aerobic hw', 'Try Hard', 'my hw circuit', 'warm ups', 'Lieblingsrouten', 'Liked Climbs'];

function tilesFor(titles: readonly string[]): DiscoverQuickGridTile[] {
  return titles.map((title) => ({
    key: title,
    element: <PlaylistQuickTile title={title} coverId={title} onPress={() => undefined} />,
  }));
}

function renderGrid(titles: readonly string[]) {
  const view = render(<DiscoverQuickGrid tiles={tilesFor(titles)} />);
  const rows = view.getAllByTestId('discover-quick-grid-row');
  const scaleOf = (title: string) => Number(view.getByText(title).getAttribute('data-max-scale'));
  return { rows, scaleOf };
}

beforeEach(() => {
  screen.fontScale = 1;
});

describe('DiscoverQuickGrid', () => {
  it('puts two tiles to a row through xxxLarge', () => {
    screen.fontScale = 1.353;
    expect(renderGrid(TITLES).rows).toHaveLength(3);
  });

  it('puts one tile to a row from AX1 up', () => {
    screen.fontScale = 1.786;
    expect(renderGrid(TITLES).rows).toHaveLength(6);
  });

  it('keeps an odd last tile half wide in two columns', () => {
    const { rows } = renderGrid(TITLES.slice(0, 5));
    expect(rows).toHaveLength(3);
    // The tile's own cell and an empty one beside it.
    expect(rows[2].children).toHaveLength(2);
  });

  it('stops only a title whose longest word would break, at AX5', () => {
    screen.fontScale = 3.571;
    const { scaleOf } = renderGrid(TITLES);
    // 44pt footnote at AX5 is 3.38x; "Lieblingsrouten" fills a 298pt line before that.
    expect(scaleOf('Lieblingsrouten')).toBeGreaterThan(1);
    expect(scaleOf('Lieblingsrouten')).toBeLessThan(44 / 13);
    expect(scaleOf('warm ups')).toBeGreaterThan(44 / 13);
  });
});
