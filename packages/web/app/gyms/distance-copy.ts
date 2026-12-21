'use client';

import { useEffect, useState } from 'react';
import { formatDistance, unitsFor, type DistanceUnits, type FormattedDistance } from '@boardsesh/gym-finder';

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const KILOMETERS_PER_MILE = 1.609344;
/** A BCP 47 tag that names a region: `en-GB`, `zh-Hans-CN`, `en_US`. A bare `en` does not. */
const REGION_TAG = /[-_][a-z]{2}(?:$|[-_])/i;

/**
 * Miles or kilometres for this visitor.
 *
 * The first render (server and hydration) goes by the page locale, so the HTML
 * matches. After mount the browser's own language wins when it names a region:
 * `en-GB` reads miles on the root `en-US` page, `de-DE` reads kilometres.
 */
export function useDistanceUnits(locale: string): DistanceUnits {
  const [units, setUnits] = useState<DistanceUnits>(() => unitsFor({ localeTag: locale }));
  useEffect(() => {
    const browserTag = navigator.languages?.[0] ?? navigator.language;
    if (browserTag && REGION_TAG.test(browserTag)) {
      setUnits(unitsFor({ localeTag: browserTag }));
    }
  }, []);
  return units;
}

/**
 * The words around a formatted distance. A switch rather than
 * `t(\`distance.${key}\`)`: the orphan checker cannot follow a computed key.
 */
export function distanceCopy(t: TranslateFn, distance: FormattedDistance): string {
  const options = { value: distance.value };
  switch (distance.key) {
    case 'm':
      return t('distance.m', options);
    case 'km':
      return t('distance.km', options);
    case 'mi':
      return t('distance.mi', options);
    case 'underM':
      return t('distance.underM', options);
    case 'underMi':
      return t('distance.underMi', options);
    case 'aboutKm':
      return t('distance.aboutKm', options);
    case 'aboutMi':
      return t('distance.aboutMi', options);
  }
}

/** "2.3 km", "Under 100 m", "0.4 mi"; null when the distance is not a number. */
export function distanceLabel(t: TranslateFn, km: number, units: DistanceUnits, locale: string): string | null {
  const formatted = formatDistance(km * 1000, units, locale);
  return formatted ? distanceCopy(t, formatted) : null;
}

/**
 * A search radius, still kilometres on the wire: "25 km", or "16 mi" where the
 * visitor reads miles.
 */
export function radiusLabel(t: TranslateFn, radiusKm: number, units: DistanceUnits, locale: string): string {
  const formatter = new Intl.NumberFormat(locale);
  if (units === 'imperial') {
    return t('distance.mi', { value: formatter.format(Math.round(radiusKm / KILOMETERS_PER_MILE)) });
  }
  return t('distance.km', { value: formatter.format(radiusKm) });
}
