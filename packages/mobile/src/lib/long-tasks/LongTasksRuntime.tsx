import { useEffect } from 'react';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag, useFeatureFlagsFresh } from '../../providers/feature-flags-provider';
import { useFeatureFlagOverrides } from '../feature-flag-overrides';
import { isLongTasksOn, longTasksFlag } from './long-tasks-flag';
import { longTasks } from './registry';

/** Keeps the flag's answer for the next launch. Only a fresh one: a timeout or an old bag says nothing new. */
function useKeepLongTasksFlag(): void {
  const isEnabled = useFeatureFlag('long-tasks') === true;
  const isFresh = useFeatureFlagsFresh();
  const { overrides, loaded } = useFeatureFlagOverrides();
  const override = overrides['long-tasks'];
  const pinned = typeof override === 'boolean' ? override : null;
  useEffect(() => {
    if (loaded) {
      longTasksFlag.keepOverride(pinned);
    }
  }, [loaded, pinned]);
  useEffect(() => {
    // While a tester has a switch set, the flag says what the switch says, not what PostHog does.
    if (loaded && pinned === null && isFresh) {
      longTasksFlag.keepAnswer(isEnabled);
    }
  }, [loaded, pinned, isFresh, isEnabled]);
}

/**
 * Points the task registry at the signed-in account. Mounted before the runtimes of the engines, so an adapter finds
 * the owner in place. With the flag off the registry stays as it is, empty.
 */
export function LongTasksRuntime() {
  useKeepLongTasksFlag();
  const { isAuthenticated, isLoading } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  // Undefined while nobody can say: an account whose id isn't read yet is not the same as no account.
  const signedIn = isAuthenticated ? userId : null;
  const owner = isLoading ? undefined : signedIn;
  useEffect(() => {
    if (owner !== undefined && isLongTasksOn()) {
      longTasks.setOwner(owner);
    }
  }, [owner]);
  return null;
}
