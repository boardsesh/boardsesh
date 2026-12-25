// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoAccess } from '../../../lib/video-post/climb-video-requests';

const { phone } = vi.hoisted(() => ({
  phone: {
    isTester: true as boolean | undefined,
    isAuthenticated: true,
    isLoading: false,
    hasPlayer: true,
    generation: 1,
    changed: () => {},
    answer: null as ClimbVideoAccess | null,
    asked: 0,
    account: 'alex',
    kept: new Map<string, string>(),
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.kept.get(key),
    set: (key: string, text: string) => void phone.kept.set(key, text),
    remove: (key: string) => phone.kept.delete(key),
  }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: phone.account }) }));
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
    if (phone.answer === null) {
      throw new Error('No signal');
    }
    return phone.answer;
  },
}));
vi.mock('../../../lib/video-watches/video-watches', () => ({ videoWatches: { forget: () => {} } }));
import { clearAccountScopedCaches } from '../../../lib/account-scoped-caches';
import { videoCommentCounts } from '../../../lib/climb-videos/video-comment-counts';
import { videoLikes } from '../../../lib/climb-videos/video-likes';
import { goneComments } from '../../../lib/comments/gone-comments';
import { useClimbVideoAccess } from '../use-climb-video-access';

const NO_ACCESS: ClimbVideoAccess = {
  canPost: false,
  canWatch: false,
  commentsOpen: false,
  rulesAccepted: false,
  rulesVersion: 0,
  postingStopped: false,
};
const ACCESS: ClimbVideoAccess = {
  canPost: true,
  canWatch: true,
  commentsOpen: true,
  rulesAccepted: true,
  rulesVersion: 2,
  postingStopped: false,
};
const NOTHING = { ...NO_ACCESS, isAsking: false, isKnown: true };
const EVERYTHING = { ...ACCESS, isAsking: false, isKnown: true };
const ASKING = { ...NOTHING, isAsking: true, isKnown: false };
function ask() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useClimbVideoAccess(), { wrapper });
}
/** The app is closed, and starts again without a signal. */
async function startWithoutSignal() {
  cleanup();
  phone.answer = null;
  const { result } = ask();
  // The request has failed by then.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  return result.current;
}

beforeEach(() => {
  Object.assign(phone, {
    isTester: true,
    isAuthenticated: true,
    isLoading: false,
    hasPlayer: true,
    generation: 1,
    answer: ACCESS,
    asked: 0,
    account: 'alex',
    kept: new Map(),
  });
});
afterEach(cleanup);

describe('useClimbVideoAccess', () => {
  it('is what the server says, and nothing until it has said it', async () => {
    const { result } = ask();
    expect(result.current).toEqual(ASKING);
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
    phone.answer = NO_ACCESS;
    act(() => {
      phone.generation = 2;
      phone.account = 'kim';
      phone.changed();
    });
    expect(result.current).toEqual(ASKING);
    await waitFor(() => expect(phone.asked).toBe(2));
    await waitFor(() => expect(result.current).toEqual(NOTHING));
  });

  it('takes the ways in away again when the flag goes off', async () => {
    const { result, rerender } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    phone.isTester = false;
    rerender();
    expect(result.current).toEqual(NOTHING);
  });

  it('still knows the last answer after a start without a signal', async () => {
    const { result } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    expect(await startWithoutSignal()).toEqual(EVERYTHING);
  });

  it('goes by the server again as soon as that answers', async () => {
    const { result } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    cleanup();
    // An admin stopped them from posting.
    phone.answer = { ...ACCESS, canPost: false, postingStopped: true };
    const next = ask();
    expect(next.result.current).toEqual(EVERYTHING);
    await waitFor(() => expect(next.result.current.canPost).toBe(false));
    expect(await startWithoutSignal()).toMatchObject({ canPost: false, canWatch: true, postingStopped: true });
  });

  it('asks for the rules again after an update of the app that kept no answer about them', async () => {
    phone.kept.set('access', JSON.stringify({ account: 'alex', canPost: true, canWatch: true }));
    expect(await startWithoutSignal()).toMatchObject({ canPost: true, rulesAccepted: false });
  });

  it.each([
    ['another account', () => (phone.account = 'kim')],
    ['the same one after a sign-out', clearAccountScopedCaches],
    ['a record it can not read', () => phone.kept.set('access', '{')],
  ])('keeps nothing for %s, and says that nobody knows', async (_who, change) => {
    const { result } = ask();
    await waitFor(() => expect(result.current).toEqual(EVERYTHING));
    cleanup();
    change();
    expect(await startWithoutSignal()).toEqual({ ...NOTHING, isKnown: false });
  });

  it('takes the likes on videos along at a sign-out', async () => {
    await videoLikes.wish('one', true, { liked: false, count: 0 }, async () => ({ liked: true, count: 1 }));
    clearAccountScopedCaches();
    expect(videoLikes.get('one')).toBeUndefined();
  });

  it('takes along how many comments a video has, and which of them were reported', () => {
    videoCommentCounts.change('one', 1, 0)(true);
    goneComments.hide(['a']);
    clearAccountScopedCaches();
    expect([videoCommentCounts.get('one'), goneComments.get().size]).toEqual([undefined, 0]);
  });
});
