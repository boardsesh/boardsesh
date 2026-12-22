import { describe, it, expect } from 'vitest';
import { brandColors, brandColorsDark } from '../index';
import { MAP_PIN_FAMILY_ORDER, mapPinPalette } from '../map-pins';
import { srgbChannelToLinear } from '../oklch';

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((offset) =>
    srgbChannelToLinear(Number.parseInt(hex.slice(offset, offset + 2), 16) / 255),
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * The dark map the pins sit on: the web basemap's grounds (OpenFreeMap "dark":
 * background, water, parks; https://tiles.openfreemap.org/styles/dark) and the
 * iOS dark card the designers measured against.
 */
const DARK_MAP_GROUNDS = ['#0C0C0C', '#1B1B1D', '#202020', '#1C1C1E'];

/** A light map: the Graphite light page and white. */
const LIGHT_MAP_GROUNDS = ['#F2F2F2', '#FFFFFF'];

/** Apple's dark map averaged over London (shot 04, 2026-12-21): lighter and coloured. */
const APPLE_DARK_MAP_AVERAGE = '#3B5967';

const fills = Object.entries(mapPinPalette.fills);

describe('mapPinPalette', () => {
  it.each(fills)('the %s fill clears 3:1 on every dark map ground', (_family, fill) => {
    for (const ground of DARK_MAP_GROUNDS) {
      expect(contrastRatio(fill, ground), ground).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(fills)('the %s fill clears 3:1 on a light map', (_family, fill) => {
    for (const ground of LIGHT_MAP_GROUNDS) {
      expect(contrastRatio(fill, ground), ground).toBeGreaterThanOrEqual(3);
    }
  });

  // Pin letters are 12–13 px bold: small text, so 4.5:1 (WCAG 1.4.3), not 3:1.
  it.each(fills)('the letters on the %s fill clear 4.5:1', (family, fill) => {
    const letters = mapPinPalette.letters[family as keyof typeof mapPinPalette.letters];
    expect(contrastRatio(letters, fill)).toBeGreaterThanOrEqual(4.5);
  });

  it('puts dark ink on the vermillion Kilter fill, where white is only 3.87:1', () => {
    expect(contrastRatio('#FFFFFF', mapPinPalette.fills.kilter)).toBeLessThan(4.5);
    expect(mapPinPalette.letters.kilter).not.toBe('#FFFFFF');
  });

  it('keeps the selected pin letters at 4.5:1 on both violets', () => {
    for (const violet of [brandColors.primaryFill, brandColorsDark.primaryFill]) {
      expect(contrastRatio(mapPinPalette.selectedLetters, violet), violet).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('uses the D1 values for the three named families', () => {
    expect(mapPinPalette.fills).toMatchObject({ kilter: '#D55E00', tension: '#0072B2', moonboard: '#00805F' });
  });

  it('gives every family its own fill', () => {
    expect(new Set(Object.values(mapPinPalette.fills)).size).toBe(fills.length);
  });

  it('keeps pins off amber (lit) and violet (selected)', () => {
    const reserved = [brandColors.live, brandColorsDark.live, brandColors.primaryFill, brandColorsDark.primaryFill];
    for (const [, fill] of fills) {
      expect(reserved).not.toContain(fill);
    }
  });

  it('draws clusters as a neutral bubble whose count is readable on both maps', () => {
    const { darkMap, lightMap } = mapPinPalette.cluster;
    for (const ground of DARK_MAP_GROUNDS) {
      expect(contrastRatio(darkMap.fill, ground), ground).toBeGreaterThanOrEqual(3);
    }
    for (const ground of LIGHT_MAP_GROUNDS) {
      expect(contrastRatio(lightMap.fill, ground), ground).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio(darkMap.ink, darkMap.fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(lightMap.ink, lightMap.fill)).toBeGreaterThanOrEqual(4.5);
    expect(Object.values(mapPinPalette.fills)).not.toContain(darkMap.fill);
  });

  it('gives a pin an edge that clears 3:1 on every map, Apple dark included', () => {
    expect(contrastRatio(mapPinPalette.ring.darkMap, APPLE_DARK_MAP_AVERAGE)).toBeGreaterThanOrEqual(3);
    for (const ground of DARK_MAP_GROUNDS) {
      expect(contrastRatio(mapPinPalette.ring.darkMap, ground), ground).toBeGreaterThanOrEqual(3);
    }
    for (const ground of LIGHT_MAP_GROUNDS) {
      expect(contrastRatio(mapPinPalette.ring.lightMap, ground), ground).toBeGreaterThanOrEqual(3);
    }
  });

  it('orders the families with the long tail last', () => {
    expect(MAP_PIN_FAMILY_ORDER).toEqual(['kilter', 'tension', 'moonboard', 'other']);
    expect(Object.keys(mapPinPalette.fills).sort()).toEqual([...MAP_PIN_FAMILY_ORDER].sort());
  });
});
