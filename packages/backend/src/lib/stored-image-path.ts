import { ALLOWED_IMAGE_SIZES } from '@boardsesh/shared-schema';
import { backendPublicUrl } from '../utils/public-urls';

const RESIZED_IMAGE_SUFFIX = new RegExp(`@(?:${ALLOWED_IMAGE_SIZES.join('|')})\\.jpg$`);

/**
 * The `/static/…` path of an image we store, or null for an address that is not
 * ours. The backend's own addresses and the media bucket's both spell the same
 * objects, and a resized copy counts as its original.
 */
export function storedImagePath(storedUrl: string, mediaBaseUrl: string | null): string | null {
  if (storedUrl.startsWith('/static/')) {
    return storedUrl;
  }
  try {
    const parsed = new URL(storedUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    for (const base of ['https://api.boardsesh.com', 'https://ws.boardsesh.com', backendPublicUrl()]) {
      const backend = new URL(base);
      const prefix = backend.pathname.replace(/\/+$/, '');
      if (parsed.origin === backend.origin && parsed.pathname.startsWith(`${prefix}/static/`)) {
        return parsed.pathname.slice(prefix.length).replace(RESIZED_IMAGE_SUFFIX, '');
      }
    }
    if (mediaBaseUrl) {
      const media = new URL(mediaBaseUrl);
      const prefix = `${media.pathname.replace(/\/+$/, '')}/`;
      if (parsed.origin === media.origin && parsed.pathname.startsWith(prefix)) {
        return `/static/${parsed.pathname.slice(prefix.length)}`.replace(RESIZED_IMAGE_SUFFIX, '');
      }
    }
  } catch {
    return null;
  }
  return null;
}
