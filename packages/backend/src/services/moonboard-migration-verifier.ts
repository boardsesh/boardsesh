import { RateLimitError } from '../utils/rate-limiter';

/** Verified upstream identity only; never accept an account ID supplied by a client. */
export type MoonBoardVerifiedAccount = { accountId: string; username: string };
export type MoonBoardCredentialVerifier = (username: string, password: string) => Promise<MoonBoardVerifiedAccount>;
export class MoonBoardVerificationUnavailable extends Error {
  constructor() {
    super('MoonBoard account verification is temporarily unavailable');
    this.name = 'MoonBoardVerificationUnavailable';
  }
}
export class MoonBoardVerificationRejected extends Error {
  constructor() {
    super('MoonBoard credentials could not be verified');
    this.name = 'MoonBoardVerificationRejected';
  }
}

const TOKEN_URL = 'https://rest-v1.moonclimbing.com/_bs_api/v1/token?api-version=1.0';
const NAME_IDENTIFIER = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier';
const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_TOKEN_LIFETIME_SECONDS = 24 * 60 * 60;

async function boundedJson(response: Response): Promise<unknown> {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_RESPONSE_BYTES)) {
    await response.body?.cancel();
    throw new MoonBoardVerificationUnavailable();
  }
  if (!response.body) {
    throw new MoonBoardVerificationUnavailable();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new MoonBoardVerificationUnavailable();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

function verifiedIdentity(value: unknown, nowSeconds: number): MoonBoardVerifiedAccount {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new MoonBoardVerificationUnavailable();
  }
  const body = value as Record<string, unknown>;
  if (
    Object.keys(body).sort().join(',') !== 'accessToken,refreshToken' ||
    typeof body.accessToken !== 'string' ||
    typeof body.refreshToken !== 'string' ||
    !body.refreshToken ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(body.accessToken)
  ) {
    throw new MoonBoardVerificationUnavailable();
  }
  // This token comes only from this request's fixed HTTPS origin. It is never
  // client supplied, persisted, logged, or used for anything but this check.
  const claims: unknown = JSON.parse(Buffer.from(body.accessToken.split('.')[1]!, 'base64url').toString('utf8'));
  if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) {
    throw new MoonBoardVerificationUnavailable();
  }
  const payload = claims as Record<string, unknown>;
  if (
    typeof payload.Id !== 'string' ||
    !payload.Id.trim() ||
    payload.Id.length > 256 ||
    (NAME_IDENTIFIER in payload && payload[NAME_IDENTIFIER] !== payload.Id) ||
    ('nbf' in payload &&
      (typeof payload.nbf !== 'number' || !Number.isSafeInteger(payload.nbf) || payload.nbf > nowSeconds + 60)) ||
    typeof payload.Username !== 'string' ||
    !payload.Username.trim() ||
    payload.Username.length > 254 ||
    typeof payload.exp !== 'number' ||
    !Number.isSafeInteger(payload.exp) ||
    payload.exp <= nowSeconds ||
    payload.exp > nowSeconds + MAX_TOKEN_LIFETIME_SECONDS
  ) {
    throw new MoonBoardVerificationUnavailable();
  }
  return { accountId: payload.Id, username: payload.Username };
}

/** One login check only. No redirects, automatic retries, client tokens or configurable hosts. */
export function createMoonBoardCredentialVerifier(
  dependencies: {
    fetch?: typeof fetch;
    now?: () => number;
  } = {},
): MoonBoardCredentialVerifier {
  return async (username, password) => {
    try {
      const response = await (dependencies.fetch ?? fetch)(TOKEN_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ username, password, clientid: 'com.board.bs', granttype: 'password' }),
      });
      if (response.status === 429) {
        const retry = response.headers.get('retry-after');
        await response.body?.cancel();
        const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : 3600;
        throw new RateLimitError(Math.max(60, Math.min(86_400, seconds)));
      }
      if ([400, 401, 403].includes(response.status)) {
        await response.body?.cancel();
        throw new MoonBoardVerificationRejected();
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new MoonBoardVerificationUnavailable();
      }
      if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
        await response.body?.cancel();
        throw new MoonBoardVerificationUnavailable();
      }
      return verifiedIdentity(await boundedJson(response), Math.floor((dependencies.now ?? Date.now)() / 1000));
    } catch (error) {
      if (error instanceof MoonBoardVerificationRejected || error instanceof RateLimitError) {
        throw error;
      }
      // Transport, parse and malformed-success errors never carry upstream data out.
      throw new MoonBoardVerificationUnavailable();
    }
  };
}
export const verifyMoonBoardCredentials = createMoonBoardCredentialVerifier();
