import { describe, expect, it } from 'vitest';
import { DISTANCE_COPY_KEYS, formatDistance, haversineMeters, unitsFor, type FormattedDistance } from '../distance';

const MILE = 1609.344;

/** The en-US catalog copy, so the table reads as the climber sees it. */
const EN_US_COPY: Record<FormattedDistance['key'], string> = {
  m: '{{value}} m',
  km: '{{value}} km',
  mi: '{{value}} mi',
  underM: 'Under {{value}} m',
  underMi: 'Under {{value}} mi',
  aboutKm: 'About {{value}} km',
  aboutMi: 'About {{value}} mi',
};

function english(meters: number, units: 'metric' | 'imperial', approximate = false): string | null {
  const formatted = formatDistance(meters, units, 'en-US', { approximate });
  return formatted ? EN_US_COPY[formatted.key].replace('{{value}}', formatted.value) : null;
}

describe('formatDistance', () => {
  it.each([
    [0, 'Under 100 m'],
    [99, 'Under 100 m'],
    [100, '100 m'],
    [790, '800 m'],
    [949, '900 m'],
    [960, '1 km'],
    [2_340, '2.3 km'],
    [9_940, '9.9 km'],
    [9_960, '10 km'],
    [24_400, '24 km'],
    [1_234_000, '1,234 km'],
  ])('metric: %d m reads "%s"', (meters, expected) => {
    expect(english(meters, 'metric')).toBe(expected);
  });

  it.each([
    [0, 'Under 0.1 mi'],
    [0.09 * MILE, 'Under 0.1 mi'],
    [0.4 * MILE, '0.4 mi'],
    [1.44 * MILE, '1.4 mi'],
    [24.2 * MILE, '24 mi'],
  ])('imperial: %d m reads "%s"', (meters, expected) => {
    expect(english(meters, 'imperial')).toBe(expected);
  });

  it('never says 0 km or 0 mi', () => {
    for (const meters of [0, 1, 40, 99.9]) {
      expect(english(meters, 'metric')).toBe('Under 100 m');
      expect(english(meters, 'imperial')).toBe('Under 0.1 mi');
    }
  });

  it('rounds an approximate pin to whole units and says About', () => {
    expect(english(3_200, 'metric', true)).toBe('About 3 km');
    expect(english(40, 'metric', true)).toBe('About 1 km');
    expect(english(2.4 * MILE, 'imperial', true)).toBe('About 2 mi');
    expect(english(10, 'imperial', true)).toBe('About 1 mi');
  });

  it('formats the number in the reader locale', () => {
    expect(formatDistance(2_340, 'metric', 'de')).toEqual({ key: 'km', value: '2,3', unit: 'km', qualifier: 'exact' });
    expect(formatDistance(50, 'metric', 'fr')).toEqual({ key: 'underM', value: '100', unit: 'm', qualifier: 'under' });
  });

  it('hides a distance it cannot compute', () => {
    expect(formatDistance(Number.NaN, 'metric', 'en-US')).toBeNull();
    expect(formatDistance(-5, 'metric', 'en-US')).toBeNull();
    expect(formatDistance(Number.POSITIVE_INFINITY, 'imperial', 'en-US')).toBeNull();
  });

  it('only returns keys a catalog is told to define', () => {
    const samples = [0, 500, 5_000, 50_000].flatMap((meters) =>
      (['metric', 'imperial'] as const).flatMap((units) => [
        formatDistance(meters, units, 'en-US'),
        formatDistance(meters, units, 'en-US', { approximate: true }),
      ]),
    );
    for (const sample of samples) {
      expect(DISTANCE_COPY_KEYS).toContain(sample?.key);
    }
  });
});

describe('unitsFor', () => {
  it.each([
    ['us', 'imperial'],
    ['uk', 'imperial'],
    ['metric', 'metric'],
    ['US', 'imperial'],
    ['GB', 'imperial'],
    ['LR', 'imperial'],
    ['MM', 'imperial'],
    ['AU', 'metric'],
    ['IE', 'metric'],
    ['en-US', 'imperial'],
    ['en_GB', 'imperial'],
    ['en-AU', 'metric'],
    ['zh-Hans-CN', 'metric'],
    ['fr', 'metric'],
    ['', 'metric'],
    [null, 'metric'],
    [undefined, 'metric'],
  ] as const)('%s → %s', (input, expected) => {
    expect(unitsFor(input)).toBe(expected);
  });
});

describe('haversineMeters', () => {
  it('measures London to Paris at about 344 km', () => {
    const london = { lat: 51.5074, lng: -0.1278 };
    const paris = { lat: 48.8566, lng: 2.3522 };
    expect(haversineMeters(london, paris) / 1000).toBeCloseTo(343.6, 0);
    expect(haversineMeters(london, london)).toBe(0);
  });
});
