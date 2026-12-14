import {
  importHintEvent,
  logbookOpenedFromProfile,
  profileScopeChanged,
  profileSectionTapped,
  profileSectionsEdited,
  recapPlayed,
  recapShared,
  type ImportHintAction,
  type ProfileSummaryEventPayload,
  type ProfileSummaryTapSection,
  type RecapKindProperty,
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

export function trackLogbookOpenedFromProfile(mode: ProfileScopeMode): void {
  send(logbookOpenedFromProfile({ own: mode === 'self' }));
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

export function trackRecapPlayed(kind: RecapKindProperty, pagesViewed: number, completed: boolean): void {
  send(recapPlayed({ kind, pagesViewed, completed }));
}

export function trackRecapShared(kind: RecapKindProperty, outcome: RecapShareOutcome): void {
  send(recapShared({ kind, outcome }));
}
