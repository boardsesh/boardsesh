// @vitest-environment jsdom
// The year recap's ways in: the December and January card (and when it stands down), and when a
// thin year offers the logbook import (flag on, nothing linked, nothing copying). The import's
// inputs are only asked for while a thin year would show it.
import type { ProfileSummary, ProfileYearRecapResult } from '@boardsesh/profile-stats';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  pushed: [] as unknown[],
  cardYearRecap: null as unknown,
  cardAsked: [] as Array<{ scope: unknown; enabled: boolean }>,
  flagOn: true,
  credentials: [] as Array<{ boardType: string }> | undefined,
  credentialsAsked: [] as boolean[],
  moonBoard: { linked: false, import: null, importOpen: true } as unknown,
  imports: [] as Array<{ state: string }> | undefined,
}));

vi.mock('../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: (href: unknown) => fake.pushed.push(href) }),
}));
vi.mock('../../../lib/profile-summary/use-profile-summary', () => ({
  useProfileSummary: ({ scope, enabled }: { scope: unknown; enabled: boolean }) => {
    fake.cardAsked.push({ scope, enabled });
    return {
      summary: enabled ? { yearRecap: fake.cardYearRecap } : null,
      isCurrent: enabled,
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
vi.mock('../../../lib/logbook-import/use-logbook-imports', () => ({
  useLogbookImports: ({ enabled }: { enabled: boolean }) => ({ data: enabled ? fake.imports : undefined }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: undefined }) }));

import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../../lib/profile-scope-store';
import { setSetting } from '../../../settings';
import { useYearRecapEntries, type YearRecapEntriesInput } from '../use-year-recap-entries';

const READY = { status: 'ready', year: 2026, sends: 174, recap: { totals: { climbingDays: 52 } } };
const THIN: ProfileYearRecapResult = { status: 'belowThreshold', year: 2026, sends: 6 };
const KILTER_SUMMARY = { boards: [{ boardType: 'kilter' }], yearRecap: null } as unknown as ProfileSummary;
const THIS_YEAR: ProfileScopeRequest = { ...DEFAULT_PROFILE_SCOPE, period: 'year' };

function entries(overrides: Partial<YearRecapEntriesInput> = {}) {
  return renderHook(() =>
    useYearRecapEntries({
      mode: 'self',
      userId: 'climber-1',
      scope: DEFAULT_PROFILE_SCOPE,
      summary: KILTER_SUMMARY,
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
    flagOn: true,
    credentials: [],
    credentialsAsked: [],
    moonBoard: { linked: false, import: null, importOpen: true },
    imports: [],
  });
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

  it("offers the logbook import on the climber's board, opening the import there", () => {
    const { result } = entries();
    expect(result.current.promo).toEqual({ kind: 'import', year: 2026, sends: 6, boardType: 'kilter' });
    act(() => result.current.onImport('kilter'));
    expect(fake.pushed).toEqual([{ pathname: '/import-logbook', params: { board: 'kilter' } }]);
  });

  it('shows nothing with the flag off, a linked account, or an import under way', () => {
    fake.flagOn = false;
    expect(entries().result.current.promo).toBeNull();
    expect(fake.credentialsAsked.every((asked) => !asked)).toBe(true);

    fake.flagOn = true;
    fake.credentials = [{ boardType: 'kilter' }];
    expect(entries().result.current.promo).toBeNull();

    fake.credentials = [];
    fake.imports = [{ state: 'COPYING' }];
    expect(entries().result.current.promo).toBeNull();
  });

  it('gives the hero the import for a thin year on screen, and nothing for a full one', () => {
    const thinScope = { ...KILTER_SUMMARY, yearRecap: THIN } as ProfileSummary;
    expect(entries({ scope: THIS_YEAR, summary: thinScope }).result.current.importBoard).toBe('kilter');
    expect(entries({ scope: THIS_YEAR }).result.current.importBoard).toBeNull();
  });
});
