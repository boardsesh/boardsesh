import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearTokens, getAuthToken } from '../auth-store.web';
import { signInWithCredentials } from '../auth.web';

beforeEach(async () => {
  await clearTokens();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(['/auth/verify-request', '/auth/login'])(
  'recognises an unverified password callback to %s without acquiring a session',
  async (path) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ csrfToken: 'csrf' }))
      .mockResolvedValueOnce(Response.json({ url: `${path}?error=EmailNotVerified` }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetchMock);

    await expect(signInWithCredentials('climber@example.com', 'password')).resolves.toEqual({
      success: false,
      error: 'email_not_verified',
      status: 403,
    });
    await expect(getAuthToken()).resolves.toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/auth/csrf',
      '/api/auth/callback/credentials',
      '/api/auth/session',
    ]);
  },
);
