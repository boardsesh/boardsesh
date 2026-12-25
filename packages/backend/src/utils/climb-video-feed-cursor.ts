/**
 * Cursor for `climbVideoFeed`: what is left of the order that was made for the first page.
 *
 * A position in the order ("after this video") would not hold. The order goes by what a
 * climber watched, logged and follows and by the grades of climbs, and all of that can
 * change while they scroll. So the cursor is the rest of the list itself, at most 200
 * videos in about 4,500 characters, and it gets shorter with every page.
 *
 * | Bytes | What |
 * |---|---|
 * | 1 | Version of this format |
 * | 8 | Who and which board it was made for, as a hash |
 * | 17 for each video | Its reason, as a place in `REASONS`, and its id |
 *
 * It is not signed: it gives no access, because every page asks again which of these
 * videos this viewer may watch. The decoder is strict all the same, since the ids end up
 * in a query.
 */
import { createHash } from 'node:crypto';
import type { ClimbVideoFeedReason } from '@boardsesh/shared-schema/generated';
import { MOST_RANKED, type FeedScope, type RankedVideo } from '../services/climb-video-feed/ranker';

const VERSION = 1;
const HEADER = 9;
const ENTRY = 17;
/** Only ever add at the end: phones hold cursors with these numbers in them. */
const REASONS: readonly ClimbVideoFeedReason[] = ['TRIED', 'FOLLOWED', 'YOUR_LEVEL', 'YOUR_LAYOUT', 'YOUR_BOARD_TYPE'];

function headerFor({ boardName, layoutId, angle, viewerId }: FeedScope): Buffer {
  const hash = createHash('sha256').update(JSON.stringify([boardName, layoutId, angle, viewerId]));
  return Buffer.concat([Buffer.of(VERSION), hash.digest().subarray(0, HEADER - 1)]);
}

export function encodeFeedCursor(scope: FeedScope, rest: RankedVideo[]): string {
  const entries = rest.flatMap(({ id, reason }) => [
    Buffer.of(REASONS.indexOf(reason)),
    Buffer.from(id.replaceAll('-', ''), 'hex'),
  ]);
  return Buffer.concat([headerFor(scope), ...entries]).toString('base64url');
}

/** Null for anything but a cursor that was made for this viewer and this board. */
export function decodeFeedCursor(scope: FeedScope, cursor: string): RankedVideo[] | null {
  const bytes = Buffer.from(cursor, 'base64url');
  const count = (bytes.length - HEADER) / ENTRY;
  const isWhole = Number.isInteger(count) && count >= 1 && count <= MOST_RANKED;
  // Buffer skips what is no base64url, so look at what comes back out.
  if (!isWhole || bytes.toString('base64url') !== cursor || !bytes.subarray(0, HEADER).equals(headerFor(scope))) {
    return null;
  }
  const rest = Array.from({ length: count }, (_, place) => {
    const entry = bytes.subarray(HEADER + place * ENTRY, HEADER + (place + 1) * ENTRY);
    const id = entry.toString('hex', 1).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    return { id, reason: REASONS[entry[0]] };
  });
  return rest.every(({ reason }) => reason !== undefined) ? rest : null;
}
