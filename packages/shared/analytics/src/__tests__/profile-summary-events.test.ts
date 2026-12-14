import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  importHintEvent,
  PROFILE_SUMMARY_EVENTS,
  PROFILE_SUMMARY_TAP_SECTIONS,
  profileScopeChanged,
  profileSectionTapped,
  profileSectionsEdited,
  recapPlayed,
  recapShared,
} from '../profile-summary-events';

describe('profile summary events', () => {
  // Logbook Opened belongs to the Logbook screen alone, so a visit from the Profile counts once.
  it('reuses no shared event name', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    const reused = Object.values(PROFILE_SUMMARY_EVENTS).filter((name) => shared.has(name));
    expect(reused).toEqual([]);
  });

  it('builds snake_case properties with ids and booleans only', () => {
    expect(profileScopeChanged({ period: 'year', boardFilter: true, own: true })).toEqual({
      name: 'Profile Scope Changed',
      properties: { period: 'year', board_filter: true, own: true },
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
    // The three cards that open a detail screen report by their own section id.
    for (const section of ['grades', 'climbingDays', 'months'] as const) {
      expect(profileSectionTapped({ section, own: true }).properties).toEqual({ section, own: true });
    }
    expect(PROFILE_SUMMARY_TAP_SECTIONS).toEqual([
      'topSends',
      'sessions',
      'social',
      'grades',
      'climbingDays',
      'months',
    ]);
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
