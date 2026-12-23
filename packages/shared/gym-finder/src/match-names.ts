/**
 * Gym-name matching for the finder's search field.
 *
 * Scores (verdict §2.3, designer B's table); a gym takes its best signal:
 *
 * | Signal                                                    | Score |
 * |-----------------------------------------------------------|-------|
 * | The name starts with the query (a leading "The" ignored)  | 100   |
 * | A word inside the name starts with the query              | 80    |
 * | The locality contains the query (2+ characters)           | 40    |
 * | More than 300 km from the origin                          | −30   |
 *
 * Matching ignores case, accents and width (full-width "ＡＢＣ" is "abc"), folds
 * the letters NFKD leaves alone (ß→ss, ł→l, ı→i, ø→o, æ→ae, œ→oe, đ→d), and
 * reads "12x12", "12 × 12" and "12×12" as one thing. Place scores and the Enter
 * rule live in the slice-2a ranker, which merges these matches with place
 * suggestions.
 *
 * Normalising is the slow part, so it happens once: build a
 * {@link buildGymNameIndex} when the gyms load, then match each keystroke
 * against it.
 */
import { haversineMeters, type LatLng } from './distance';

export interface MatchableGym {
  name: string;
  /** Town or area line ("Regents Place, London"); null when unknown. */
  locality?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export type GymMatchReason = 'name' | 'word' | 'locality';

export interface GymNameMatch<Gym extends MatchableGym> {
  gym: Gym;
  score: number;
  reason: GymMatchReason;
  /** Metres from the origin; null without an origin or a pin. */
  distanceMeters: number | null;
}

export const GYM_MATCH_SCORES = {
  name: 100,
  word: 80,
  locality: 40,
  /** Added when the gym is further than {@link FAR_FROM_ORIGIN_METERS} from the origin. */
  farFromOrigin: -30,
} as const;

export const FAR_FROM_ORIGIN_METERS = 300_000;

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const APOSTROPHES = /['‘’]/g;
/** ASCII punctuation, dashes, quotes and the middle dot: word breaks. */
const WORD_BREAKS = /[\s!-/:-@[-`{-~·‐-―“-‟]+/g;
/** Letters with no decomposition, written out. Applied after lower-casing. */
const LETTER_FOLDS: ReadonlyMap<string, string> = new Map([
  ['ß', 'ss'],
  ['ł', 'l'],
  ['ı', 'i'],
  ['ø', 'o'],
  ['æ', 'ae'],
  ['œ', 'oe'],
  ['đ', 'd'],
]);
const FOLDED_LETTERS = /[ßłıøæœđ]/g;
/** "12 x 12" → "12x12", after "×" became "x" and breaks became single spaces. */
const DIMENSION = /(\d) ?x ?(?=\d)/g;
const LEADING_THE = /^the /;
/** A locality match needs at least this many characters: one letter matches most towns. */
export const LOCALITY_MIN_QUERY_LENGTH = 2;

/**
 * Lower case, accents and width off (NFKD), the {@link LETTER_FOLDS}, "×" as
 * "x", apostrophes dropped ("Ben's" → "bens"), punctuation as single spaces,
 * and "12 x 12" closed up to "12x12". An explicit combining-mark range rather
 * than `\p{…}` classes, so Hermes needs no Unicode property tables.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(FOLDED_LETTERS, (letter) => LETTER_FOLDS.get(letter) ?? letter)
    .replace(/×/g, 'x')
    .replace(APOSTROPHES, '')
    .replace(WORD_BREAKS, ' ')
    .trim()
    .replace(DIMENSION, '$1x');
}

interface IndexedGym<Gym extends MatchableGym> {
  gym: Gym;
  /** The folded name, with a leading space: `includes(' ' + query)` finds a word start anywhere. */
  spacedName: string;
  /** The folded name without a leading "the ". */
  nameWithoutThe: string;
  /** The folded locality, or null. */
  locality: string | null;
}

/** Gyms with their names and localities normalised once. Build it when the gyms load. */
export interface GymNameIndex<Gym extends MatchableGym> {
  readonly entries: readonly IndexedGym<Gym>[];
}

export function buildGymNameIndex<Gym extends MatchableGym>(gyms: readonly Gym[]): GymNameIndex<Gym> {
  return {
    entries: gyms.map((gym) => {
      const name = normalizeSearchText(gym.name);
      return {
        gym,
        spacedName: ` ${name}`,
        nameWithoutThe: name.replace(LEADING_THE, ''),
        locality: gym.locality ? normalizeSearchText(gym.locality) : null,
      };
    }),
  };
}

function bestReason(query: string, entry: IndexedGym<MatchableGym>): GymMatchReason | null {
  if (entry.nameWithoutThe.startsWith(query) || entry.spacedName.startsWith(` ${query}`)) {
    return 'name';
  }
  if (entry.spacedName.includes(` ${query}`)) {
    return 'word';
  }
  if (query.length >= LOCALITY_MIN_QUERY_LENGTH && entry.locality?.includes(query)) {
    return 'locality';
  }
  return null;
}

function distanceFrom(origin: LatLng | null | undefined, gym: MatchableGym): number | null {
  if (!origin || gym.lat == null || gym.lng == null) {
    return null;
  }
  return haversineMeters(origin, { lat: gym.lat, lng: gym.lng });
}

/**
 * Gyms whose name or locality matches the query, best first: score, then
 * distance from the origin (unknown last), then name. An empty query matches
 * nothing.
 */
export function matchGymNames<Gym extends MatchableGym>(
  query: string,
  index: GymNameIndex<Gym>,
  origin?: LatLng | null,
): GymNameMatch<Gym>[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return [];
  }

  const matches: GymNameMatch<Gym>[] = [];
  for (const entry of index.entries) {
    const reason = bestReason(normalizedQuery, entry);
    if (!reason) {
      continue;
    }
    const { gym } = entry;
    const distanceMeters = distanceFrom(origin, gym);
    const farPenalty =
      distanceMeters !== null && distanceMeters > FAR_FROM_ORIGIN_METERS ? GYM_MATCH_SCORES.farFromOrigin : 0;
    matches.push({ gym, reason, distanceMeters, score: GYM_MATCH_SCORES[reason] + farPenalty });
  }

  return matches.sort(
    (left, right) =>
      right.score - left.score ||
      (left.distanceMeters ?? Number.POSITIVE_INFINITY) - (right.distanceMeters ?? Number.POSITIVE_INFINITY) ||
      left.gym.name.localeCompare(right.gym.name),
  );
}
