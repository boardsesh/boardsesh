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

/** `a` is the climber's own try, `b` the reel. */
type Picked = Record<Side, PickedVideo | null>;
const NOTHING: Picked = { a: null, b: null };

const giveUp = (picked: Picked) => SIDES.forEach((side) => picked[side] && discardVideo(picked[side].uri));

/** The two videos behind "Compare with this reel". Each is picked on its own, so we know whose is whose. */
export function useReelPair({ climb, link, name }: ReelToCompare, owner: string, onKept: (kept: KeptPair) => void) {
  const [picked, setPicked] = useState(NOTHING);
  const [busy, setBusy] = useState<Side | 'both' | null>(null);
  const [failure, setFailure] = useState<ComparePickFailure | null>(null);
  const [account] = useState(captureAuthCredentialGeneration);
  const files = useRef(NOTHING);
  const working = useRef(false);
  const here = useRef(true);
  const hold = useCallback((next: Picked) => {
    files.current = next;
    setPicked(next);
  }, []);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      giveUp(files.current);
      files.current = NOTHING;
    };
  }, []);

  const run = useCallback(async (what: Side | 'both', work: () => Promise<ComparePickFailure | null>) => {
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
    setFailure(failed);
    if (failed) {
      const event = comparePickFailed(failed);
      track(event.name, event.properties);
    }
  }, []);

  const pick = useCallback(
    (side: Side) =>
      run(side, async () => {
        const [asset] = await pickVideos(1);
        if (!asset) {
          return null;
        }
        const video = usableVideo(asset);
        if (!video || !here.current) {
          discardVideo(asset.uri);
          return video ? null : 'unreadable';
        }
        giveUp({ ...NOTHING, [side]: files.current[side] });
        hold({ ...files.current, [side]: video });
        return null;
      }),
    [run, hold],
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
          const other = { kind: 'climber', name, reel: link } as const;
          const stillWanted = () => isAuthCredentialGenerationCurrent(account);
          const kept = await keepPair({ owner, climb, picked: [a, b], other, stillWanted });
          if (!kept) {
            giveUp(pair);
            hold(NOTHING);
          } else if (here.current) {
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
    [run, hold, account, owner, climb, name, link, onKept],
  );
  return { picked, busy, failure, pick, compare };
}
