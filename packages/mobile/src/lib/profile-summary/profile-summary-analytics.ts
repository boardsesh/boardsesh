import {
  importHintEvent,
  profileScopeChanged,
  profileSectionTapped,
  profileSectionsEdited,
  recapPlayed,
  recapShared,
  type ImportHintAction,
  type ProfileSummaryEventPayload,
  type ProfileSummaryTapSection,
  type RecapKindProperty,
  type RecapOpenSource,
  type RecapPeriodProperty,
  type RecapShareOutcome,
} from '@boardsesh/analytics';
import { track } from '../analytics';
import type { ProfileSectionsEdit } from '../profile-sections';
import type { ProfileScopeMode, ProfileScopeRequest } from '../profile-scope-store';

// The one-scroll Profile's events (#8682) through the consent-aware tracker.
// Contract and property rules: packages/shared/analytics/src/profile-summary-events.ts.

function send({ name, properties }: ProfileSummaryEventPayload): void {
  track(name, properties);
}

export function trackProfileScopeChanged(scope: ProfileScopeRequest, mode: ProfileScopeMode): void {
  send(profileScopeChanged({ period: scope.period, boardFilter: scope.boardType !== null, own: mode === 'self' }));
}

export function trackImportHint(action: ImportHintAction): void {
  send(importHintEvent(action));
}

export function trackProfileSectionsEdited(edit: ProfileSectionsEdit): void {
  send(profileSectionsEdited(edit));
}

export function trackProfileSectionTapped(section: ProfileSummaryTapSection, mode: ProfileScopeMode): void {
  send(profileSectionTapped({ section, own: mode === 'self' }));
}

/** Which recap story played: a month's (`full`, or `soFar` for a short month) or a year's (always `full`). */
export type RecapStoryIdentity = { period: RecapPeriodProperty; kind: RecapKindProperty };

/** `source` is `push` only when the year recap push opened the story. */
export function trackRecapPlayed(
  { period, kind }: RecapStoryIdentity,
  pagesViewed: number,
  completed: boolean,
  source: RecapOpenSource | null = null,
): void {
  send(recapPlayed({ period, kind, pagesViewed, completed, source }));
}

export function trackRecapShared({ period, kind }: RecapStoryIdentity, outcome: RecapShareOutcome): void {
  send(recapShared({ period, kind, outcome }));
}
