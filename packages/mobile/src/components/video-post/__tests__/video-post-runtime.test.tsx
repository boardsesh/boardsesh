// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { account, flag, heard, queue } = vi.hoisted(() => ({
  flag: { isOn: false },
  account: { isAuthenticated: true, userId: undefined as string | undefined, isAwake: false },
  heard: [] as string[],
  queue: {
    state: { posts: [] as unknown[] },
    views: [] as unknown[],
    listeners: new Set<() => void>(),
  },
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: account.isAuthenticated }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: account.userId }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: {
    getState: () => queue.state,
    setOwner: (owner: string | null) => heard.push(`queue for ${owner}`),
    subscribe: (listener: () => void) => {
      queue.listeners.add(listener);
      return () => queue.listeners.delete(listener);
    },
  },
  postViews: { all: () => queue.views, byId: () => null },
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({
  useKeepAwakeWhile: (isOn: boolean) => {
    account.isAwake = isOn;
  },
}));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));
vi.mock('../ResumePosts', () => ({ ResumePosts: ({ owner }: { owner: string }) => ` and leftovers of ${owner}` }));
vi.mock('../PostedToast', () => ({ PostedToast: ({ owner }: { owner: string }) => `toasts for ${owner}` }));
vi.mock('../KeepPostsRunning', () => ({ KeepPostsRunning: () => null }));
vi.mock('../../../lib/account-files', () => ({
  clearVideosOfOthers: async (owner: string) => heard.push(`all but ${owner} go`),
}));
import { whileCutting } from '../../../lib/video-post/cutting';
import { VideoPostRuntime } from '../VideoPostRuntime';

const client = new QueryClient();
const runtime = () => (
  <QueryClientProvider client={client}>
    <VideoPostRuntime />
  </QueryClientProvider>
);
const queueHas = (stages: Record<string, string>) =>
  act(() => {
    queue.state = { posts: Object.entries(stages).map(([id, kind]) => ({ id, stage: { kind } })) };
    queue.listeners.forEach((tell) => tell());
  });

beforeEach(() => {
  flag.isOn = false;
  heard.length = 0;
  Object.assign(queue, { state: { posts: [] }, views: [] });
  account.isAuthenticated = true;
  account.userId = undefined;
});

describe('VideoPostRuntime', () => {
  it('works for the signed-in account, and for nobody else', () => {
    const { rerender } = render(runtime());
    account.userId = 'alex';
    rerender(runtime());
    // The stored id outlives the session for a moment.
    account.isAuthenticated = false;
    rerender(runtime());
    expect(heard).toEqual(['queue for null', 'queue for alex', 'all but alex go', 'queue for null']);
  });

  it('removes what others left once per sign-in, after the queue has let go of it', () => {
    account.userId = 'alex';
    const { rerender } = render(runtime());
    rerender(runtime());
    account.userId = 'kim';
    rerender(runtime());
    expect(heard).toEqual(['queue for alex', 'all but alex go', 'queue for kim', 'all but kim go']);
  });

  it('asks again for the lists on screen once a video went live, and stops when the app goes', () => {
    const asked = vi.spyOn(client, 'invalidateQueries');
    let view: RenderResult | undefined;
    act(() => {
      view = render(runtime());
    });
    queueHas({ 'post-1': 'processing' });
    expect(asked).not.toHaveBeenCalled();
    queueHas({ 'post-1': 'live' });
    expect(asked.mock.calls.map(([filter]) => filter?.queryKey)).toEqual([
      ['climbVideos'],
      ['userVideos'],
      ['climbVideoFeed'],
      ['climbVideoCounts'],
      ['crewFeed'],
      ['sessionDetail'],
      ['logExtras'],
    ]);
    view?.unmount();
    expect(queue.listeners.size).toBe(0);
  });

  it('keeps the phone awake for a video that is being cut, and not for one that waits', async () => {
    account.userId = 'alex';
    const { container } = render(runtime());
    expect([account.isAwake, container.textContent]).toEqual([false, 'toasts for alex and leftovers of alex']);
    // One can wait for an answer about mobile data for as long as they take.
    act(() => {
      queue.views = [{ id: 'one', status: { kind: 'preparing' } }];
      queue.listeners.forEach((tell) => tell());
    });
    expect(account.isAwake).toBe(false);
    const cut = Promise.withResolvers<void>();
    let cutting: Promise<void> | undefined;
    act(() => {
      cutting = whileCutting(() => cut.promise);
    });
    expect(account.isAwake).toBe(true);
    await act(async () => {
      cut.resolve();
      await cutting;
    });
    expect(account.isAwake).toBe(false);
  });

  it('leaves the screen to the policy of every long task with the flag on', async () => {
    flag.isOn = true;
    render(runtime());
    await act(() =>
      whileCutting(async () => {
        await Promise.resolve();
        expect(account.isAwake).toBe(false);
      }),
    );
    expect(account.isAwake).toBe(false);
  });
});
