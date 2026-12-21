import { formatDistance, type DistanceUnits, type FormattedDistance } from '@boardsesh/gym-finder';

type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const KILOMETERS_PER_MILE = 1.609344;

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
