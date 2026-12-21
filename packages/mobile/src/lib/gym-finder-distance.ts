// How far a gym is, in the climber's units and words: "800 m", "2.3 km",
// "1.4 mi", "Under 100 m". The numbers and the rounding come from
// @boardsesh/gym-finder; the words live in the boards catalog.

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocales } from 'expo-localization';
import { formatDistance, unitsFor, type DistanceUnits, type FormattedDistance } from '@boardsesh/gym-finder';

/** Miles where the device says so (measurement system, else region), else kilometres. */
export function deviceDistanceUnits(): DistanceUnits {
  const [primary] = getLocales();
  return unitsFor({
    measurementSystem: primary?.measurementSystem,
    regionCode: primary?.regionCode,
    localeTag: primary?.languageTag,
  });
}

type Translate = (key: string, options: { value: string }) => string;

/** One literal key per shape, so the catalog checks can see every key in use. */
export function distanceCopy({ key, value }: FormattedDistance, t: Translate): string {
  switch (key) {
    case 'm':
      return t('mobile.gyms.distance.m', { value });
    case 'km':
      return t('mobile.gyms.distance.km', { value });
    case 'mi':
      return t('mobile.gyms.distance.mi', { value });
    case 'underM':
      return t('mobile.gyms.distance.underM', { value });
    case 'underMi':
      return t('mobile.gyms.distance.underMi', { value });
    case 'aboutKm':
      return t('mobile.gyms.distance.aboutKm', { value });
    case 'aboutMi':
      return t('mobile.gyms.distance.aboutMi', { value });
  }
}

/** `(meters) => "2.3 km"`, or null when the distance can't be said. */
export function useDistanceLabel(): (meters: number) => string | null {
  const { t, i18n } = useTranslation('boards');
  const units = useMemo(deviceDistanceUnits, []);
  const locale = i18n.language;
  return useCallback(
    (meters: number) => {
      const formatted = formatDistance(meters, units, locale);
      return formatted ? distanceCopy(formatted, t) : null;
    },
    [units, locale, t],
  );
}
