import { createHmac } from 'node:crypto';
import { APP_ORIGIN, WS_HOST } from './stack';

export const OWNED_PROFILE_REQUEST_BYTES = 1024 * 1024;
export type OwnedProfilePurpose = 'no-switch-control' | 'cross-account-switch';
export function isOwnedProfilePurpose(purpose: unknown): purpose is OwnedProfilePurpose {
  return purpose === 'no-switch-control' || purpose === 'cross-account-switch';
}
export interface ProfileSubject {
  userId: string;
  sessionId: string;
}
export interface ProfileRequestMetadata {
  method: string;
  url: string;
  origin: string | undefined;
  contentType: string | undefined;
  authorization: string | undefined;
  contentEncoding: string | undefined;
}

/** Unverified routing metadata ONLY. The upstream server authenticates every original. */
export function profileRequestSubject(authorization: string | undefined): ProfileSubject | undefined {
  if (!authorization || authorization.length > 4103 || !authorization.startsWith('Bearer ')) {
    return undefined;
  }
  const token = authorization.slice(7);
  const segments = token.split('.');
  if (segments.length !== 3 || segments.some((segment) => !/^[A-Za-z0-9_-]+$/.test(segment))) {
    return undefined;
  }
  try {
    const payload: unknown = JSON.parse(Buffer.from(segments[1]!, 'base64url').toString('utf8'));
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return undefined;
    }
    const { iss, aud, sub, sid, gen } = payload as Record<string, unknown>;
    if (
      iss !== 'boardsesh' ||
      aud !== 'boardsesh-browser' ||
      typeof sub !== 'string' ||
      !sub ||
      sub.length > 1024 ||
      typeof sid !== 'string' ||
      !sid ||
      sid.length > 1024 ||
      typeof gen !== 'number' ||
      !Number.isSafeInteger(gen) ||
      gen < 0
    ) {
      return undefined;
    }
    return { userId: sub, sessionId: sid };
  } catch {
    return undefined;
  }
}

/** One exact serialization for the observer and wire. No credentials or hashes are logged. */
export function profileRequestFingerprint(
  key: string,
  request: ProfileRequestMetadata,
  body: Buffer | null,
  phase: 'provisional' | 'full' = 'full',
): string {
  if (
    request.method !== 'POST' ||
    request.url !== `https://${WS_HOST}/graphql` ||
    (phase === 'full' && request.origin !== APP_ORIGIN) ||
    !request.contentType ||
    request.contentType.length > 256 ||
    !request.authorization ||
    request.authorization.length > 4103 ||
    request.contentEncoding !== undefined ||
    !body ||
    body.length === 0 ||
    body.length > OWNED_PROFILE_REQUEST_BYTES
  ) {
    throw new Error('Owned Profile request metadata or encoded body is unavailable or unsupported.');
  }
  const fields = [phase, request.method, request.url, request.contentType, request.authorization];
  if (phase === 'full') {
    fields.push(request.origin!);
  }
  const hash = createHmac('sha256', key);
  for (const field of fields) {
    const encoded = Buffer.from(field, 'utf8');
    hash.update(`${encoded.length}:`);
    hash.update(encoded);
  }
  hash.update(`${body.length}:`);
  hash.update(body);
  return hash.digest('hex');
}
