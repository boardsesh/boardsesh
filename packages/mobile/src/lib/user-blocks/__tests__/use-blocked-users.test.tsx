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
  blockUser: async () => true,
  unblockUser: async () => true,
  blockedUsers: () => {
    phone.asked += 1;
    return phone.answer();
  },
}));

import { goneVideos } from '../../climb-videos/gone-videos';
import { block, unblock } from '../blocked-users';
import { useIsBlocked } from '../use-blocked-users';

let client = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const isBlocked = (userId: string | undefined) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  goneVideos.clear();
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

  it.each([
    ['had not come yet', () => new Promise<never>(() => {})],
    [
      'does not come',
      async () => {
        throw new Error('no signal');
      },
    ],
  ])('is yes after a block on this phone when the list %s, and no after an unblock', async (_, answer) => {
    phone.answer = answer;
    const { result } = isBlocked('sam');
    const other = renderHook(() => useIsBlocked('kim'), { wrapper });
    await settled();
    await act(async () => void (await block(client, { id: 'sam', displayName: 'Sam', avatarUrl: null })));
    await settled();
    expect(result.current).toBe(true);
    expect(other.result.current).not.toBe(true);
    await act(async () => void (await unblock(client, 'sam')));
    await settled();
    expect(result.current).not.toBe(true);
  });

  it('is no without asking when nobody is signed in', () => {
    phone.isAuthenticated = false;
    expect(isBlocked('sam').result.current).toBe(false);
    expect(phone.asked).toBe(0);
  });
});

describe('a climber who was unblocked on another phone', () => {
  it('has their videos back here with the next answer, and what was reported stays away', async () => {
    phone.answer = async () => [];
    const { result } = isBlocked('sam');
    await settled();
    phone.answer = async () => [{ id: 'sam' }];
    goneVideos.hide(['video-1']);
    await act(async () => void (await block(client, { id: 'sam', displayName: 'Sam', avatarUrl: null })));
    await settled();
    expect([result.current, [...goneVideos.get()]]).toEqual([true, ['video-1', 'sam']]);

    phone.answer = async () => [];
    await act(() => client.refetchQueries());
    await settled();
    expect([result.current, [...goneVideos.get()]]).toEqual([false, ['video-1']]);
  });
});
