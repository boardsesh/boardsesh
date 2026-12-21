/**
 * One search field, one ranked list, one Enter rule (verdict §2.3).
 *
 * Gyms are matched on the device (`matchGymNames` over a `GymNameIndex` built
 * once per snapshot, instant and offline); towns come from `searchPlaces`. Both go into one list by score:
 *
 * | Signal                                                 | Score |
 * |--------------------------------------------------------|-------|
 * | Gym name starts with the query ("The" ignored)         | 100   |
 * | A word in the gym name starts with the query           | 80    |
 * | The gym's locality contains the query (2+ characters)  | 40    |
 * | Place name is the query                                | 90    |
 * | ... and it is the server's first place (most populous) | +10   |
 * | Place name starts with the query                       | 70    |
 * | More than 300 km from the origin (gym or place)        | −30   |
 * | Tie                                                    | place first |
 *
 * A place the server matched another way (an alias such as "Munchen", or a
 * qualifier such as "Sydney Australia") scores as a prefix match: the server
 * returns only places every query word matched.
 *
 * Enter opens row 1, exactly as displayed, so "Euston" from London opens
 * EustonWall rather than flying to Euston, New South Wales.
 */
import type { PlaceSuggestion } from '@boardsesh/shared-schema';
import { haversineMeters, type LatLng } from './distance';
import { isHiddenHomeWall, type FinderGym } from './finder-gym';
import { looksLikePostcode } from './postcode';
import {
  FAR_FROM_ORIGIN_METERS,
  GYM_MATCH_SCORES,
  matchGymNames,
  normalizeSearchText,
  type GymMatchReason,
  type GymNameIndex,
  type MatchableGym,
} from './match-names';

export const PLACE_MATCH_SCORES = {
  exact: 90,
  firstPlace: 10,
  prefix: 70,
} as const;

export const MAX_GYM_SUGGESTIONS = 5;
export const MAX_PLACE_SUGGESTIONS = 4;

export interface GymSuggestion<Gym> {
  kind: 'gym';
  key: string;
  score: number;
  gym: Gym;
  reason: GymMatchReason;
  distanceMeters: number | null;
}

export interface PlaceSuggestionRow {
  kind: 'place';
  key: string;
  score: number;
  place: PlaceSuggestion;
  distanceMeters: number | null;
}

export type SearchSuggestion<Gym> = GymSuggestion<Gym> | PlaceSuggestionRow;

/** A gym the ranker can match. Other people's `homeWall` gyms are left out unless asked for. */
export type RankableGym = MatchableGym & { slug: string; homeWall?: boolean; origin?: FinderGym['origin'] };

export interface RankOptions {
  /** Home walls are hidden by default; "Show home walls" brings them back. */
  includeHomeWalls?: boolean;
  maxGyms?: number;
  maxPlaces?: number;
}

function placeScore(
  normalizedQuery: string,
  place: PlaceSuggestion,
  index: number,
  origin: LatLng | null,
): PlaceSuggestionRow {
  const name = normalizeSearchText(place.name);
  const exact = name === normalizedQuery || normalizedQuery.startsWith(`${name} `);
  const distanceMeters = origin ? haversineMeters(origin, { lat: place.latitude, lng: place.longitude }) : null;
  const score =
    (exact ? PLACE_MATCH_SCORES.exact : PLACE_MATCH_SCORES.prefix) +
    (exact && index === 0 ? PLACE_MATCH_SCORES.firstPlace : 0) +
    (distanceMeters !== null && distanceMeters > FAR_FROM_ORIGIN_METERS ? GYM_MATCH_SCORES.farFromOrigin : 0);
  return { kind: 'place', key: `place:${place.id}`, score, place, distanceMeters };
}

/**
 * The suggestion list for a query: up to 5 gyms and 4 places, best first.
 * `gymIndex` is `snapshotNameIndex(snapshot)` (or `buildGymNameIndex` over any
 * gym list); home walls in it are skipped unless `includeHomeWalls`, except
 * your own (`origin: 'mine'`).
 * `places` is the `searchPlaces` answer in server order (pass `[]` while it is
 * loading). `origin` is your location, else the searched place or the map
 * centre; without one nothing is penalised for distance.
 */
export function rankSearchSuggestions<Gym extends RankableGym>(
  query: string,
  gymIndex: GymNameIndex<Gym>,
  places: readonly PlaceSuggestion[],
  origin: LatLng | null,
  { includeHomeWalls = false, maxGyms = MAX_GYM_SUGGESTIONS, maxPlaces = MAX_PLACE_SUGGESTIONS }: RankOptions = {},
): SearchSuggestion<Gym>[] {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) {
    return [];
  }
  const gymRows: SearchSuggestion<Gym>[] = matchGymNames(query, gymIndex, origin)
    .filter((match) => includeHomeWalls || !isHiddenHomeWall(match.gym))
    .slice(0, maxGyms)
    .map((match) => ({
      kind: 'gym',
      key: `gym:${match.gym.slug}`,
      score: match.score,
      gym: match.gym,
      reason: match.reason,
      distanceMeters: match.distanceMeters,
    }));
  const placeRows: SearchSuggestion<Gym>[] = places
    .slice(0, maxPlaces)
    .map((place, index) => placeScore(normalizedQuery, place, index, origin));

  // Places first, then gyms, each in its own order; the stable sort keeps that order inside a tie.
  return [...placeRows, ...gymRows].sort((left, right) => right.score - left.score);
}

export type EnterAction<Gym> =
  /** Nothing typed. */
  | { kind: 'none' }
  /** Open row 1: a gym's place card, or fly to a town. */
  | { kind: 'open'; suggestion: SearchSuggestion<Gym> }
  /** No row, and the text is a postcode: the app asks the OS geocoder; the web explains. */
  | { kind: 'postcode'; query: string }
  /**
   * Towns are not in yet: send the search now (flush the debounce) and run the
   * rule again when they land, falling back to row 1 after a timeout.
   */
  | { kind: 'wait' }
  /** No row, and towns cannot be searched (offline, or `searchPlaces` failed). Never "No gym or town". */
  | { kind: 'unavailable'; reason: 'offline' | 'placesError' }
  /** No gym or town, and the town search answered: offer "Search all listings" and "Add your gym". */
  | { kind: 'noMatch'; query: string };

/** Where the `searchPlaces` answer for the current query stands. `idle`: not sent yet (debounce). */
export type PlacesStatus = 'idle' | 'loading' | 'ready' | 'error';

/** While towns load, Enter on a query this long waits: a town may still outrank the gym in row 1. */
export const ENTER_WAIT_MIN_CHARS = 3;

export interface EnterContext {
  placesStatus: PlacesStatus;
  online: boolean;
}

/**
 * What Enter does. Row 1 as displayed, except while towns for a 3+ character
 * query are still on their way ("Sheffield⏎" before the town lands would open
 * Sheffield Boulder Co). "No gym or town" only once the town search answered.
 */
export function enterAction<Gym>(
  suggestions: readonly SearchSuggestion<Gym>[],
  query: string,
  { placesStatus, online }: EnterContext,
): EnterAction<Gym> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { kind: 'none' };
  }
  const townsOnTheirWay = online && (placesStatus === 'idle' || placesStatus === 'loading');
  if (townsOnTheirWay && trimmed.length >= ENTER_WAIT_MIN_CHARS) {
    return { kind: 'wait' };
  }
  const [first] = suggestions;
  if (first) {
    return { kind: 'open', suggestion: first };
  }
  if (!online) {
    return { kind: 'unavailable', reason: 'offline' };
  }
  if (looksLikePostcode(trimmed)) {
    return { kind: 'postcode', query: trimmed };
  }
  if (placesStatus === 'error') {
    return { kind: 'unavailable', reason: 'placesError' };
  }
  return placesStatus === 'ready' ? { kind: 'noMatch', query: trimmed } : { kind: 'wait' };
}
