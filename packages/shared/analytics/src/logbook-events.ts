// Logbook search, filter and sort events (#6363): `Logbook Searched`,
// `Logbook Filter Changed` and `Logbook Sort Changed`, registered in
// SHARED_EVENTS. Mobile fires them from the Logbook's filter hook
// (packages/mobile/src/components/you/use-logbook-filters.ts). They drive the
// "which capsules earn a default pin" call. `Logbook Opened` (#8682) is the
// Logbook screen's mount (packages/mobile/src/components/you/LogbookScreen.tsx).
//
// The contract:
//
//  * The builders return `{ name, properties }` TOGETHER, so a call site cannot
//    pair these properties with another event's name.
//  * Privacy: field names, a length, the sort choice and where the screen was
//    opened from only. Never the typed text, a grade, a date, a setter name or a
//    user id.
//  * `surface` says which control made the change.
//  * `own` (#8682) is true when the viewer owns the logbook (the Profile tab, or
//    their own public profile page), false on another climber's. Matches `own` on
//    the Profile events. Events from builds before it carry no `own`.

import { SHARED_EVENTS } from './events';

/** Where the Logbook screen was opened from; `other` when the route names nothing valid. */
export const LOGBOOK_OPEN_SOURCES = ['profile_card', 'profile_bar', 'deep_link', 'other'] as const;

export type LogbookOpenSource = (typeof LOGBOOK_OPEN_SOURCES)[number];

/** The control a filter or sort change came from. */
export type LogbookChangeSurface = 'capsule' | 'rail' | 'sheet' | 'token' | 'setter_picker' | 'empty_state';

/** A server sort preset, or `custom` for a field sort. */
export type LogbookSortPresetProperty = 'recent' | 'hardest' | 'easiest' | 'custom';

export type LogbookEventPayload<Name extends string, Props> = { name: Name; properties: Props };

export type LogbookSearchedInput = {
  /** Length of the committed climb-name term, never the term. */
  length: number;
  /** True when the viewer owns the logbook. */
  own: boolean;
};

export type LogbookSearchedProps = LogbookSearchedInput;

/** A climb-name term committed (300 ms after the last keystroke); clearing it is not a search. */
export function logbookSearched(
  input: LogbookSearchedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookSearched, LogbookSearchedProps> {
  return { name: SHARED_EVENTS.LogbookSearched, properties: { length: input.length, own: input.own } };
}

export type LogbookFilterChangedInput = {
  /**
   * The changed filter field names, sorted and comma-joined; `reset` for the
   * sheet's Reset, `all` for the empty state's Clear filters.
   */
  fields: string;
  surface: LogbookChangeSurface;
  /** True when the viewer owns the logbook. */
  own: boolean;
};

export type LogbookFilterChangedProps = LogbookFilterChangedInput;

/** One committed filter change. */
export function logbookFilterChanged(
  input: LogbookFilterChangedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookFilterChanged, LogbookFilterChangedProps> {
  return {
    name: SHARED_EVENTS.LogbookFilterChanged,
    properties: { fields: input.fields, surface: input.surface, own: input.own },
  };
}

export type LogbookSortChangedInput = {
  preset: LogbookSortPresetProperty;
  /** The Sort by key (`date`, `grade`, `climbName`, ...). */
  sortKey: string;
  direction: 'asc' | 'desc';
  surface: LogbookChangeSurface;
  /** True when the viewer owns the logbook. */
  own: boolean;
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
      own: input.own,
    },
  };
}

export type LogbookOpenedInput = {
  source: LogbookOpenSource;
  /** True when the viewer owns the logbook. */
  own: boolean;
};

export type LogbookOpenedProps = LogbookOpenedInput;

/** The Logbook screen mounted: once per visit, whatever filters it opened on. */
export function logbookOpened(
  input: LogbookOpenedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookOpened, LogbookOpenedProps> {
  return { name: SHARED_EVENTS.LogbookOpened, properties: { source: input.source, own: input.own } };
}

/** Where on a Logbook session the climber tapped to open it. */
export type LogbookSessionOpenSource = 'header' | 'summary';

export type LogbookSessionOpenedInput = {
  source: LogbookSessionOpenSource;
  /** True when the viewer owns the logbook. */
  own: boolean;
  /** The session was still running: the tap opened the session screen, not session detail. */
  live: boolean;
};

export type LogbookSessionOpenedProps = LogbookSessionOpenedInput;

/** A session's header or summary row was tapped in the Logbook. Never the session or user id. */
export function logbookSessionOpened(
  input: LogbookSessionOpenedInput,
): LogbookEventPayload<typeof SHARED_EVENTS.LogbookSessionOpened, LogbookSessionOpenedProps> {
  return {
    name: SHARED_EVENTS.LogbookSessionOpened,
    properties: { source: input.source, own: input.own, live: input.live },
  };
}
