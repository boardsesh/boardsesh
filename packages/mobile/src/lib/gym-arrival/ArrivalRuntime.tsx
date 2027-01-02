import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { useLaunchReady } from '../../providers/launch-ready-context';
import { canScanForBoards } from '../ble/read-silent-scan-permission';
import { useGymArrivalEnabled } from './gym-arrival-flags';
import { useArrivalScan } from './use-arrival-scan';

/**
 * Notices when a signed-in climber opens the app at a board that isn't their
 * active one (docs/product/gym-arrival.md). Renders nothing. A kill switch,
 * signing out, or no radio to scan with unmounts the scan altogether, which
 * also stops one that is running.
 */
export function ArrivalRuntime() {
  const enabled = useGymArrivalEnabled();
  const flagsResolved = useFeatureFlagsResolved();
  const launchReady = useLaunchReady();
  const { isAuthenticated } = useAuth();
  if (!enabled || !flagsResolved || !launchReady || !isAuthenticated || !canScanForBoards()) {
    return null;
  }
  return <ArrivalScan />;
}

function ArrivalScan() {
  useArrivalScan();
  return null;
}
