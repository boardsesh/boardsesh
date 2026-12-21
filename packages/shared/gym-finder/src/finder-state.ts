/**
 * One chooser for what the finder's list says (verdict §4.2), so web and app
 * never disagree, and an error or no signal never reads as "No gyms".
 *
 * The answer has three parts that can show together:
 * - `key` / `actions` / `title` / `body`: the list body (loading, error, offline,
 *   zoomedOut, area, emptyArea, filteredEmpty, noMatch, townsUnavailable,
 *   truncated);
 * - `notice`: a pill over a list that still shows cached gyms (errorCached,
 *   offlineCached);
 * - `prompt`: the location row or the slashed locate button (locationAsk,
 *   locationDenied).
 */
import { GYM_FINDER_COPY, copy, type CopyParam, type CopyRef } from './copy-keys';
import type { PlacesStatus } from './search-rank';

export type FinderBodyKey =
  | 'loading'
  | 'error'
  | 'offline'
  | 'zoomedOut'
  | 'area'
  | 'emptyArea'
  | 'filteredEmpty'
  | 'noMatch'
  | 'townsUnavailable'
  | 'truncated';
export type FinderNoticeKey = 'errorCached' | 'offlineCached';
export type FinderPromptKey = 'locationAsk' | 'locationDenied';
export type FinderStateKey = FinderBodyKey | FinderNoticeKey | FinderPromptKey;

export type FinderAction =
  | 'retry'
  | 'allowLocation'
  | 'openSettings'
  | 'goToNearest'
  | 'addGym'
  | 'clearFilters'
  | 'searchAllListings'
  | 'retrySearch';

export interface FinderMessage<Key extends FinderStateKey> {
  key: Key;
  actions: FinderAction[];
  /** Screen-reader only for `loading`. */
  title: CopyRef | null;
  body: CopyRef | null;
}

export interface FinderState extends FinderMessage<FinderBodyKey> {
  notice: FinderMessage<FinderNoticeKey> | null;
  prompt: FinderMessage<FinderPromptKey> | null;
}

export interface FinderStateInput {
  /** The gym data: the snapshot, or the capped proximity read that stands in when it fails. */
  snapshotStatus: 'loading' | 'ready' | 'error' | 'fallback';
  online: boolean;
  /** When the gyms on screen were built (snapshot `generatedAt`); null when nothing is cached. */
  cachedAt: string | null;
  permission: 'undetermined' | 'granted' | 'denied' | 'unavailable';
  zoom: number;
  /** Gyms in view before the filters (home walls already left out unless shown). */
  inView: number;
  /** Gyms in view that match the filters. */
  matched: number;
  /** The search text while the search list is open; empty otherwise. */
  query: string;
  /** Rows the search list shows for `query`. */
  suggestions?: number;
  /** The town search for `query`. "No gym or town" needs `ready`: never a guess while offline or after an error. */
  placesStatus: PlacesStatus;
  /** Closest gym outside the view, for "Closest: {{name}}, {{distance}}". */
  nearest?: { name: string; distance: CopyRef | null } | null;
  /** The fallback read's total, for "Showing the 50 closest of {{total}}". */
  fallbackTotal?: number;
  locale: string;
  /** For tests; the device's zone otherwise. */
  timeZone?: string;
  now?: Date;
}

/** Below this zoom, or with more matching gyms than this in view, the list asks you to zoom in. */
export const ZOOMED_OUT_BELOW_ZOOM = 5;
export const MAX_LISTED_IN_VIEW = 300;

function message<Key extends FinderStateKey>(
  key: Key,
  title: CopyRef | null,
  body: CopyRef | null = null,
  actions: FinderAction[] = [],
): FinderMessage<Key> {
  return { key, actions, title, body };
}

/** "14:20" when the snapshot is from today, else "21 Dec". */
export function formatCachedAt(cachedAt: string, locale: string, now: Date = new Date(), timeZone?: string): string {
  const instant = new Date(cachedAt);
  if (Number.isNaN(instant.getTime())) {
    return '';
  }
  const day = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(date);
  const sameDay = day(instant) === day(now);
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { timeZone, hour: '2-digit', minute: '2-digit' }
    : { timeZone, day: 'numeric', month: 'short' };
  try {
    return new Intl.DateTimeFormat(locale, options).format(instant);
  } catch {
    return new Intl.DateTimeFormat('en-US', options).format(instant);
  }
}

/** The search list's own body when nothing matched `query`, or null to show the map's list. */
function searchBody(input: FinderStateInput): FinderMessage<FinderBodyKey> | null {
  const query = input.query.trim();
  if (!query || (input.suggestions ?? 0) > 0) {
    return null;
  }
  const state = GYM_FINDER_COPY.state;
  if (!input.online) {
    return message('townsUnavailable', copy(state.townsOffline, { query }));
  }
  if (input.placesStatus === 'error') {
    return message('townsUnavailable', copy(state.townsFailed, { query }), null, ['retrySearch']);
  }
  if (input.placesStatus === 'ready') {
    return message('noMatch', copy(state.noMatch, { query }), null, ['searchAllListings', 'addGym']);
  }
  // Towns are on their way: keep the list as it is until they land.
  return null;
}

function body(input: FinderStateInput, hasData: boolean): FinderMessage<FinderBodyKey> {
  const state = GYM_FINDER_COPY.state;
  // No gyms to show beats everything, a search included: no data is never "No gym called X".
  if (!hasData) {
    if (!input.online) {
      return message('offline', copy(state.offlineTitle), copy(state.offlineBody));
    }
    if (input.snapshotStatus === 'error') {
      return message('error', copy(state.errorTitle), copy(state.errorBody), ['retry']);
    }
    return message('loading', copy(state.loading));
  }
  const search = searchBody(input);
  if (search) {
    return search;
  }
  // The filter, not the zoom, is why nothing shows: zooming in would not help.
  if (input.matched === 0 && input.inView > 0) {
    return message(
      'filteredEmpty',
      copy(state.filteredEmptyTitle),
      copy(state.filteredEmptyBody, { count: input.inView }),
      ['clearFilters'],
    );
  }
  if (input.zoom < ZOOMED_OUT_BELOW_ZOOM || input.matched > MAX_LISTED_IN_VIEW) {
    return message('zoomedOut', copy(state.zoomedOutTitle, { count: input.matched }), copy(state.zoomedOutBody));
  }
  if (input.inView === 0) {
    const { nearest } = input;
    const closest: Record<string, CopyParam> | null =
      nearest && nearest.distance ? { name: nearest.name, distance: nearest.distance } : null;
    return message(
      'emptyArea',
      copy(state.emptyAreaTitle),
      closest ? copy(state.emptyAreaClosest, closest) : null,
      closest ? ['goToNearest', 'addGym'] : ['addGym'],
    );
  }
  if (input.snapshotStatus === 'fallback' && (input.fallbackTotal ?? 0) > input.matched) {
    return message('truncated', copy(state.truncated, { shown: input.matched, total: input.fallbackTotal ?? 0 }));
  }
  return message('area', copy(state.area, { count: input.matched }));
}

/** Bodies that list gyms (or say why none are here): the location row sits above them. */
const LIST_KEYS: ReadonlySet<FinderBodyKey> = new Set(['zoomedOut', 'area', 'emptyArea', 'filteredEmpty', 'truncated']);

export function resolveFinderState(input: FinderStateInput): FinderState {
  const state = GYM_FINDER_COPY.state;
  const hasData = input.cachedAt !== null || input.snapshotStatus === 'ready' || input.snapshotStatus === 'fallback';
  let notice: FinderMessage<FinderNoticeKey> | null = null;
  if (hasData && input.cachedAt !== null && !input.online) {
    const time = formatCachedAt(input.cachedAt, input.locale, input.now, input.timeZone);
    notice = message('offlineCached', copy(state.offlineCached, { time }));
  } else if (hasData && input.snapshotStatus === 'error') {
    notice = message('errorCached', copy(state.errorCached), null, ['retry']);
  }
  const listBody = body(input, hasData);
  let prompt: FinderMessage<FinderPromptKey> | null = null;
  if (input.permission === 'undetermined' && LIST_KEYS.has(listBody.key)) {
    prompt = message('locationAsk', copy(state.locationAskTitle), copy(state.locationAskBody), ['allowLocation']);
  } else if (input.permission === 'denied') {
    prompt = message('locationDenied', copy(state.locationDeniedTitle), copy(state.locationDeniedBody), [
      'openSettings',
    ]);
  }
  return { ...listBody, notice, prompt };
}
