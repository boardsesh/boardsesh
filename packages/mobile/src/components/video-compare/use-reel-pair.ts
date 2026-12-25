import { useCallback, useEffect, useRef, useState } from 'react';
import { comparePickFailed, type ComparePickFailure } from '@boardsesh/analytics';
import { SIDES, type Side } from '@boardsesh/video-compare';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import type { ComparedClimb, Comparison } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import { usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { pickVideos } from './pick-videos';

/** A reel on a climb's beta shelf, to put beside the climber's own try. */
export type ReelToCompare = {
  climb: ComparedClimb;
  /** The reel's own page. */
  link: string;
  /** Who posted it, as "@name". */
  name: string | null;
};

export type KeptPair = { comparison: Comparison; restored: boolean };

type Failure = { at: Side | 'both'; reason: ComparePickFailure };

/** `a` is the climber's own try, `b` the reel. */
type Picked = Record<Side, PickedVideo | null>;
const NOTHING: Picked = { a: null, b: null };

const giveUp = (picked: Picked) => SIDES.forEach((side) => picked[side] && discardVideo(picked[side].uri));

/** The two videos behind "Compare with this reel". Each is picked on its own, so we know whose is whose. */
export function useReelPair(reel: ReelToCompare, owner: string, onKept: (kept: KeptPair) => void) {
  const [picked, setPicked] = useState(NOTHING);
  const [busy, setBusy] = useState<Side | 'both' | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [account] = useState(captureAuthCredentialGeneration);
  const files = useRef(NOTHING);
  const working = useRef(false);
  /** Which opening of the sheet this is. Null once it is gone. */
  const shown = useRef<ReelToCompare | null>(null);
  const hold = useCallback((next: Picked) => {
    files.current = next;
    setPicked(next);
  }, []);
  // Every opening brings its own `reel`, and one can come before the last has slid away.
  useEffect(() => {
    shown.current = reel;
    return () => {
      shown.current = null;
      giveUp(files.current);
      hold(NOTHING);
      setFailure(null);
    };
  }, [reel, hold]);

  const run = useCallback(
    async (what: Side | 'both', work: () => Promise<ComparePickFailure | null>) => {
      if (working.current) {
        return;
      }
      working.current = true;
      setBusy(what);
      setFailure(null);
      const failed = await work().catch((error: unknown): ComparePickFailure => {
        reportError(error);
        return 'error';
      });
      working.current = false;
      setBusy(null);
      if (failed) {
        if (shown.current === reel) {
          setFailure({ at: what, reason: failed });
        }
        const event = comparePickFailed(failed);
        track(event.name, event.properties);
      }
    },
    [reel],
  );

  const pick = useCallback(
    (side: Side) =>
      run(side, async () => {
        // Also with null: whoever picks another is done with the first, even when the new one is no use.
        const swap = (video: PickedVideo | null) => {
          giveUp({ ...NOTHING, [side]: files.current[side] });
          hold({ ...files.current, [side]: video });
        };
        const [asset] = await pickVideos(1, { isWanted: () => shown.current === reel }).catch((error: unknown) => {
          if (shown.current === reel) {
            swap(null);
          }
          throw error;
        });
        if (!asset) {
          return null;
        }
        const video = usableVideo(asset);
        const wanted = shown.current === reel;
        if (!video || !wanted) {
          discardVideo(asset.uri);
        }
        if (wanted) {
          swap(video);
        }
        return video ? null : 'unreadable';
      }),
    [run, hold, reel],
  );

  const compare = useCallback(
    () =>
      run('both', async () => {
        const pair = files.current;
        const { a, b } = pair;
        if (!a || !b || !isAuthCredentialGenerationCurrent(account)) {
          return null;
        }
        // The comparison's from here, so a sheet that goes away meanwhile doesn't delete them halfway.
        files.current = NOTHING;
        try {
          const { climb, link, name } = reel;
          const other = { kind: 'climber', name, reel: link } as const;
          const stillWanted = () => isAuthCredentialGenerationCurrent(account);
          const kept = await keepPair({ owner, climb, picked: [a, b], other, stillWanted });
          if (!kept) {
            giveUp(pair);
            hold(NOTHING);
          } else if (shown.current === reel) {
            onKept(kept);
          }
        } catch (error) {
          // Saving moves the files one by one, so both have to be picked again.
          giveUp(pair);
          hold(NOTHING);
          throw error;
        }
        return null;
      }),
    [run, hold, account, owner, reel, onKept],
  );
  return { picked, busy, failure, pick, compare };
}
