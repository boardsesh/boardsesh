// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LogbookPickPageProps } from '../LogbookPickPage';
import type { LogbookBeforePickMode } from '../../../lib/onboarding/logbook-before-pick';

const mockStorage = vi.hoisted(() => new Map<string, string>());
const routerMock = vi.hoisted(() => ({ replace: vi.fn() }));
const requestMock = vi.hoisted(() => vi.fn());
const pageProps = vi.hoisted(() => ({ current: null as LogbookPickPageProps | null }));
const ctrl = vi.hoisted(() => ({ logbook: true }));
const backHandler = vi.hoisted(() => ({ current: null as (() => boolean) | null }));

vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => void mockStorage.set(key, value),
    remove: (key: string) => void mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});
vi.mock('react-native', () => ({
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      backHandler.current = listener;
      return { remove: vi.fn() };
    },
  },
  View: () => null,
}));
vi.mock('expo-router', () => ({ router: routerMock, useIsFocused: () => true }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'user-1' } }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-import-onboarding' ? ctrl.logbook : undefined),
}));
vi.mock('../LogbookPickPage', () => ({
  LogbookPickPage: (props: LogbookPickPageProps) => {
    pageProps.current = props;
    return null;
  },
}));

import { getSetting, resetAllSettings } from '../../../settings';
import {
  claimLogbookOfferShownRecord,
  hasStashedFirstBoardLogbookOffer,
  resetLogbookOfferSessionForTests,
  stashFirstBoardLogbookOffer,
  stashLogbookOffer,
  stashedLogbookOffer,
  wasLogbookOfferOpenedThisLaunch,
} from '../../../lib/logbook-import/logbook-offer-session';
import { LogbookPickRoute } from '../LogbookPickRoute';

const OFFER = {
  audience: 'NEW_ACCOUNT' as const,
  boardType: 'kilter',
  tickCount: 0,
  sendCount: 0,
  firstClimbedAt: null,
};
const PICKER = { pathname: '/boards', params: { source: 'onboarding', firstBoard: '1' } };
const BOARD_STEP = { pathname: '/onboarding', params: { step: 'board' } };
const CACHED = { audience: 'FEW_TICKS', boardType: 'kilter' };

function eventsSent(): string[] {
  return requestMock.mock.calls
    .map(([, variables]) => (variables as { event?: string } | undefined)?.event)
    .filter((event): event is string => typeof event === 'string');
}

function renderRoute(mode: LogbookBeforePickMode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['logbookImportOffer'], CACHED);
  render(
    <QueryClientProvider client={queryClient}>
      <LogbookPickRoute mode={mode} backgroundColor="#000000" />
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  resetLogbookOfferSessionForTests();
  mockStorage.clear();
  resetAllSettings();
  vi.clearAllMocks();
  requestMock.mockResolvedValue({ recordLogbookImportOffer: true });
  pageProps.current = null;
  backHandler.current = null;
  ctrl.logbook = true;
});

describe('LogbookPickRoute, first run', () => {
  beforeEach(() => stashFirstBoardLogbookOffer(true));

  it('sends SHOWN once on first paint', async () => {
    renderRoute('first-run');
    await waitFor(() => expect(eventsSent()).toEqual(['SHOWN']));
    expect(pageProps.current).not.toBeNull();
  });

  it('a brand sends STARTED and opens its import, marked to come back to the picker', async () => {
    const queryClient = renderRoute('first-run');
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onPressRow('tension'));
    expect(eventsSent()).toEqual(['SHOWN', 'STARTED']);
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/import-logbook',
      params: { board: 'tension', onboarding: 'first-run', entry: 'offer' },
    });
    expect(hasStashedFirstBoardLogbookOffer()).toBe(false);
    expect(queryClient.getQueryData(['logbookImportOffer'])).toBeNull();
  });

  it('"Not now" sends DECLINED once and goes on to the picker', async () => {
    renderRoute('first-run');
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onNotNow());
    act(() => pageProps.current?.onNotNow());
    expect(eventsSent()).toEqual(['SHOWN', 'DECLINED']);
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith(PICKER);
  });

  it('Android Back is "Not now"', async () => {
    renderRoute('first-run');
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    let handled: boolean | undefined;
    act(() => {
      handled = backHandler.current?.();
    });
    expect(handled).toBe(true);
    expect(eventsSent()).toEqual(['SHOWN', 'DECLINED']);
  });

  it('goes straight to the picker, recording nothing, with nothing stashed or the flag off', async () => {
    stashFirstBoardLogbookOffer(false);
    renderRoute('first-run');
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith(PICKER));

    stashFirstBoardLogbookOffer(true);
    ctrl.logbook = false;
    renderRoute('first-run');
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledTimes(2));
    expect(pageProps.current).toBeNull();
    expect(eventsSent()).toEqual([]);
  });
});

// The replay is a preview: the climber's real once-only offer must survive it.
describe('LogbookPickRoute, replay', () => {
  it('shows the page without a single request: no SHOWN, STARTED or DECLINED', async () => {
    stashLogbookOffer(OFFER);
    stashFirstBoardLogbookOffer(true);
    const queryClient = renderRoute('replay');
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onPressRow('moonboard'));

    expect(requestMock).not.toHaveBeenCalled();
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/import-logbook',
      params: { board: 'moonboard', onboarding: 'replay' },
    });
    // Neither stash, the cache nor the MoonBoard invite is touched.
    expect(stashedLogbookOffer()).toEqual(OFFER);
    expect(hasStashedFirstBoardLogbookOffer()).toBe(true);
    // Nor this launch's once-only marks: the real offer can still open and record SHOWN.
    expect(wasLogbookOfferOpenedThisLaunch()).toBe(false);
    expect(claimLogbookOfferShownRecord()).toBe(true);
    expect(queryClient.getQueryData(['logbookImportOffer'])).toEqual(CACHED);
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual([]);
  });

  it('"Not now" goes on to the board step and records nothing', async () => {
    renderRoute('replay');
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onNotNow());
    expect(requestMock).not.toHaveBeenCalled();
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith(BOARD_STEP);
  });

  it('goes straight to the board step with the flag off', async () => {
    ctrl.logbook = false;
    renderRoute('replay');
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith(BOARD_STEP));
    expect(pageProps.current).toBeNull();
  });
});
