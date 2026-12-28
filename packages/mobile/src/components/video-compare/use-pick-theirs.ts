import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import type { Comparison } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { useConfirm } from '../../providers/dialog-provider';
import { pickBeside } from './pick-beside';
import { usePickTry } from './use-pick-try';

/**
 * Asks again for the other climber's video of a pair that has theirs from the phone's photos. The climber's own side
 * stays. `pick` is null for every other pair: those have a reel, a posted video or two tries to go back to.
 */
export function usePickTheirs(
  { owner, climb, other, videos: { a } }: Comparison,
  generation: number,
  onReady: (id: string, lineUp: boolean) => void,
) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const pickTheirs = usePickTry();
  const [isPicking, setPicking] = useState(false);
  const busy = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const { attempt } = a;
  const isPicked = other.kind === 'climber' && !other.video && !other.reel;

  const pick = useCallback(async () => {
    if (busy.current || !attempt) {
      return;
    }
    busy.current = true;
    const { seconds, width, height, bytes } = a;
    const mine = { uri: '', attempt, seconds, width, height, bytes };
    const stillWanted = () => isAuthCredentialGenerationCurrent(generation);
    /** Copying a large one takes a while. Once they closed the page, nobody would see what it was for. */
    const pickHere = async () => {
      const theirs = await pickTheirs();
      if (theirs && !here.current) {
        discardVideo(theirs.uri);
        return null;
      }
      return theirs;
    };
    let again = true;
    while (again) {
      again = false;
      setPicking(true);
      try {
        const kept = await pickBeside({ owner, climb, mine, pickTheirs: pickHere, stillWanted });
        if (kept && stillWanted()) {
          onReady(kept.comparison.id, kept.comparison.moves.length === 0);
        }
      } catch {
        // Without what it says itself: it can have the name of a private file in it.
        reportError(new Error('Could not save the comparison'));
        // A dialog, because Compare covers the app's own messages on iOS.
        again =
          here.current &&
          (await confirm({
            title: t('offer.failed'),
            message: t('offer.failedBody'),
            confirmLabel: common('actions.retry'),
            cancelLabel: common('actions.cancel'),
          })) &&
          stillWanted();
      }
    }
    setPicking(false);
    busy.current = false;
  }, [a, attempt, owner, climb, generation, pickTheirs, onReady, confirm, t, common]);

  return { isPicking, pick: isPicked && attempt ? pick : null };
}
