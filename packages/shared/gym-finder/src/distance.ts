/**
 * Distance between two points, and how the finder says it.
 *
 * `formatDistance` returns a copy key plus a locale-formatted number, never
 * English. Each client owns the words ("Under", "About", the unit) in its i18n
 * catalog, one entry per {@link DistanceCopyKey}, e.g. en-US:
 *
 * | key       | copy               | example       |
 * |-----------|--------------------|---------------|
 * | `m`       | `{{value}} m`      | 800 m         |
 * | `km`      | `{{value}} km`     | 2.3 km, 24 km |
 * | `mi`      | `{{value}} mi`     | 0.4 mi, 24 mi |
 * | `underM`  | `Under {{value}} m`  | Under 100 m |
 * | `underMi` | `Under {{value}} mi` | Under 0.1 mi |
 * | `aboutKm` | `About {{value}} km` | About 3 km  |
 * | `aboutMi` | `About {{value}} mi` | About 2 mi  |
 *
 * Never "0 km": anything closer than the smallest step reads "Under …". An
 * approximate pin (flag APPROXIMATE) rounds to whole units and reads "About …",
 * because its true position is unknown to within a few hundred metres.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

export type DistanceUnits = 'metric' | 'imperial';

export type DistanceCopyKey = 'm' | 'km' | 'mi' | 'underM' | 'underMi' | 'aboutKm' | 'aboutMi';

/** Every key a catalog must define, for completeness tests. */
export const DISTANCE_COPY_KEYS: readonly DistanceCopyKey[] = [
  'm',
  'km',
  'mi',
  'underM',
  'underMi',
  'aboutKm',
  'aboutMi',
];

export interface FormattedDistance {
  /** Catalog key; the copy takes `{{value}}`. */
  key: DistanceCopyKey;
  /** The number in the reader's locale: "2.3", "2,3", "800", "1,234". */
  value: string;
  unit: 'm' | 'km' | 'mi';
  qualifier: 'exact' | 'under' | 'about';
}

export interface FormatDistanceOptions {
  /** The pin is approximate: whole units, "About …". */
  approximate?: boolean;
}

const EARTH_RADIUS_METERS = 6_371_008.8;
const METERS_PER_MILE = 1609.344;
/** Below this many metres the metric copy reads "Under 100 m". */
const SMALLEST_METRIC_STEP_METERS = 100;
/** Below this many miles the imperial copy reads "Under 0.1 mi". */
const SMALLEST_IMPERIAL_STEP_MILES = 0.1;
/** At or above this many km / mi, whole numbers; below it, one decimal. */
const WHOLE_UNITS_FROM = 10;

/** Regions that give road distances in miles (expo-localization `regionCode`, web locale region). */
const MILES_REGIONS = new Set(['us', 'gb', 'lr', 'mm']);
/** expo-localization `measurementSystem` values that mean miles. */
const MILES_MEASUREMENT_SYSTEMS = new Set(['us', 'uk', 'imperial']);

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineMeters(from: LatLng, to: LatLng): number {
  const latDelta = toRadians(to.lat - from.lat);
  const lngDelta = toRadians(to.lng - from.lng);
  const chord =
    Math.sin(latDelta / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(lngDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(chord)));
}

/**
 * Miles or kilometres. Accepts an expo-localization `measurementSystem`
 * (`metric` | `us` | `uk`), a region code (`US`, `GB`) or a BCP 47 tag
 * (`en-US`, `zh-Hans-CN`, `en_GB`). Anything unknown is metric.
 */
export function unitsFor(measurementSystemOrRegion: string | null | undefined): DistanceUnits {
  const normalized = measurementSystemOrRegion?.trim().toLowerCase() ?? '';
  if (!normalized) {
    return 'metric';
  }
  if (MILES_MEASUREMENT_SYSTEMS.has(normalized) || MILES_REGIONS.has(normalized)) {
    return 'imperial';
  }
  const subtags = normalized.split(/[-_]/).slice(1);
  const region = subtags.find((subtag) => /^[a-z]{2}$/.test(subtag));
  return region && MILES_REGIONS.has(region) ? 'imperial' : 'metric';
}

const numberFormatByLocale = new Map<string, Intl.NumberFormat>();

function formatNumber(amount: number, locale: string): string {
  let formatter = numberFormatByLocale.get(locale);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
    } catch {
      formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    }
    numberFormatByLocale.set(locale, formatter);
  }
  return formatter.format(amount);
}

/** One decimal below ten units, whole numbers from ten up. */
function roundForDisplay(amount: number): number {
  const oneDecimal = Math.round(amount * 10) / 10;
  return oneDecimal < WHOLE_UNITS_FROM ? oneDecimal : Math.round(amount);
}

/**
 * The distance as a copy key and a localized number. Returns null for a
 * negative or non-finite input, so a bad origin hides the distance instead of
 * printing "NaN km".
 */
export function formatDistance(
  meters: number,
  units: DistanceUnits,
  locale: string,
  { approximate = false }: FormatDistanceOptions = {},
): FormattedDistance | null {
  if (!Number.isFinite(meters) || meters < 0) {
    return null;
  }

  if (units === 'imperial') {
    const miles = meters / METERS_PER_MILE;
    if (approximate) {
      return {
        key: 'aboutMi',
        value: formatNumber(Math.max(1, Math.round(miles)), locale),
        unit: 'mi',
        qualifier: 'about',
      };
    }
    if (miles < SMALLEST_IMPERIAL_STEP_MILES) {
      return {
        key: 'underMi',
        value: formatNumber(SMALLEST_IMPERIAL_STEP_MILES, locale),
        unit: 'mi',
        qualifier: 'under',
      };
    }
    return { key: 'mi', value: formatNumber(roundForDisplay(miles), locale), unit: 'mi', qualifier: 'exact' };
  }

  const kilometers = meters / 1000;
  if (approximate) {
    return {
      key: 'aboutKm',
      value: formatNumber(Math.max(1, Math.round(kilometers)), locale),
      unit: 'km',
      qualifier: 'about',
    };
  }
  if (meters < SMALLEST_METRIC_STEP_METERS) {
    return { key: 'underM', value: formatNumber(SMALLEST_METRIC_STEP_METERS, locale), unit: 'm', qualifier: 'under' };
  }
  const nearestHundredMeters = Math.round(meters / 100) * 100;
  if (nearestHundredMeters < 1000) {
    return { key: 'm', value: formatNumber(nearestHundredMeters, locale), unit: 'm', qualifier: 'exact' };
  }
  return { key: 'km', value: formatNumber(roundForDisplay(kilometers), locale), unit: 'km', qualifier: 'exact' };
}
