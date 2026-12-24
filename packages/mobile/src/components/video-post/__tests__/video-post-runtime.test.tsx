// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const { account, setOwner } = vi.hoisted(() => ({
  account: { isAuthenticated: true, userId: undefined as string | undefined },
  setOwner: vi.fn(),
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: account.isAuthenticated }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: account.userId }) }));
vi.mock('../../../lib/video-post/video-posts', () => ({ videoPosts: { setOwner } }));
import { VideoPostRuntime } from '../VideoPostRuntime';

beforeEach(() => {
  setOwner.mockClear();
});

describe('VideoPostRuntime', () => {
  it('works for the signed-in account, and for nobody else', () => {
    const { rerender } = render(<VideoPostRuntime />);
    expect(setOwner).toHaveBeenLastCalledWith(null);
    account.userId = 'alex';
    rerender(<VideoPostRuntime />);
    expect(setOwner).toHaveBeenLastCalledWith('alex');
    // The stored id outlives the session for a moment.
    account.isAuthenticated = false;
    rerender(<VideoPostRuntime />);
    expect(setOwner).toHaveBeenLastCalledWith(null);
    expect(setOwner).toHaveBeenCalledTimes(3);
  });
});
