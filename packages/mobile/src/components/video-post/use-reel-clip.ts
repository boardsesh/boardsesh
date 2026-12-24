import { useCallback, useEffect, useRef, useState } from 'react';
import type { VideoEdit } from '@boardsesh/video-edit';
import { cutVideo } from '../../../modules/video-cut/src';
import { copyClipForSharing, releaseClip } from '../../lib/temporary-share-image';
import { keptVideos } from '../../lib/video-post/kept-videos';

/** Makes the copy with everything from the editor on it, and gives back its file. */
export type DrawClip = (
  sourceUri: string,
  options: { signal: AbortSignal; onProgress: (fraction: number) => void },
) => Promise<string>;

type ReelClipSource = {
  /** The picker's file, in the cache. It stays for as long as the screen does. */
  pickedUri: string;
  /** The queue's own copy, for when the phone has cleared the cache. */
  keptUri: string | null;
  edit: VideoEdit;
  /** The account that posts. Whatever is made here never outlives its sign-out. */
  generation: number;
  draw: DrawClip | null;
};
/** `drawn` has the stickers in it, `cut` only the part that is kept, and `whole` is the file as it was picked. */
export type ReelClipKind = 'drawn' | 'cut' | 'whole';
type Made = { kind: ReelClipKind; uri: string; release: (handedOver: boolean) => void };

/** The file that Instagram gets, and its clean-up. */
export function useReelClip({ pickedUri, keptUri, edit, generation, draw }: ReelClipSource) {
  // Made once and used again for "Open Instagram again".
  const made = useRef<Made | null>(null);
  /** Android's Instagram can still be reading it. */
  const wasHandedOver = useRef(false);
  /** How far a drawn copy is. Null when none is being made. */
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(
    () => () => {
      made.current?.release(wasHandedOver.current);
      made.current = null;
    },
    [],
  );

  const clipFor = useCallback(
    async (kind: ReelClipKind, signal: AbortSignal): Promise<string> => {
      if (made.current) {
        if (made.current.kind === kind && keptVideos.sizeOf(made.current.uri) !== null) {
          return made.current.uri;
        }
        // The phone cleared the cache while they were in Instagram, or they want it without the stickers now.
        made.current.release(false);
        made.current = null;
      }
      const isPickedHere = keptVideos.sizeOf(pickedUri) !== null;
      const from = isPickedHere || keptUri === null ? pickedUri : keptUri;
      if (kind === 'whole' && isPickedHere) {
        return pickedUri;
      }
      const make = async () => {
        const release = (uri: string) => (handedOver: boolean) => releaseClip(uri, generation, handedOver);
        if (kind === 'drawn') {
          if (!draw) {
            throw new Error('There is nothing to draw with');
          }
          setPercent(0);
          const onProgress = (done: number) => {
            if (!signal.aborted) {
              setPercent(Math.floor(done * 100));
            }
          };
          const uri = await draw(from, { signal, onProgress });
          return { uri, release: release(uri) };
        }
        if (kind === 'whole') {
          return copyClipForSharing(from, generation);
        }
        const { trim, muted } = edit;
        const { uri } = await cutVideo(
          { sourceUri: from, startSeconds: trim.startMs / 1000, endSeconds: trim.endMs / 1000, muted },
          { signal },
        );
        return { uri, release: release(uri) };
      };
      const copy = await make();
      if (signal.aborted) {
        copy.release(false);
        throw new Error('The screen is gone');
      }
      made.current = { kind, ...copy };
      return copy.uri;
    },
    [pickedUri, keptUri, edit, generation, draw],
  );
  const markHandedOver = useCallback(() => {
    wasHandedOver.current = true;
  }, []);
  const clearPercent = useCallback(() => setPercent(null), []);
  return { clipFor, percent, clearPercent, markHandedOver };
}
