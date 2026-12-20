import { describe, expect, it } from 'vitest';
import {
  MONOGRAM_HUES,
  MONOGRAM_PALETTE,
  distinctMonogramHueIndex,
  monogramColorsForHue,
  monogramHueIndex,
  monogramHueIndexes,
  monogramLetters,
} from '../monogram';
import { hexToOklch, srgbChannelToLinear } from '../oklch';

function contrastRatio(first: string, second: string): number {
  const luminance = (hex: string) => {
    const [red, green, blue] = [1, 3, 5].map((offset) =>
      srgbChannelToLinear(Number.parseInt(hex.slice(offset, offset + 2), 16) / 255),
    );
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The shortest way round the hue circle between two angles, in degrees. */
function hueDistance(first: number, second: number): number {
  const difference = Math.abs(first - second) % 360;
  return Math.min(difference, 360 - difference);
}

describe('monogramLetters', () => {
  it.each([
    ['crimp_lord', 'CL'],
    ['crimp-lord', 'CL'],
    ['crimp.lord', 'CL'],
    ['crimp lord', 'CL'],
    ['KilterStudio', 'KS'],
    ['crimpLord', 'CL'],
    ['alex', 'A'],
    ['ALEX', 'A'],
    ['crimp_lord_99', 'CL'],
    ['__crimp__lord__', 'CL'],
    ['climber99', 'C'],
    ['99problems', '9'],
    ['émile_zola', 'ÉZ'],
    ['  spaced  out  ', 'SO'],
  ])('%s → %s', (username, letters) => {
    expect(monogramLetters(username)).toBe(letters);
  });

  it('gives nothing for a name without a letter or digit', () => {
    expect(monogramLetters('')).toBe('');
    expect(monogramLetters('_-.')).toBe('');
  });
});

describe('monogram hues', () => {
  it('has eight hues, none within 50° of the brand violet', () => {
    const violet = hexToOklch('#9784FF')?.hue ?? 287;
    expect(MONOGRAM_HUES).toHaveLength(8);
    for (const hue of MONOGRAM_HUES) {
      expect(hueDistance(hue, violet), `hue ${hue}`).toBeGreaterThanOrEqual(50);
    }
  });

  it('hashes the same setter to the same hue whatever the case or spacing', () => {
    expect(monogramHueIndex('Crimp_Lord')).toBe(monogramHueIndex('crimp_lord'));
    expect(monogramHueIndex(' crimp_lord ')).toBe(monogramHueIndex('crimp_lord'));
  });

  it('spreads short usernames across all eight hues', () => {
    const names = Array.from({ length: 200 }, (_, index) => `setter${index}`);
    const counts = Array.from({ length: MONOGRAM_HUES.length }, () => 0);
    for (const name of names) {
      counts[monogramHueIndex(name)] += 1;
    }
    // An even spread is 25 a hue; no hue may be empty or take more than twice its share.
    for (const count of counts) {
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(50);
    }
  });
});

describe('monogram colours', () => {
  it('matches the cover-art report example for hue 30', () => {
    const colors = monogramColorsForHue(30);
    expect(colors.fillTop).toBe('#723B32');
    expect(colors.fillBottom).toBe('#4F1B14');
  });

  it('runs the fill from lightness 0.42 down to 0.30 and sets the ink at 0.90', () => {
    for (const colors of MONOGRAM_PALETTE) {
      expect(hexToOklch(colors.fillTop)?.lightness).toBeCloseTo(0.42, 2);
      expect(hexToOklch(colors.fillBottom)?.lightness).toBeCloseTo(0.3, 2);
      expect(hexToOklch(colors.ink)?.lightness).toBeCloseTo(0.9, 2);
    }
  });

  it('keeps the fill muted: chroma 0.08 at most', () => {
    for (const colors of MONOGRAM_PALETTE) {
      // Hex rounding can land a hair over the target.
      expect(hexToOklch(colors.fillTop)?.chroma).toBeLessThanOrEqual(0.081);
      expect(hexToOklch(colors.fillBottom)?.chroma).toBeLessThanOrEqual(0.081);
    }
  });

  it('clears 6:1 for the letters on the lighter end of every fill', () => {
    MONOGRAM_PALETTE.forEach((colors, index) => {
      expect(contrastRatio(colors.ink, colors.fillTop), `hue ${MONOGRAM_HUES[index]}`).toBeGreaterThanOrEqual(6);
      expect(contrastRatio(colors.ink, colors.fillBottom), `hue ${MONOGRAM_HUES[index]}`).toBeGreaterThanOrEqual(6);
    });
  });

  it('gives each of the eight hues its own fill', () => {
    expect(new Set(MONOGRAM_PALETTE.map((colors) => colors.fillTop)).size).toBe(8);
  });
});

describe('neighbour de-dupe', () => {
  it('keeps a hue that differs from the previous one', () => {
    expect(distinctMonogramHueIndex(3, 5)).toBe(3);
    expect(distinctMonogramHueIndex(3, null)).toBe(3);
    expect(distinctMonogramHueIndex(3, undefined)).toBe(3);
  });

  it('steps half the ring when the hue matches the previous one', () => {
    expect(distinctMonogramHueIndex(3, 3)).toBe(7);
    expect(distinctMonogramHueIndex(6, 6)).toBe(2);
  });

  it('never gives two neighbours in a row the same hue', () => {
    const names = Array.from({ length: 300 }, (_, index) => `climber_${index}`);
    const indexes = monogramHueIndexes(names);
    expect(indexes).toHaveLength(names.length);
    indexes.forEach((hueIndex, position) => {
      if (position > 0) {
        expect(hueIndex, names[position]).not.toBe(indexes[position - 1]);
      }
    });
  });

  it('leaves the first name and any name unlike its neighbour on its own hue', () => {
    const names = Array.from({ length: 100 }, (_, index) => `setter.${index}`);
    const indexes = monogramHueIndexes(names);
    expect(indexes[0]).toBe(monogramHueIndex(names[0]));
    names.forEach((name, position) => {
      if (position > 0 && monogramHueIndex(name) !== indexes[position - 1]) {
        expect(indexes[position], name).toBe(monogramHueIndex(name));
      }
    });
  });

  it('repeats the same name on alternating hues', () => {
    const own = monogramHueIndex('crimp_lord');
    expect(monogramHueIndexes(['crimp_lord', 'crimp_lord', 'crimp_lord'])).toEqual([own, (own + 4) % 8, own]);
  });
});
