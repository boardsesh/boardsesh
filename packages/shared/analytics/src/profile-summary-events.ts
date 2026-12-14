// The one-scroll Profile's event contract (#8682), mobile only. Ids, counts
// and booleans: never a climb, a name, a month or a board a climber picked.
//
// Kept out of SHARED_EVENTS on purpose: events.ts is at its length ceiling.
// Fold these names into it once it has room (#8603).
//
// Scope Changed { period, board_filter, own }: the climber picked a row in the
// hero's scope pop-up that changed what was asked for.
// Logbook Opened { source, own }: See all on the Profile's logbook card. The
// name and shape are the Logbook's own contract (source is one of
// `profile_card`, `profile_bar`, `deep_link`, `other`); this screen only sends
// `profile_card`, so the Logbook PR adds its sources without changing either.
// Import Hint { action }: the Profile's "Sent on {Brand} before Boardsesh?"
// card. `shown` once per Profile mount, then `opened` (the card, which opens
// Bring your logbook) or `dismissed` (its ✕).
// Sections Edited { hidden_count, reordered }: once when Edit sections closes
// after a change, counting every hidden section and whether the order moved.
// Section Tapped { section, own }: a card's See all or a row in it. The logbook
// card reports through Logbook Opened instead, so it has no section here. The Grades,
// Climbing days, Month by month and Top sends cards open a detail screen with their See all
// and report `grades`, `climbingDays`, `months` and `topSends`.
// Recap Played { kind, pages_viewed, completed }: once when the recap story
// closes. `pages_viewed` counts distinct pages shown; `completed` means the
// closing page was reached.
// Recap Shared { kind, outcome }: once per tap on Share. `opened` when the
// share sheet came up but the platform cannot say whether anything was sent
// (the native image sheet); `shared` / `dismissed` where it can (the browser's
// Web Share); `failed` when no sheet came up.

import type { AnalyticsPropertyValue } from './client';

export const PROFILE_SUMMARY_EVENTS = {
  ScopeChanged: 'Profile Scope Changed',
  LogbookOpened: 'Logbook Opened',
  ImportHint: 'Import Hint',
  SectionsEdited: 'Profile Sections Edited',
  SectionTapped: 'Profile Section Tapped',
  RecapPlayed: 'Recap Played',
  RecapShared: 'Recap Shared',
} as const;

export type ProfileSummaryEventName = (typeof PROFILE_SUMMARY_EVENTS)[keyof typeof PROFILE_SUMMARY_EVENTS];

export type ProfileSummaryPeriodProperty = 'month' | 'year' | 'allTime';

/** The Profile sections a tap can come from; ids, never labels. */
export const PROFILE_SUMMARY_TAP_SECTIONS = [
  'topSends',
  'sessions',
  'social',
  'grades',
  'climbingDays',
  'months',
] as const;
export type ProfileSummaryTapSection = (typeof PROFILE_SUMMARY_TAP_SECTIONS)[number];

export type ImportHintAction = 'shown' | 'opened' | 'dismissed';

/** `full`: a month with enough sends; `soFar`: the shorter all-time story. */
export type RecapKindProperty = 'full' | 'soFar';
export type RecapShareOutcome = 'shared' | 'dismissed' | 'opened' | 'failed';

export type ProfileSummaryEventPayload = {
  name: ProfileSummaryEventName;
  properties: Record<string, AnalyticsPropertyValue>;
};

export function profileScopeChanged(input: {
  period: ProfileSummaryPeriodProperty;
  boardFilter: boolean;
  own: boolean;
}): ProfileSummaryEventPayload {
  return {
    name: PROFILE_SUMMARY_EVENTS.ScopeChanged,
    properties: { period: input.period, board_filter: input.boardFilter, own: input.own },
  };
}

/** `Logbook Opened` from the Profile's Logbook card. `own`: the viewer's own logbook, as on the Logbook events. */
export function logbookOpenedFromProfile(input: { own: boolean }): ProfileSummaryEventPayload {
  return { name: PROFILE_SUMMARY_EVENTS.LogbookOpened, properties: { source: 'profile_card', own: input.own } };
}

export function importHintEvent(action: ImportHintAction): ProfileSummaryEventPayload {
  return { name: PROFILE_SUMMARY_EVENTS.ImportHint, properties: { action } };
}

export function profileSectionsEdited(input: { hiddenCount: number; reordered: boolean }): ProfileSummaryEventPayload {
  return {
    name: PROFILE_SUMMARY_EVENTS.SectionsEdited,
    properties: { hidden_count: input.hiddenCount, reordered: input.reordered },
  };
}

export function profileSectionTapped(input: {
  section: ProfileSummaryTapSection;
  own: boolean;
}): ProfileSummaryEventPayload {
  return { name: PROFILE_SUMMARY_EVENTS.SectionTapped, properties: { section: input.section, own: input.own } };
}

export function recapPlayed(input: {
  kind: RecapKindProperty;
  pagesViewed: number;
  completed: boolean;
}): ProfileSummaryEventPayload {
  return {
    name: PROFILE_SUMMARY_EVENTS.RecapPlayed,
    properties: { kind: input.kind, pages_viewed: input.pagesViewed, completed: input.completed },
  };
}

export function recapShared(input: {
  kind: RecapKindProperty;
  outcome: RecapShareOutcome;
}): ProfileSummaryEventPayload {
  return { name: PROFILE_SUMMARY_EVENTS.RecapShared, properties: { kind: input.kind, outcome: input.outcome } };
}
