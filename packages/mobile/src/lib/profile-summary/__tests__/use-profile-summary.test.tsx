// @vitest-environment jsdom
import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW } from '../../../dev/fixtures/profile-summary-facts';
import { clearAccountScopedCaches } from '../../account-scoped-caches';
import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../profile-scope-store';
import { readCachedProfileSummary, writeCachedProfileSummary } from '../cache';
import { profileSummaryQueryKey, profileSummaryVariables, useProfileSummary } from '../use-profile-summary';

const request = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ generation: 1 }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => auth.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === auth.generation,
}));
// A fixed zone, so nothing here depends on the machine running the tests.
vi.mock('../../device-timezone', () => ({ getDeviceTimezone: () => 'Australia/Sydney' }));
vi.mock('../../clock', () => ({ nowMs: () => PROFILE_STORY_NOW }));

const ZONE = 'Australia/Sydney';
const OWNER = 'climber-1';

function summaryData(scope: Partial<ProfileScopeRequest> = {}): ProfileSummaryData {
  return buildProfileSummary({
    facts: establishedFacts(),
    scope: { ...DEFAULT_PROFILE_SCOPE, ...scope },
    timeZone: ZONE,
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
}

function renderSummary(initial: { userId: string; scope: ProfileScopeRequest; mode: 'self' | 'other' }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook((props: typeof initial) => useProfileSummary(props), { wrapper: Wrapper, initialProps: initial });
}

beforeEach(() => {
  request.mockReset();
  auth.generation = 1;
  clearAccountScopedCaches();
});

afterEach(() => {
  clearAccountScopedCaches();
});

describe('useProfileSummary', () => {
  it('keys by account, every scope field and the zone, and sends the zone with the request', () => {
    const scope: ProfileScopeRequest = { period: 'year', month: null, year: 2025, boardType: 'kilter', layoutId: 1 };
    expect(profileSummaryQueryKey(OWNER, scope, ZONE)).toEqual([
      'profileSummary',
      OWNER,
      'year',
      null,
      2025,
      'kilter',
      1,
      ZONE,
    ]);
    expect(profileSummaryVariables(OWNER, scope, ZONE)).toEqual({
      userId: OWNER,
      input: { period: 'year', year: 2025, boardType: 'kilter', layoutId: 1, timeZone: ZONE },
    });
    expect(profileSummaryVariables(OWNER, DEFAULT_PROFILE_SCOPE, ZONE)).toEqual({
      userId: OWNER,
      input: { period: 'month', timeZone: ZONE },
    });
  });

  it('shows the scope the server resolved without asking again', async () => {
    // A month with no sends falls back to all time on the server.
    const resolved = summaryData({ month: '2019-01' });
    expect(resolved.scope.fellBackToAllTime).toBe(true);
    request.mockResolvedValue({ profileSummary: resolved });
    const scope: ProfileScopeRequest = { ...DEFAULT_PROFILE_SCOPE, month: '2019-01' };
    const { result, rerender } = renderSummary({ userId: OWNER, scope, mode: 'self' });
    await waitFor(() => expect(result.current.isCurrent).toBe(true));
    expect(result.current.summary?.scope.period).toBe('allTime');
    rerender({ userId: OWNER, scope, mode: 'self' });
    rerender({ userId: OWNER, scope: { ...scope }, mode: 'self' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps the account-wide import answer while the next scope loads, and marks the stand-in', async () => {
    request.mockResolvedValueOnce({
      profileSummary: { ...summaryData(), totals: { ...summaryData().totals, hasImportedTicks: false } },
    });
    const { result, rerender } = renderSummary({ userId: OWNER, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
    await waitFor(() => expect(result.current.isCurrent).toBe(true));
    expect(result.current.hasImportedTicks).toBe(false);

    request.mockReturnValue(new Promise(() => undefined));
    rerender({ userId: OWNER, scope: { ...DEFAULT_PROFILE_SCOPE, period: 'year' }, mode: 'self' });
    // December's numbers stand in for the year, flagged as not this scope's answer.
    expect(result.current.isCurrent).toBe(false);
    expect(result.current.summary?.scope.period).toBe('month');
    expect(result.current.hasImportedTicks).toBe(false);

    // Never across accounts: the next climber starts with nothing, not the last one's answer.
    rerender({ userId: 'climber-2', scope: { ...DEFAULT_PROFILE_SCOPE, period: 'year' }, mode: 'self' });
    expect(result.current.summary).toBeNull();
    expect(result.current.hasImportedTicks).toBeNull();
  });

  it('keeps only the owner’s default scope', async () => {
    request.mockResolvedValue({ profileSummary: summaryData() });
    const own = renderSummary({ userId: OWNER, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
    await waitFor(() => expect(own.result.current.isCurrent).toBe(true));
    expect(readCachedProfileSummary({ userId: OWNER, timeZone: ZONE, now: PROFILE_STORY_NOW })).not.toBeNull();

    clearAccountScopedCaches();
    const year = renderSummary({ userId: OWNER, scope: { ...DEFAULT_PROFILE_SCOPE, period: 'year' }, mode: 'self' });
    await waitFor(() => expect(year.result.current.isCurrent).toBe(true));
    const visited = renderSummary({ userId: 'climber-2', scope: DEFAULT_PROFILE_SCOPE, mode: 'other' });
    await waitFor(() => expect(visited.result.current.isCurrent).toBe(true));
    expect(readCachedProfileSummary({ userId: OWNER, timeZone: ZONE, now: PROFILE_STORY_NOW })).toBeNull();
    expect(readCachedProfileSummary({ userId: 'climber-2', timeZone: ZONE, now: PROFILE_STORY_NOW })).toBeNull();
  });

  it('does not keep an answer that lands after the account changed', async () => {
    let resolveRequest: (value: unknown) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (resolveRequest = resolve)));
    const { result } = renderSummary({ userId: OWNER, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
    auth.generation = 2;
    resolveRequest({ profileSummary: summaryData() });
    await waitFor(() => expect(result.current.isCurrent).toBe(true));
    expect(readCachedProfileSummary({ userId: OWNER, timeZone: ZONE, now: PROFILE_STORY_NOW })).toBeNull();
  });

  it('opens on the kept copy for the same account, and never for another', () => {
    writeCachedProfileSummary({ userId: OWNER, timeZone: ZONE, data: summaryData(), now: PROFILE_STORY_NOW - 1000 });
    request.mockReturnValue(new Promise(() => undefined));
    const other = renderSummary({ userId: 'climber-2', scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
    expect(other.result.current.summary).toBeNull();
    // The other account's read deleted the stranger's copy outright.
    expect(readCachedProfileSummary({ userId: OWNER, timeZone: ZONE, now: PROFILE_STORY_NOW })).toBeNull();

    writeCachedProfileSummary({ userId: OWNER, timeZone: ZONE, data: summaryData(), now: PROFILE_STORY_NOW - 1000 });
    const own = renderSummary({ userId: OWNER, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
    expect(own.result.current.summary?.totals.sends).toBeGreaterThan(0);
    expect(own.result.current.isCurrent).toBe(true);
  });

  it('drops a kept copy this build cannot draw instead of crashing the tab', () => {
    // A bundle on the other side of an OTA wrote the same record version with another shape.
    const raw = createMMKV({ id: 'boardsesh-profile-summary-v1' });
    const olderShape = { ...summaryData(), scope: undefined, topSends: [{ renderBoard: { setIds: null } }] };
    for (const data of [{ totals: {} }, olderShape, 'not an object']) {
      raw.set(
        'ownDefaultScope',
        JSON.stringify({ version: 1, userId: OWNER, timeZone: ZONE, savedAt: PROFILE_STORY_NOW - 1000, data }),
      );
      request.mockReturnValue(new Promise(() => undefined));
      const { result } = renderSummary({ userId: OWNER, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' });
      expect(result.current.summary).toBeNull();
      expect(raw.getString('ownDefaultScope')).toBeUndefined();
    }
  });

  it('drops the kept copy at an account boundary', () => {
    writeCachedProfileSummary({ userId: OWNER, timeZone: ZONE, data: summaryData(), now: PROFILE_STORY_NOW });
    clearAccountScopedCaches();
    expect(readCachedProfileSummary({ userId: OWNER, timeZone: ZONE, now: PROFILE_STORY_NOW })).toBeNull();
  });
});
