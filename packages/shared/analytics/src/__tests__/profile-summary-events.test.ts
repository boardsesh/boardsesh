import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  importHintEvent,
  logbookOpenedFromProfile,
  PROFILE_SUMMARY_EVENTS,
  profileScopeChanged,
  profileSectionTapped,
  profileSectionsEdited,
  recapPlayed,
  recapShared,
} from '../profile-summary-events';

describe('profile summary events', () => {
  it('never reuses a shared event name', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    for (const name of Object.values(PROFILE_SUMMARY_EVENTS)) {
      expect(shared.has(name)).toBe(false);
    }
  });

  it('builds snake_case properties with ids and booleans only', () => {
    expect(profileScopeChanged({ period: 'year', boardFilter: true, own: true })).toEqual({
      name: 'Profile Scope Changed',
      properties: { period: 'year', board_filter: true, own: true },
    });
    // The Logbook's own contract: `Logbook Opened { source, own }`, so the two PRs share one event.
    expect(logbookOpenedFromProfile({ own: true })).toEqual({
      name: 'Logbook Opened',
      properties: { source: 'profile_card', own: true },
    });
    expect(importHintEvent('dismissed')).toEqual({ name: 'Import Hint', properties: { action: 'dismissed' } });
    expect(profileSectionsEdited({ hiddenCount: 2, reordered: false })).toEqual({
      name: 'Profile Sections Edited',
      properties: { hidden_count: 2, reordered: false },
    });
    expect(profileSectionTapped({ section: 'topSends', own: false })).toEqual({
      name: 'Profile Section Tapped',
      properties: { section: 'topSends', own: false },
    });
  });

  it('describes a recap with its kind and counts only: no month, climb or user', () => {
    expect(recapPlayed({ kind: 'full', pagesViewed: 4, completed: false })).toEqual({
      name: 'Recap Played',
      properties: { kind: 'full', pages_viewed: 4, completed: false },
    });
    expect(recapShared({ kind: 'full', outcome: 'opened' })).toEqual({
      name: 'Recap Shared',
      properties: { kind: 'full', outcome: 'opened' },
    });
    expect(recapShared({ kind: 'soFar', outcome: 'failed' }).properties).toEqual({ kind: 'soFar', outcome: 'failed' });
  });
});
