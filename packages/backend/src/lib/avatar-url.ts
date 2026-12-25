import { isLocalDevelopment } from '@boardsesh/db/client/config';
import { storedImagePath } from './stored-image-path';

const STORED_AVATAR_PATH = /^\/static\/avatars\/[A-Za-z0-9._-]+$/;

export function buildStaticAvatarUrl(fileName: string, version: string): string {
  return `/static/avatars/${fileName}?v=${encodeURIComponent(version)}`;
}

/** Google's profile photo hosts, `lh3` and its siblings: the `picture` of a Google sign-in. */
export function isGoogleProfilePhotoHost(hostname: string): boolean {
  return /^lh\d+\.googleusercontent\.com$/.test(hostname);
}

/**
 * The address to save for the picture a climber asks for, or null when a
 * profile can't take it. It takes an avatar we store, and a Google profile
 * photo. Those are all there is to give: the apps send back what the upload
 * returned, Apple shares no picture, and Facebook sign-in is off.
 *
 * Returned as this parser read it, never as typed: parsers disagree on odd
 * spellings, and everybody who opens the profile loads this address.
 */
export function acceptedAvatarUrl(requested: string, mediaBaseUrl: string | null): string | null {
  if (!URL.canParse(requested)) {
    return null;
  }
  const url = new URL(requested);
  if (url.username || url.password) {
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
