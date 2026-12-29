import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../../providers/auth-provider';
import type { FeatureFlagKey } from '../../providers/feature-flag-catalog';
import { useFeatureFlag, useFeatureFlagsFresh } from '../../providers/feature-flags-provider';
import { subscribeAuthCredentialGenerationChanges } from '../auth-store';
import { useFeatureFlagOverrides } from '../feature-flag-overrides';
import { nativeUploadFlag } from '../video-post/native-upload-flag';
import { longTasksFlag, type LaunchFlag } from './long-tasks-flag';
import { readTaskOwner } from './read-task-owner';
import { longTasks } from './registry';
import { useTaskCompletionHaptic } from './use-task-completion-haptic';
import { watchEndedTasks } from './watch-ended-tasks';

/** Keeps the flag's answer for the next launch. Only a fresh one: a timeout or an old bag says nothing new. */
function useKeepLaunchFlag(key: FeatureFlagKey, flag: LaunchFlag): void {
  const isEnabled = useFeatureFlag(key) === true;
  const isFresh = useFeatureFlagsFresh();
  const { overrides, loaded } = useFeatureFlagOverrides();
  const override = overrides[key];
  const pinned = typeof override === 'boolean' ? override : null;
  useEffect(() => {
    if (loaded) {
      flag.keepOverride(pinned);
    }
  }, [flag, loaded, pinned]);
  useEffect(() => {
    // While a tester has a switch set, the flag says what the switch says, not what PostHog does.
    if (loaded && pinned === null && isFresh) {
      flag.keepAnswer(isEnabled);
    }
  }, [flag, loaded, pinned, isFresh, isEnabled]);
}

/**
 * Points the task registry at the signed-in account. The account comes from the token, not from `useStoredUserId`:
 * that answer is for showing only, and right after a sign-in it can still be the account before. It is read again
 * whenever the credentials change, and an answer that something newer overtook is dropped.
 */
function useTaskOwner(): void {
  const { isAuthenticated, isLoading } = useAuth();
  useEffect(() => {
    if (isLoading) {
      return;
    }
    if (!isAuthenticated) {
      longTasks.setOwner(null);
      return;
    }
    let latestRead = 0;
    let isSettled = false;
    const read = async () => {
      latestRead += 1;
      const thisRead = latestRead;
      isSettled = false;
      // A token that can't be read right now says nothing about who is here.
      const account = await readTaskOwner().catch(() => ({ status: 'unsettled' }) as const);
      if (thisRead !== latestRead || account.status === 'unsettled') {
        return;
      }
      isSettled = true;
      longTasks.setOwner(account.status === 'signed-in' ? account.userId : null);
    };
    void read();
    const leaveCredentials = subscribeAuthCredentialGenerationChanges(() => void read());
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !isSettled) {
        void read();
      }
    });
    return () => {
      latestRead += 1;
      leaveCredentials();
      appState.remove();
    };
  }, [isAuthenticated, isLoading]);
}

/**
 * Keeps the flags for the next launch and the registry on the signed-in account. Mounted before the runtimes of the
 * engines. The account is named with `long-tasks` off too, because the adapters always run (`LongTaskAdapters`); nothing is
 * written to the phone then. It also counts how the tasks end, with the flag on.
 */
export function LongTasksRuntime() {
  useKeepLaunchFlag('long-tasks', longTasksFlag);
  useKeepLaunchFlag('native-video-upload', nativeUploadFlag);
  // Before the owner is named, so no task is there before the watcher is.
  useEffect(() => watchEndedTasks(), []);
  useTaskOwner();
  useTaskCompletionHaptic();
  return null;
}
