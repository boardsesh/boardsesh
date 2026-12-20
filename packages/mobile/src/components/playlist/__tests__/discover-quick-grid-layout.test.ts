import { describe, expect, it, vi } from 'vitest';

// The tokens pull in React Native; the layout only needs the spacing scale.
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 4: 16 } }));
import {
  QUICK_TILE_HEIGHT,
  quickGridColumns,
  quickTileTitleMaxScale,
  quickTileTitleWidth,
} from '../discover-quick-grid-layout';
import { estimateLineCount, estimateTextWidth, largestUnbrokenFontSize } from '../playlist-card-layout';

// React Native's iOS fontScale at xxxLarge, AX1 and AX5.
const XXXL = 1.353;
const AX1 = 1.786;
const AX5 = 3.571;
/** Footnote, the tile's title: 13pt at the default size, 44pt at AX5. */
const FOOTNOTE = 13;
const FOOTNOTE_AX5 = 44;

describe('quickGridColumns', () => {
  it('keeps two columns through xxxLarge and drops to one from AX1 up', () => {
    expect(quickGridColumns(1)).toBe(2);
    expect(quickGridColumns(XXXL)).toBe(2);
    expect(quickGridColumns(AX1)).toBe(1);
    expect(quickGridColumns(AX5)).toBe(1);
  });
});

describe('quickTileTitleWidth', () => {
  it('leaves the title what the cover and the insets don’t take, on a 402pt phone', () => {
    // Two columns: (402 - 32 - 8) / 2 = 181 a tile, less the 56pt cover and 16pt of inset.
    expect(quickTileTitleWidth(402, 2)).toBe(181 - QUICK_TILE_HEIGHT - 16);
    // One column: 370 a tile.
    expect(quickTileTitleWidth(402, 1)).toBe(370 - QUICK_TILE_HEIGHT - 16);
    expect(quickTileTitleWidth(0, 2)).toBe(0);
  });
});

describe('largestUnbrokenFontSize', () => {
  it('is the size the longest word just fills the line at', () => {
    const size = largestUnbrokenFontSize('my Lieblingsrouten', 298);
    expect(estimateTextWidth('Lieblingsrouten', size)).toBeCloseTo(298, 5);
    expect(estimateLineCount('Lieblingsrouten', size, 298)).toBe(1);
    expect(estimateLineCount('Lieblingsrouten', size + 1, 298)).toBe(2);
  });

  it('is unbounded for no text', () => {
    expect(largestUnbrokenFontSize('', 100)).toBe(Infinity);
    expect(largestUnbrokenFontSize('   ', 100)).toBe(Infinity);
  });
});

describe('quickTileTitleMaxScale', () => {
  const oneColumn = quickTileTitleWidth(402, 1);

  it('leaves short words free to reach AX5', () => {
    for (const title of ['aerobic hw', 'Sunday sesh', 'Liked Climbs', 'warm ups']) {
      expect(quickTileTitleMaxScale(title, oneColumn, FOOTNOTE) * FOOTNOTE).toBeGreaterThan(FOOTNOTE_AX5);
    }
  });

  it('stops a long word where it fills the line, so it never breaks mid-word', () => {
    const cap = quickTileTitleMaxScale('Lieblingsrouten', oneColumn, FOOTNOTE);
    expect(cap * FOOTNOTE).toBeLessThan(FOOTNOTE_AX5);
    expect(cap).toBeGreaterThan(1);
    expect(estimateLineCount('Lieblingsrouten', cap * FOOTNOTE, oneColumn)).toBe(1);
  });

  it('never caps below the default size, and not at all before the width is known', () => {
    expect(quickTileTitleMaxScale('Supercalifragilisticexpialidocious', 40, FOOTNOTE)).toBe(1);
    expect(quickTileTitleMaxScale('Lieblingsrouten', 0, FOOTNOTE)).toBe(0);
    expect(quickTileTitleMaxScale('', oneColumn, FOOTNOTE)).toBe(0);
  });
});
