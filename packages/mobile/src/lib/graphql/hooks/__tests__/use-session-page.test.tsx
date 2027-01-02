// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET_SESSION_PAGE } from '@boardsesh/graphql/operations';

const { app } = vi.hoisted(() => ({
  app: { request: vi.fn(), generation: 1, heard: [] as unknown[] },
}));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: app.request }) }));
vi.mock('../../../../hooks/use-highlight-share', () => ({ useHighlightShare: () => vi.fn() }));
vi.mock('../../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.generation }));
vi.mock('../../../video-post/climb-video-requests', () => ({
  listening: () => (rows: unknown) => app.heard.push(rows),
}));

import { row } from '../../../climb-videos/__tests__/fixture';
import { refreshVideoLists } from '../../../climb-videos/video-lists';
import { renewSessionStills, useSessionPage } from '../use-session-page';

const MINUTE = 60_000;
const unknownField = (field: string) => new Error(`Cannot query field "${field}" on type "SessionDetail".`);
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const later = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const documents = () => app.request.mock.calls.map(([document]) => String(document));
const open = async () => {
  const hook = renderHook(() => useSessionPage('session-1'), { wrapper });
  await later();
  return hook;
};

beforeEach(() => {
  vi.useFakeTimers();
  app.request.mockReset().mockResolvedValue({ sessionDetail: { sessionId: 'session-1', videos: [row()] } });
  app.generation = 1;
  app.heard = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

describe('the page of a session', () => {
  it('comes with its videos, whose likes everything else hears about', async () => {
    const { result } = await open();
    expect(documents()).toEqual([GET_SESSION_PAGE]);
    expect(result.current.data?.videos).toHaveLength(1);
    expect(app.heard).toEqual([[row()]]);
  });

  it.each(['videos', 'gymName'])('still opens on a server that does not know %s', async (field) => {
    app.request.mockRejectedValueOnce(unknownField(field)).mockResolvedValue({ sessionDetail: { sessionId: 'old' } });
    const { result } = await open();
    expect(result.current.data).toEqual({ sessionId: 'old' });
    expect(documents()).toHaveLength(2);
    expect(documents()[1]).not.toMatch(/videos|gymName/);
    expect(app.heard).toEqual([[]]);
  });

  it('still opens on a server that knows neither the videos nor the artwork', async () => {
    const unknown = ['videos', 'gymName', 'artworkScope'];
    app.request.mockImplementation((document: string) => {
      const field = unknown.find((name) => document.includes(name));
      return field ? Promise.reject(unknownField(field)) : Promise.resolve({ sessionDetail: { sessionId: 'old' } });
    });
    const { result } = await open();
    expect(result.current.data).toEqual({ sessionId: 'old' });
  });

  it('opens with what the session screen has, and keeps it without signal', async () => {
    client.setQueryData(['sessionDetail', 'session-1'], { sessionId: 'session-1', sessionName: 'Tuesday' });
    app.request.mockRejectedValue(new Error('no signal'));
    const { result } = renderHook(() => useSessionPage('session-1'), { wrapper });
    expect(result.current.data).toMatchObject({ sessionName: 'Tuesday' });
    await later();
    expect(app.request).toHaveBeenCalledTimes(1);
    expect(result.current.data).toMatchObject({ sessionName: 'Tuesday' });
  });

  it('does not ask twice after any other error', async () => {
    app.request.mockRejectedValue(new Error('no signal'));
    const { result } = await open();
    expect([result.current.isError, documents().length]).toEqual([true, 1]);
  });

  it('is another one for the next account', async () => {
    const { rerender } = await open();
    app.generation = 2;
    rerender();
    await later();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('is asked for again when a video came or went', async () => {
    await open();
    act(() => refreshVideoLists(client));
    await later();
    expect(app.request).toHaveBeenCalledTimes(2);
  });
});

describe('the stills of a session', () => {
  const renew = async () => {
    act(() => {
      renewSessionStills(client, 1, 'session-1');
      renewSessionStills(client, 1, 'session-1');
    });
    await later();
  };

  it('get new links once the old ones can have run out, and not before', async () => {
    await open();
    await later(59 * MINUTE);
    await renew();
    expect(app.request).toHaveBeenCalledTimes(1);
    await later(MINUTE);
    await renew();
    expect(app.request).toHaveBeenCalledTimes(2);
    await renew();
    expect(app.request).toHaveBeenCalledTimes(2);
  });

  it('wait a minute after a request that failed', async () => {
    await open();
    app.request.mockRejectedValue(new Error('no signal'));
    await later(60 * MINUTE);
    await renew();
    await renew();
    expect(app.request).toHaveBeenCalledTimes(2);
    await later(MINUTE);
    await renew();
    expect(app.request).toHaveBeenCalledTimes(3);
  });

  it('are left alone for a session that is not open', () => {
    renewSessionStills(client, 1, 'another');
    expect(app.request).not.toHaveBeenCalled();
  });
});
