import { AUTH_BACKEND_UNAVAILABLE } from '@boardsesh/auth-protocol/client-errors';

/**
 * The `error` a failed sign-in carries in its answer. NextAuth puts it on the
 * address the browser goes to next, in `Location` or in the JSON `{ url }` that
 * next-auth/react asks for.
 */

const ERROR_PARAMETER = 'error';

/** NextAuth's error hops and the two pages they end on (`pages.signIn`, `pages.error`). */
const ERROR_DESTINATIONS: ReadonlySet<string> = new Set([
  '/api/auth/error',
  '/api/auth/signin',
  '/auth/login',
  '/auth/error',
]);

/** Every code on these addresses, NextAuth's and ours, is one word of letters. */
const ERROR_CODE = /^[A-Za-z]{1,64}$/;

/** Only parses: tells a relative path from an absolute URL without trusting either. */
const PARSING_ORIGIN = 'https://auth-error-code.invalid';

export function isAuthErrorCode(code: string): boolean {
  return ERROR_CODE.test(code);
}

export function isRedirect(response: Response): boolean {
  return response.status >= 300 && response.status < 400;
}

/** An error destination NextAuth names, or null. */
function errorDestination(target: string): URL | null {
  try {
    const destination = new URL(target, PARSING_ORIGIN);
    return ERROR_DESTINATIONS.has(destination.pathname) && destination.searchParams.has(ERROR_PARAMETER)
      ? destination
      : null;
  } catch {
    return null;
  }
}

async function jsonBody(response: Response): Promise<Record<string, unknown> | null> {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
    return null;
  }
  try {
    const body: unknown = await response.clone().json();
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * The same answer with another address for the browser when a failed sign-in
 * names one, or the very same response when `replace` returns null. `replace`
 * gets the address parsed and as it was written.
 */
export async function replaceErrorDestination(
  response: Response,
  replace: (destination: URL, target: string) => string | null,
): Promise<Response> {
  const body = isRedirect(response) ? null : await jsonBody(response);
  const target = isRedirect(response) ? response.headers.get('Location') : body?.url;
  if (typeof target !== 'string') {
    return response;
  }
  const destination = errorDestination(target);
  const replacement = destination && replace(destination, target);
  if (!replacement) {
    return response;
  }
  const headers = new Headers(response.headers);
  if (!body) {
    headers.set('Location', replacement);
    return new Response(null, { status: response.status, headers });
  }
  headers.delete('Content-Length');
  return Response.json({ ...body, url: replacement }, { status: response.status, headers });
}

/**
 * The NextAuth route sends each answer through here last: an `error` on an error
 * destination that is not a code word becomes the one for "we could not finish
 * this", which every sign-in form knows. Any other `error` field in a JSON answer
 * is left alone. Only a POST gets a JSON `{ url }`, so a session read is not parsed.
 */
export async function withAuthErrorCode(request: Request, response: Response): Promise<Response> {
  if (!isRedirect(response) && request.method !== 'POST') {
    return response;
  }
  return replaceErrorDestination(response, (destination, target) => {
    if (destination.searchParams.getAll(ERROR_PARAMETER).every(isAuthErrorCode)) {
      return null;
    }
    console.warn(JSON.stringify({ event: 'auth_error_code_replaced' }));
    destination.searchParams.set(ERROR_PARAMETER, AUTH_BACKEND_UNAVAILABLE);
    destination.hash = '';
    return URL.canParse(target) ? destination.href : `${destination.pathname}${destination.search}`;
  });
}
