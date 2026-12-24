import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { isSameOther } from '../../lib/video-compare/comparison';
import { useReportRoutePlayerBusy } from '../play-drawer/route-player-handoff';
import { openCompare } from './open-compare';
import { trackOpened } from './track-opened';
import { useCompareReelSheet } from './use-compare-reel-sheet';
import { useCompareTriesOn } from './use-compare-tries-on';
import { savedComparisons } from './use-comparisons';
import type { ReelToCompare } from './use-reel-pair';

const CompareReelContext = createContext<((reel: ReelToCompare) => void) | null>(null);

/** Compares a reel with the climber's own try. Null where that is not on offer. */
export const useCompareReel = () => useContext(CompareReelContext);

/**
 * Holds the sheet for the beta shelf inside it, so the climber finds it as they
 * left it when they come back from Instagram. The shelf itself goes away while
 * another climb settles, and someone in the crew can put one up meanwhile. The
 * player goes away too where it is a pane (`isPane`), as soon as the device is
 * turned or folded, so for a pane this sits around the tabs.
 */
export function CompareReelHost({ isPane = false, children }: { isPane?: boolean; children: ReactNode }) {
  const on = useCompareTriesOn() === true;
  const { userId } = useStoredUserId(on);
  const { open, sheet, isOpen } = useCompareReelSheet(userId, 'reel', openCompare);
  // Unfolding an iPhone Duo closes the player route, and the picked videos with it.
  useReportRoutePlayerBusy('compare', isOpen, !isPane);
  const compare = useMemo(() => {
    if (!on || !userId) {
      return null;
    }
    const savedOrNew = async (reel: ReelToCompare) => {
      const saved = await savedComparisons(userId).catch(() => []);
      const last = saved.find(
        ({ comparison: { climb, other }, playable }) =>
          playable &&
          isSameOther(other, { kind: 'climber', name: reel.name, reel: reel.link }) &&
          climb.uuid === reel.climb.uuid &&
          climb.boardName === reel.climb.boardName,
      )?.comparison;
      if (last) {
        trackOpened('reel', 'saved', last);
        openCompare(last.id, false);
      } else {
        open(reel);
      }
    };
    return (reel: ReelToCompare) => void savedOrNew(reel);
  }, [on, userId, open]);
  return (
    <CompareReelContext value={compare}>
      {children}
      {sheet}
    </CompareReelContext>
  );
}
