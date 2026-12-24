// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const { account, heard } = vi.hoisted(() => ({
  account: { isAuthenticated: true, userId: undefined as string | undefined },
  heard: [] as string[],
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: account.isAuthenticated }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: account.userId }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { setOwner: (owner: string | null) => heard.push(`queue for ${owner}`) },
}));
vi.mock('../../../lib/account-files', () => ({
  clearVideosOfOthers: async (owner: string) => heard.push(`all but ${owner} go`),
}));
import { VideoPostRuntime } from '../VideoPostRuntime';

beforeEach(() => {
  heard.length = 0;
  account.isAuthenticated = true;
  account.userId = undefined;
});

describe('VideoPostRuntime', () => {
  it('works for the signed-in account, and for nobody else', () => {
    const { rerender } = render(<VideoPostRuntime />);
    account.userId = 'alex';
    rerender(<VideoPostRuntime />);
    // The stored id outlives the session for a moment.
    account.isAuthenticated = false;
    rerender(<VideoPostRuntime />);
    expect(heard).toEqual(['queue for null', 'queue for alex', 'all but alex go', 'queue for null']);
  });

  it('removes what others left once per sign-in, after the queue has let go of it', () => {
    account.userId = 'alex';
    const { rerender } = render(<VideoPostRuntime />);
    rerender(<VideoPostRuntime />);
    account.userId = 'kim';
    rerender(<VideoPostRuntime />);
    expect(heard).toEqual(['queue for alex', 'all but alex go', 'queue for kim', 'all but kim go']);
  });
});
