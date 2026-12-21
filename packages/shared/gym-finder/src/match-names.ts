/**
 * Gym-name matching for the finder's search field.
 *
 * Scores (verdict §2.3, designer B's table); a gym takes its best signal:
 *
 * | Signal                                                    | Score |
 * |-----------------------------------------------------------|-------|
 * | The name starts with the query (a leading "The" ignored)  | 100   |
 * | A word inside the name starts with the query              | 80    |
 * | The locality contains the query                           | 40    |
 * | More than 300 km from the origin                          | −30   |
 *
 * Matching ignores case and accents and treats "×" as "x", so "12x12" finds
 * "12×12" and "cafe" finds "Café". Place scores and the Enter rule live in the
 * slice-2a ranker, which merges these matches with place suggestions.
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

const COMBINING_MARKS = /[̀-ͯ]/g;
const APOSTROPHES = /['‘’]/g;
/** ASCII punctuation, dashes, quotes and the middle dot: word breaks. */
const WORD_BREAKS = /[\s!-/:-@[-`{-~·‐-―“-‟]+/g;
const LEADING_THE = /^the /;

/**
 * Lower case, accents off, "×" as "x", apostrophes dropped ("Ben's" → "bens"),
 * punctuation as single spaces. An explicit combining-mark range rather than
 * `\p{…}` classes, so Hermes needs no Unicode property tables.
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(APOSTROPHES, '')
    .replace(WORD_BREAKS, ' ')
    .trim();
}

function bestReason(normalizedQuery: string, gym: MatchableGym): GymMatchReason | null {
  const name = normalizeSearchText(gym.name);
  if (name.replace(LEADING_THE, '').startsWith(normalizedQuery) || name.startsWith(normalizedQuery)) {
    return 'name';
  }
  if (name.includes(` ${normalizedQuery}`)) {
    return 'word';
  }
  if (gym.locality && normalizeSearchText(gym.locality).includes(normalizedQuery)) {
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
  gyms: readonly Gym[],
  origin?: LatLng | null,
): GymNameMatch<Gym>[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return [];
  }

  const matches: GymNameMatch<Gym>[] = [];
  for (const gym of gyms) {
    const reason = bestReason(normalizedQuery, gym);
    if (!reason) {
      continue;
    }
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
