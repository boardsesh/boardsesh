import { isLocalDevelopment } from '@boardsesh/db/client/config';
import { MAX_AVATAR_URL_LENGTH } from '../validation/schemas/primitives';
import { storedImagePath } from './stored-image-path';

const STORED_AVATAR_PATH = /^\/static\/avatars\/[A-Za-z0-9._-]+$/;

export function buildStaticAvatarUrl(fileName: string, version: string): string {
  return `/static/avatars/${fileName}?v=${encodeURIComponent(version)}`;
}

/**
 * Google's photo hosts, `lh3` and its siblings, where the `picture` of a Google
 * sign-in lives. Google serves its other shared pictures there too, so this says
 * where an address goes, not that it is a profile photo.
 */
export function isGoogleProfilePhotoHost(hostname: string): boolean {
  return /^lh\d+\.googleusercontent\.com$/.test(hostname);
}

/**
 * The address to save for the picture a climber asks for, or null when a
 * profile can't take it. It takes an avatar we store, and a picture on Google's
 * photo hosts. Those are all there is to give: the apps send back what the
 * upload returned, Apple shares no picture, and Facebook sign-in is off.
 *
 * Returned as this parser read it, never as typed: parsers disagree on odd
 * spellings, and everybody who opens the profile loads this address. Reading can
 * make it longer, so the length is checked on what would be saved.
 */
export function acceptedAvatarUrl(requested: string, mediaBaseUrl: string | null): string | null {
  if (!URL.canParse(requested)) {
    return null;
  }
  const url = new URL(requested);
  if (url.username || url.password || url.href.length > MAX_AVATAR_URL_LENGTH) {
    return null;
  }
  if (STORED_AVATAR_PATH.test(storedImagePath(url.href, mediaBaseUrl) ?? '')) {
    return url.href;
  }
  // A phone reaches a local backend at whatever address that computer has today.
  if (isLocalDevelopment() && STORED_AVATAR_PATH.test(url.pathname)) {
    return url.href;
  }
  return url.protocol === 'https:' && !url.port && isGoogleProfilePhotoHost(url.hostname) ? url.href : null;
}
