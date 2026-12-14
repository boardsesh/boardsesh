// Logbook search, filter and sort events (#6363): `Logbook Searched`,
// `Logbook Filter Changed` and `Logbook Sort Changed`, registered in
// SHARED_EVENTS. Mobile fires them from the Logbook's filter hook
// (packages/mobile/src/components/you/use-logbook-filters.ts). They drive the
// "which capsules earn a default pin" call.
//
// The contract:
//
//  * The builders return `{ name, properties }` TOGETHER, so a call site cannot
//    pair these properties with another event's name.
//  * Privacy: field names, a length and the sort choice only. Never the typed
//    text, a grade, a date or a setter name.
//  * `surface` says which control made the change.
//  * `source` (#8682) says whose logbook it was: `own_profile` is the climber's
//    own (the Profile tab, or their own public profile page), `public_profile`
//    is another climber's. Events from builds before it carry no `source`.

import { SHARED_EVENTS } from './events';

/** Whose logbook the change was made on. */
export type LogbookEventSource = 'own_profile' | 'public_profile';

/** The control a filter or sort change came from. */
export type LogbookChangeSurface = 'capsule' | 'rail' | 'sheet' | 'token' | 'setter_picker' | 'empty_state';

/** A server sort preset, or `custom` for a field sort. */
export type LogbookSortPresetProperty = 'recent' | 'hardest' | 'easiest' | 'custom';

export type LogbookEventPayload<Name extends string, Props> = { name: Name; properties: Props };

export type LogbookSearchedInput = {
  /** Length of the committed climb-name term, never the term. */
  length: number;
  source: LogbookEventSource;
};

export type LogbookSearchedProps = LogbookSearchedInput;

/** A climb-name term committed (300 ms after the last keystroke); clearing it is not a search. */
export function logbookSearched(
  input: LogbookSearchedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookSearched, LogbookSearchedProps> {
  return { name: SHARED_EVENTS.LogbookSearched, properties: { length: input.length, source: input.source } };
}

export type LogbookFilterChangedInput = {
  /**
   * The changed filter field names, sorted and comma-joined; `reset` for the
   * sheet's Reset, `all` for the empty state's Clear filters.
   */
  fields: string;
  surface: LogbookChangeSurface;
  source: LogbookEventSource;
};

export type LogbookFilterChangedProps = LogbookFilterChangedInput;

/** One committed filter change. */
export function logbookFilterChanged(
  input: LogbookFilterChangedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookFilterChanged, LogbookFilterChangedProps> {
  return {
    name: SHARED_EVENTS.LogbookFilterChanged,
    properties: { fields: input.fields, surface: input.surface, source: input.source },
  };
}

export type LogbookSortChangedInput = {
  preset: LogbookSortPresetProperty;
  /** The Sort by key (`date`, `grade`, `climbName`, ...). */
  sortKey: string;
  direction: 'asc' | 'desc';
  surface: LogbookChangeSurface;
  source: LogbookEventSource;
};

export type LogbookSortChangedProps = LogbookSortChangedInput;

/** One committed sort change. */
export function logbookSortChanged(
  input: LogbookSortChangedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookSortChanged, LogbookSortChangedProps> {
  return {
    name: SHARED_EVENTS.LogbookSortChanged,
    properties: {
      preset: input.preset,
      sortKey: input.sortKey,
      direction: input.direction,
      surface: input.surface,
      source: input.source,
    },
  };
}
