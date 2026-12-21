// The claim link a judge shows as a QR code (epic #8916, slices 6 and 7): it
// links an entry a host typed in to the account of whoever opens it.
//
//   com.boardsesh.app://comps/claim?token=<claim code>&comp=<comp uuid>
//
// `token` is `createCompEntryClaimToken`'s code; `comp` is optional and only
// lets the claim screen tell "already claimed" from "already entered" when the
// server answers CONFLICT. The app route is `/comps/claim`.

export const COMP_CLAIM_ROUTE = '/comps/claim';
const APP_SCHEME = 'com.boardsesh.app://';

/** The link for a judge's QR code. */
export function buildCompClaimLink(token: string, compUuid?: string | null): string {
  const query = new URLSearchParams({ token });
  if (compUuid) {
    query.set('comp', compUuid);
  }
  return `${APP_SCHEME}${COMP_CLAIM_ROUTE.slice(1)}?${query.toString()}`;
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function decodeBase64Url(encoded: string): string | null {
  let bits = 0;
  let buffer = 0;
  const bytes: number[] = [];
  for (const character of encoded) {
    const value = BASE64URL.indexOf(character);
    if (value < 0) {
      return null;
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    return decodeURIComponent(bytes.map((byte) => `%${byte.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return null;
  }
}

function readClaimPayload(token: string): { entrantUuid?: unknown; iat?: unknown; exp?: unknown } | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) {
    return null;
  }
  const json = decodeBase64Url(payload);
  if (json === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === 'object' && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * What a claim code says about itself, read without checking its signature:
 * only a hint for the screen (which entry, and whether it looks expired on the
 * phone's clock). The server decides. Null for anything that isn't a code.
 */
export function readCompClaimToken(token: string): { entrantUuid: string; expiresAtMs: number } | null {
  const parsed = readClaimPayload(token);
  if (!parsed || typeof parsed.entrantUuid !== 'string' || typeof parsed.exp !== 'number') {
    return null;
  }
  return { entrantUuid: parsed.entrantUuid, expiresAtMs: parsed.exp * 1000 };
}

/**
 * How long a code lasts, both ends on the server's clock, so a phone whose
 * clock is off still counts the code down right. Null when the code doesn't say.
 */
export function readCompClaimLifetimeMs(token: string): number | null {
  const parsed = readClaimPayload(token);
  if (!parsed || typeof parsed.iat !== 'number' || typeof parsed.exp !== 'number' || parsed.exp <= parsed.iat) {
    return null;
  }
  return (parsed.exp - parsed.iat) * 1000;
}
