import { useCallback, useMemo } from 'react';
import type { CompareSurface } from '@boardsesh/analytics';
import type { ComparedClimb, ComparedWith } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import { useGetVideo, type GetVideo } from '../climb-videos/use-get-video';
import { trackOpened } from './track-opened';
import { usePickTry } from './use-pick-try';

/** A video that was posted here, to put beside a try from the climber's own photos. */
export type HostedToCompare = {
  id: string;
  climb: ComparedClimb;
  seconds: number;
  width: number;
  height: number;
  /** Whose it is. `try` for one of their own. */
  other: ComparedWith;
  /** When launched from My attempts the video already has a home. The player resolves its ID later. */
  borrowed?: PickedVideo & { attempt: NonNullable<PickedVideo['attempt']> };
};

type CompareHosted = Pick<GetVideo, 'isGetting' | 'cancel'> & { start: (hosted: HostedToCompare) => void };

/**
 * Picks a try and downloads the video meanwhile, then opens the two. The download goes in Compare's own folder,
 * like a reel they saved. Somebody else's is only to watch: `other` says whose it is, and that such a pair stays here.
 */
export function useCompareHosted(
  owner: string | undefined,
  generation: number,
  surface: CompareSurface,
  onReady: (id: string, lineUp: boolean) => void,
): CompareHosted {
  const pickTry = usePickTry();
  const { isGetting, cancel, get } = useGetVideo(generation);

  const start = useCallback(
    async ({ id, climb, seconds, width, height, other, borrowed }: HostedToCompare) => {
      if (!owner || isGetting) {
        return;
      }
      const getMine = () => (borrowed ? Promise.resolve(borrowed) : pickTry());
      const releaseMine = (mine: PickedVideo) => {
        if (!mine.attempt) {
          discardVideo(mine.uri);
        }
      };
      let picked: Promise<PickedVideo | null> | null = getMine();
      const answered = picked.then((mine) => {
        if (!mine) {
          cancel();
        }
      });
      await get(
        id,
        async (file, stillWanted) => {
          picked ??= getMine();
          const mine = await picked;
          if (!mine) {
            file.release(false);
            return;
          }
          // Saving moves the files one by one, so if it fails both have to come again.
          picked = null;
          try {
            const theirs = { uri: file.uri, seconds, width, height, bytes: file.bytes };
            const kept = await keepPair({ owner, climb, picked: [mine, theirs], other, stillWanted });
            if (!kept) {
              releaseMine(mine);
              return;
            }
            const { comparison, restored } = kept;
            if (!borrowed) {
              trackOpened(surface, restored ? 'restored' : 'new', comparison);
            }
            onReady(comparison.id, comparison.moves.length === 0);
          } catch (error) {
            releaseMine(mine);
            throw borrowed ? new Error('Could not save the comparison') : error;
          } finally {
            file.release(false);
          }
        },
        answered,
      );
      // They stopped the download, or it never came.
      const unused = await picked;
      if (unused) {
        releaseMine(unused);
      }
    },
    [owner, isGetting, pickTry, cancel, get, surface, onReady],
  );
  return useMemo(
    () => ({ isGetting, cancel, start: (hosted: HostedToCompare) => void start(hosted) }),
    [isGetting, cancel, start],
  );
}
