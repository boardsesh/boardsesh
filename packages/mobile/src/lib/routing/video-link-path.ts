// The address of one climb video: `/video?id={uuid}`.
//
// The only app route whose return path needs its query. Every other read-only
// shape is judged on its path alone and drops the query (`read-only-routes.ts`);
// this one has nothing in its path to tell one video from another. So it is
// matched on the WHOLE string, and only in exactly one form: one `id` parameter
// holding a lower-case UUID, nothing before or after it, no fragment and no
// locale prefix. `+not-found` drops the query when it strips a locale, so a
// `/es/video?id=…` would lose the video on the way anyway.
//
// Pure, with no imports, so the routing modules and the player can both use it.

/** What the server hands out as a video id: a lower-case UUID. */
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The one form the address can take. Anchored, so nothing rides along. */
const VIDEO_LINK_PATH = /^\/video\?id=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Is this a video id the server could have made? Upper case, braces or padding are not. */
export function isVideoId(value: string | null | undefined): value is string {
  return typeof value === 'string' && VIDEO_ID.test(value);
}

/** The app path of one video. */
export function videoLinkPath(id: string): string {
  return `/video?id=${id}`;
}

/** The video id when `href` is exactly `/video?id={uuid}`, and null for anything else. */
export function videoIdFromLinkPath(href: string | null | undefined): string | null {
  if (typeof href !== 'string') {
    return null;
  }
  return VIDEO_LINK_PATH.exec(href)?.[1] ?? null;
}
