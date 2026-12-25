import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { isAllowedAppOrigin } from './app-origin-allowlist';
import { AUTH_BACKEND_UNAVAILABLE } from '@boardsesh/auth-protocol/client-errors';

const RETURN_PROVIDER_PARAM = 'boardseshOAuthProvider';
const RETURN_ATTEMPT_PARAM = 'boardseshOAuthAttempt';
const RETURN_ERROR_PARAM = 'boardseshOAuthError';
// The read-only board path the app carries through sign-in. It rides only on a
// return URL that passed the origin and path checks, the return cookie signs it,
// and the app validates it again where it reads it (`readPostLoginReturnHref`).
const RETURN_NEXT_PARAM = 'next';
// Each sign-in attempt writes its own return cookie for 10 minutes, so an
// uncapped URL would let a few crafted links grow the Cookie header past what
// the server accepts. The longest return the app builds is about 750 characters.
const MAX_RETURN_URL_LENGTH = 1024;
const ATTEMPT_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const RETURN_MAX_AGE_MS = 10 * 60 * 1000;
const COOKIE_PREFIX = 'boardsesh.oauth-return.';
const KNOWN_ERROR_CODES = new Set([
  AUTH_BACKEND_UNAVAILABLE,
  'AccessDenied',
  'Callback',
  'Configuration',
  'OAuthAccountNotLinked',
  'OAuthCallback',
  'OAuthCreateAccount',
  'OAuthEmailRequired',
  'OAuthSignin',
  'SessionRequired',
  'Signin',
]);

export type ExpoWebOAuthProvider = 'apple' | 'google';

type ReturnDescriptor = {
  provider: ExpoWebOAuthProvider;
  returnUrl: string;
  createdAt: number;
};

function signingSecret(): string | null {
  return process.env.NEXTAUTH_SECRET?.trim() || null;
}

function signature(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

function returnCookieName(state: string): string {
  const stateHash = createHash('sha256').update(state).digest('hex').slice(0, 32);
  return `${COOKIE_PREFIX}${stateHash}`;
}

function encodeDescriptor(descriptor: ReturnDescriptor): string {
  const secret = signingSecret();
  if (!secret) {
    throw new Error('NEXTAUTH_SECRET is required to bind Expo web OAuth returns');
  }
  const payload = Buffer.from(JSON.stringify(descriptor)).toString('base64url');
  return `${payload}.${signature(payload, secret).toString('base64url')}`;
}

function decodeDescriptor(encoded: string): ReturnDescriptor | null {
  const secret = signingSecret();
  if (!secret) {
    return null;
  }
  const separatorIndex = encoded.lastIndexOf('.');
  if (separatorIndex <= 0) {
    return null;
  }
  const payload = encoded.slice(0, separatorIndex);
  const suppliedSignature = Buffer.from(encoded.slice(separatorIndex + 1), 'base64url');
  const expectedSignature = signature(payload, secret);
  if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) {
    return null;
  }

  try {
    const candidate = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      return null;
    }
    const descriptor = candidate as Record<string, unknown>;
    if (
      (descriptor.provider !== 'apple' && descriptor.provider !== 'google') ||
      typeof descriptor.returnUrl !== 'string' ||
      typeof descriptor.createdAt !== 'number' ||
      !Number.isFinite(descriptor.createdAt)
    ) {
      return null;
    }
    const age = Date.now() - descriptor.createdAt;
    if (age < 0 || age > RETURN_MAX_AGE_MS) {
      return null;
    }
    return descriptor as ReturnDescriptor;
  } catch {
    return null;
  }
}

export function validatedExpoReturnUrl(
  candidate: FormDataEntryValue | string | null,
  provider: ExpoWebOAuthProvider,
  authOrigin: string,
): string | null {
  if (typeof candidate !== 'string') {
    return null;
  }
  let returnUrl: URL;
  try {
    returnUrl = new URL(candidate);
  } catch {
    return null;
  }

  const isSameOriginExport = returnUrl.origin === authOrigin;
  if (!isSameOriginExport && !isAllowedAppOrigin(returnUrl.origin)) {
    return null;
  }
  if (
    (isSameOriginExport && !/^\/app\/auth\/(?:login|register)$/.test(returnUrl.pathname)) ||
    (!isSameOriginExport && !/^\/auth\/(?:login|register)$/.test(returnUrl.pathname))
  ) {
    return null;
  }
  if (returnUrl.username || returnUrl.password || returnUrl.hash) {
    return null;
  }
  if (returnUrl.searchParams.get(RETURN_PROVIDER_PARAM) !== provider) {
    return null;
  }
  const attemptId = returnUrl.searchParams.get(RETURN_ATTEMPT_PARAM);
  if (!attemptId || !ATTEMPT_ID_PATTERN.test(attemptId)) {
    return null;
  }
  if (returnUrl.searchParams.has(RETURN_ERROR_PARAM)) {
    return null;
  }
  if (returnUrl.href.length > MAX_RETURN_URL_LENGTH) {
    return null;
  }
  const allowedParams = new Set([RETURN_PROVIDER_PARAM, RETURN_ATTEMPT_PARAM, RETURN_NEXT_PARAM]);
  for (const key of returnUrl.searchParams.keys()) {
    if (!allowedParams.has(key)) {
      return null;
    }
  }
  return returnUrl.toString();
}

/** Where in the app an answer sends the browser, without the error it may name, or null when it goes elsewhere. */
export function expoReturnUrlOf(response: Response, provider: ExpoWebOAuthProvider, authOrigin: string): string | null {
  let destination: URL;
  try {
    destination = new URL(response.headers.get('Location') ?? '');
  } catch {
    return null;
  }
  destination.searchParams.delete(RETURN_ERROR_PARAM);
  return validatedExpoReturnUrl(destination.href, provider, authOrigin);
}

function cookieAttributes(request: NextRequest, maxAge: number): string {
  const secure = request.nextUrl.protocol === 'https:';
  return [
    'Path=/',
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    secure ? 'Secure' : null,
    `Max-Age=${maxAge}`,
  ]
    .filter(Boolean)
    .join('; ');
}

export function bindExpoReturnToState(
  response: Response,
  request: NextRequest,
  state: string,
  provider: ExpoWebOAuthProvider,
  returnUrl: string,
): Response {
  const encoded = encodeDescriptor({ provider, returnUrl, createdAt: Date.now() });
  response.headers.append(
    'Set-Cookie',
    `${returnCookieName(state)}=${encoded}; ${cookieAttributes(request, Math.floor(RETURN_MAX_AGE_MS / 1000))}`,
  );
  return response;
}

export function readExpoReturnForState(
  request: NextRequest,
  state: string,
  provider: ExpoWebOAuthProvider,
): ReturnDescriptor | null {
  const encoded = request.cookies.get(returnCookieName(state))?.value;
  if (!encoded) {
    return null;
  }
  const descriptor = decodeDescriptor(encoded);
  if (!descriptor || descriptor.provider !== provider) {
    return null;
  }
  return validatedExpoReturnUrl(descriptor.returnUrl, provider, request.nextUrl.origin) ? descriptor : null;
}

function responseErrorCode(response: Response): string | null {
  const location = response.headers.get('Location');
  if (!location) {
    return response.status >= 300 && response.status < 400 ? null : 'OAuthCallback';
  }
  try {
    const candidate = new URL(location, 'https://auth.invalid');
    const error = candidate.searchParams.get('error');
    if (error && KNOWN_ERROR_CODES.has(error)) {
      return error;
    } else {
      if (error) {
        return 'OAuthCallback';
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }
}

export function redirectExpoOAuthResponse(
  response: Response,
  request: NextRequest,
  state: string | null,
  returnUrl: string,
): Response {
  const destination = new URL(returnUrl);
  const errorCode = responseErrorCode(response);
  if (errorCode) {
    destination.searchParams.set(RETURN_ERROR_PARAM, errorCode);
  }
  const headers = new Headers(response.headers);
  headers.set('Location', destination.toString());
  if (state) {
    headers.append('Set-Cookie', `${returnCookieName(state)}=; ${cookieAttributes(request, 0)}`);
  }
  const status = response.status >= 300 && response.status < 400 ? response.status : 302;
  return new Response(null, { status, headers });
}
