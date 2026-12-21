/**
 * The two things the gym map snapshot reads from a free-text gym address: a
 * short locality line and an ISO country code. Never the street address.
 *
 * Synced gyms write `address1, city, country` (`formatAddress` in
 * packages/kilter-sync and packages/aurora-sync); Kilter sends the country as
 * a code ("AU"), the Aurora boards as a name ("Australia"). Climber-entered
 * addresses are free text, often a geocoder line ending in a postcode and a
 * country. Both rules below drop every comma-separated part that contains a
 * digit, which takes out house numbers, unit numbers and postcodes.
 */

export const LOCALITY_MAX_LENGTH = 40;

type Point = { latitude: number; longitude: number };
type Box = { south: number; north: number; west: number; east: number };

function splitAddress(address: string | null): string[] {
  return (address ?? '')
    .split(',')
    .map((part) =>
      part
        .replace(/\p{Cf}/gu, '')
        .trim()
        .replace(/\s+/g, ' '),
    )
    .filter((part) => part.length > 0);
}

function truncateToLength(text: string, maxLength: number): string {
  const characters = Array.from(text);
  return characters.length <= maxLength
    ? text
    : `${characters
        .slice(0, maxLength - 1)
        .join('')
        .trimEnd()}…`;
}

/**
 * The last two digit-free parts of the address ("Sydney, Australia"), at most
 * 40 characters. The first part of a multi-part address is the street line in
 * every format we write, so it is never used, numbered or not. Falls back to
 * the last part alone when the pair is too long, and to null when nothing is
 * left.
 */
export function localityFromAddress(address: string | null): string | null {
  const parts = splitAddress(address);
  const tail = (parts.length > 1 ? parts.slice(1) : parts).filter((part) => !/\d/.test(part)).slice(-2);
  if (tail.length === 0) {
    return null;
  }
  const pair = tail.join(', ');
  if (Array.from(pair).length <= LOCALITY_MAX_LENGTH) {
    return pair;
  }
  return truncateToLength(tail[tail.length - 1], LOCALITY_MAX_LENGTH);
}

/** Codes CLDR names that are not ISO 3166-1 alpha-2 countries (deprecated, reserved or groupings). Kosovo's XK stays. */
const NOT_COUNTRY_CODES = new Set(
  'AC AN BU CP CQ CS DD DG DY EA EU EZ FX HV IC NH QO RH SU TA TP UK UN VD XA XB YD YU ZR ZZ'.split(' '),
);

/** Spellings the English CLDR names miss, keyed like {@link normalizeCountryToken}. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  usa: 'US',
  'united states of america': 'US',
  uk: 'GB',
  'great britain': 'GB',
  britain: 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  'northern ireland': 'GB',
  'czech republic': 'CZ',
  cesko: 'CZ',
  korea: 'KR',
  'republic of korea': 'KR',
  holland: 'NL',
  'the netherlands': 'NL',
  nederland: 'NL',
  turkey: 'TR',
  'hong kong': 'HK',
  macao: 'MO',
  macau: 'MO',
  'russian federation': 'RU',
  myanmar: 'MM',
  'ivory coast': 'CI',
  'viet nam': 'VN',
  uae: 'AE',
  deutschland: 'DE',
  espana: 'ES',
  italia: 'IT',
  osterreich: 'AT',
  schweiz: 'CH',
  suisse: 'CH',
  svizzera: 'CH',
  belgie: 'BE',
  belgique: 'BE',
  sverige: 'SE',
  norge: 'NO',
  danmark: 'DK',
  polska: 'PL',
  brasil: 'BR',
  suomi: 'FI',
  eire: 'IE',
};

/** Lower case, no diacritics, no punctuation but spaces: "Österreich" → "osterreich", "U.S.A." → "usa". */
function normalizeCountryToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCountryLookup(): { byName: Map<string, string>; codes: Set<string> } {
  const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const byName = new Map<string, string>();
  const codes = new Set<string>();
  for (let first = 65; first <= 90; first++) {
    for (let second = 65; second <= 90; second++) {
      const code = String.fromCharCode(first, second);
      const name = regionNames.of(code);
      if (!name || name === code || NOT_COUNTRY_CODES.has(code)) {
        continue;
      }
      codes.add(code);
      byName.set(normalizeCountryToken(name), code);
    }
  }
  for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) {
    byName.set(alias, code);
  }
  return { byName, codes };
}

let countryLookup: ReturnType<typeof buildCountryLookup> | undefined;

/** Two-letter state and province codes that are also ISO country codes ("CO", "DE", "IN", "PE", "SK"…). */
const US_STATE_CODES = new Set(
  (
    'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK ' +
    'OR PA RI SC SD TN TX UT VT VA WA WV WI WY'
  ).split(' '),
);
const CANADIAN_PROVINCE_CODES = new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));
const AUSTRALIAN_STATE_CODES = new Set('ACT NSW NT QLD SA TAS VIC WA'.split(' '));

// Rough boxes, only ever used to read a state code the right way round.
const US_BOXES: readonly Box[] = [
  { south: 24.4, north: 49.5, west: -125, east: -66.9 },
  { south: 51, north: 71.5, west: -180, east: -129.9 },
  { south: 18.8, north: 22.3, west: -160.3, east: -154.7 },
];
const CANADA_BOX: Box = { south: 41.6, north: 83.2, west: -141.1, east: -52.6 };
const AUSTRALIA_BOX: Box = { south: -43.7, north: -10.6, west: 113.1, east: 153.7 };

/** A US ZIP, five digits with an optional +4. */
const US_ZIP = /(?:^|\s)\d{5}(?:-\d{4})?(?:\s|$)/;
/** A Canadian postal code, `A1A 1A1`. */
const CANADIAN_POSTAL_CODE = /\b[A-Z]\d[A-Z] ?\d[A-Z]\d\b/i;
const US_COUNTRY_PARTS = new Set(['US', 'USA', 'UNITED STATES', 'UNITED STATES OF AMERICA']);

/**
 * "CA" closes Canadian addresses (Kilter keeps the provider's country code) as
 * often as Californian ones, and the US box covers Toronto, Montreal and
 * Vancouver, so the box cannot decide. It is California only next to a ZIP in
 * the same part or with a United States part; otherwise, and whenever a
 * Canadian postal code appears, it is Canada.
 */
function readCaCode(parts: readonly string[]): 'US' | 'CA' {
  if (parts.some((part) => CANADIAN_POSTAL_CODE.test(part))) {
    return 'CA';
  }
  const lastPart = parts.at(-1) ?? '';
  const namesUnitedStates = parts.some((part) => US_COUNTRY_PARTS.has(part.toUpperCase().replace(/\./g, '')));
  return US_ZIP.test(lastPart) || namesUnitedStates ? 'US' : 'CA';
}

function inBox({ latitude, longitude }: Point, box: Box): boolean {
  return latitude >= box.south && latitude <= box.north && longitude >= box.west && longitude <= box.east;
}

/**
 * ISO 3166-1 alpha-2 code for the address's last part, or null when it is not
 * a country we can name. The last part is read without its digit words, then as
 * a state code when the pin agrees (so "Boulder, CO" is the United States, not
 * Colombia; "CA" follows {@link readCaCode} instead), then as a country name,
 * alias or code.
 */
export function countryCodeFromAddress(address: string | null, point: Point): string | null {
  const parts = splitAddress(address);
  const lastPart = parts.at(-1);
  if (!lastPart) {
    return null;
  }
  const token = lastPart
    .split(' ')
    .filter((word) => !/\d/.test(word))
    .join(' ');
  const upper = token.toUpperCase();
  if (upper === 'CA') {
    return readCaCode(parts);
  }
  if (US_STATE_CODES.has(upper) && US_BOXES.some((box) => inBox(point, box))) {
    return 'US';
  }
  if (CANADIAN_PROVINCE_CODES.has(upper) && inBox(point, CANADA_BOX)) {
    return 'CA';
  }
  if (AUSTRALIAN_STATE_CODES.has(upper) && inBox(point, AUSTRALIA_BOX)) {
    return 'AU';
  }
  countryLookup ??= buildCountryLookup();
  const code =
    /^[A-Za-z]{2}$/.test(token) && countryLookup.codes.has(upper)
      ? upper
      : (countryLookup.byName.get(normalizeCountryToken(token)) ?? null);
  // "Atlanta, Georgia": the US state, not the country.
  if (code === 'GE' && US_BOXES.some((box) => inBox(point, box))) {
    return 'US';
  }
  return code;
}
