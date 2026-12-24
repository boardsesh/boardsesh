// @vitest-environment jsdom
//
// Which way out of an account takes the climber's own videos off the phone, and which one keeps them.
// The provider, the credential store, the 401 handling and the clean-up are the real ones. Only the
// server and the phone under them are fake.
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phoneState = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  lists: new Map<string, string>(),
  database: {} as object | null,
  /** What the steps of a sign-out do, and take. */
  drain: async () => {},
  deactivate: async () => {},
  keychainDelete: async () => {},
  cleanUp: async () => {},
}));
const purge = vi.hoisted(() => vi.fn(async () => ({})));
const selectiveWipe = vi.hoisted(() => vi.fn(async () => {}));
const track = vi.hoisted(() => vi.fn());

vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK: 'AFTER_FIRST_UNLOCK',
  getItemAsync: async (key: string) => phoneState.keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phoneState.keychain.set(key, value),
  deleteItemAsync: async (key: string) => {
    await phoneState.keychainDelete();
    phoneState.keychain.delete(key);
  },
}));
vi.mock('expo-file-system', async () => (await import('../../lib/video-compare/__tests__/fake-phone')).fileSystem);
vi.mock('@react-native-async-storage/async-storage', async () => ({
  default: (await import('../../lib/video-compare/__tests__/fake-phone')).asyncStorage,
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phoneState.lists.get(key),
    set: (key: string, text: string) => void phoneState.lists.set(key, text),
    remove: (key: string) => phoneState.lists.delete(key),
    getAllKeys: () => [...phoneState.lists.keys()],
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
// A route that shows itself signed in and signed out.
vi.mock('expo-router', () => ({ useSegments: () => ['w'], Redirect: () => null }));
vi.mock('expo-web-browser', () => ({}));
vi.mock('expo-apple-authentication', () => ({}));
vi.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: {}, statusCodes: {} }));
vi.mock('../../components/AppLoadingSplash', () => ({ AppLoadingSplash: () => null }));
vi.mock('../../lib/analytics', () => ({
  track,
  reset: () => {},
  isAnalyticsPinnedToAPerson: () => false,
  getAnalyticsIdentity: () => null,
}));
vi.mock('../../lib/error-reporting', () => ({ reportError: () => {}, reportHandledError: () => {} }));
vi.mock('../../lib/graphql/client', () => ({ resetHttpClient: () => {} }));
vi.mock('../../lib/graphql/ws-client', () => ({ disposeWsClient: () => {} }));
vi.mock('../../lib/graphql/use-active-board', () => ({
  ACTIVE_BOARD_QUERY_KEY: ['activeBoard'],
  clearStoredActiveBoardCoordinated: async () => {},
}));
vi.mock('../../lib/ble/remembered-boards-sign-out', () => ({ forgetRememberedBoardsOnSignOut: async () => {} }));
vi.mock('../../lib/spray/spray-privacy-cleanup', () => ({ clearSprayWallPrivateCaches: () => {} }));
vi.mock('../../db', () => ({
  getDatabaseHandle: () => phoneState.database,
  purgeLocalDataForSignOut: purge,
  clearUserData: selectiveWipe,
}));
vi.mock('@boardsesh/offline-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/offline-sync')>()),
  getOutboxSummary: async () => ({ pendingCount: 1, deadLetterCount: 0 }),
  setSigningOut: () => {},
}));
vi.mock('../../offline/account-boundary', () => ({ resetOfflineAccountSettings: () => {} }));
vi.mock('../../offline/offline-write-transport', () => ({ offlineWriteFetch: async () => ({}) }));
vi.mock('../../offline/offline-sync-adapter', () => ({
  drainMutationQueue: () => phoneState.drain(),
  reportScopeDownloadAbandonedOnSignOut: () => {},
}));
vi.mock('../../offline/abandoned-download-terminals', () => ({ reportAbandonedDownloadsOnSignOut: async () => {} }));
vi.mock('../../offline/outbox-telemetry', () => ({ reportOutboxDiscardedOnSignOut: () => phoneState.cleanUp() }));
vi.mock('../../notifications', () => ({ stopTokenManagement: () => phoneState.cleanUp() }));
vi.mock('../../notifications/device-registration', () => ({
  deactivateNotificationDevice: () => phoneState.deactivate(),
}));

import { authenticatedFetch } from '../../lib/auth-interceptor';
import { captureAuthCredentialGeneration, clearTokens, storeTokens } from '../../lib/auth-store';
import { emptyPhone, files, preferences } from '../../lib/video-compare/__tests__/fake-phone';
import { AuthProvider, useAuth } from '../auth-provider';

const PHOTO = 'document/spray-wall-photos/wall.jpg';
const RECORDS = ['boardsesh_comparison:pair', 'posts:alex'];
const OWN_VIDEOS = ['cache/compared-videos/try.mov', 'document/video-posts/alex/try.mov', ...RECORDS];
const NEXT_MONTH = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

/** The app has to renew its token now, and the server refuses to. */
const letTokenRunOut = () => phoneState.keychain.set('boardsesh_token_expires_at', new Date(0).toISOString());
const askServer = () => authenticatedFetch('https://server.test/graphql');

async function openApp(signedIn = true) {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current).toMatchObject({ isLoading: false, isAuthenticated: signedIn }));
  return result;
}

type Auth = Awaited<ReturnType<typeof openApp>>['current'];
const deleteAccount = (auth: Auth, userId = 'alex') =>
  auth.signOut('account_deleted', { credentialGeneration: captureAuthCredentialGeneration(), userId });
const logouts = () => track.mock.calls.flatMap(([event, properties]) => (event === 'Logout' ? [properties] : []));

function leaveFiles() {
  [PHOTO, 'cache/compared-videos/try.mov', 'document/video-posts/alex/try.mov'].forEach((uri) => files.add(uri));
  preferences.set('boardsesh_comparison:pair', '{}');
  phoneState.lists.set('posts:alex', '[]');
}
/** The files, and the records that name them. Settings are in the same two stores. */
const leftOnPhone = () => {
  const keys = [...preferences.keys(), ...phoneState.lists.keys()];
  return [...files, ...keys.filter((key) => RECORDS.includes(key))];
};

beforeEach(async () => {
  emptyPhone();
  phoneState.lists.clear();
  phoneState.database = {};
  phoneState.drain = async () => {};
  phoneState.deactivate = async () => {};
  phoneState.keychainDelete = async () => {};
  phoneState.cleanUp = async () => {};
  purge.mockReset().mockResolvedValue({});
  selectiveWipe.mockReset().mockResolvedValue(undefined);
  track.mockReset();
  // The server ended this session. The app only finds out when it asks for something.
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
  await storeTokens(`head.${btoa(JSON.stringify({ sub: 'alex' }))}.sign`, 'refresh', NEXT_MONTH);
  leaveFiles();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a sign-out the climber confirmed', () => {
  it.each([
    { way: 'a sign-out', leave: (auth: Auth) => auth.signOut() },
    { way: 'an account deletion', leave: (auth: Auth) => deleteAccount(auth) },
    { way: 'a sign-out without an offline database', leave: (auth: Auth) => auth.signOut(), database: null },
  ])('takes their videos along: $way', async ({ leave, database = {} }) => {
    const auth = await openApp();
    phoneState.database = database;
    // What was still on its way lands during the clean-up.
    phoneState.cleanUp = async () => leaveFiles();
    await act(() => leave(auth.current));
    await waitFor(() => expect(leftOnPhone()).toEqual([]));
  });

  it('takes them before the rest of the clean-up, so an app that is closed halfway leaves none', async () => {
    const auth = await openApp();
    phoneState.cleanUp = () => new Promise(() => {});
    await act(async () => {
      void auth.current.signOut();
      await vi.waitFor(() => expect(phoneState.keychain.size).toBe(0));
    });
    await waitFor(() => expect(leftOnPhone()).toEqual([]));
    expect(purge).not.toHaveBeenCalled();
  });
});

describe('a session the server had ended before the climber signed out', () => {
  async function expectTheFullWipe() {
    await waitFor(() => expect(leftOnPhone()).toEqual([]));
    await waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
    expect(selectiveWipe).not.toHaveBeenCalled();
    expect(logouts()).toEqual([{ method: 'manual' }]);
  }

  it('is still the sign-out they confirmed when the queue finds out', async () => {
    const auth = await openApp();
    phoneState.drain = async () => void (await askServer());
    await act(() => auth.current.signOut());
    await expectTheFullWipe();
  });

  it('is still that sign-out when it gave way while the token was being deleted', async () => {
    const auth = await openApp();
    let letGo = () => {};
    const keychain = new Promise<void>((resolve) => (letGo = resolve));
    phoneState.keychainDelete = () => keychain;
    const generation = captureAuthCredentialGeneration();
    phoneState.deactivate = async () => {
      phoneState.deactivate = async () => {};
      void askServer();
      await vi.waitFor(() => expect(captureAuthCredentialGeneration()).toBe(generation + 1));
    };
    await act(() => auth.current.signOut());
    expect(leftOnPhone()).toEqual([PHOTO, ...OWN_VIDEOS]);
    await act(async () => letGo());
    await expectTheFullWipe();
  });

  it('is still that sign-out when the app checks the session first', async () => {
    const auth = await openApp();
    letTokenRunOut();
    phoneState.drain = () => auth.current.refreshAuthState();
    await act(() => auth.current.signOut());
    await expectTheFullWipe();
  });
});

describe('a session that only ran out', () => {
  it('keeps their videos when the server turns a request down', async () => {
    await openApp();
    await act(async () => void (await askServer()));
    await waitFor(() => expect(selectiveWipe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(leftOnPhone()).toEqual(OWN_VIDEOS));
    expect(purge).not.toHaveBeenCalled();
    expect(logouts()).toEqual([{ method: 'forced' }]);
  });

  it('keeps them when the app finds the session expired', async () => {
    const auth = await openApp();
    letTokenRunOut();
    await act(() => auth.current.refreshAuthState());
    expect(selectiveWipe).toHaveBeenCalledTimes(1);
    expect(leftOnPhone()).toEqual(OWN_VIDEOS);
  });

  it('keeps them at the next start, without a session', async () => {
    await clearTokens();
    await openApp(false);
    expect(leftOnPhone()).toEqual([PHOTO, ...OWN_VIDEOS]);
  });

  it('keeps them after a sign-out that did not go through', async () => {
    const auth = await openApp();
    await act(() => deleteAccount(auth.current, 'kim'));
    expect(auth.current.isAuthenticated).toBe(true);
    await act(async () => void (await askServer()));
    await waitFor(() => expect(leftOnPhone()).toEqual(OWN_VIDEOS));
  });
});
