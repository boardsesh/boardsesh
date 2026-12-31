// What a climb video's id looks like, for the clients that read one from an address before asking
// the server about it: the app's `/video?id=` route and www's `/video` page.

/** What the server hands out as a video id: a lower-case UUID. */
const VIDEO_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Is this a video id the server could have made? Upper case, braces or padding are not. */
export function isVideoId(value: string | null | undefined): value is string {
  return typeof value === 'string' && VIDEO_ID.test(value);
}
