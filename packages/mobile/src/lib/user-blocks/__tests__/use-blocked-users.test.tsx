// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  account: 1,
  isAuthenticated: true,
  answer: async (): Promise<{ id: string }[]> => [],
  asked: 0,
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.account }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: phone.isAuthenticated }) }));
vi.mock('../../error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../user-block-requests', () => ({
  blockedUsers: () => {
    phone.asked += 1;
    return phone.answer();
  },
}));

import { useIsBlocked } from '../use-blocked-users';

const isBlocked = (userId: string | undefined) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useIsBlocked(userId), { wrapper });
};
/** Long enough for an answer to come in, and for the query to tell the page about it. */
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 3; turn += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });

beforeEach(() => {
  Object.assign(phone, { account: 1, isAuthenticated: true, asked: 0, answer: async () => [{ id: 'sam' }] });
});

describe('whether they block somebody', () => {
  it('is unknown until the list is there', async () => {
    const { result } = isBlocked('sam');
    expect(result.current).toBeUndefined();
    await settled();
    expect(result.current).toBe(true);
  });

  it('is no for everyone else, and for a page without a climber', async () => {
    const views = [isBlocked('kim'), isBlocked(undefined)];
    await settled();
    expect(views.map(({ result }) => result.current)).toEqual([false, false]);
  });

  it('is no when the list does not come, so a page never waits for good', async () => {
    phone.answer = async () => {
      throw new Error('offline');
    };
    const { result } = isBlocked('sam');
    await settled();
    expect(result.current).toBe(false);
  });

  it('is no without asking when nobody is signed in', () => {
    phone.isAuthenticated = false;
    expect(isBlocked('sam').result.current).toBe(false);
    expect(phone.asked).toBe(0);
  });
});
