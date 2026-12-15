// @vitest-environment jsdom
// The connected recap route: what a deep link does with the flag off, signed out, naming
// another climber or a year it cannot cover (closes, fetches nothing), that a refetch never
// restarts the story or sends a second `Recap Played`, that Share asks for the zone the summary
// was built in, and that a year link plays the year on the scope it names.
import { buildProfileSummary, type ProfileSummary, type ProfileSummaryScopeInput } from '@boardsesh/profile-stats';
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW, shortMonthFacts } from '../../../../dev/fixtures/profile-summary-facts';

type Listener = (state: string) => void;
const fake = vi.hoisted(() => ({
  flagsResolved: true,
  enabled: true,
  authLoading: false,
  authenticated: true,
  profileId: 'me' as string | undefined,
  profileEnabled: [] as Array<boolean | undefined>,
  profileScope: { period: 'month', boardType: null } as Record<string, unknown>,
  summaryEnabled: [] as boolean[],
  summaryScopes: [] as unknown[],
  summary: null as unknown,
  isCurrent: true,
  isPending: false,
  shareInputs: [] as unknown[],
  viewProps: [] as Array<Record<string, unknown>>,
  statusProps: [] as Array<Record<string, unknown>>,
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  appStateListeners: [] as Listener[],
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
  ActivityIndicator: () => null,
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { dark: string }) => appearances.dark,
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  Platform: { OS: 'ios', select: (choices: { ios?: unknown; default?: unknown }) => choices.ios ?? choices.default },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: Listener) => {
      fake.appStateListeners.push(listener);
      return { remove: () => (fake.appStateListeners = fake.appStateListeners.filter((item) => item !== listener)) };
    },
  },
}));
vi.mock('../../../../providers/feature-flags-provider', () => ({
  useFeatureFlagsResolved: () => fake.flagsResolved,
  useProfileSummaryEnabled: () => fake.enabled,
}));
vi.mock('../../../../providers/auth-provider', () => ({
  useAuth: () => ({ isLoading: fake.authLoading, isAuthenticated: fake.authenticated }),
}));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useProfile: (options?: { enabled?: boolean }) => {
    fake.profileEnabled.push(options?.enabled);
    return { data: options?.enabled === false || !fake.profileId ? undefined : { id: fake.profileId } };
  },
}));
vi.mock('../../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: undefined }) }));
vi.mock('../../../../lib/profile-scope-store', () => ({
  profileScopeKey: (mode: string, userId: string) => `${mode}:${userId}`,
  useProfileScope: () => [fake.profileScope],
}));
vi.mock('../../../../lib/profile-summary/use-profile-summary', () => ({
  profileSummaryTimeZone: () => 'UTC',
  useProfileSummary: ({ enabled, scope }: { enabled?: boolean; scope: unknown }) => {
    fake.summaryEnabled.push(enabled !== false);
    fake.summaryScopes.push(scope);
    const live = enabled !== false;
    return {
      summary: live ? fake.summary : null,
      recapTopSend: null,
      yearRecapTopSends: [],
      isCurrent: live && fake.isCurrent,
      query: { isPending: live ? fake.isPending : true, isFetching: false },
    };
  },
}));
vi.mock('../../../../lib/profile-summary/use-recap-share', () => ({
  useRecapShare: (input: unknown) => {
    fake.shareInputs.push(input);
    return { available: true, sharing: false, error: null, share: () => {} };
  },
}));
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => fake.tracked.push([name, properties]),
}));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => PROFILE_STORY_NOW }));
vi.mock('../../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => false }));
vi.mock('../../use-profile-format', () => ({
  useProfileFormat: () => ({ t: (key: string) => key, monthName: (month: string) => month }),
}));
vi.mock('../RecapPlayerView', () => ({
  RecapPlayerView: (props: Record<string, unknown>) => {
    fake.viewProps.push(props);
    return createElement('div');
  },
}));
vi.mock('../../../Text', () => ({ Text: () => null }));
vi.mock('../../../Button', () => ({ Button: () => null }));
vi.mock('../../../story-player/StoryStatusView', () => ({
  StoryStatusView: (props: Record<string, unknown>) => {
    fake.statusProps.push(props);
    return createElement('div');
  },
}));

import { ProfileRecapPlayer } from '../ProfileRecapPlayer';

function summaryOf(
  facts: ReturnType<typeof establishedFacts>,
  timeZone = 'UTC',
  scope: ProfileSummaryScopeInput = { period: 'month' },
): ProfileSummary {
  return buildProfileSummary({
    facts,
    scope,
    timeZone,
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
}

const recapPlayed = () => fake.tracked.filter(([name]) => name === 'Recap Played');
const lastView = () => fake.viewProps.at(-1) as { pages: Array<{ kind: string }> } | undefined;

beforeEach(() => {
  Object.assign(fake, {
    flagsResolved: true,
    enabled: true,
    authLoading: false,
    authenticated: true,
    profileId: 'me',
    profileEnabled: [],
    profileScope: { period: 'month', boardType: null },
    summaryEnabled: [],
    summaryScopes: [],
    summary: summaryOf(establishedFacts()),
    isCurrent: true,
    isPending: false,
    shareInputs: [],
    viewProps: [],
    statusProps: [],
    tracked: [],
    appStateListeners: [],
  });
});
afterEach(cleanup);

describe('ProfileRecapPlayer deep links', () => {
  it('closes with the flag off and fetches nothing', () => {
    fake.enabled = false;
    const onClose = vi.fn();
    render(<ProfileRecapPlayer onClose={onClose} linkUserId={null} />);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fake.profileEnabled.every((enabled) => enabled === false)).toBe(true);
    expect(fake.summaryEnabled.every((enabled) => !enabled)).toBe(true);
    expect(fake.viewProps).toEqual([]);
  });

  it('waits for the flags with a way out, then plays', () => {
    fake.flagsResolved = false;
    const onClose = vi.fn();
    const view = render(<ProfileRecapPlayer onClose={onClose} linkUserId={null} />);
    expect(onClose).not.toHaveBeenCalled();
    expect(fake.statusProps.at(-1)).toMatchObject({ message: null, onClose });
    fake.flagsResolved = true;
    view.rerender(<ProfileRecapPlayer onClose={onClose} linkUserId={null} />);
    expect(lastView()?.pages.length).toBeGreaterThan(0);
  });

  it('closes when signed out instead of spinning with no close', () => {
    fake.authenticated = false;
    fake.profileId = undefined;
    const onClose = vi.fn();
    render(<ProfileRecapPlayer onClose={onClose} linkUserId={null} />);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fake.summaryEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it('closes on a link naming another climber, and plays a link naming you', () => {
    const onClose = vi.fn();
    render(<ProfileRecapPlayer onClose={onClose} linkUserId="someone-else" />);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fake.summaryEnabled.every((enabled) => !enabled)).toBe(true);
    cleanup();

    const ownClose = vi.fn();
    render(<ProfileRecapPlayer onClose={ownClose} linkUserId="me" />);
    expect(ownClose).not.toHaveBeenCalled();
    expect(lastView()?.pages.length).toBeGreaterThan(0);
  });

  it('says there is no recap, with the close in the top bar, when the month has no sends', () => {
    fake.summary = { ...summaryOf(establishedFacts()), recap: null };
    const onClose = vi.fn();
    render(<ProfileRecapPlayer onClose={onClose} linkUserId={null} />);
    expect(fake.statusProps.at(-1)).toMatchObject({ message: 'mobile.profileSummary.recap.unavailable', onClose });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ProfileRecapPlayer while playing', () => {
  it('keeps the story it opened on through a refetch, and sends one Recap Played', () => {
    const view = render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} />);
    const opened = lastView()?.pages.map((page) => page.kind);
    expect(opened).toEqual(['sends', 'sessions', 'weeks', 'topClimb', 'grades', 'share']);

    // A background refetch lands with a different arc.
    fake.summary = summaryOf(shortMonthFacts());
    view.rerender(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} />);
    expect(lastView()?.pages.map((page) => page.kind)).toEqual(opened);
    expect(recapPlayed()).toEqual([]);

    view.unmount();
    expect(recapPlayed()).toHaveLength(1);
  });

  it('sends Recap Played when the app goes to the background, and not again on close', () => {
    const view = render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} />);
    act(() => fake.appStateListeners.forEach((listener) => listener('background')));
    expect(recapPlayed()).toHaveLength(1);
    view.unmount();
    expect(recapPlayed()).toHaveLength(1);
  });

  it('plays a short month as that month, shares it, and reports it as soFar', () => {
    fake.summary = summaryOf(shortMonthFacts());
    const view = render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} />);
    expect(lastView()?.pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'topClimb', 'grades', 'share']);
    expect(lastView()).toMatchObject({ title: 'mobile.profileSummary.recap.titleMonth', share: { available: true } });
    expect(fake.shareInputs.at(-1)).toMatchObject({
      span: { month: '2026-12' },
      story: { period: 'month', kind: 'soFar' },
      title: 'mobile.profileSummary.recap.titleMonth',
    });

    view.unmount();
    expect(recapPlayed()).toEqual([['Recap Played', expect.objectContaining({ period: 'month', kind: 'soFar' })]]);
  });

  it('shares in the zone the summary was built in', () => {
    fake.summary = summaryOf(establishedFacts(), 'Pacific/Kiritimati');
    render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} />);
    expect(fake.shareInputs.at(-1)).toMatchObject({ timeZone: 'Pacific/Kiritimati' });
  });
});

describe('ProfileRecapPlayer with a year', () => {
  it('closes on a year it cannot cover and fetches nothing', () => {
    const onClose = vi.fn();
    render(<ProfileRecapPlayer onClose={onClose} linkUserId={null} linkYear="2031" />);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fake.summaryEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it('plays the year on every board when the Profile shows a month, and shares that year', () => {
    fake.summary = summaryOf(establishedFacts(), 'UTC', { period: 'year' });
    const view = render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} linkYear="2026" />);
    // The current year, asked the way the scope menu asks it: one cache entry for both.
    expect(fake.summaryScopes.at(-1)).toEqual({
      period: 'year',
      month: null,
      year: null,
      boardType: null,
      layoutId: null,
    });
    expect(lastView()?.pages[0]?.kind).toBe('yearSends');
    expect(lastView()?.pages.at(-1)?.kind).toBe('yearShare');
    expect(fake.shareInputs.at(-1)).toMatchObject({ span: { year: 2026 }, story: { period: 'year', kind: 'full' } });

    view.unmount();
    expect(recapPlayed()).toEqual([['Recap Played', expect.objectContaining({ period: 'year', kind: 'full' })]]);
    expect(recapPlayed()[0]?.[1]).not.toHaveProperty('source');
  });

  it('plays every board from the push, even over a one-board Profile, and tags Recap Played', () => {
    fake.profileScope = { period: 'year', month: null, year: null, boardType: 'kilter', layoutId: null };
    fake.summary = summaryOf(establishedFacts(), 'UTC', { period: 'year' });
    const view = render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} linkYear="2026" source="push" />);
    expect(fake.summaryScopes.at(-1)).toEqual({
      period: 'year',
      month: null,
      year: null,
      boardType: null,
      layoutId: null,
    });
    view.unmount();
    expect(recapPlayed()).toEqual([
      ['Recap Played', expect.objectContaining({ period: 'year', kind: 'full', source: 'push' })],
    ]);
  });

  it('says the recap is not ready when the year has none', () => {
    fake.summary = summaryOf(establishedFacts(), 'UTC', { period: 'year', year: 2025 });
    render(<ProfileRecapPlayer onClose={() => {}} linkUserId={null} linkYear="2025" />);
    expect(fake.statusProps.at(-1)).toMatchObject({ message: 'mobile.profileSummary.recap.unavailable' });
  });
});
