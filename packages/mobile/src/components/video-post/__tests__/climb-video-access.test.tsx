// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    isTester: true as boolean | undefined,
    isAuthenticated: true,
    isLoading: false,
    hasPlayer: true,
    generation: 1,
    changed: () => {},
    answer: { canPost: true, canWatch: true },
    asked: 0,
  },
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.changed = listener;
    return () => {};
  },
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return phone.hasPlayer;
  },
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.isAuthenticated, isLoading: phone.isLoading }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (flag: string) => (flag === 'hosted-beta' ? phone.isTester : undefined),
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoAccess: async () => {
    phone.asked += 1;
    return phone.answer;
  },
}));
import { useClimbVideoAccess } from '../use-climb-video-access';

const NOTHING = { canPost: false, canWatch: false };
const EVERYTHING = { canPost: true, canWatch: true };
function ask() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useClimbVideoAccess(), { wrapper });
}

beforeEach(() => {
  Object.assign(phone, {
    isTester: true,
    isAuthenticated: true,
    isLoading: false,
    hasPlayer: true,
    generation: 1,
    answer: EVERYTHING,
    asked: 0,
  });
});
afterEach(cleanup);

describe('useClimbVideoAccess', () => {
  it('is what the server says, and nothing until it has said it', async () => {
    const { result } = ask();
    expect(result.current).toEqual(NOTHING);
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
  });

  it.each([
    ['is no tester', { isTester: false }],
    ['has no flags yet', { isTester: undefined }],
    ['is signed out', { isAuthenticated: false }],
    ['is still being signed in', { isLoading: true }],
    ['has an app without the video player', { hasPlayer: false }],
  ])('is nothing, and asks nothing, for someone who %s', async (_who, changes) => {
    Object.assign(phone, changes);
    const { result } = ask();
    await act(async () => {});
    expect([result.current, phone.asked]).toEqual([NOTHING, 0]);
  });

  it('does not hand the answer on to the next account on this phone', async () => {
    const { result } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    phone.answer = NOTHING;
    act(() => {
      phone.generation = 2;
      phone.changed();
    });
    expect(result.current).toEqual(NOTHING);
    await waitFor(() => expect(phone.asked).toBe(2));
    expect(result.current).toEqual(NOTHING);
  });

  it('takes the ways in away again when the flag goes off', async () => {
    const { result, rerender } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    phone.isTester = false;
    rerender();
    expect(result.current).toEqual(NOTHING);
  });
});
