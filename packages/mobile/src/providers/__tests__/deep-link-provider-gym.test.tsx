// @vitest-environment jsdom
// A gym link tapped or scanned while signed out: kept through sign-in, the way
// a board link is (deep-link-provider.test.tsx covers board and climb links).
vi.mock('../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
import { render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigateMock = vi.hoisted(() => vi.fn());
const linkState = vi.hoisted(() => ({
  initialUrl: null as string | null,
  listener: null as ((event: { url: string }) => void) | null,
}));
const authState = vi.hoisted(() => ({ isAuthenticated: false }));
const store = vi.hoisted(() => new Map<string, string>());

vi.mock('../feature-flags-provider', () => ({ useAppWorkoutsFlag: () => true }));
vi.mock('expo-router', () => ({ useRouter: () => ({ navigate: navigateMock }) }));
vi.mock('expo-linking', () => ({
  getInitialURL: () => Promise.resolve(linkState.initialUrl),
  addEventListener: (_event: string, handler: (event: { url: string }) => void) => {
    linkState.listener = handler;
    return { remove: () => (linkState.listener = null) };
  },
  parse: () => ({ hostname: null, path: null }),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(store.get(key) ?? null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
  },
}));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../auth-provider', () => ({ useAuth: () => ({ isAuthenticated: authState.isAuthenticated }) }));
vi.mock('../../lib/routing/anonymous-auth-gate', () => ({ RELAXES_ANONYMOUS_ROUTES: false }));
vi.mock('../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));

import { DeepLinkProvider, resetHandledLaunchBoardUrlForTests } from '../deep-link-provider';
import { clearBoardLinkReplay, didReplayBoardLink } from '../../lib/routing/board-link-replay';
import { grantAnalyticsForTest } from '../../../test/consent-fixture';

const PENDING_BOARD_LINK_KEY = 'boardsesh_pending_board_link';
const GYM_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

function storedPath(): string | null {
  const stored = store.get(PENDING_BOARD_LINK_KEY);
  return stored ? (JSON.parse(stored) as { path: string }).path : null;
}

async function settleProvider(): Promise<void> {
  await waitFor(() => expect(linkState.listener).not.toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  navigateMock.mockClear();
  linkState.initialUrl = null;
  linkState.listener = null;
  authState.isAuthenticated = false;
  store.clear();
  clearBoardLinkReplay();
  resetHandledLaunchBoardUrlForTests();
  grantAnalyticsForTest();
});

describe('DeepLinkProvider — gym links', () => {
  it.each([
    ['https://www.boardsesh.com/gym/toolbox', '/gym/toolbox'],
    ['https://www.boardsesh.com/gym/toolbox?src=qr&medium=poster', '/gym/toolbox?src=qr&medium=poster'],
    ['https://www.boardsesh.com/es/gym/toolbox?medium=kiosk&src=qr', '/gym/toolbox?src=qr&medium=kiosk'],
    // www's "Open in Boardsesh" (#9488).
    [`com.boardsesh.app://gyms/${GYM_UUID}`, `/gyms/${GYM_UUID}`],
    [`com.boardsesh.app://gyms/${GYM_UUID}?src=qr&medium=poster`, `/gyms/${GYM_UUID}?src=qr&medium=poster`],
  ])('keeps a signed-out cold launch and opens it once after sign-in: %s', async (url, path) => {
    linkState.initialUrl = url;
    const signedOut = render(createElement(DeepLinkProvider, { children: null }));
    await waitFor(() => expect(storedPath()).toBe(path));
    expect(navigateMock).not.toHaveBeenCalled();

    signedOut.unmount();
    authState.isAuthenticated = true;
    const signedIn = render(createElement(DeepLinkProvider, { children: null }));

    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith(path));
    expect(navigateMock).toHaveBeenCalledTimes(1);
    expect(store.has(PENDING_BOARD_LINK_KEY)).toBe(false);
    // The onboarding gate reads this and keeps the first-board picker off the gym.
    await expect(didReplayBoardLink()).resolves.toBe(true);

    signedIn.unmount();
    render(createElement(DeepLinkProvider, { children: null }));
    await settleProvider();
    expect(navigateMock).toHaveBeenCalledTimes(1);
  });

  it('keeps a gym link tapped while the login screen is already up', async () => {
    render(createElement(DeepLinkProvider, { children: null }));
    await settleProvider();
    linkState.listener?.({ url: 'https://www.boardsesh.com/gym/toolbox?src=qr&medium=poster' });
    await waitFor(() => expect(storedPath()).toBe('/gym/toolbox?src=qr&medium=poster'));
  });

  it.each([
    'https://www.boardsesh.com/gym/toolbox/poster',
    'https://www.boardsesh.com/gym/toolbox/manage?tab=boards',
    'https://www.boardsesh.com/gym/mine',
    'com.boardsesh.app://gyms/toolbox',
    'com.boardsesh.app://gyms/mine',
    'com.boardsesh.app://gyms/edit',
    'com.boardsesh.app://gyms/picks',
    'com.boardsesh.app://gyms/analytics',
    'com.boardsesh.app://gyms/comps/abc',
    `com.boardsesh.app://gyms/${GYM_UUID}/edit`,
  ])('keeps nothing for a page the app does not open as a gym: %s', async (url) => {
    linkState.initialUrl = url;
    render(createElement(DeepLinkProvider, { children: null }));
    await settleProvider();
    expect(store.has(PENDING_BOARD_LINK_KEY)).toBe(false);
  });

  it.each(['https://www.boardsesh.com/gym/toolbox', `com.boardsesh.app://gyms/${GYM_UUID}?src=qr&medium=poster`])(
    'leaves a signed-in gym link to the router: %s',
    async (url) => {
      authState.isAuthenticated = true;
      linkState.initialUrl = url;
      render(createElement(DeepLinkProvider, { children: null }));
      await settleProvider();
      expect(store.has(PENDING_BOARD_LINK_KEY)).toBe(false);
      expect(navigateMock).not.toHaveBeenCalled();
    },
  );

  it('refuses a stored gym path this build would not have written', async () => {
    store.set(PENDING_BOARD_LINK_KEY, JSON.stringify({ path: '/gym/toolbox/manage', stashedAt: Date.now() }));
    authState.isAuthenticated = true;
    render(createElement(DeepLinkProvider, { children: null }));
    await waitFor(() => expect(store.has(PENDING_BOARD_LINK_KEY)).toBe(false));
    expect(navigateMock).not.toHaveBeenCalled();
  });
});
