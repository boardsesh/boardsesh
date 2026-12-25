// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { isAuthErrorCode, withAuthErrorCode } from '../auth-error-code';

const SITE = 'https://www.boardsesh.com';

/** Every code that can stand on an error address today. A new one belongs in this list. */
const CODES = [
  // NextAuth
  'Signin',
  'OAuthSignin',
  'OAuthCallback',
  'OAuthCreateAccount',
  'EmailCreateAccount',
  'Callback',
  'OAuthAccountNotLinked',
  'EmailSignin',
  'CredentialsSignin',
  'SessionRequired',
  'Configuration',
  'configuration',
  'AccessDenied',
  'Verification',
  'Default',
  'undefined',
  // Ours
  'AuthBackendUnavailable',
  'EmailNotVerified',
  'InvalidToken',
  'OAuthEmailRequired',
  'OAuthLinkRequired',
  'TokenExpired',
  'TooManyAttempts',
];

const request = (method = 'GET') => new Request(`${SITE}/api/auth/callback/google`, { method });

function redirect(location: string): Response {
  const headers = new Headers({ Location: location });
  headers.append('Set-Cookie', 'next-auth.state=; Path=/; Max-Age=0');
  headers.append('Set-Cookie', 'next-auth.nonce=; Path=/; Max-Age=0');
  return new Response(null, { status: 302, headers });
}

describe('withAuthErrorCode', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  afterEach(() => warn.mockClear());

  it.each(CODES)('passes %s on untouched', async (code) => {
    expect(isAuthErrorCode(code)).toBe(true);
    const redirected = redirect(`${SITE}/api/auth/error?error=${code}`);
    expect(await withAuthErrorCode(request(), redirected)).toBe(redirected);
    const answered = Response.json(
      { url: `${SITE}/api/auth/error?error=${code}&provider=credentials` },
      { status: 401 },
    );
    expect(await withAuthErrorCode(request('POST'), answered)).toBe(answered);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    [`${SITE}/api/auth/error?error=Pick%20a%20gym%20first`, `${SITE}/api/auth/error?error=AuthBackendUnavailable`],
    ['/auth/error?error=Pick a gym first', '/auth/error?error=AuthBackendUnavailable'],
    ['/auth/error?error=Callback&error=Pick a gym first', '/auth/error?error=AuthBackendUnavailable'],
    ['/auth/login?error=', '/auth/login?error=AuthBackendUnavailable'],
    ['/api/auth/signin?error=Pick a gym first', '/api/auth/signin?error=AuthBackendUnavailable'],
    [`${SITE}/auth/error?error=Pick a gym first#gyms`, `${SITE}/auth/error?error=AuthBackendUnavailable`],
  ])('replaces a sentence in %s', async (location, expected) => {
    const response = await withAuthErrorCode(request(), redirect(location));
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(expected);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ event: 'auth_error_code_replaced' })]]);
  });

  it('replaces a sentence in the JSON answer next-auth/react reads', async () => {
    const response = await withAuthErrorCode(
      request('POST'),
      Response.json(
        { url: `${SITE}/api/auth/error?error=Pick%20a%20gym%20first` },
        { status: 401, headers: { 'Content-Length': '80' } },
      ),
    );
    expect(response.status).toBe(401);
    // The length of the answer it was built from.
    expect(response.headers.has('Content-Length')).toBe(false);
    expect(await response.json()).toEqual({ url: `${SITE}/api/auth/error?error=AuthBackendUnavailable` });
  });

  it.each([
    `${SITE}/gyms?error=Pick%20a%20gym%20first`,
    'https://accounts.google.com/o/oauth2/v2/auth?state=a',
    `${SITE}/auth/login?callbackUrl=%2Fgyms%3Ferror%3DPick%2520one`,
  ])('leaves %s alone', async (location) => {
    const response = redirect(location);
    expect(await withAuthErrorCode(request(), response)).toBe(response);
  });

  it('does not read the body of a session answer', async () => {
    const session = Response.json({ user: { name: 'Test Climber' } });
    const clone = vi.spyOn(session, 'clone');
    expect(await withAuthErrorCode(request(), session)).toBe(session);
    expect(clone).not.toHaveBeenCalled();
  });
});
