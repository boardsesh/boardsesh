// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ settings: {}, asked: [] as string[], offline: false, audience: 'only_me' }));
vi.mock('../../client', () => ({ getHttpClient: () => ({}) }));
vi.mock('../../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: phone.offline }),
}));
vi.mock('../../../privacy/privacy-cache', () => ({ refreshAfterOwnPrivacyChange: () => {} }));
vi.mock('../index', () => ({ useProfile: () => ({ data: { id: 'alex' } }) }));
vi.mock('../use-friends-boards', () => ({}));
vi.mock('../use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.settings }) }));
vi.mock('../../content-audience', () => ({
  contentAudience: async (_type: string, id: string) => {
    phone.asked.push(id);
    if (id === 'gone' || id === 'broken') {
      const code = id === 'gone' ? 'NOT_FOUND' : 'INTERNAL_SERVER_ERROR';
      throw Object.assign(new Error('no'), { response: { errors: [{ message: 'no', extensions: { code } }] } });
    }
    return { audience: phone.audience, canEdit: true };
  },
}));

import { useAskContentAudiences, useContentAudience, useContentAudiences } from '../use-resource-privacy';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  client.clear();
  Object.assign(phone, {
    settings: { enabled: true, privacyRevision: 3 },
    asked: [],
    offline: false,
    audience: 'only_me',
  });
});

it('answers for each in the same order, and only calls gone what the server says is gone', async () => {
  const ids = ['mine', 'gone', 'broken'];
  const { result, rerender } = renderHook(() => useContentAudiences('tick', ids), { wrapper });
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(result.current).toEqual([
    { audience: 'only_me', isGone: false },
    { audience: undefined, isGone: true },
    { audience: undefined, isGone: false },
  ]);
  // The cards of a selection are only drawn again for another answer.
  const before = result.current;
  rerender();
  expect(result.current).toBe(before);
});

it('shares its answers with the one that asks for a single log', async () => {
  const single = renderHook(() => useContentAudience('tick', 'mine'), { wrapper });
  await waitFor(() => expect(single.result.current.data).toBeTruthy());
  const { result } = renderHook(() => useContentAudiences('tick', ['mine']), { wrapper });
  expect(result.current[0].audience).toBe('only_me');
});

it('asks nothing of a server where there is nothing to choose', () => {
  phone.settings = { enabled: false };
  renderHook(() => useContentAudiences('tick', ['mine']), { wrapper });
  expect(phone.asked).toEqual([]);
});

describe('asking once more', () => {
  const signal = new AbortController().signal;
  const both = () =>
    renderHook(() => ({ seen: useContentAudiences('tick', ['mine']), ask: useAskContentAudiences('tick') }), {
      wrapper,
    }).result;

  it('hears of a change however fresh the last answer is, and so does whoever shows it', async () => {
    client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
    const result = both();
    await waitFor(() => expect(result.current.seen[0].audience).toBe('only_me'));
    phone.audience = 'public';
    expect(await result.current.ask(['mine', 'gone'], signal)).toEqual([
      { audience: 'public', isGone: false },
      { audience: undefined, isGone: true },
    ]);
    await waitFor(() => expect(result.current.seen[0].audience).toBe('public'));
  });

  it('goes by the last answer when the server has none, and does not wait for a signal', async () => {
    const result = both();
    await waitFor(() => expect(result.current.seen[0].audience).toBe('only_me'));
    phone.asked = [];
    expect(await result.current.ask(['broken'], signal)).toEqual([{ audience: undefined, isGone: false }]);
    phone.offline = true;
    expect(await result.current.ask(['mine'], signal)).toEqual([{ audience: 'only_me', isGone: false }]);
    expect(phone.asked).toEqual(['broken']);
  });
});
