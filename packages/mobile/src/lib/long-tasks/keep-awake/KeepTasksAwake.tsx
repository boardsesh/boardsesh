import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { isLongTasksOn } from '../long-tasks-flag';
import { awakeSources } from './awake-sources';
import { keepTasksAwake } from './keep-tasks-awake';

/**
 * Keeps the screen on for long tasks that stop when the phone locks (`awake-sources.ts`). Only in a launch with the
 * `long-tasks` flag on: otherwise `KeepScanRunning`, `VideoPostRuntime`, `ArchiveRuntime` and
 * `OfflineDownloadKeepAwake` each do it for their own work.
 */
export function KeepTasksAwake() {
  useEffect(() => {
    if (!isLongTasksOn()) {
      return;
    }
    return keepTasksAwake({
      sources: awakeSources(),
      app: {
        isAway: () => AppState.currentState === 'background',
        subscribe: (listener) => {
          const subscription = AppState.addEventListener('change', listener);
          return () => subscription.remove();
        },
      },
      hold: (tag) => void activateKeepAwakeAsync(tag).catch(() => {}),
      release: (tag) => void deactivateKeepAwake(tag).catch(() => {}),
    });
  }, []);
  return null;
}
