import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { ArrivalUndoBar } from '../../components/gym-arrival/ArrivalUndoBar';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';
import { canScanForBoards } from '../ble/read-silent-scan-permission';
import { useGymArrivalEnabled } from './gym-arrival-flags';
import { useArrivalActions } from './use-arrival-actions';
import { useArrivalLink, useArrivalSession } from './use-arrival-gates';
import { useArrivalOnClimbs } from './use-arrival-on-climbs';
import { useArrivalScan } from './use-arrival-scan';

/**
 * Notices when a signed-in climber opens the app at a board that isn't their
 * active one, and puts them on it as they open Climbs (docs/product/gym-arrival.md).
 * Draws only the Undo bar. A kill switch,
 * signing out, or no radio to scan with unmounts the scan altogether, which
 * also stops one that is running and takes down what it found. So does another
 * account: what a scan finds belongs to one climber, so it waits to know who.
 */
export function ArrivalRuntime() {
  const enabled = useGymArrivalEnabled();
  const flagsResolved = useFeatureFlagsResolved();
  const launchReady = useLaunchReady();
  const { isAuthenticated } = useAuth();
  const userId = useViewerUserId();
  const mayScan = enabled && flagsResolved && launchReady && isAuthenticated && canScanForBoards();
  return mayScan && userId !== null ? <ArrivalScan key={userId} userId={userId} /> : null;
}

function ArrivalScan({ userId }: { userId: string }) {
  const session = useArrivalSession();
  const link = useArrivalLink();
  // First, so an opening has unsettled an old finding before anything may act on it.
  useArrivalScan(userId);
  const { undo } = useArrivalActions(userId, { session, link });
  useArrivalOnClimbs(userId);
  return <ArrivalUndoBar onUndo={undo} />;
}
