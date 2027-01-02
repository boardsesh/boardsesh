import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { useArrival, type Arrival } from '../../lib/gym-arrival/arrival-store';
import { useShownArrival } from './use-shown-arrival';

/** The finding whose card is at the top of Home. The card itself, the notices under it and Climb all go by it. */
export function useHomeArrival(): Arrival | null {
  const userId = useViewerUserId();
  return useShownArrival(userId, useArrival(userId)).arrival;
}
