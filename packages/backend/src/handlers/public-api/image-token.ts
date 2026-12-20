import { createCipheriv, createDecipheriv, createHmac } from 'node:crypto';
import { z } from 'zod';
import { toBoardName } from '@boardsesh/board-config';
import type { BoardName } from '@boardsesh/board-constants';
import type { PartnerImageFormat, PartnerImageTheme } from '@boardsesh/board-render/partner-watermark';
import { CLIMB_IMAGE_FORMATS, CLIMB_IMAGE_PRESETS, CLIMB_IMAGE_THEMES } from '@boardsesh/public-api';
import type { PartnerSecret } from '../../auth/partner/configuration';
import type { PartnerImagePreset } from '../../services/partner-render';

/**
 * The `i1.` token in a climb image URL, `/v1/images/<token>.<ext>`
 * (docs/integrations/partner-api.md, "Climb images"). `GET /v1/logbook/images`
 * seals one per image; the image route opens it with no bearer token, so the
 * token alone says what to draw and for which app.
 *
 * What it holds: the climb, the board it is drawn on, the preset, format and
 * theme, the partner render version it was minted under, the OAuth client id
 * of the app that asked, and the last UTC day it works. Nothing about the
 * climber: no climber id, no tick id, no access token. An image of a climb
 * says nothing about who climbed it.
 *
 * Sealed like the logbook cursor (`logbook-cursor.ts`): AES-256-GCM under a key
 * derived from the partner OAuth secret of the version the token names, with
 * `i1.<version>` as associated data, so an app can neither read a token nor
 * build or alter one.
 *
 * Unlike the cursor, the token is deterministic: the same image for the same app
 * on the same day seals to the same token, so it is the same URL and every
 * cache in front of us (the edge, the app's own, the browser's) keeps one copy.
 * The IV is the first 12 bytes of an HMAC-SHA256 of the plaintext, the SIV
 * construction (RFC 5297's idea, with GCM). GCM breaks when one key seals two
 * different plaintexts under one IV; here the IV is a function of the plaintext,
 * so it repeats only when the plaintext does, and then the whole token repeats,
 * which says nothing an identical URL does not already say. Two different
 * plaintexts collide on a 96-bit IV only by chance, around 2^48 tokens per key.
 * The HMAC uses its own key, derived from the same secret under another
 * context, so the encryption key never signs anything.
 *
 * Shape: `i1.<secret version>.<base64url(iv || ciphertext || tag)>`.
 */

/** Far above any token this seals (about 300 characters), far below anything worth decrypting. */
export const MAX_IMAGE_TOKEN_LENGTH = 1024;
/**
 * Nine digits of version, for the reason `logbook-cursor.ts` gives:
 * `parsePartnerSecrets` refuses a version above `PARTNER_SECRET_MAX_VERSION`.
 * image-token.test.ts checks the two agree.
 */
export const IMAGE_TOKEN_FORMAT = /^i1\.(\d{1,9})\.([A-Za-z0-9_-]+)$/;
const KEY_CONTEXT = 'boardsesh-partner-image-v1';
const IV_KEY_CONTEXT = 'boardsesh-partner-image-v1/iv';
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** A board config names a handful of sets; anything past this is not one we minted. */
const MAX_SET_IDS = 32;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What one climb image URL draws, and for whom. */
export type ClimbImageClaims = {
  /** The climb drawn: the tick's climb after catalogue merges. */
  climbUuid: string;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  /** Sorted, without repeats, so one board seals to one token. */
  setIds: readonly number[];
  mirrored: boolean;
  preset: PartnerImagePreset;
  format: PartnerImageFormat;
  /** The theme drawn (`partnerImageDeliveredTheme`): `dark` for every card. */
  theme: PartnerImageTheme;
  /** The wall angle the card names. Only a card has one. */
  angle: number | null;
  /** `PARTNER_RENDER_VERSION` when the URL was minted. For diagnosis; the current look is always served. */
  renderVersion: string;
  /** The OAuth client id of the app the URL was minted for. */
  clientId: string;
  /** The last UTC day (`YYYY-MM-DD`) the URL works. */
  lastValidDay: string;
};

/** Short keys keep the URL short. Strict, so nothing else survives an open. */
const PayloadSchema = z
  .strictObject({
    c: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9-]+$/),
    b: z.string().min(1).max(32),
    l: z.number().int().nonnegative(),
    s: z.number().int().nonnegative(),
    t: z.array(z.number().int().nonnegative()).max(MAX_SET_IDS),
    m: z.boolean(),
    p: z.enum(CLIMB_IMAGE_PRESETS),
    f: z.enum(CLIMB_IMAGE_FORMATS),
    h: z.enum(CLIMB_IMAGE_THEMES),
    // The /og/climb range: ticks go down to Grasshopper's -5 degree slab.
    a: z.number().int().min(-90).max(90).optional(),
    r: z.string().regex(/^[0-9a-f]{1,64}$/),
    k: z.string().min(1).max(255),
    e: z.string().regex(ISO_DAY),
  })
  // A card names its angle and is always dark; a board image names no angle.
  .refine((payload) =>
    payload.p === 'card' ? payload.a !== undefined && payload.h === 'dark' : payload.a === undefined,
  );
type Payload = z.infer<typeof PayloadSchema>;

export type OpenedClimbImageToken =
  | { status: 'ok'; claims: ClimbImageClaims }
  /** Sealed under a secret version no longer configured: answer 410, so the app asks for a new URL. */
  | { status: 'retired' }
  /** Not a token this API sealed, or one altered since: answer 404. */
  | { status: 'invalid' };

function deriveKey(secret: PartnerSecret, context: string): Buffer {
  return createHmac('sha256', secret.value).update(context).digest();
}

function associatedData(version: number): Buffer {
  return Buffer.from(`i1.${version}`, 'utf8');
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The last day a URL minted at `now` works: the next UTC day. It stops at the
 * end of that day, so a URL lives between 24 and 48 hours, and every URL one
 * app gets for one image on one day is the same.
 */
export function climbImageLastValidDay(now: Date): string {
  return utcDay(new Date(now.getTime() + DAY_MS));
}

/** The instant a URL stops working: midnight UTC after its last valid day. */
export function climbImageExpiresAt(lastValidDay: string): Date {
  return new Date(Date.parse(`${lastValidDay}T00:00:00Z`) + DAY_MS);
}

/** Whether a URL has stopped working at `now`. */
export function isClimbImageExpired(claims: Pick<ClimbImageClaims, 'lastValidDay'>, now: Date): boolean {
  return now.getTime() >= climbImageExpiresAt(claims.lastValidDay).getTime();
}

function toPayload(claims: ClimbImageClaims): Payload {
  // Insertion order is the JSON order, and the JSON is what the IV is taken
  // from, so this object is always built in this order.
  return {
    c: claims.climbUuid,
    b: claims.boardName,
    l: claims.layoutId,
    s: claims.sizeId,
    t: [...new Set(claims.setIds)].sort((first, second) => first - second),
    m: claims.mirrored,
    p: claims.preset,
    f: claims.format,
    h: claims.theme,
    ...(claims.angle === null ? {} : { a: claims.angle }),
    r: claims.renderVersion,
    k: claims.clientId,
    e: claims.lastValidDay,
  };
}

/**
 * Seals the claims under the newest secret (the first, as `PARTNER_OAUTH_SECRETS`
 * lists them). Throws for claims an open would refuse, so no URL is minted that
 * cannot be served.
 */
export function sealClimbImageToken(claims: ClimbImageClaims, secrets: readonly PartnerSecret[]): string {
  const [secret] = secrets;
  if (!secret) {
    throw new Error('No secret to seal a climb image token with.');
  }
  const payload = PayloadSchema.parse(toPayload(claims));
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const iv = createHmac('sha256', deriveKey(secret, IV_KEY_CONTEXT)).update(plaintext).digest().subarray(0, IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, KEY_CONTEXT), iv);
  cipher.setAAD(associatedData(secret.version));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const sealed = Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
  const token = `i1.${secret.version}.${sealed}`;
  if (token.length > MAX_IMAGE_TOKEN_LENGTH) {
    throw new Error('A climb image token came out longer than its route reads.');
  }
  return token;
}

/** Opens a token. Says nothing about expiry: check `isClimbImageExpired` after the extension matches. */
export function openClimbImageToken(raw: string, secrets: readonly PartnerSecret[]): OpenedClimbImageToken {
  if (raw.length > MAX_IMAGE_TOKEN_LENGTH) {
    return { status: 'invalid' };
  }
  const match = IMAGE_TOKEN_FORMAT.exec(raw);
  if (!match) {
    return { status: 'invalid' };
  }
  const version = Number(match[1]);
  // One spelling per version, as `sealClimbImageToken` writes it: `i1.01.` and
  // `i1.001.` would open the same image under URLs the edge caches apart.
  if (match[1] !== String(version)) {
    return { status: 'invalid' };
  }
  const secret = secrets.find((candidate) => candidate.version === version);
  // Sealed under a secret since retired, as far as anyone can tell: the app
  // asks for a new URL rather than being told the image is gone.
  if (!secret) {
    return { status: 'retired' };
  }

  const sealed = Buffer.from(match[2], 'base64url');
  if (sealed.length <= IV_BYTES + TAG_BYTES) {
    return { status: 'invalid' };
  }
  // Node's decoder ignores stray trailing characters and bits, so several
  // spellings decode to one token. Only the one we wrote opens, so each image
  // has one URL and one cache entry.
  if (sealed.toString('base64url') !== match[2]) {
    return { status: 'invalid' };
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, KEY_CONTEXT), sealed.subarray(0, IV_BYTES));
    decipher.setAAD(associatedData(version));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    const plaintext = Buffer.concat([
      decipher.update(sealed.subarray(IV_BYTES, sealed.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
    const parsed = PayloadSchema.safeParse(JSON.parse(plaintext));
    if (!parsed.success) {
      return { status: 'invalid' };
    }
    const { data } = parsed;
    const boardName = toBoardName(data.b);
    if (!boardName) {
      return { status: 'invalid' };
    }
    return {
      status: 'ok',
      claims: {
        climbUuid: data.c,
        boardName,
        layoutId: data.l,
        sizeId: data.s,
        setIds: data.t,
        mirrored: data.m,
        preset: data.p,
        format: data.f,
        theme: data.h,
        angle: data.a ?? null,
        renderVersion: data.r,
        clientId: data.k,
        lastValidDay: data.e,
      },
    };
  } catch {
    // A failed tag check, or a payload that is not JSON.
    return { status: 'invalid' };
  }
}
