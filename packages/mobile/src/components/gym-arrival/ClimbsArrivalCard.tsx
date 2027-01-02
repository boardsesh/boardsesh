import { memo } from 'react';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useIsClimbsTouched } from '../../lib/gym-arrival/arrival-climbs-visit';
import { useArrival } from '../../lib/gym-arrival/arrival-store';
import { useSetting } from '../../settings';
import { ArrivalCard } from './ArrivalCard';
import { ArrivalCardFrame } from './ArrivalCardFrame';
import { useShownArrival } from './use-shown-arrival';

/**
 * The same card above the Climbs list, for a list that is in use by the time the
 * app knows: what is on it is not taken away under the climber. While the list is
 * untouched this waits, because then the board may be about to change by itself
 * (use-arrival-on-climbs.ts).
 */
export const ClimbsArrivalCard = memo(function ClimbsArrivalCard({ isListAtTop }: { isListAtTop: () => boolean }) {
  const userId = useViewerUserId();
  const found = useArrival(userId);
  const isTouched = useIsClimbsTouched();
  const isScreenReaderOn = useScreenReaderEnabled();
  const [switchesByItself] = useSetting('switchBoardsAtGyms');
  const mayStillSwitch = found?.outcome === 'switch' && switchesByItself && !isScreenReaderOn;
  const isDue = found !== null && (isTouched || (found.settled && !mayStillSwitch));
  const { arrival, takeDown } = useShownArrival(userId, isDue ? found : null, isListAtTop);
  return arrival === null ? null : (
    <ArrivalCardFrame place="climbs">
      <ArrivalCard arrival={arrival} surface="climbs_card" onAnswered={takeDown} />
    </ArrivalCardFrame>
  );
});
