// @vitest-environment jsdom
// The one-scroll Profile's events (#8682): each goes out once, with the agreed properties.
// `Import Hint` is pinned with the card it describes, in profile-import-hint.test.tsx.
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tracked = vi.hoisted(() => ({ calls: [] as Array<[string, Record<string, unknown> | undefined]> }));

vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => {
    tracked.calls.push([name, properties]);
  },
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../section-layout/SectionLayoutSheet', () => ({
  SectionLayoutSheetFrame: ({ visible, children }: { visible: boolean; children?: ReactNode }) =>
    visible ? createElement('div', { 'data-sheet': 'true' }, children) : null,
  SectionLayoutSheetList: () => null,
  SectionLayoutSheetIntro: () => null,
  SectionLayoutSheetFooter: () => null,
  sectionLayoutSheetStyles: { listIntro: {} },
}));

import { profileSectionsStore } from '../../../lib/profile-sections';
import { DEFAULT_PROFILE_SCOPE } from '../../../lib/profile-scope-store';
import {
  trackLogbookOpenedFromProfile,
  trackProfileScopeChanged,
  trackProfileSectionTapped,
} from '../../../lib/profile-summary/profile-summary-analytics';
import { ProfileSectionsSheet } from '../ProfileSectionsSheet';

beforeEach(() => {
  tracked.calls = [];
  profileSectionsStore.restoreDefaults();
});

afterEach(() => {
  cleanup();
});

describe('Profile Sections Edited', () => {
  it('sends one event on close with what changed', () => {
    const { rerender } = render(<ProfileSectionsSheet visible onClose={() => {}} />);
    act(() => {
      profileSectionsStore.setVisible('months', false);
      profileSectionsStore.setVisible('betaVideos', false);
      profileSectionsStore.move('logbook', -1);
    });
    expect(tracked.calls).toEqual([]);

    rerender(<ProfileSectionsSheet visible={false} onClose={() => {}} />);

    expect(tracked.calls).toEqual([['Profile Sections Edited', { hidden_count: 2, reordered: true }]]);
  });

  it('sends nothing when the sheet closes with the layout it opened with', () => {
    const { rerender } = render(<ProfileSectionsSheet visible onClose={() => {}} />);
    act(() => {
      profileSectionsStore.setVisible('months', false);
      profileSectionsStore.setVisible('months', true);
    });
    rerender(<ProfileSectionsSheet visible={false} onClose={() => {}} />);

    expect(tracked.calls).toEqual([]);
  });

  it('sends nothing for a sheet that never opened', () => {
    render(<ProfileSectionsSheet visible={false} onClose={() => {}} />);

    expect(tracked.calls).toEqual([]);
  });
});

describe('scope, logbook and tap events', () => {
  it('names the period, whether a board is picked and whose profile it is', () => {
    trackProfileScopeChanged({ ...DEFAULT_PROFILE_SCOPE, period: 'year', year: 2025 }, 'self');
    trackProfileScopeChanged({ ...DEFAULT_PROFILE_SCOPE, period: 'allTime', boardType: 'tension' }, 'other');

    expect(tracked.calls).toEqual([
      ['Profile Scope Changed', { period: 'year', board_filter: false, own: true }],
      ['Profile Scope Changed', { period: 'allTime', board_filter: true, own: false }],
    ]);
  });

  it('marks the logbook as opened from the profile card and names tapped sections', () => {
    trackLogbookOpenedFromProfile('self');
    trackProfileSectionTapped('sessions', 'other');

    expect(tracked.calls).toEqual([
      ['Logbook Opened', { source: 'profile_card', own: true }],
      ['Profile Section Tapped', { section: 'sessions', own: false }],
    ]);
  });
});
