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

/** A refused or unreadable upload. `status` is null when the server said yes but the answer didn't add up. */
export class GymLogoUploadError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = 'GymLogoUploadError';
    this.status = status;
  }
}

const GENERIC_FAILURE = 'Gym logo upload failed';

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
 * result counts as success.
 */
export async function uploadGymLogo(image: UploadImage, gymUuid: string): Promise<string> {
  const formData = new FormData();
  await appendUploadImage(formData, 'logo', image);
  formData.append('gymUuid', gymUuid);

  const response = await authenticatedFetch(GYM_LOGO_ENDPOINT, { method: 'POST', body: formData });
  const body = await readBody(response);
  if (!response.ok) {
    const serverMessage = typeof body?.error === 'string' && body.error ? body.error : GENERIC_FAILURE;
    throw new GymLogoUploadError(serverMessage, response.status);
  }
  const savedGym = body?.gym;
  if (
    body?.success !== true ||
    typeof body.logoUrl !== 'string' ||
    !savedGym ||
    savedGym.uuid !== gymUuid ||
    savedGym.logoUrl !== body.logoUrl
  ) {
    throw new GymLogoUploadError(GENERIC_FAILURE, null);
  }
  return body.logoUrl;
}
