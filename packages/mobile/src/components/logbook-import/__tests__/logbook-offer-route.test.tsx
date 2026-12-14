// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LogbookOfferPageProps } from '../LogbookOfferPage';

const mockStorage = vi.hoisted(() => new Map<string, string>());
const routerMock = vi.hoisted(() => ({
  back: vi.fn(),
  canGoBack: vi.fn(() => true),
  dismissTo: vi.fn(),
  replace: vi.fn(),
}));
const paramsCtrl = vi.hoisted(() => ({ params: {} as Record<string, string> }));
const requestMock = vi.hoisted(() => vi.fn());
const pageProps = vi.hoisted(() => ({ current: null as LogbookOfferPageProps | null }));
const ctrl = vi.hoisted(() => ({ logbook: true }));
// The latest Android Back listener, as the platform would call it.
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
vi.mock('expo-router', () => ({
  router: routerMock,
  useIsFocused: () => true,
  useLocalSearchParams: () => paramsCtrl.params,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' } }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'user-1' } }) }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: { boardType: 'kilter' } }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-import-onboarding' ? ctrl.logbook : undefined),
}));
vi.mock('../LogbookOfferPage', () => ({
  LogbookOfferPage: (props: LogbookOfferPageProps) => {
    pageProps.current = props;
    return null;
  },
}));

import { getSetting, resetAllSettings } from '../../../settings';
import { resetLogbookOfferSessionForTests } from '../../../lib/logbook-import/logbook-offer-session';
import { LogbookOfferRoute } from '../LogbookOfferRoute';

function offer(boardType: string) {
  return { audience: 'FEW_TICKS', boardType, tickCount: 9, sendCount: 8, firstClimbedAt: null };
}

function eventsSent(): string[] {
  return requestMock.mock.calls
    .map(([, variables]) => (variables as { event?: string } | undefined)?.event)
    .filter((event): event is string => typeof event === 'string');
}

function renderRoute(cached: ReturnType<typeof offer> | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(['logbookImportOffer'], cached);
  return render(
    <QueryClientProvider client={queryClient}>
      <LogbookOfferRoute backgroundColor="#000000" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  resetLogbookOfferSessionForTests();
  mockStorage.clear();
  resetAllSettings();
  vi.clearAllMocks();
  routerMock.canGoBack.mockReturnValue(true);
  requestMock.mockResolvedValue({ recordLogbookImportOffer: true });
  paramsCtrl.params = { step: 'logbook' };
  pageProps.current = null;
  backHandler.current = null;
  ctrl.logbook = true;
});

describe('LogbookOfferRoute', () => {
  it('sends SHOWN once on first paint, not again on a re-render or remount', async () => {
    const view = renderRoute(offer('kilter'));
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    view.unmount();
    renderRoute(offer('kilter'));
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    expect(eventsSent()).toEqual(['SHOWN']);
  });

  it('"Bring my logbook" sends STARTED and opens the import on that board', async () => {
    renderRoute(offer('tension'));
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onBring());
    expect(eventsSent()).toEqual(['SHOWN', 'STARTED']);
    expect(routerMock.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/import-logbook',
      params: { board: 'tension' },
    });
    expect(routerMock.back).not.toHaveBeenCalled();
  });

  it('"Not now" sends DECLINED and closes the page, once however often it is tapped', async () => {
    renderRoute(offer('kilter'));
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    const notNow = pageProps.current?.onNotNow;
    act(() => {
      notNow?.();
      notNow?.();
    });
    expect(eventsSent()).toEqual(['SHOWN', 'DECLINED']);
    expect(routerMock.back).toHaveBeenCalledTimes(1);
  });

  it('Android Back sends DECLINED only while the offer is on screen', async () => {
    requestMock.mockImplementation(() => new Promise(() => undefined));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <LogbookOfferRoute backgroundColor="#000000" />
      </QueryClientProvider>,
    );
    // Still reading: Back is the platform's, and nothing is recorded.
    await waitFor(() => expect(backHandler.current).not.toBeNull());
    expect(backHandler.current?.()).toBe(false);
    expect(eventsSent()).toEqual([]);

    requestMock.mockReset().mockResolvedValue({ recordLogbookImportOffer: true });
    act(() => {
      queryClient.setQueryData(['logbookImportOffer'], offer('kilter'));
    });
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    let handled: boolean | undefined;
    act(() => {
      handled = backHandler.current?.();
    });
    expect(handled).toBe(true);
    // Leaving now: a second Back is swallowed and records nothing more.
    act(() => {
      handled = backHandler.current?.();
    });
    expect(handled).toBe(true);
    expect(eventsSent()).toEqual(['SHOWN', 'DECLINED']);
    expect(routerMock.back).toHaveBeenCalledTimes(1);
  });

  it('after the first board pick, "Not now" lands on Climbs', async () => {
    paramsCtrl.params = { step: 'logbook', source: 'onboarding' };
    renderRoute(offer('kilter'));
    await waitFor(() => expect(pageProps.current).not.toBeNull());
    act(() => pageProps.current?.onNotNow());
    expect(routerMock.dismissTo).toHaveBeenCalledWith('/(tabs)/climbs');
  });

  it('marks the MoonBoard invite seen when the page offers a MoonBoard copy', async () => {
    renderRoute(offer('moonboard'));
    await waitFor(() => expect(eventsSent()).toEqual(['SHOWN']));
    expect(getSetting('moonboardImportInviteSeenBy')).toEqual(['user-1']);
  });

  it('leaves without a word when there is no offer or the flag is off', async () => {
    renderRoute(null);
    await waitFor(() => expect(routerMock.back).toHaveBeenCalledTimes(1));

    ctrl.logbook = false;
    renderRoute(offer('kilter'));
    await waitFor(() => expect(routerMock.back).toHaveBeenCalledTimes(2));
    expect(pageProps.current).toBeNull();
    expect(eventsSent()).toEqual([]);
  });
});
