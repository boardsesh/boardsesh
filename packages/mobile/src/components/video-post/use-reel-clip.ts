import { useCallback, useEffect, useRef, useState } from 'react';
import { drawnLength, trimLength, type VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutResult } from '../../../modules/video-cut/src';
import { releaseClip } from '../../lib/temporary-share-image';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { cutVideoAgainWhenBack } from '../../lib/video-post/phone-copy';
import { COPY_MAX_BYTES, matchesCutLength } from '../../lib/video-post/smaller-copy';
import type { InstagramSource } from '../video-editor/instagram-source';

/** A copy that is ready sooner than this comes without words: they would be gone before anyone read them. */
const WORTH_SAYING_MS = 1_000;

/** Makes the copy with everything from the editor on it, and gives back its file. */
export type DrawClip = (
  sourceUri: string,
  edit: VideoEdit,
  options: { signal: AbortSignal; onProgress: (fraction: number) => void },
) => Promise<Pick<VideoCutResult, 'uri' | 'seconds'>>;

const cutOut: DrawClip = async (sourceUri, { trim, muted }, options) =>
  cutVideoAgainWhenBack(
    {
      sourceUri,
      startSeconds: trim.startMs / 1000,
      endSeconds: trim.endMs / 1000,
      muted,
      maxBytes: COPY_MAX_BYTES,
    },
    options,
  );

type ReelClipSource = Pick<InstagramSource, 'uri' | 'isLent' | 'isSame'> & {
  /** The account that shares. Whatever is made here never outlives its sign-out. */
  generation: number;
  draw: DrawClip;
};
/** `drawn` has the stickers and the layout in it, `cut` only the part that is kept, and `whole` is the file as it is. */
export type ReelClipKind = 'drawn' | 'cut' | 'whole';
type Made = { kind: ReelClipKind; edit: VideoEdit; uri: string; release: (handedOver: boolean) => void };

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
export function useReelClip({ uri: sourceUri, isLent, isSame, generation, draw }: ReelClipSource) {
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
    async (wanted: ReelClipKind, edit: VideoEdit, signal: AbortSignal): Promise<string> => {
      // The app may only hand over files in the cache, and nothing of theirs leaves it as it is.
      const kind = isLent && wanted === 'whole' ? 'cut' : wanted;
      const last = made.current;
      if (last?.kind === kind && last.edit === edit && keptVideos.sizeOf(last.uri) !== null) {
        return last.uri;
      }
      // The phone cleared the cache while they were in Instagram, or they want another one now.
      last?.release(wasHandedOver.current);
      made.current = null;
      const unchanged = () => (isSame ? isSame().catch(() => false) : true);
      if (keptVideos.sizeOf(sourceUri) === null || !(await unchanged())) {
        throw new Error('The approved video is unavailable');
      }
      if (kind === 'whole') {
        return sourceUri;
      }
      const make = async () => {
        // Gone as soon as the file is there: its Cancel would stop nothing while Instagram is being opened.
        const tell = (now: number | null) => {
          if (!signal.aborted) {
            setPercent(now);
          }
        };
        const { uri, seconds } = await tellHowFar(
          (onProgress) => (kind === 'cut' ? cutOut : draw)(sourceUri, edit, { signal, onProgress }),
          kind === 'cut' ? WORTH_SAYING_MS : 0,
          tell,
        ).finally(() => tell(null));
        return { uri, seconds, release: (handedOver: boolean) => releaseClip(uri, generation, handedOver) };
      };
      const copy = await make();
      // A broken exporter must never hand off or release the archive or queue's own file.
      if (copy.uri === sourceUri) {
        throw new Error('Expected a separate copy for sharing');
      }
      const expectedMs = kind === 'drawn' ? drawnLength(edit) : trimLength(edit);
      if (!matchesCutLength(copy.seconds * 1000, expectedMs)) {
        copy.release(false);
        throw new Error('The exported video length differs from the edit');
      }
      if (!(await unchanged())) {
        copy.release(false);
        throw new Error('The video changed during export');
      }
      if (signal.aborted) {
        copy.release(false);
        throw new Error('The screen is gone');
      }
      made.current = { kind, edit, ...copy };
      return copy.uri;
    },
    [sourceUri, isLent, isSame, generation, draw],
  );
  const markHandedOver = useCallback(() => {
    wasHandedOver.current = true;
  }, []);
  const clearPercent = useCallback(() => setPercent(null), []);
  return { clipFor, percent, clearPercent, markHandedOver };
}
