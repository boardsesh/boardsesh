// @vitest-environment jsdom
// The Points section (#8409): the page draws your own shelf on your own Profile
// only, whatever shelf it is handed, and another climber's public shelf on
// theirs only. A section that is switched off mounts nothing, so its data hook
// never runs. The hero's follower line gets their rung where the D1 option
// puts it, and none for a null standing.
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProfileSectionId } from '../../../lib/profile-sections';
import type { ProfileSummarySection } from '../ProfileSummaryView';

const recorded = vi.hoisted(() => ({ keys: [] as string[], pointsHookCalls: 0, heroRung: undefined as unknown }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../boards/BoardThumbnail', () => ({ BoardThumbnail: () => null }));
vi.mock('../../ShelfHeader', () => ({ SHELF_SECTION_GAP: 28 }));
vi.mock('../../you/LogbookImportCardView', () => ({ LogbookImportCardView: () => null }));
vi.mock('../ClimbingDaysCard', () => ({ ClimbingDaysCard: () => null }));
vi.mock('../EditSectionsRow', () => ({ EditSectionsRow: () => null }));
vi.mock('../GradePyramidCard', () => ({ GradePyramidCard: () => null }));
vi.mock('../LogbookPreviewCard', () => ({ LogbookPreviewCard: () => null }));
vi.mock('../MonthBarsCard', () => ({ MonthBarsCard: () => null }));
vi.mock('../ProfileHeroView', () => ({
  ProfileHeroView: ({ rung }: { rung?: number | null }) => {
    recorded.heroRung = rung;
    return null;
  },
}));
vi.mock('../SessionsPreviewCard', () => ({ SessionsPreviewCard: () => null }));
vi.mock('../TopSendsShelf', () => ({ TopSendsShelf: () => null }));
vi.mock('../YearRecapCard', () => ({ YearRecapCard: () => null }));
vi.mock('../recap/recap-entry', () => ({ heroRecapEntryOf: () => null }));
vi.mock('../ProfileSummaryView', () => ({
  ProfileSummaryView: ({ sections, hero }: { sections: ProfileSummarySection[]; hero: ReactNode }) => {
    recorded.keys = sections.map((section) => section.key);
    return createElement(
      'div',
      null,
      hero,
      sections.map((section) => createElement('div', { key: section.key }, section.node)),
    );
  },
}));

import { ProfileSummaryContent, type ProfileSummaryContentProps } from '../ProfileSummaryContent';

/** Stands in for the connected Points shelf: counts every time its data hook would run. */
function PointsShelfProbe() {
  recorded.pointsHookCalls += 1;
  return createElement('span', null, 'points shelf');
}

const SUMMARY = {
  monthSeries: [],
  focusMonth: null,
  gradePyramid: [],
  hero: {},
  totals: {},
  weekSeries: [],
  consistency: {},
} as unknown as ProfileSummaryContentProps['summary'];

function renderContent(
  perspective: 'self' | 'other',
  sections: readonly ProfileSectionId[],
  extra: Partial<ProfileSummaryContentProps> = {},
) {
  const noop = () => {};
  const props: ProfileSummaryContentProps = {
    summary: SUMMARY,
    perspective,
    sections,
    scopeMenu: {} as ProfileSummaryContentProps['scopeMenu'],
    followers: 0,
    following: 0,
    today: null,
    topSends: [],
    logbook: [],
    sessions: [],
    importHint: null,
    shelves: { points: createElement(PointsShelfProbe) },
    actions: {
      onSocialPress: noop,
      onOpenTopSend: noop,
      onOpenSession: noop,
      onImport: noop,
      onDismissImportHint: noop,
      onEditSections: noop,
    },
    topInset: 0,
    bottomInset: 0,
    nativeRootHeader: false,
    ...extra,
  };
  return render(createElement(ProfileSummaryContent, props));
}

afterEach(() => {
  cleanup();
  recorded.keys = [];
  recorded.pointsHookCalls = 0;
  recorded.heroRung = undefined;
});

const PUBLIC_SHELF = createElement('span', null, 'public shelf');
const PRIYA_STANDING = { rung: 6, lifetimePoints: 1240 };

describe('Profile Points section', () => {
  it('draws on your own Profile where the layout puts it', () => {
    const { container } = renderContent('self', ['logbook', 'points', 'benchmarks']);
    expect(recorded.keys).toEqual(['points']);
    expect(container.textContent).toBe('points shelf');
    expect(recorded.pointsHookCalls).toBeGreaterThan(0);
  });

  it("does not draw your shelf on another climber's profile, even when handed one", () => {
    const { container } = renderContent('other', ['logbook', 'points', 'benchmarks']);
    expect(recorded.keys).toEqual([]);
    expect(container.textContent).toBe('');
    expect(recorded.pointsHookCalls).toBe(0);
  });

  it('mounts nothing, so reads nothing, when switched off', () => {
    renderContent('self', ['logbook', 'benchmarks']);
    expect(recorded.keys).toEqual([]);
    expect(recorded.pointsHookCalls).toBe(0);
  });

  it("draws the public shelf in the Points slot on another climber's profile", () => {
    const { container } = renderContent('other', ['logbook', 'points'], { publicPoints: PUBLIC_SHELF });
    expect(recorded.keys).toEqual(['points']);
    expect(container.textContent).toBe('public shelf');
    expect(recorded.pointsHookCalls).toBe(0);
  });

  it('never draws the public shelf on your own Profile', () => {
    const { container } = renderContent('self', ['points'], { publicPoints: PUBLIC_SHELF });
    expect(container.textContent).toBe('points shelf');
  });
});

describe('Profile follower-line rung', () => {
  it("gives another climber's line their rung by default, and none with shelfOnly", () => {
    renderContent('other', [], { contributionStanding: PRIYA_STANDING });
    expect(recorded.heroRung).toBe(6);
    cleanup();
    renderContent('other', [], { contributionStanding: PRIYA_STANDING, rungPlacement: 'shelfOnly' });
    expect(recorded.heroRung).toBeNull();
  });

  it('gives your own line your rung only with shelfAndLineOwn', () => {
    renderContent('self', [], { contributionStanding: { rung: 4, lifetimePoints: 260 } });
    expect(recorded.heroRung).toBeNull();
    cleanup();
    renderContent('self', [], {
      contributionStanding: { rung: 4, lifetimePoints: 260 },
      rungPlacement: 'shelfAndLineOwn',
    });
    expect(recorded.heroRung).toBe(4);
  });

  it('draws no run for a null or missing standing', () => {
    renderContent('other', [], { contributionStanding: null });
    expect(recorded.heroRung).toBeNull();
    cleanup();
    renderContent('other', []);
    expect(recorded.heroRung).toBeNull();
  });
});
