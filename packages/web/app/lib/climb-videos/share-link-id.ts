import { isVideoId } from '@boardsesh/video-links';

/** The id of `/video?id=<uuid>`: exactly one `id`, a lower-case UUID, or null. Other params ride along unread. */
export function videoIdFromSearch(search: string): string | null {
  const ids = new URLSearchParams(search).getAll('id');
  return ids.length === 1 && isVideoId(ids[0]) ? ids[0] : null;
}
