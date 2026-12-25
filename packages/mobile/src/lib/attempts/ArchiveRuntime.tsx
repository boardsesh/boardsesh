import { AppState } from 'react-native';
import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlag } from '../../providers/feature-flag-context';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../auth-store';
import { canCompareVideos } from '../video-compare/can-compare';
import { publishArchive, type Archive } from './use-archive';

let closing = Promise.resolve();

/** No file or provider access while disabled. Never surface a native error carrying a path. */
export function ArchiveRuntime() {
  const enabled = useFeatureFlag('attempt-archive') === true;
  const personal = useFeatureFlag('attempt-personal-storage') === true;
  const { isAuthenticated, isLoading } = useAuth();
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  useEffect(() => {
    if (!enabled || !isAuthenticated || isLoading || !canCompareVideos) {
      return;
    }
    let cancelled = false;
    const current = () => !cancelled && isAuthCredentialGenerationCurrent(generation);
    let opened: Archive | null = null;
    let stopWatching: (() => void) | undefined;
    const start = closing
      .then(async () => {
        const { openArchive } = await import('./archive');
        if (!current()) {
          return;
        }
        opened = await openArchive(current);
        if (current()) {
          if (personal && opened) {
            opened.enablePersonalStorage();
            const sync = opened.sync;
            if (sync) {
              sync.foreground(AppState.currentState === 'active');
              const subscription = AppState.addEventListener('change', (state) => sync.foreground(state === 'active'));
              stopWatching = () => {
                subscription.remove();
                sync.stop();
              };
              void sync.start().catch(() => {});
            }
          }
          publishArchive(opened);
        }
      })
      .catch(() => {
        if (current()) {
          publishArchive(null);
        }
      });
    const retire = () => {
      if (cancelled) {
        return;
      }
      cancelled = true;
      stopWatching?.();
      publishArchive(null);
      closing = start.then(() => opened?.close()).catch(() => {});
    };
    const stop = subscribeAuthCredentialGenerationChanges(retire);
    return () => {
      stop();
      retire();
    };
  }, [enabled, personal, generation, isAuthenticated, isLoading]);
  return null;
}
