// @vitest-environment jsdom
// Home's year recap notice: the Profile card's model behind Home's gates. What it costs (nothing
// outside December and January, with the flag off, signed out, switched off or closed), when it
// waits, and that its ✕ is the Profile card's own record.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  now: Date.parse('2026-12-13T12:00:00Z'),
  flagsResolved: true,
  flagOn: true,
  authenticated: true,
  focused: true,
  viewer: { known: true, id: 'climber-1' as string | undefined },
  read: 'done' as 'done' | 'loading' | 'paused',
  yearRecap: null as unknown,
  asked: [] as Array<{ scope: unknown; enabled: boolean }>,
  pushed: [] as unknown[],
  track: vi.fn(),
}));

vi.mock('../../../lib/clock', () => ({ nowMs: () => fake.now }));
vi.mock('../../../hooks/use-today', () => ({ useToday: () => new Date(fake.now) }));
vi.mock('../../../hooks/use-has-been-focused', () => ({ useHasBeenFocused: () => fake.focused }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlagsResolved: () => fake.flagsResolved,
  useProfileSummaryEnabled: () => fake.flagOn,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: fake.authenticated }) }));
vi.mock('../../profile/use-profile-ownership', () => ({ useProfileViewer: () => fake.viewer }));
vi.mock('../../../lib/analytics', () => ({ track: fake.track }));
vi.mock('../../../lib/routing/scoped-navigation', () => {
  const router = { push: (href: unknown) => fake.pushed.push(href) };
  return { useScopedRouter: () => router, scopedRouter: router };
});
vi.mock('../../../lib/profile-summary/use-profile-summary', () => ({
  profileSummaryTimeZone: () => 'UTC',
  useProfileSummary: ({ scope, enabled }: { scope: unknown; enabled: boolean }) => {
    fake.asked.push({ scope, enabled });
    const answered = enabled && fake.read === 'done';
    return {
      summary: answered ? { yearRecap: fake.yearRecap } : null,
      isCurrent: answered,
      query: { isLoading: enabled && fake.read === 'loading' },
    };
  },
}));

import { SHARED_EVENTS } from '@boardsesh/analytics';
import { useYearRecapCardDismissed } from '../../../lib/profile-summary/year-recap-promo';
import { setSetting } from '../../../settings';
import { useHomeYearRecapNotice } from '../use-home-year-recap-notice';

const READY = { status: 'ready', year: 2026, sends: 174, recap: { totals: { climbingDays: 52 } } };
const THIN = { status: 'belowThreshold', year: 2026, sends: 6 };

function notice() {
  return renderHook(() => useHomeYearRecapNotice());
}

function nothingAsked(): boolean {
  return fake.asked.every(({ enabled }) => !enabled);
}

beforeEach(() => {
  Object.assign(fake, {
    now: Date.parse('2026-12-13T12:00:00Z'),
    flagsResolved: true,
    flagOn: true,
    authenticated: true,
    focused: true,
    viewer: { known: true, id: 'climber-1' },
    read: 'done',
    yearRecap: READY,
    asked: [],
    pushed: [],
  });
  fake.track.mockClear();
  setSetting('profileYearRecapCardDismissed', []);
  setSetting('homeYearRecapCardShown', true);
});

describe('useHomeYearRecapNotice', () => {
  it('shows a year with a story in December, read on every board like the Profile card', () => {
    const { result } = notice();
    expect(result.current).toMatchObject({ status: 'show', notice: { year: 2026, sends: 174, climbingDays: 52 } });
    expect(fake.asked.at(-1)).toEqual({
      scope: { period: 'year', month: null, year: null, boardType: null, layoutId: null },
      enabled: true,
    });
  });

  it('looks back on last year in January', () => {
    fake.now = Date.parse('2027-01-20T12:00:00Z');
    notice();
    expect(fake.asked.at(-1)).toMatchObject({ scope: { period: 'year', year: 2026 }, enabled: true });
  });

  it.each<[string, () => void]>([
    ['in November', () => void (fake.now = Date.parse('2026-11-30T12:00:00Z'))],
    ['in February', () => void (fake.now = Date.parse('2027-02-01T12:00:00Z'))],
    ['with the flag off', () => void (fake.flagOn = false)],
    ['before the flags answer', () => void (fake.flagsResolved = false)],
    ['signed out', () => void (fake.authenticated = false)],
    ['switched off in Customize Home', () => setSetting('homeYearRecapCardShown', false)],
    ['once the year is closed', () => setSetting('profileYearRecapCardDismissed', ['climber-1:2026'])],
  ])('shows nothing and asks nothing %s', (_case, arrange) => {
    arrange();
    expect(notice().result.current.status).toBe('hidden');
    expect(nothingAsked()).toBe(true);
  });

  it('shows nothing for a thin year: Home offers no import from this card', () => {
    fake.yearRecap = THIN;
    expect(notice().result.current.status).toBe('hidden');
  });

  it('waits while the year is first read, and shows nothing once the read pauses offline', () => {
    fake.read = 'loading';
    expect(notice().result.current.status).toBe('waiting');
    fake.read = 'paused';
    expect(notice().result.current.status).toBe('hidden');
  });

  it('waits without reading until Home is first focused, so a launch on Climbs costs nothing', () => {
    fake.focused = false;
    expect(notice().result.current.status).toBe('waiting');
    expect(nothingAsked()).toBe(true);
  });

  it('waits while the account is still being read, since its closed cards are not known yet', () => {
    fake.viewer = { known: false, id: undefined };
    expect(notice().result.current.status).toBe('waiting');
    expect(nothingAsked()).toBe(true);
  });

  it('plays the year through the Profile card route and counts the tap', () => {
    const { result } = notice();
    const shown = result.current;
    if (shown.status !== 'show') {
      throw new Error('the notice did not show');
    }
    act(() => shown.notice.onPlay(2026));
    expect(fake.pushed).toEqual([{ pathname: '/profile-recap', params: { year: '2026' } }]);
    expect(fake.track).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'yearRecap',
      target: 'play',
    });
  });

  it('closes the year on Home and on the Profile with one record', () => {
    const { result, rerender } = notice();
    const profileCard = renderHook(() => useYearRecapCardDismissed('climber-1', 2026));
    expect(profileCard.result.current).toBe(false);
    const shown = result.current;
    if (shown.status !== 'show') {
      throw new Error('the notice did not show');
    }
    act(() => shown.notice.onClose(2026));
    rerender();
    profileCard.rerender();
    expect(result.current.status).toBe('hidden');
    expect(profileCard.result.current).toBe(true);
    expect(fake.track).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.HomeSectionTapped, {
      section: 'yearRecap',
      target: 'close',
    });
  });
});
