import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag, useFeatureFlagsResolved } from '../../providers/feature-flags-provider';

/** Whether this climber can compare videos on this phone. Undefined while the answer is on its way. */
export function useCompareTriesOn(): boolean | undefined {
  const flag = useFeatureFlag('compare-tries') === true;
  const flagsResolved = useFeatureFlagsResolved();
  const { isAuthenticated, isLoading } = useAuth();
  if (!canCompareVideos) {
    return false;
  }
  if (flag && isAuthenticated) {
    return true;
  }
  return flagsResolved && !isLoading ? false : undefined;
}
