// @vitest-environment jsdom
import { createElement, useEffect, type EffectCallback } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ShortLinkRoute from '../[prefix]/[code]';

const state = vi.hoisted(() => ({
  prefix: 'b',
  code: '7Kp3mQ2x',
  offline: false,
  router: { replace: vi.fn() },
}));
const request = vi.fn<typeof fetch>();
const uuid = '7da89d58-7636-4567-9c72-75287a63b160';
const unavailable = 'mobile.shortLink.unavailable';

vi.mock('react-native', () => ({ View: 'div', StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ prefix: state.prefix, code: state.code }),
  useRouter: () => state.router,
  useFocusEffect: (effect: EffectCallback) => useEffect(effect, [effect]),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../src/lib/env', () => ({ BACKEND_URL: 'https://ws.boardsesh.com' }));
vi.mock('../../../src/lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: state.offline, reason: 'device_offline' }),
}));
vi.mock('../../../src/hooks/use-offline-query-state', () => ({ offlineReasonFor: () => 'offline' }));
vi.mock('../../../src/theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../../src/components/ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, title),
}));
vi.mock('../../../src/components/OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry?: () => void }) =>
    createElement('button', { onClick: onRetry }, reason),
}));
vi.mock('../../../src/components/Text', () => ({
  Text: ({ children }: { children: string }) => createElement('span', null, children),
}));

beforeEach(() => {
  Object.assign(state, { prefix: 'b', code: '7Kp3mQ2x', offline: false });
  state.router.replace.mockReset();
  request.mockReset();
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Opening a short share link', () => {
  it.each([
    ['b', '/b/practice-wall'],
    ['b', '/b/practice-wall/40/list'],
    ['c', `/b/practice-wall/40/view/${uuid}`],
    ['c', `/kilter/1/7/1,20/40/view/blue-traverse-${uuid}`],
    ['s', `/session/${uuid}`],
    ['p', `/playlists/${uuid}`],
    ['u', '/profile/user_10'],
    ['t', '/setter/Some%20Climber'],
  ])('opens a validated %s link at %s', async (prefix, path) => {
    state.prefix = prefix;
    request.mockResolvedValue(Response.json({ path }));
    render(<ShortLinkRoute />);
    await waitFor(() => expect(state.router.replace).toHaveBeenCalledWith(path));
    expect(request).toHaveBeenCalledWith(
      `https://ws.boardsesh.com/share-links/${prefix}/7Kp3mQ2x`,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
    expect(state.router.replace).toHaveBeenCalledTimes(1);
  });

  it('opens a gym by UUID even when its slug names another screen', async () => {
    state.prefix = 'g';
    request.mockResolvedValue(Response.json({ path: '/gym/mine', gymUuid: uuid }));
    render(<ShortLinkRoute />);
    await waitFor(() =>
      expect(state.router.replace).toHaveBeenCalledWith({ pathname: '/gyms/[gym]', params: { gym: uuid } }),
    );
  });

  it.each([
    ['b', { path: 'https://example.com/b/my-gym' }],
    ['b', { path: '/b/my-gym?invite=secret' }],
    ['b', { path: '/b/my-gym?wall=secret' }],
    ['b', { path: '/profile/someone' }],
    ['b', { path: '/auth/login' }],
    ['t', { path: '/setter/%252Fevil.example' }],
    ['g', { path: '/gym/edit', gymUuid: 'edit' }],
    ['g', { path: '/gym/mine' }],
  ] as const)('rejects an unexpected %s destination %o', async (prefix, payload) => {
    state.prefix = prefix;
    request.mockResolvedValue(Response.json(payload));
    const view = render(<ShortLinkRoute />);
    expect(await view.findByText(unavailable)).toBeTruthy();
    expect(state.router.replace).not.toHaveBeenCalled();
  });

  it('rejects a malformed code before requesting a lookup', () => {
    state.code = '../admin';
    const view = render(<ShortLinkRoute />);
    expect(view.getByText(unavailable)).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('reveals no details for private or missing links and offers a way home', async () => {
    request.mockResolvedValue(Response.json({ path: '/b/secret' }, { status: 404 }));
    const view = render(<ShortLinkRoute />);
    expect(await view.findByText(unavailable)).toBeTruthy();
    expect(state.router.replace).not.toHaveBeenCalled();
    fireEvent.click(view.getByText('mobile.nav.home'));
    expect(state.router.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('waits offline, retries on reconnect, and supports a manual retry after a failure', async () => {
    state.offline = true;
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    request.mockResolvedValueOnce(Response.json({ path: '/b/reconnected' }));
    const view = render(<ShortLinkRoute />);
    expect(view.getByText('offline')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    state.offline = false;
    view.rerender(<ShortLinkRoute />);
    fireEvent.click(await view.findByText('error'));
    await waitFor(() => expect(state.router.replace).toHaveBeenCalledWith('/b/reconnected'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('offers retry after a timeout, even when the transport ignores abort', async () => {
    vi.useFakeTimers();
    request.mockReturnValue(new Promise(() => {}));
    const view = render(<ShortLinkRoute />);
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(view.getByText('error')).toBeTruthy();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('ignores a late response when the climber has left the route', async () => {
    let respond!: (response: Response) => void;
    request.mockReturnValue(
      new Promise<Response>((resolve) => {
        respond = resolve;
      }),
    );
    const view = render(<ShortLinkRoute />);
    view.unmount();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => respond(Response.json({ path: '/b/late' })));
    expect(state.router.replace).not.toHaveBeenCalled();
  });
});
