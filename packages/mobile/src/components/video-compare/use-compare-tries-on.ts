import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { useAuth } from '../../providers/auth-provider';

/** Whether this climber can compare videos on this phone. Undefined while they are being signed in. */
export function useCompareTriesOn(): boolean | undefined {
  const { isAuthenticated, isLoading } = useAuth();
  if (!canCompareVideos) {
    return false;
  }
  if (isAuthenticated) {
    return true;
  }
  return isLoading ? undefined : false;
}
