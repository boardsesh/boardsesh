import { describe, expect, it, vi } from 'vitest';
import { DISTANCE_COPY_KEYS, formatDistance } from '@boardsesh/gym-finder';

const locales = vi.hoisted(() => ({
  current: [] as { measurementSystem: string | null; regionCode: string | null; languageTag: string }[],
}));
vi.mock('expo-localization', () => ({ getLocales: () => locales.current }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));

import { deviceDistanceUnits, distanceCopy } from '../gym-finder-distance';

describe('deviceDistanceUnits', () => {
  it.each([
    [{ measurementSystem: 'us', regionCode: 'US', languageTag: 'en-US' }, 'imperial'],
    [{ measurementSystem: 'uk', regionCode: 'GB', languageTag: 'en-GB' }, 'imperial'],
    [{ measurementSystem: null, regionCode: 'GB', languageTag: 'en-GB' }, 'imperial'],
    [{ measurementSystem: 'metric', regionCode: 'US', languageTag: 'en-US' }, 'metric'],
    // Ukrainian with no region: never miles.
    [{ measurementSystem: null, regionCode: null, languageTag: 'uk' }, 'metric'],
    [{ measurementSystem: null, regionCode: null, languageTag: 'en-US' }, 'imperial'],
  ] as const)('%o → %s', (locale, expected) => {
    locales.current = [{ ...locale }];
    expect(deviceDistanceUnits()).toBe(expected);
  });

  it('falls back to kilometres with no locale at all', () => {
    locales.current = [];
    expect(deviceDistanceUnits()).toBe('metric');
  });
});

describe('distanceCopy', () => {
  it('uses one boards-catalog key per distance shape and passes the number', () => {
    const t = vi.fn((key: string, options: { value: string }) => `${key}|${options.value}`);
    expect(distanceCopy({ key: 'km', value: '2.3', unit: 'km', qualifier: 'exact' }, t)).toBe(
      'mobile.gyms.distance.km|2.3',
    );
    for (const key of DISTANCE_COPY_KEYS) {
      expect(distanceCopy({ key, value: '1', unit: 'km', qualifier: 'exact' }, t)).toBe(
        `mobile.gyms.distance.${key}|1`,
      );
    }
    const near = formatDistance(40, 'metric', 'en-US');
    expect(near && distanceCopy(near, t)).toBe('mobile.gyms.distance.underM|100');
  });
});
