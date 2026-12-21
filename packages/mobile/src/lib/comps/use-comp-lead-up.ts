import { useEffect, useMemo, useState } from 'react';
import { useActiveBoard } from '../graphql/use-active-board';
import { compLeadUpDismissKey, compLeadUpOf, resolveCompLeadUp, type CompLeadUp } from './comp-lead-up';
import { useCompLeadUpHidden } from './comp-lead-up-dismissals';
import { useBoardUpcomingComp } from './use-board-upcoming-comp';
import { useBoardComp } from './use-comp-snapshots';
import { useGymCompsEnabled } from './use-gym-comps-enabled';

/** The lead-up is re-read this often, so "today" turns up on the day without a reload. */
const LEAD_UP_RECHECK_MS = 60 * 1000;

export type ActiveBoardCompLeadUp = {
  leadUp: CompLeadUp;
  /** Hides it for this comp and stage, on this phone. */
  hide: () => void;
};

/**
 * The Climbs header's comp capsule for the active board: from 6 days out, on
 * the day, and while the comp is on (`resolveCompLeadUp`), until the climber
 * hides that stage. Null with the `gym-comps` flag off, with no comp, or once
 * hidden. Reads the cached `boardUpcomingComp`, and the server's clock from
 * the board's cached snapshot without opening a stream of its own: the comp
 * runtime keeps that snapshot live on comp day.
 */
export function useActiveBoardCompLeadUp(): ActiveBoardCompLeadUp | null {
  const enabled = useGymCompsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const boardUuid = enabled ? (activeBoard?.uuid ?? null) : null;
  const upcoming = useBoardUpcomingComp(boardUuid, { enabled });
  const { serverNow } = useBoardComp(boardUuid, { enabled: false });
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    setNow(serverNow());
    if (!upcoming) {
      return undefined;
    }
    const timer = setInterval(() => setNow(serverNow()), LEAD_UP_RECHECK_MS);
    return () => clearInterval(timer);
  }, [upcoming, serverNow]);
  // Memoised on the stage, not the clock: the capsule re-renders when the stage moves, not every minute.
  const stage = enabled ? (resolveCompLeadUp(upcoming, now)?.stage ?? null) : null;
  const leadUp = useMemo(() => (upcoming && stage ? compLeadUpOf(upcoming, stage) : null), [upcoming, stage]);
  const { hidden, hide } = useCompLeadUpHidden(leadUp ? compLeadUpDismissKey(leadUp) : null);
  return useMemo(() => (leadUp && !hidden ? { leadUp, hide } : null), [leadUp, hidden, hide]);
}
