import { describe, expect, it } from 'vitest';
import { parseLogbookRouteScope } from '../../../components/you/logbook-route-params';
import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../profile-scope-store';
import { logbookScopeOnScreen, profileLogbookHref } from '../logbook-href';

const scope = (overrides: Partial<ProfileScopeRequest>): ProfileScopeRequest => ({
  ...DEFAULT_PROFILE_SCOPE,
  ...overrides,
});

describe('profileLogbookHref', () => {
  it('opens the pushed Logbook screen for anyone, naming where it was opened from', () => {
    expect(profileLogbookHref({ userId: 'climber-2', source: 'deep_link' })).toEqual({
      pathname: '/users/[userId]/logbook',
      params: { userId: 'climber-2', source: 'deep_link' },
    });
  });

  it('sends a past month, its board and layout', () => {
    const href = profileLogbookHref({
      userId: 'me',
      scope: scope({ period: 'month', month: '2026-11', boardType: 'kilter', layoutId: 8 }),
      source: 'profile_card',
    });
    expect(href.params).toEqual({
      userId: 'me',
      source: 'profile_card',
      period: 'month',
      month: '2026-11',
      boardType: 'kilter',
      layoutId: '8',
    });
  });

  it('leaves the rolling month or year and a layout without its board out', () => {
    expect(
      profileLogbookHref({ userId: 'me', scope: scope({ period: 'month', month: null }), source: 'profile_bar' })
        .params,
    ).toEqual({ userId: 'me', source: 'profile_bar', period: 'month' });
    expect(
      profileLogbookHref({
        userId: 'me',
        scope: scope({ period: 'year', year: null, layoutId: 8 }),
        source: 'profile_bar',
      }).params,
    ).toEqual({ userId: 'me', source: 'profile_bar', period: 'year' });
    expect(
      profileLogbookHref({ userId: 'me', scope: scope({ period: 'year', year: 2025 }), source: 'profile_bar' }).params,
    ).toMatchObject({ period: 'year', year: '2025' });
  });

  // The Logbook screen reads every link this builds the way it was meant.
  it('round-trips through the Logbook screen params', () => {
    const { params } = profileLogbookHref({
      userId: 'me',
      scope: scope({ period: 'month', month: '2026-11', boardType: 'tension', layoutId: 10 }),
      source: 'profile_card',
    });
    expect(parseLogbookRouteScope(params)).toEqual({
      source: 'profile_card',
      preset: {
        dateWindow: 'custom',
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        boardType: 'tension',
        layoutIds: [10],
      },
    });
    const rolling = profileLogbookHref({
      userId: 'me',
      scope: scope({ period: 'month', month: null }),
      source: 'profile_bar',
    });
    expect(parseLogbookRouteScope(rolling.params).preset).toEqual({ dateWindow: 'month' });
  });
});

describe('logbookScopeOnScreen', () => {
  const shown = { period: 'month' as const, month: '2026-11', year: null, boardType: 'kilter' };

  it('opens what the Profile shows, not what was asked for', () => {
    // November was asked for and had no sends: the Profile fell back to all time, so the logbook opens all time.
    const fellBack = { period: 'allTime' as const, month: null, year: null, boardType: null };
    expect(logbookScopeOnScreen(fellBack, scope({ period: 'month', month: '2026-11' }), '2026-12')).toEqual({
      period: 'allTime',
      month: null,
      year: null,
      boardType: null,
      layoutId: null,
    });
  });

  it('keeps a past month and drops the current one to rolling', () => {
    expect(logbookScopeOnScreen(shown, scope({}), '2026-12').month).toBe('2026-11');
    expect(logbookScopeOnScreen({ ...shown, month: '2026-12' }, scope({}), '2026-12').month).toBeNull();
    const thisYear = { period: 'year' as const, month: null, year: 2026, boardType: null };
    expect(logbookScopeOnScreen(thisYear, scope({}), '2026-12').year).toBeNull();
    expect(logbookScopeOnScreen({ ...thisYear, year: 2025 }, scope({}), '2026-12').year).toBe(2025);
  });

  it('carries the layout only while its board is the one on screen', () => {
    expect(logbookScopeOnScreen(shown, scope({ boardType: 'kilter', layoutId: 8 }), '2026-12').layoutId).toBe(8);
    expect(logbookScopeOnScreen(shown, scope({ boardType: 'tension', layoutId: 10 }), '2026-12').layoutId).toBeNull();
  });
});
