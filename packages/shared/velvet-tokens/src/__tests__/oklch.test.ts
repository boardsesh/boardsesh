import { describe, expect, it } from 'vitest';
import {
  clampOklch,
  hexToOklch,
  isOklchInSrgbGamut,
  linearSrgbToOklab,
  oklabToLinearSrgb,
  oklchToHex,
  srgbChannelToLinear,
  linearChannelToSrgb,
} from '../oklch';

describe('hexToOklch', () => {
  it('matches the published OKLCH of the sRGB primaries and white', () => {
    // Reference values from Ottosson's OKLab and CSS Color 4 `oklch()`.
    const white = hexToOklch('#FFFFFF');
    expect(white?.lightness).toBeCloseTo(1, 4);
    expect(white?.chroma).toBeCloseTo(0, 4);
    expect(white?.hue).toBe(0);

    const red = hexToOklch('#FF0000');
    expect(red?.lightness).toBeCloseTo(0.628, 3);
    expect(red?.chroma).toBeCloseTo(0.2577, 3);
    expect(red?.hue).toBeCloseTo(29.23, 1);

    const blue = hexToOklch('#0000FF');
    expect(blue?.lightness).toBeCloseTo(0.452, 3);
    expect(blue?.chroma).toBeCloseTo(0.3132, 3);
    expect(blue?.hue).toBeCloseTo(264.05, 1);
  });

  it('reads #RGB shorthand, a missing # and either case', () => {
    expect(hexToOklch('#f00')).toEqual(hexToOklch('#FF0000'));
    expect(hexToOklch('ff0000')).toEqual(hexToOklch('#FF0000'));
  });

  it('returns null for anything that is not hex', () => {
    expect(hexToOklch('rgba(0, 0, 0, 0.5)')).toBeNull();
    expect(hexToOklch('#12345')).toBeNull();
    expect(hexToOklch('violet')).toBeNull();
  });

  it('puts the brand violet near hue 287', () => {
    expect(hexToOklch('#9784FF')?.hue).toBeCloseTo(287.9, 0);
  });
});

describe('oklchToHex', () => {
  it('round-trips every sample colour to the same hex', () => {
    for (const hex of ['#000000', '#FFFFFF', '#5B22F2', '#9784FF', '#0F9F86', '#B45309', '#2C2C2E', '#E5E5EA']) {
      const color = hexToOklch(hex);
      expect(color, hex).not.toBeNull();
      if (color) {
        expect(oklchToHex(color), hex).toBe(hex);
      }
    }
  });

  it('brings an out-of-gamut colour inside sRGB by lowering chroma, keeping lightness and hue', () => {
    const tooVivid = { lightness: 0.3, chroma: 0.2, hue: 165 };
    expect(isOklchInSrgbGamut(tooVivid)).toBe(false);
    const mapped = hexToOklch(oklchToHex(tooVivid));
    expect(mapped?.lightness).toBeCloseTo(0.3, 2);
    expect(Math.abs((mapped?.hue ?? 0) - 165)).toBeLessThan(2);
    expect(mapped?.chroma).toBeLessThan(0.2);
  });

  it('clamps lightness past either end to black or white', () => {
    expect(oklchToHex({ lightness: 1.4, chroma: 0, hue: 0 })).toBe('#FFFFFF');
    expect(oklchToHex({ lightness: -0.2, chroma: 0, hue: 0 })).toBe('#000000');
  });
});

describe('OKLab and the sRGB curve', () => {
  it('inverts its own matrices', () => {
    const linear = [0.2, 0.5, 0.8] as const;
    const back = oklabToLinearSrgb(linearSrgbToOklab(linear));
    back.forEach((channel, index) => expect(channel).toBeCloseTo(linear[index], 6));
  });

  it('inverts the sRGB transfer curve', () => {
    for (const channel of [0, 0.02, 0.04045, 0.2, 0.5, 1]) {
      expect(linearChannelToSrgb(srgbChannelToLinear(channel))).toBeCloseTo(channel, 6);
    }
  });
});

describe('clampOklch', () => {
  // The playlist cover spine rule: lightness 0.44–0.56, chroma at most 0.12, hue kept.
  const spine = (hex: string) => {
    const color = hexToOklch(hex);
    if (!color) {
      throw new Error(`not hex: ${hex}`);
    }
    return oklchToHex(clampOklch(color, { minLightness: 0.44, maxLightness: 0.56, maxChroma: 0.12 }));
  };

  it('tames saturated circuit colours to the cover-art report values', () => {
    expect(spine('#0000FF')).toBe('#335298');
    expect(spine('#FF0000')).toBe('#B0564A');
    expect(spine('#FF8000')).toBe('#AA5E27');
  });

  it('keeps the hue and leaves a colour already inside the window alone', () => {
    const inside = { lightness: 0.5, chroma: 0.05, hue: 140 };
    expect(clampOklch(inside, { minLightness: 0.44, maxLightness: 0.56, maxChroma: 0.12 })).toEqual(inside);
  });

  it('raises chroma to a floor and ignores bounds it is not given', () => {
    expect(clampOklch({ lightness: 0.9, chroma: 0.01, hue: 40 }, { minChroma: 0.05 })).toEqual({
      lightness: 0.9,
      chroma: 0.05,
      hue: 40,
    });
  });
});
