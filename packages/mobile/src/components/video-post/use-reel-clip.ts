import { useCallback, useEffect, useRef, useState } from 'react';
import { drawnLength, trimLength, type VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutResult, VideoFrame } from '../../../modules/video-cut/src';
import { copyClipForSharing, releaseClip } from '../../lib/temporary-share-image';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { cutVideoAgainWhenBack } from '../../lib/video-post/phone-copy';
import type { PostView } from '../../lib/video-post/post-views';
import { COPY_MAX_BYTES, matchesCutLength } from '../../lib/video-post/smaller-copy';

/** A copy that is ready sooner than this comes without words: they would be gone before anyone read them. */
const WORTH_SAYING_MS = 1_000;

/** Makes the copy with everything from the editor on it, and gives back its file. `edit` is the one for that source. */
export type DrawClip = (
  sourceUri: string,
  edit: VideoEdit,
  options: { signal: AbortSignal; onProgress: (fraction: number) => void },
) => Promise<Pick<VideoCutResult, 'uri' | 'seconds'>>;

const cutOut =
  (frame: VideoFrame | null): DrawClip =>
  async (sourceUri, { trim, muted }, options) => {
    const kept = { startSeconds: trim.startMs / 1000, endSeconds: trim.endMs / 1000, muted };
    return cutVideoAgainWhenBack({ sourceUri, ...kept, maxBytes: COPY_MAX_BYTES, ...(frame && { frame }) }, options);
  };

/** Their edit, for the queue's own file. A cropped one has nothing left to crop, and can't show all of the clip. */
function editOfKept(edit: VideoEdit, { trim, coverAtMs }: VideoEdit, isLaidOutAgain: boolean): VideoEdit {
  const fitting = { ...edit, trim, coverAtMs };
  if (!isLaidOutAgain) {
    return fitting;
  }
  if (edit.layout?.fit === 'fit') {
    throw new Error('Only the cropped video is left');
  }
  return { ...fitting, layout: { fit: 'fill', focusX: 0.5, focusY: 0.5 } };
}

/** The queue's own copy. Of a large video that is only the part that was kept, so it has its own trim. */
export type KeptClip = Pick<PostView, 'uri' | 'edit' | 'isCut' | 'clipMs'>;

type ReelClipSource = {
  /** The picker's file, in the cache. It stays for as long as the screen does. */
  pickedUri: string;
  isSame?: () => Promise<boolean>;
  /** The cut that went up, when this phone made one. Any other is for when the phone has cleared the cache. */
  kept: KeptClip | null;
  frame?: VideoFrame | null;
  edit: VideoEdit;
  /** The account that posts. Whatever is made here never outlives its sign-out. */
  generation: number;
  draw: DrawClip | null;
};
/** `drawn` has the stickers in it, `cut` only the part that is kept, and `whole` is the file as it was picked. */
export type ReelClipKind = 'drawn' | 'cut' | 'whole';
type Made = { kind: ReelClipKind; uri: string; release: (handedOver: boolean) => void };

/** Tells how far `make` is, in whole percents, from `fromMs` on. Never tells a thing about one that is over by then. */
async function tellHowFar<Copy>(
  make: (onProgress: (done: number) => void) => Promise<Copy>,
  fromMs: number,
  tell: (percent: number) => void,
): Promise<Copy> {
  let percent = 0;
  let isTold = fromMs === 0;
  const say = () => {
    if (isTold) {
      tell(percent);
    }
  };
  say();
  const slow = setTimeout(() => {
    isTold = true;
    say();
  }, fromMs);
  try {
    return await make((done) => {
      percent = Math.floor(done * 100);
      say();
    });
  } finally {
    clearTimeout(slow);
  }
}

/** The file that Instagram gets, and its clean-up. */
export function useReelClip({ pickedUri, isSame, kept, frame = null, edit, generation, draw }: ReelClipSource) {
  // Made once and used again for "Open Instagram again".
  const made = useRef<Made | null>(null);
  /** Android's Instagram can still be reading it. */
  const wasHandedOver = useRef(false);
  /** How far the copy is. Null when none is being made, or for less than a moment. */
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(
    () => () => {
      made.current?.release(wasHandedOver.current);
      made.current = null;
    },
    [],
  );

  const clipFor = useCallback(
    async (wanted: ReelClipKind, signal: AbortSignal): Promise<string> => {
      // The file as it was picked shows more than what was posted.
      const kind = wanted === 'whole' && frame ? 'cut' : wanted;
      if (made.current) {
        if (made.current.kind === kind && keptVideos.sizeOf(made.current.uri) !== null) {
          return made.current.uri;
        }
        // The phone cleared the cache while they were in Instagram, or they want it without the stickers now.
        made.current.release(false);
        made.current = null;
      }
      const unchanged = () => (isSame ? isSame().catch(() => false) : true);
      const isPickedHere = !!pickedUri && keptVideos.sizeOf(pickedUri) !== null && (await unchanged());
      // An older queued export may have ended early. Recut from the approved original when possible.
      // Use file duration because the editor caps its timeline at one minute.
      const usable = kept?.isCut && !matchesCutLength(kept.clipMs, trimLength(edit)) ? null : kept;
      if (!isPickedHere && !usable) {
        throw new Error('The approved video is unavailable');
      }
      const from =
        isPickedHere || usable === null ? { uri: pickedUri, edit, frame } : { ...usable, frame: null, isKept: true };
      if (kind === 'whole' && isPickedHere) {
        return pickedUri;
      }
      let usedOriginal = false;
      const make = async () => {
        if (kind === 'whole') {
          return copyClipForSharing(from.uri, generation);
        }
        if (kind === 'cut' && usable?.isCut) {
          // What went up is this very cut. Instagram gets a copy of it: the app may only hand over files in the
          // cache, and the queue deletes its own when it is done with it. Once that is gone, it is cut again.
          const same = await copyClipForSharing(usable.uri, generation).catch(() => null);
          if (same) {
            return same;
          }
        }
        usedOriginal = isPickedHere;
        const copyIt = kind === 'cut' ? cutOut(from.frame) : draw;
        if (!copyIt) {
          throw new Error('There is nothing to draw with');
        }
        // The queue knows nothing of what is only for Instagram.
        const fitting = 'isKept' in from ? editOfKept(edit, from.edit, kind === 'drawn' && frame !== null) : edit;
        // Gone as soon as the file is there: its Cancel would stop nothing while Instagram is being opened.
        const tell = (now: number | null) => {
          if (!signal.aborted) {
            setPercent(now);
          }
        };
        const { uri, seconds } = await tellHowFar(
          (onProgress) => copyIt(from.uri, fitting, { signal, onProgress }),
          kind === 'cut' ? WORTH_SAYING_MS : 0,
          tell,
        ).finally(() => tell(null));
        return { uri, seconds, release: (handedOver: boolean) => releaseClip(uri, generation, handedOver) };
      };
      const copy = await make();
      // A broken exporter must never hand off or release the archive or queue's own file.
      if (copy.uri === pickedUri || copy.uri === kept?.uri) {
        throw new Error('Expected a separate copy for sharing');
      }
      const expectedMs = kind === 'drawn' ? drawnLength(edit) : trimLength(edit);
      if ('seconds' in copy && !matchesCutLength(copy.seconds * 1000, expectedMs)) {
        copy.release(false);
        throw new Error('The exported video length differs from the edit');
      }
      if (usedOriginal && !(await unchanged())) {
        copy.release(false);
        throw new Error('The video changed during export');
      }
      if (signal.aborted) {
        copy.release(false);
        throw new Error('The screen is gone');
      }
      made.current = { kind, ...copy };
      return copy.uri;
    },
    [pickedUri, isSame, kept, frame, edit, generation, draw],
  );
  const markHandedOver = useCallback(() => {
    wasHandedOver.current = true;
  }, []);
  const clearPercent = useCallback(() => setPercent(null), []);
  return { clipFor, percent, clearPercent, markHandedOver };
}
