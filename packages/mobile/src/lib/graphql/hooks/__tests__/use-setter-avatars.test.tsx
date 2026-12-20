// @vitest-environment jsdom
//
// The setter row's photos come from the network only. These cases pin when a
// request goes out: never offline, once per board and set of names, and a
// failure leaves the row on its monograms rather than surfacing an error.
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const http = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: http.request }) }));

import { useSetterAvatars } from '../use-setter-avatars';

type Props = { boardType: string | null; usernames: readonly string[]; enabled?: boolean };

const ROW = ['kilterjackie', 'jwilder', 'briancarlson'] as const;

function renderAvatars(initial: Props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
  return renderHook(({ boardType, usernames, enabled }: Props) => useSetterAvatars(boardType, usernames, enabled), {
    wrapper,
    initialProps: initial,
  });
}

beforeEach(() => {
  http.request.mockReset();
  onlineManager.setOnline(true);
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe('useSetterAvatars', () => {
  it("asks once for the row's names on its board, sorted", async () => {
    http.request.mockResolvedValue({
      setterAvatars: [{ setterUsername: 'jwilder', userId: 'user-2', avatarUrl: 'https://cdn.example/wilder.jpg' }],
    });
    const view = renderAvatars({ boardType: 'kilter', usernames: ROW });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(view.result.current.data).toEqual([
      { setterUsername: 'jwilder', userId: 'user-2', avatarUrl: 'https://cdn.example/wilder.jpg' },
    ]);
    expect(http.request).toHaveBeenCalledTimes(1);
    expect(http.request.mock.calls[0][1]).toEqual({
      boardType: 'kilter',
      usernames: ['briancarlson', 'jwilder', 'kilterjackie'],
    });

    // The same names in another order, in a fresh array, are the same request.
    view.rerender({ boardType: 'kilter', usernames: [...ROW].reverse() });
    expect(http.request).toHaveBeenCalledTimes(1);
  });

  it('never asks while offline, and asks once the app is back online', async () => {
    http.request.mockResolvedValue({ setterAvatars: [] });
    act(() => onlineManager.setOnline(false));
    const view = renderAvatars({ boardType: 'kilter', usernames: ROW });
    // Give a stray request every chance to go out.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(http.request).not.toHaveBeenCalled();
    expect(view.result.current.data).toBeUndefined();
    expect(view.result.current.fetchStatus).toBe('idle');

    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(http.request).toHaveBeenCalledTimes(1));
  });

  it('asks nothing with no names, no board, or the row hidden', async () => {
    renderAvatars({ boardType: 'kilter', usernames: [] });
    renderAvatars({ boardType: null, usernames: ROW });
    renderAvatars({ boardType: 'kilter', usernames: ROW, enabled: false });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(http.request).not.toHaveBeenCalled();
  });

  it('settles on no photos when the request fails, so the row keeps its monograms', async () => {
    http.request.mockRejectedValue(new Error('Cannot query field "setterAvatars" on type "Query".'));
    const view = renderAvatars({ boardType: 'kilter', usernames: ROW });
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.data).toBeUndefined();
  });

  it('asks again for a different board', async () => {
    http.request.mockResolvedValue({ setterAvatars: [] });
    const view = renderAvatars({ boardType: 'kilter', usernames: ROW });
    await waitFor(() => expect(http.request).toHaveBeenCalledTimes(1));
    view.rerender({ boardType: 'tension', usernames: ROW });
    await waitFor(() => expect(http.request).toHaveBeenCalledTimes(2));
    expect(http.request.mock.calls[1][1]).toMatchObject({ boardType: 'tension' });
  });
});
