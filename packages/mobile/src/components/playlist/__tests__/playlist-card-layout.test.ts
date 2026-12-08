import { describe, expect, it, vi } from 'vitest';

// The tokens module reads react-native; the layout needs only the 8pt step.
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8 } }));
import {
  estimateLineCount,
  estimateTextWidth,
  playlistCardMetrics,
  playlistCardText,
  playlistShelfHeight,
  playlistShelfLines,
  PLAYLIST_SHELF_DEFAULT_LINES,
  type CardLineMetrics,
} from '../playlist-card-layout';

const IOS_STYLES: Record<string, CardLineMetrics> = {
  subheadline: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption1: { fontSize: 12, lineHeight: 16 },
};
const styleOf = (variant: string) => IOS_STYLES[variant] ?? { fontSize: 0, lineHeight: 0 };
const DEFAULT_LARGE = playlistCardMetrics('large', 1, 'ios', styleOf);
const DEFAULT_SMALL = playlistCardMetrics('small', 1, 'ios', styleOf);
/** React Native's iOS fontScale at xxxLarge and AX5. */
const XXXL = 1.353;
const AX5 = 3.571;
const THIN = ' ';

describe('estimateLineCount', () => {
  it('fits a short title on one line and breaks a long one after a space', () => {
    expect(estimateLineCount('Kids', 15, 160)).toBe(1);
    expect(estimateLineCount('Power endurance for the long winter', 15, 160)).toBe(2);
    expect(estimateLineCount('', 15, 160)).toBe(0);
  });

  it('breaks after a dash, so a wide grade band wraps whole numbers', () => {
    // 43pt (caption1 at AX5): "V10–" fits 104pt, "V14" goes to the next line.
    expect(estimateLineCount('V10–V14', 43, 104)).toBe(2);
    // "V3+ – V6" breaks at its thin spaces: "V3+" then "– V6".
    expect(estimateLineCount(`V3+${THIN}–${THIN}V6`, 43, 104)).toBe(2);
    expect(estimateLineCount(`V3+${THIN}–${THIN}V6`, 12, 104)).toBe(1);
  });

  it('breaks inside a word too long for a line of its own', () => {
    // About 208pt of letters with nowhere to break: two 104pt lines.
    expect(estimateLineCount('briancarlsonbriancarlson', 15, 104)).toBe(2);
    expect(estimateLineCount('briancarlsonbriancarlsonbrian', 15, 104)).toBe(3);
  });

  it('counts CJK as wide and breakable between any two', () => {
    // Eight 15pt ideographs are about 120pt: two lines on a 104pt card.
    expect(estimateLineCount('力量耐力训练循环', 15, 104)).toBe(2);
  });

  it('errs wide: a digit-and-capital band measures at least its real width', () => {
    // "V10–V14" in SF Pro Text regular at 12pt draws 49.6pt.
    expect(estimateTextWidth('V10–V14', 12)).toBeGreaterThanOrEqual(49.6);
  });

  // Widths below were measured in SF Pro semibold through Core Text.
  it('gives an all-caps title that really wraps its second line', () => {
    // 107.6pt at 13pt: one line would cut it to "DOOM CRUS…" on a 104pt card.
    expect(estimateLineCount('DOOM CRUSHER', 13, 104)).toBe(2);
  });

  it('wraps a Font grade that lands within a point of the edge', () => {
    // 104.3pt at 26pt (caption1 at the second accessibility size) on a 104pt card.
    expect(estimateLineCount('6C – 6C+', 26, 104)).toBe(2);
  });
});

describe('playlistCardText', () => {
  it('keeps the creator on a 160pt card when the whole line fits', () => {
    expect(playlistCardText('large', { title: 'Classics', grade: 'V4–V6', detail: 'Sam' }, DEFAULT_LARGE)).toEqual({
      titleLines: 1,
      mutedLines: 1,
      showDetail: true,
    });
  });

  it('drops a creator that would be cut, never the grade', () => {
    const text = playlistCardText(
      'large',
      { title: 'Classics', grade: `V3+${THIN}–${THIN}V6`, detail: 'Marek Sotola from the north wall' },
      DEFAULT_LARGE,
    );
    expect(text).toMatchObject({ mutedLines: 1, showDetail: false });
  });

  it('shows the grade alone on a 104pt card (#8406)', () => {
    expect(playlistCardText('small', { title: 'j', grade: 'V0–V2', detail: 'MH49X2' }, DEFAULT_SMALL)).toEqual({
      titleLines: 1,
      mutedLines: 1,
      showDetail: false,
    });
  });

  it('wraps the grade on a 104pt card at the largest text size instead of cutting it', () => {
    const ax5 = playlistCardMetrics('small', AX5, 'ios', styleOf);
    const text = playlistCardText('small', { title: 'dream x4', grade: 'V10–V14' }, ax5);
    expect(text.mutedLines).toBe(2);
    expect(text.titleLines).toBe(2);
  });

  it('shows a detail alone only when it fits whole', () => {
    expect(playlistCardText('small', { title: 'Mine', detail: 'Tension' }, DEFAULT_SMALL)).toMatchObject({
      mutedLines: 1,
      showDetail: true,
    });
    expect(
      playlistCardText('small', { title: 'Mine', detail: 'Tension Board 2 Mirror 12 x 12' }, DEFAULT_SMALL),
    ).toMatchObject({ mutedLines: 0, showDetail: false });
  });
});

describe('playlistShelfLines and playlistShelfHeight', () => {
  it('reserves the most any card needs, and no muted line when no card has one', () => {
    expect(
      playlistShelfLines(
        'large',
        [
          { title: 'Kids', grade: 'V0–V1' },
          { title: 'Power endurance for the long winter', grade: 'V4–V6' },
        ],
        DEFAULT_LARGE,
      ),
    ).toEqual({ titleLines: 2, mutedLines: 1 });
    expect(playlistShelfLines('large', [{ title: 'Kids' }], DEFAULT_LARGE)).toEqual({ titleLines: 1, mutedLines: 0 });
    expect(playlistShelfLines('large', [], DEFAULT_LARGE)).toBe(PLAYLIST_SHELF_DEFAULT_LINES);
  });

  it('adds up the art, the gaps and each line on its own Dynamic Type ramp', () => {
    expect(playlistShelfHeight('large', { titleLines: 1, mutedLines: 1 }, DEFAULT_LARGE)).toBe(160 + 8 + 20 + 2 + 16);
    expect(playlistShelfHeight('small', { titleLines: 2, mutedLines: 0 }, DEFAULT_SMALL)).toBe(104 + 8 + 36);
    // xxxLarge: subheadline 21/15, caption1 18/12; caption1 grows faster than fontScale.
    const xxxl = playlistCardMetrics('large', XXXL, 'ios', styleOf);
    expect(playlistShelfHeight('large', { titleLines: 2, mutedLines: 1 }, xxxl)).toBe(
      160 + 8 + Math.ceil(2 * 20 * (21 / 15) + 2 + 16 * (18 / 12)),
    );
  });

  it('scales Material type by fontScale', () => {
    const material = playlistCardMetrics('large', 1.3, 'android', styleOf);
    expect(material.title).toEqual({ fontSize: 15 * 1.3, lineHeight: 20 * 1.3 });
  });
});
