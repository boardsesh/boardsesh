import { useCallback } from 'react';
import type { ClimbVideoPostingStop } from '../video-post/climb-video-report-requests';
import { useVideoDecisions } from './use-video-review';

type Climber = ClimbVideoPostingStop['climber'];
type Change<Item> = (next: (items: readonly Item[]) => readonly Item[]) => void;

/**
 * Stops somebody posting videos or lets them again, from a queue that is not the videos' own. The cards about
 * them say so. `climberIdOf` is who a card is about: keep it stable. Resolves why it did not work, or null.
 */
export function useSetPosting<Item extends { postingStopped: boolean }>(
  change: Change<Item>,
  climberIdOf: (item: Item) => string,
) {
  const { setPosting: setVideoPosting } = useVideoDecisions();
  return useCallback(
    async (climber: Climber, allowed: boolean) => {
      const trouble = await setVideoPosting(climber, allowed);
      if (trouble === null) {
        change((items) =>
          items.map((item) => (climberIdOf(item) === climber.id ? { ...item, postingStopped: !allowed } : item)),
        );
      }
      return trouble;
    },
    [setVideoPosting, change, climberIdOf],
  );
}
