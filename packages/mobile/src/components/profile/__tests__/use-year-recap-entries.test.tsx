// @vitest-environment jsdom
// The year recap's ways in: the December and January card (and when it stands down), and when a
// thin year offers the logbook import. The import is the Profile import card's rule and route
// (`useLogbookImportCard`), closed on the year's own record rather than the card's ✕, and its
// inputs are only asked for while a thin year would show it.
import type { ProfileSummary, ProfileYearRecapResult } from '@boardsesh/profile-stats';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  pushed: [] as unknown[],
  cardYearRecap: null as unknown,
  cardAsked: [] as Array<{ scope: unknown; enabled: boolean }>,
  cardLoading: false,
  flagOn: true,
  credentials: [] as Array<{ boardType: string }> | undefined,
  credentialsAsked: [] as boolean[],
  moonBoard: { linked: false, import: null, importOpen: true } as unknown,
  activeBoard: undefined as { boardType: string } | undefined,
  seenTip: vi.fn((_key: string) => Promise.resolve(true)),
}));

vi.mock('../../../lib/routing/scoped-navigation', () => {
  const router = { push: (href: unknown) => fake.pushed.push(href) };
  return { useScopedRouter: () => router, scopedRouter: router };
});
vi.mock('../../../lib/profile-summary/use-profile-summary', () => ({
  useProfileSummary: ({ scope, enabled }: { scope: unknown; enabled: boolean }) => {
    fake.cardAsked.push({ scope, enabled });
    return {
      summary: enabled && !fake.cardLoading ? { yearRecap: fake.cardYearRecap } : null,
      isCurrent: enabled && !fake.cardLoading,
      query: { isLoading: enabled && fake.cardLoading },
    };
  },
}));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => fake.flagOn,
}));
vi.mock('../../../lib/integrations/use-board-account-credentials', () => ({
  useBoardAccountCredentials: (enabled: boolean) => {
    fake.credentialsAsked.push(enabled);
    return { data: enabled ? fake.credentials : undefined };
  },
}));
vi.mock('../../../lib/moonboard-import/use-moonboard-import-status', () => ({
  useMoonBoardImportStatus: ({ enabled }: { enabled: boolean }) => ({ data: enabled ? fake.moonBoard : undefined }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: fake.activeBoard }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: vi.fn() }));
// The Profile import card's ✕ is set on this phone throughout: the year's entry must not read it.
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  dismissLogbookImportCard: vi.fn(() => Promise.resolve()),
  hasSeenTip: fake.seenTip,
}));

import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../../lib/profile-scope-store';
import { setSetting } from '../../../settings';
import { useYearRecapEntries, type YearRecapEntriesInput } from '../use-year-recap-entries';

const READY = { status: 'ready', year: 2026, sends: 174, recap: { totals: { climbingDays: 52 } } };
const THIN: ProfileYearRecapResult = { status: 'belowThreshold', year: 2026, sends: 6 };
const KILTER_SUMMARY = {
  boards: [
    { boardType: 'tension', layoutId: 9, sends: 1, ticks: 2 },
    { boardType: 'kilter', layoutId: 1, sends: 5, ticks: 8 },
  ],
  yearRecap: null,
} as unknown as ProfileSummary;
const THIS_YEAR: ProfileScopeRequest = { ...DEFAULT_PROFILE_SCOPE, period: 'year' };

function entries(overrides: Partial<YearRecapEntriesInput> = {}) {
  return renderHook(() =>
    useYearRecapEntries({
      mode: 'self',
      userId: 'climber-1',
      scope: DEFAULT_PROFILE_SCOPE,
      summary: KILTER_SUMMARY,
      hasImportedTicks: false,
      today: '2026-12-13',
      ...overrides,
    }),
  );
}

beforeEach(() => {
  Object.assign(fake, {
    pushed: [],
    cardYearRecap: READY,
    cardAsked: [],
    cardLoading: false,
    flagOn: true,
    credentials: [],
    credentialsAsked: [],
    moonBoard: { linked: false, import: null, importOpen: true },
    activeBoard: undefined,
  });
  fake.seenTip.mockClear();
  setSetting('profileYearRecapCardDismissed', []);
});

describe('the year card', () => {
  it('plays the year that just ran in December, read on every board for the current year', () => {
    const { result } = entries();
    expect(result.current.promo).toEqual({ kind: 'play', year: 2026, sends: 174, climbingDays: 52 });
    expect(fake.cardAsked.at(-1)).toEqual({
      scope: { period: 'year', month: null, year: null, boardType: null, layoutId: null },
      enabled: true,
    });
    // A full year costs no import request.
    expect(fake.credentialsAsked.every((asked) => !asked)).toBe(true);
  });

  it('looks back on last year in January', () => {
    entries({ today: '2027-01-10' });
    expect(fake.cardAsked.at(-1)).toMatchObject({ scope: { period: 'year', year: 2026 }, enabled: true });
  });

  it('asks nothing outside December and January, on a year the Profile shows, or on someone else', () => {
    expect(entries({ today: '2026-11-30' }).result.current.promo).toBeNull();
    expect(entries({ scope: THIS_YEAR }).result.current.promo).toBeNull();
    expect(entries({ mode: 'other' }).result.current.promo).toBeNull();
    expect(fake.cardAsked.every(({ enabled }) => !enabled)).toBe(true);
  });

  it('stays closed for the year once closed, for this account only', () => {
    const { result, rerender } = entries();
    act(() => result.current.onDismissPromo(2026));
    rerender();
    expect(result.current.promo).toBeNull();
    expect(entries({ userId: 'climber-2' }).result.current.promo).not.toBeNull();
    expect(entries({ today: '2027-12-02' }).result.current.promo).not.toBeNull();
  });

  it("stands the Profile's import card down while its year loads or is thin, never for a full year", () => {
    expect(entries().result.current.importCardStandsDown).toBe(false);

    fake.cardLoading = true;
    expect(entries().result.current.importCardStandsDown).toBe(true);

    fake.cardLoading = false;
    fake.cardYearRecap = THIN;
    expect(entries().result.current.importCardStandsDown).toBe(true);
    // Outside December and January there is no year card to wait for.
    expect(entries({ today: '2026-06-15' }).result.current.importCardStandsDown).toBe(false);
  });

  it('opens the year story', () => {
    const { result } = entries();
    act(() => result.current.onPlayYear(2026));
    expect(fake.pushed).toEqual([{ pathname: '/profile-recap', params: { year: '2026' } }]);
  });
});

describe('a thin year', () => {
  beforeEach(() => {
    fake.cardYearRecap = THIN;
  });

  it("offers the import on the board with the most climbs, even after the import card's ✕", () => {
    const { result } = entries();
    expect(result.current.promo).toEqual({ kind: 'import', year: 2026, sends: 6, boardType: 'kilter' });
    expect(fake.seenTip).not.toHaveBeenCalled();
    act(() => result.current.onImport());
    expect(fake.pushed).toEqual([{ pathname: '/import-logbook', params: { board: 'kilter', entry: 'profile_card' } }]);
  });

  it('falls back to the active board for a year with no climbs', () => {
    fake.cardYearRecap = { ...THIN, sends: 0 };
    fake.activeBoard = { boardType: 'tension' };
    const empty = { ...KILTER_SUMMARY, boards: [] } as unknown as ProfileSummary;
    expect(entries({ summary: empty }).result.current.promo).toMatchObject({ kind: 'import', boardType: 'tension' });
  });

  it.each<[string, () => Partial<YearRecapEntriesInput> | void]>([
    ['the flag off', () => void (fake.flagOn = false)],
    ['a linked board account', () => void (fake.credentials = [{ boardType: 'kilter' }])],
    [
      'a MoonBoard import',
      () => void (fake.moonBoard = { linked: false, import: { status: 'queued' }, importOpen: true }),
    ],
    ['imported ticks on the account', () => ({ hasImportedTicks: true })],
    ['the summary not loaded', () => ({ hasImportedTicks: null })],
  ])('shows nothing with %s', (_case, arrange) => {
    const overrides = arrange() ?? {};
    expect(entries(overrides).result.current.promo).toBeNull();
  });

  it('gives the hero the import for a thin year on screen, and nothing for a full one', () => {
    const thinScope = { ...KILTER_SUMMARY, yearRecap: THIN } as ProfileSummary;
    expect(entries({ scope: THIS_YEAR, summary: thinScope }).result.current.importBoard).toBe('kilter');
    expect(entries({ scope: THIS_YEAR }).result.current.importBoard).toBeNull();
  });
});
