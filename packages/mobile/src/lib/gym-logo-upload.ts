import { createTimeoutSignal } from './abort-timeout';
import { authenticatedFetch } from './auth-interceptor';
import { BACKEND_URL } from './env';
import { compressPickedImage } from './image-compression';
import { appendUploadImage } from './upload-image';
import type { UploadImage } from './upload-image.types';

// The app's half of POST /api/gym-logos, the endpoint the web Branding tab
// uploads to (packages/web/app/components/gym-entity/manage/gym-logo-uploader.tsx).
// The upload itself attaches the logo to the gym in the same request, so there
// is no second write after it.

const GYM_LOGO_ENDPOINT = `${BACKEND_URL}/api/gym-logos`;

/** Longest side of the uploaded logo, the web uploader's number. */
export const GYM_LOGO_MAX_DIMENSION = 512;

/**
 * How long the upload may take before the app gives up. Android's fetch has no
 * timeout of its own, so without this a dead connection spins the row forever.
 */
export const GYM_LOGO_UPLOAD_TIMEOUT_MS = 60_000;

/** JPEG quality for a logo with no transparency to keep (the web uploader's 0.85). */
const GYM_LOGO_JPEG_QUALITY = 0.85;

/** What the picker hands back for one image. */
export type PickedGymLogo = {
  uri: string;
  width: number;
  height: number;
  mimeType?: string | null;
  fileName?: string | null;
};

/** How a picked image is re-encoded before upload. */
export type GymLogoEncoding = {
  format: 'png' | 'jpeg';
  mimeType: 'image/png' | 'image/jpeg';
  fileName: 'logo.png' | 'logo.jpg';
  /** JPEG quality; PNG is lossless and ignores it. */
  quality: number;
};

const PNG_ENCODING: GymLogoEncoding = { format: 'png', mimeType: 'image/png', fileName: 'logo.png', quality: 1 };
const JPEG_ENCODING: GymLogoEncoding = {
  format: 'jpeg',
  mimeType: 'image/jpeg',
  fileName: 'logo.jpg',
  quality: GYM_LOGO_JPEG_QUALITY,
};

/**
 * Inputs that can carry transparency. They re-encode as PNG so a transparent
 * brand mark stays transparent; a JPEG would put a box behind it. GIF is here
 * too: the manipulator keeps its first frame, and that frame may be transparent.
 */
const TRANSPARENT_INPUT_TYPES = new Set(['image/png', 'image/webp', 'image/gif']);

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

function typeFromExtension(path: string | null | undefined): string | null {
  const extension = path?.split(/[?#]/, 1)[0].split('.').pop()?.toLowerCase();
  return extension ? (TYPE_BY_EXTENSION[extension] ?? null) : null;
}

/**
 * PNG for PNG, WebP and GIF inputs, JPEG for everything else (JPEG, HEIC, an
 * unknown type). The picker's mime type decides; some Android pickers leave it
 * out, and then the file name or URI's extension does.
 */
export function resolveGymLogoEncoding(picked: Pick<PickedGymLogo, 'uri' | 'mimeType' | 'fileName'>): GymLogoEncoding {
  const inputType =
    picked.mimeType?.trim().toLowerCase() || typeFromExtension(picked.fileName) || typeFromExtension(picked.uri);
  return inputType && TRANSPARENT_INPUT_TYPES.has(inputType) ? PNG_ENCODING : JPEG_ENCODING;
}

/** Downscale a picked image to the logo cap and re-encode it for upload. */
export async function encodeGymLogo(picked: PickedGymLogo): Promise<UploadImage> {
  const encoding = resolveGymLogoEncoding(picked);
  const uri = await compressPickedImage(picked.uri, picked.width, picked.height, {
    maxDimension: GYM_LOGO_MAX_DIMENSION,
    quality: encoding.quality,
    format: encoding.format,
  });
  return { uri, name: encoding.fileName, type: encoding.mimeType };
}

/**
 * Why an upload failed: `timeout` (no answer in time), `too_large` (over the
 * server's size cap), `refused` (another 4xx), `server` (a 5xx) or
 * `unexpected_answer` (the server said yes but the answer didn't add up).
 */
export type GymLogoUploadFailure = 'timeout' | 'too_large' | 'refused' | 'server' | 'unexpected_answer';

/** A refused, unanswered or unreadable upload. `status` is the HTTP status when there was one. */
export class GymLogoUploadError extends Error {
  readonly reason: GymLogoUploadFailure;
  readonly status: number | null;

  constructor(message: string, reason: GymLogoUploadFailure, status: number | null = null) {
    super(message);
    this.name = 'GymLogoUploadError';
    this.reason = reason;
    this.status = status;
  }
}

/**
 * The size refusal. The handler answers 400 with "File size must be less than
 * 2MB" and no code, so the sentence is all there is; a proxy in front of it
 * answers 413.
 */
function isTooLarge(status: number, serverMessage: string): boolean {
  return status === 413 || (status === 400 && serverMessage.startsWith('File size must be less than'));
}

function failureForStatus(status: number, serverMessage: string): GymLogoUploadFailure {
  if (isTooLarge(status, serverMessage)) {
    return 'too_large';
  }
  return status >= 500 ? 'server' : 'refused';
}

const GENERIC_FAILURE = 'Gym logo upload failed';
const TIMED_OUT = 'Gym logo upload timed out';

type UploadResponseBody = {
  success?: unknown;
  logoUrl?: unknown;
  error?: unknown;
  gym?: { uuid?: unknown; logoUrl?: unknown } | null;
};

async function readBody(response: Response): Promise<UploadResponseBody | null> {
  try {
    return (await response.json()) as UploadResponseBody;
  } catch {
    return null;
  }
}

/**
 * Upload an encoded logo for a gym and answer with the stored logo path. The
 * bearer token, its refresh and the one retry on a 401 come from
 * `authenticatedFetch`; no Content-Type is set, so the fetch layer adds the
 * multipart boundary. Like the web uploader, only this gym's matching saved
 * result counts as success. No answer within {@link GYM_LOGO_UPLOAD_TIMEOUT_MS}
 * aborts it as a `timeout`.
 */
export async function uploadGymLogo(image: UploadImage, gymUuid: string): Promise<string> {
  const formData = new FormData();
  await appendUploadImage(formData, 'logo', image);
  formData.append('gymUuid', gymUuid);

  const signal = createTimeoutSignal(GYM_LOGO_UPLOAD_TIMEOUT_MS);
  let response: Response;
  try {
    response = await authenticatedFetch(GYM_LOGO_ENDPOINT, { method: 'POST', body: formData, signal });
  } catch (error) {
    if (signal.aborted) {
      throw new GymLogoUploadError(TIMED_OUT, 'timeout');
    }
    throw error;
  }
  const body = await readBody(response);
  if (body === null && signal.aborted) {
    throw new GymLogoUploadError(TIMED_OUT, 'timeout');
  }
  if (!response.ok) {
    const serverMessage = typeof body?.error === 'string' && body.error ? body.error : GENERIC_FAILURE;
    throw new GymLogoUploadError(serverMessage, failureForStatus(response.status, serverMessage), response.status);
  }
  const savedGym = body?.gym;
  if (
    body?.success !== true ||
    typeof body.logoUrl !== 'string' ||
    !savedGym ||
    savedGym.uuid !== gymUuid ||
    savedGym.logoUrl !== body.logoUrl
  ) {
    throw new GymLogoUploadError(GENERIC_FAILURE, 'unexpected_answer');
  }
  return body.logoUrl;
}
