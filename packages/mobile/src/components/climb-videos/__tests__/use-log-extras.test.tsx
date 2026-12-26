// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { phone, server } = vi.hoisted(() => ({
  phone: { generation: 1 },
  server: {
    asked: [] as (readonly string[])[],
    error: null as Error | null,
    answer: null as Promise<void> | null,
    audience: undefined as string | undefined,
  },
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (_document: string, { tickUuids }: { tickUuids: readonly string[] }) => {
      server.asked.push(tickUuids);
      await server.answer;
      if (server.error) {
        throw server.error;
      }
      const logExtras = tickUuids.map((tickUuid) => ({
        tickUuid,
        likeCount: 1,
        videos: [],
        audience: server.audience,
      }));
      return { logExtras };
    },
  }),
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));

import { logExtras } from '../../../lib/climb-videos/log-extras';
import { logExtrasRefusal } from '../../../lib/climb-videos/server-refuses';
import { refreshAfterOwnPrivacyChange } from '../../../lib/privacy/privacy-cache';
import { useLogExtras, useRefreshLogExtras } from '../use-log-extras';

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const page = (from: number, count = 20) => Array.from({ length: count }, (_, index) => `log-${from + index}`);

function list(first: readonly string[], enabled = true) {
  const drawn = vi.fn();
  const view = renderHook(
    (props: { uuids: readonly string[]; enabled: boolean }) => {
      drawn();
      useLogExtras(props.uuids, props.enabled);
      return useRefreshLogExtras();
    },
    { wrapper, initialProps: { uuids: first, enabled } },
  );
  return { ...view, drawn };
}

beforeEach(() => {
  // As the app has it: a page that fails is tried again.
  client = new QueryClient({ defaultOptions: { queries: { retry: 2, retryDelay: 1 } } });
  Object.assign(server, { asked: [], error: null, answer: null, audience: undefined });
  phone.generation = 1;
});
afterEach(() => {
  cleanup();
  client.clear();
  logExtras.clear();
  logExtrasRefusal.forget();
});

describe('what hangs on the logs of a list', () => {
  it('is one request for each page of rows, and scrolling back asks for nothing', async () => {
    const { rerender, drawn } = list(page(0));
    await settled();
    rerender({ uuids: [...page(0), ...page(20)], enabled: true });
    await settled();
    rerender({ uuids: [...page(0), ...page(20)], enabled: true });
    await settled();
    expect(server.asked).toEqual([page(0), page(20)]);
    expect(logExtras.get('log-25')).toMatchObject({ likeCount: 1 });
    // The answers are for the rows. The list itself is not drawn again for them.
    expect(drawn).toHaveBeenCalledTimes(3);
  });

  it('is not asked for while the pictures are off', async () => {
    const { rerender } = list(page(0), false);
    await settled();
    expect(server.asked).toEqual([]);
    rerender({ uuids: page(0), enabled: true });
    await settled();
    expect(server.asked).toHaveLength(1);
  });

  it('is asked for once more when the logbook is pulled down', async () => {
    const { result } = list(page(0));
    await settled();
    act(() => result.current());
    await settled();
    expect(server.asked).toEqual([page(0), page(0)]);
  });

  it('follows the climber when they change who sees their logs on this phone', async () => {
    server.audience = 'public';
    list(page(0));
    await settled();
    expect(logExtras.get('log-0')?.audience).toBe('public');
    for (const audience of ['only_me', 'followers', 'public']) {
      server.audience = audience;
      await act(() => refreshAfterOwnPrivacyChange(client));
      expect(logExtras.get('log-0')?.audience).toBe(audience);
    }
  });

  it('is asked for once from an older server, however far they scroll', async () => {
    server.error = new Error('Cannot query field "logExtras" on type "Query".');
    const { rerender } = list(page(0));
    await settled();
    rerender({ uuids: [...page(0), ...page(20)], enabled: true });
    await settled();
    expect(server.asked).toEqual([page(0)]);
    expect(logExtras.get('log-0')).toBeUndefined();
  });

  it('keeps what is known when a later request fails', async () => {
    const { result } = list(page(0));
    await settled();
    server.error = new Error('Network request failed');
    act(() => result.current());
    await settled();
    expect(logExtras.get('log-0')).toMatchObject({ likeCount: 1 });
  });

  it('never lands with the next account', async () => {
    let answer = () => {};
    server.answer = new Promise((resolve) => (answer = resolve));
    list(page(0));
    await settled();
    phone.generation = 2;
    answer();
    await settled();
    expect(logExtras.get('log-0')).toBeUndefined();
  });
});
