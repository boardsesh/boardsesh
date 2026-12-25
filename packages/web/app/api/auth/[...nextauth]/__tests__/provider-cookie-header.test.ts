// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { encode } from 'next-auth/jwt';
vi.mock('server-only', () => ({}));

type MockAuthOptions = {
  providers: { id: string; type: 'oauth' }[];
  adapter?: { linkAccount: (account: unknown) => unknown };
};
const { nextAuthHandlerMock, nextAuthFactoryMock, mockAuthOptions } = vi.hoisted(() => {
  const handler = vi.fn();
  const authOptions: MockAuthOptions = { providers: [] };
  return {
    nextAuthHandlerMock: handler,
    // Called at import with the module's own options, then only for request-local ones.
    nextAuthFactoryMock: vi.fn((_options: MockAuthOptions) => handler),
    mockAuthOptions: authOptions,
  };
});
vi.mock('next-auth', () => ({ default: nextAuthFactoryMock }));
vi.mock('@/app/lib/auth/auth-options', () => ({ authOptions: mockAuthOptions }));
// The real response admission runs. Without a session cookie it reads no credential
// and only marks the response private. With one, the backend can't be reached.
vi.mock('@/app/lib/auth/credential-admission.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/lib/auth/credential-admission.server')>();
  return {
    ...actual,
    admitPresentedWebCredential: async () => {
      throw new actual.CredentialAuthorityUnavailable();
    },
  };
});

import { bindExpoReturnToState, type ExpoWebOAuthProvider } from '@/app/lib/auth/expo-web-oauth-return';
import { GET, POST } from '../route';

const origin = 'https://www.boardsesh.com';
const secret = 'provider-cookie-header-test-secret';
const state = 'provider-state';

type ProviderCall = {
  label: string;
  method: 'GET' | 'POST';
  path: string;
  route: string[];
};

const providerCalls: ProviderCall[] = [
  { label: 'Google sign-in start', method: 'POST', path: '/api/auth/signin/google', route: ['signin', 'google'] },
  { label: 'Google callback', method: 'GET', path: '/api/auth/callback/google', route: ['callback', 'google'] },
  { label: 'Apple sign-in start', method: 'POST', path: '/api/auth/signin/apple', route: ['signin', 'apple'] },
  { label: 'Apple form-post callback', method: 'POST', path: '/api/auth/callback/apple', route: ['callback', 'apple'] },
  { label: 'Apple GET callback', method: 'GET', path: '/api/auth/callback/apple', route: ['callback', 'apple'] },
  {
    label: 'percent-encoded Google start',
    method: 'POST',
    path: '/api/auth/signin/%67oogle',
    route: ['signin', 'google'],
  },
];

function call({ method, path, route }: ProviderCall, cookie: string | null): Promise<Response> {
  const headers = new Headers();
  if (cookie !== null) {
    headers.set('Cookie', cookie);
  }
  const isCallback = route[0] === 'callback';
  let url = `${origin}${path}`;
  let body: URLSearchParams | undefined;
  if (method === 'POST') {
    headers.set('Content-Type', 'application/x-www-form-urlencoded');
    body = isCallback
      ? new URLSearchParams({ state, code: 'provider-code' })
      : new URLSearchParams({ csrfToken: 'csrf-token', callbackUrl: `${origin}/` });
  } else if (isCallback) {
    url += `?state=${state}&code=provider-code`;
  }
  const request = new NextRequest(url, { method, headers, body });
  const context = { params: Promise.resolve({ nextauth: route }) };
  return method === 'GET' ? GET(request, context) : POST(request, context);
}

const pairs = (count: number) => Array.from({ length: count }, (_, index) => `c${index}=1`).join('; ');

const refusedHeaders: [string, string][] = [
  ['over 32 KiB', `a=${'x'.repeat(32_767)}`],
  ['over 128 pairs', pairs(129)],
  ['a control character', 'a=1\u0001'],
  ['a pair with no =', 'a=1; flag'],
  ['a pair with an empty name', '=orphan'],
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('AUTH_COOKIE_DOMAIN', '');
  vi.stubEnv('NEXTAUTH_SECRET', secret);
  vi.stubEnv('CURRENT_STORE_WEB_AUTH_MODE', 'legacy');
  vi.stubEnv('CURRENT_STORE_WEB_OAUTH_MODE', 'legacy');
  nextAuthHandlerMock.mockImplementation(
    async () =>
      new Response(null, {
        status: 302,
        headers: { Location: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}` },
      }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Google and Apple Cookie header limits (kept from #7526)', () => {
  describe.each(refusedHeaders)('a Cookie header with %s', (_description, cookie) => {
    it.each(providerCalls)('answers 503 to the $label before the handler runs', async (providerCall) => {
      const response = await call(providerCall, cookie);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'Credential authority is temporarily unavailable' });
      expect(response.headers.get('X-Boardsesh-Credential-Authority')).toBe('unavailable');
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(nextAuthHandlerMock).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['session', 'GET'],
    ['csrf', 'GET'],
    ['providers', 'GET'],
  ] as const)('does not apply the limits to /api/auth/%s', async (action, method) => {
    nextAuthHandlerMock.mockResolvedValue(Response.json({}));
    for (const [, cookie] of refusedHeaders) {
      const request = new NextRequest(`${origin}/api/auth/${action}`, { method, headers: { Cookie: cookie } });
      const response = await GET(request, { params: Promise.resolve({ nextauth: [action] }) });
      expect(response.status).toBe(200);
    }
    expect(nextAuthHandlerMock).toHaveBeenCalledTimes(refusedHeaders.length);
  });

  it.each(providerCalls)('lets an ordinary Cookie header through to the $label', async (providerCall) => {
    const response = await call(providerCall, `${pairs(127)}; theme=dark`);
    expect(response.status).toBe(302);
    expect(nextAuthHandlerMock).toHaveBeenCalledTimes(1);
  });
});

// #7594: a leftover `__Host-boardsesh.*` cookie from the deleted provider
// publication no longer blocks Google or Apple sign-in.
describe('leftover __Host-boardsesh provider cookies', () => {
  const leftovers = [
    `__Host-boardsesh.anonymous-provider.${'a'.repeat(64)}=sealed-carrier`,
    `__Host-boardsesh.provider-signin.${'b'.repeat(64)}=sealed-carrier`,
    `__Host-boardsesh.provider-security.${'c'.repeat(64)}=sealed-flow`,
  ];

  it.each(providerCalls)('reach the legacy handler on the $label', async (providerCall) => {
    const response = await call(providerCall, leftovers.join('; '));
    expect(response.status).toBe(302);
    expect(nextAuthHandlerMock).toHaveBeenCalledTimes(1);
  });
});

// With Google and Apple configured, withWebOAuthIdentity takes its legacy
// branch (CURRENT_STORE_WEB_OAUTH_MODE=legacy) instead of passing straight through.
describe('with Google and Apple configured as OAuth providers', () => {
  const linkAccount = vi.fn();

  beforeEach(() => {
    mockAuthOptions.providers = [
      { id: 'google', type: 'oauth' },
      { id: 'apple', type: 'oauth' },
    ];
  });

  afterEach(() => {
    mockAuthOptions.providers = [];
    delete mockAuthOptions.adapter;
  });

  it.each(providerCalls)('the $label still answers 503 to an odd Cookie header', async (providerCall) => {
    const response = await call(providerCall, 'a=1; flag');
    expect(response.status).toBe(503);
    expect(nextAuthHandlerMock).not.toHaveBeenCalled();
  });

  it.each(providerCalls)(
    'the $label reaches the legacy handler past leftover provider cookies',
    async (providerCall) => {
      const response = await call(
        providerCall,
        `__Host-boardsesh.provider-signin.${'b'.repeat(64)}=sealed-carrier; theme=dark`,
      );
      expect(response.status).toBe(302);
      expect(nextAuthHandlerMock).toHaveBeenCalledTimes(1);
      // Partner link guard off: every request uses the module's own NextAuth handler.
      expect(nextAuthFactoryMock).not.toHaveBeenCalled();
    },
  );

  it.each(providerCalls)('the $label wraps account linking only on a callback', async (providerCall) => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'allowlist');
    mockAuthOptions.adapter = { linkAccount };
    const response = await call(providerCall, null);
    expect(response.status).toBe(302);
    expect(nextAuthHandlerMock).toHaveBeenCalledTimes(1);
    if (providerCall.route[0] === 'signin') {
      expect(nextAuthFactoryMock).not.toHaveBeenCalled();
      return;
    }
    expect(nextAuthFactoryMock).toHaveBeenCalledTimes(1);
    const [guarded] = nextAuthFactoryMock.mock.calls[0];
    expect(guarded.providers).toBe(mockAuthOptions.providers);
    expect(guarded.adapter?.linkAccount).toBeTypeOf('function');
    expect(guarded.adapter?.linkAccount).not.toBe(linkAccount);
  });

  describe.each(providerCalls.filter(({ route }) => route[0] === 'callback'))(
    'the $label when the login can not be confirmed',
    (providerCall) => {
      const provider = providerCall.route[1] as ExpoWebOAuthProvider;
      const errorPage = `${origin}/auth/error?error=AuthBackendUnavailable`;
      const appPage = `https://app.boardsesh.com/auth/login?boardseshOAuthProvider=${provider}&boardseshOAuthAttempt=attempt-1`;
      const appPageWithError = `${appPage}&boardseshOAuthError=AuthBackendUnavailable`;
      const partnerPage = '/oauth/sign-in?client_id=partner&response_type=code';
      const failedSignIn = `${origin}/api/auth/error?error=OAuthCallback`;
      let loginCookie: string;

      beforeAll(async () => {
        loginCookie = `__Secure-next-auth.session-token=${await encode({ secret, token: { sub: 'climber' } })}`;
      });

      const callbackUrlCookie = (page: string) =>
        `__Secure-next-auth.callback-url=${encodeURIComponent(`${origin}${page}`)}`;

      function appReturnCookie(): string {
        const start = new NextRequest(origin);
        const started = bindExpoReturnToState(new Response(null), start, state, provider, appPage);
        return started.headers.getSetCookie()[0].split(';')[0];
      }

      function answerOfNextAuth(location: string, ...cookies: string[]): Response {
        const response = new Response(null, { status: 302, headers: { Location: location } });
        for (const cookie of ['__Secure-next-auth.state=; Max-Age=0', ...cookies]) {
          response.headers.append('Set-Cookie', `${cookie}; Path=/; HttpOnly; Secure`);
        }
        return response;
      }

      it.each([
        [
          'our error page',
          errorPage,
          () => callbackUrlCookie('/profile'),
          () => answerOfNextAuth(`${origin}/profile`, loginCookie),
        ],
        [
          'the app that started it',
          appPageWithError,
          () => appReturnCookie(),
          () => answerOfNextAuth(appPage, loginCookie),
        ],
        [
          'the partner page that started it',
          `${partnerPage}&error=AuthBackendUnavailable`,
          () => callbackUrlCookie(partnerPage),
          () => answerOfNextAuth(`${origin}${partnerPage}`, loginCookie),
        ],
        [
          'our error page after a failed sign-in in a browser with a login',
          errorPage,
          () => loginCookie,
          () => answerOfNextAuth(failedSignIn),
        ],
        [
          'the app after a failed sign-in in a browser with a login',
          appPageWithError,
          () => `${loginCookie}; ${appReturnCookie()}`,
          () => answerOfNextAuth(failedSignIn),
        ],
      ])('goes to %s with the code word', async (_page, destination, cookie, answer) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        nextAuthHandlerMock.mockImplementation(async () => answer());

        const response = await call(providerCall, cookie());

        expect(response.status).toBe(303);
        expect(response.headers.get('Location')).toBe(destination);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(await response.text()).toBe('');
        const line = JSON.stringify({ event: 'auth_sign_in_unavailable', step: 'provider_admission' });
        expect(warn.mock.calls).toEqual([[line]]);
      });
    },
  );
});
