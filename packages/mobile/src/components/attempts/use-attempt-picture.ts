import type { VideoThumbnail } from 'expo-video';
import { useEffect, useState } from 'react';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openForStill } from '../../lib/climb-videos/video-still';

/** What the picture of an attempt depends on. */
export type Pictured = Pick<
  Attempt,
  'id' | 'coverMs' | 'durationMs' | 'local' | 'link' | 'version' | 'libraryItem' | 'isKept'
>;

// One temporary decoder for the visible rows. Drop queued work when a list cell is recycled.
let queue = Promise.resolve();
type Frames = WeakMap<Archive, Map<string, VideoThumbnail>>;
/** In pixels, in a list. */
const LISTED_SIDE = 192;
/** In a grid of three on a phone: an upright video of this height is as wide as such a tile, at three pixels a point. */
export const TILE_SIDE = 640;
type Kept = { frames: Frames; atMost: number };
/** A whole import, so scrolling back up never decodes again. About 4 MB. */
const listed: Kept = { frames: new WeakMap(), atMost: 50 };
/** What is on screen and a little around it, however long the import is. About 22 MB, as one is almost 1 MB. */
const tiled: Kept = { frames: new WeakMap(), atMost: 24 };
/** For a whole page, and one page shows at a time. */
const paged: Kept = { frames: new WeakMap(), atMost: 1 };
function keptFor(side: number): Kept {
  if (side <= LISTED_SIDE) {
    return listed;
  }
  return side <= TILE_SIDE ? tiled : paged;
}
function remember(archive: Archive, key: string, frame: VideoThumbnail, { frames: kept, atMost }: Kept) {
  const frames = kept.get(archive) ?? new Map<string, VideoThumbnail>();
  frames.set(key, frame);
  const oldest = frames.keys().next().value;
  if (frames.size > atMost && oldest !== undefined) {
    frames.delete(oldest);
  }
  kept.set(archive, frames);
}

/** The picture that is stored for a linked video, which also shows while the video itself is out of reach. */
type LinkedStill = Pick<Attempt, 'libraryItem'> & { uri: string };
const linkStills = new WeakMap<Archive, Map<string, LinkedStill>>();
function useLinkStill(archive: Archive, { id, coverMs, link, version, libraryItem, isKept }: Pictured): string | null {
  const key = [id, coverMs, version].join(':');
  const known = linkStills.get(archive)?.get(key) ?? null;
  const [read, setRead] = useState<LinkedStill & { archive: Archive; key: string }>();
  const isLinked = link !== undefined && !isKept;
  useEffect(() => {
    if (!isLinked) {
      return;
    }
    let isHere = true;
    void archive.links.stills.get(id, coverMs).then(
      (uri) => {
        if (uri === null || !archive.current()) {
          return;
        }
        const stills = linkStills.get(archive) ?? new Map<string, LinkedStill>();
        linkStills.set(archive, stills.set(key, { uri, libraryItem }));
        if (isHere) {
          setRead({ archive, key, uri, libraryItem });
        }
      },
      () => {},
    );
    return () => {
      isHere = false;
    };
    // Once the video is back within reach there can be a picture where there was none.
  }, [archive, isLinked, link, id, coverMs, key, libraryItem]);
  if (!isLinked) {
    return null;
  }
  const still = read?.archive === archive && read.key === key ? read : known;
  if (!still || !(libraryItem === still.libraryItem || libraryItem?.matches(still.libraryItem))) {
    return null;
  }
  return still.uri;
}

/**
 * The picture of an attempt. Null until there is one. It is the climber's own, so never keep it in a cache on the
 * disk. A file in Boardsesh needs a decoder for it: without `mayDecode` it only has the picture that is known already.
 */
export function useAttemptPicture(
  archive: Archive,
  attempt: Pictured,
  mayDecode = true,
  longestSide = LISTED_SIDE,
): { key: string; source: { uri: string } | VideoThumbnail | null } {
  const { id, coverMs, durationMs, link } = attempt;
  const local = attempt.local && (link === undefined || !!attempt.isKept);
  const linkStill = useLinkStill(archive, attempt);
  const listedKey = [id, coverMs, attempt.libraryItem?.copyRevision].join(':');
  const kept = keptFor(longestSide);
  const key = kept === listed ? listedKey : `${listedKey}:${longestSide}`;
  const [read, setRead] = useState<{ archive: Archive; key: string; frame: VideoThumbnail }>();
  useEffect(() => {
    let current = true;
    if (local && mayDecode && !kept.frames.get(archive)?.has(key)) {
      queue = queue
        .then(async () => {
          if (!current || !archive.current()) {
            return;
          }
          const uri = archive.uri(id);
          if (!uri) {
            return;
          }
          const frame =
            kept.frames.get(archive)?.get(key) ??
            (await openForStill(uri, async (player) => {
              const at = Math.max(0, Math.min(coverMs, durationMs - 40)) / 1000;
              const [image] = await player.generateThumbnailsAsync([at], {
                maxWidth: longestSide,
                maxHeight: longestSide,
              });
              return image;
            }));
          if (frame && current && archive.current()) {
            remember(archive, key, frame, kept);
            setRead({ archive, key, frame });
          }
        })
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, [archive, id, key, coverMs, durationMs, local, mayDecode, longestSide, kept]);
  // The one from the list, until the larger one is there.
  const known = kept.frames.get(archive)?.get(key) ?? listed.frames.get(archive)?.get(listedKey);
  const frame = read?.archive === archive && key === read.key ? read.frame : known;
  if (linkStill !== null) {
    return { key, source: { uri: linkStill } };
  }
  return { key, source: (local && frame) || null };
}
