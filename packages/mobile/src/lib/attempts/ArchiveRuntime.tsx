import { AppState } from 'react-native';
import { useEffect, useSyncExternalStore } from 'react';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { useAuth } from '../../providers/auth-provider';
import {
  captureAuthCredentialGeneration,
  isAuthCredentialGenerationCurrent,
  subscribeAuthCredentialGenerationChanges,
} from '../auth-store';
import { isLongTasksOn } from '../long-tasks/long-tasks-flag';
import { canCompareVideos } from '../video-compare/can-compare';
import { notifyArchive, subscribeArchive } from './changes';
import { fillNames } from './fill-names';
import { closeCloudDownloads } from './cloud-downloads';
import { followPosts, rememberPosts } from './follow-posts';
import { dropOldRuns, dropRuns } from './import-pipeline/journal';
import { loginMark } from './import-pipeline/login-mark';
import { dropReadings } from './stored-endings';
import { publishArchive, useArchive, type Archive } from './use-archive';
import { useIsCloudMoving } from './use-cloud-downloads';

let closing = Promise.resolve();
// At once and from the start of the app, so no import outlives its login, whatever becomes of the archive.
subscribeAuthCredentialGenerationChanges(loginMark.forget);

/**
 * iOS stops the app with the screen, and the videos with it. Wherever they are in the app. With the `long-tasks` flag
 * on `KeepTasksAwake` does this.
 */
function AwakeForCloud({ archive }: { archive: Archive }) {
  useKeepAwakeWhile(useIsCloudMoving(archive), 'icloud-videos');
  return null;
}

/** openArchive checks native availability on older binaries. Never surface a native error carrying a path. */
export function ArchiveRuntime() {
  const archive = useArchive();
  const { isAuthenticated, isLoading } = useAuth();
  const generation = useSyncExternalStore(subscribeAuthCredentialGenerationChanges, captureAuthCredentialGeneration);
  useEffect(() => {
    if (!isAuthenticated || isLoading || !canCompareVideos) {
      return;
    }
    let cancelled = false;
    const current = () => !cancelled && isAuthCredentialGenerationCurrent(generation);
    let opened: Archive | null = null;
    const start = closing
      .then(async () => {
        const { openArchive } = await import('./archive');
        if (!current()) {
          return;
        }
        opened = await openArchive(current);
        if (opened) {
          void dropOldRuns(opened);
        }
        if (current()) {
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
      publishArchive(null);
      // Only a sign-in or a sign-out changes the credentials, never a refresh. The videos wait for their account.
      // What was found about them doesn't, and neither does the import that brought them in.
      const isAccountGone = !isAuthCredentialGenerationCurrent(generation);
      closing = start
        .then(() => {
          const archive = opened;
          const forget = async () => {
            if (archive) {
              await dropReadings(archive);
              await dropRuns(archive);
            }
          };
          return archive?.close(isAccountGone ? forget : undefined);
        })
        .catch(() => {});
    };
    const stop = subscribeAuthCredentialGenerationChanges(retire);
    return () => {
      stop();
      retire();
    };
  }, [generation, isAuthenticated, isLoading]);

  useEffect(() => rememberPosts(), []);
  useEffect(() => (archive ? followPosts(archive) : undefined), [archive]);
  useEffect(() => (archive ? fillNames(archive) : undefined), [archive]);

  // The downloads outlive every screen, but not the account.
  useEffect(() => (archive ? () => closeCloudDownloads(archive) : undefined), [archive]);

  // Between two visits the climber can delete, edit or bring back a video in their photos.
  useEffect(() => {
    if (!archive) {
      return;
    }
    const { links, album } = archive;
    const wake = () => void links.wake().then(() => album.sync());
    wake();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        wake();
      } else if (state === 'background') {
        void links.list.save();
      }
    });
    const stopListing = subscribeArchive(links.list.changed);
    const stopGrouping = subscribeArchive(album.changed);
    return () => {
      stopGrouping();
      stopListing();
      subscription.remove();
    };
  }, [archive]);

  // What was filmed and didn't make it into their photos yet. Without their access it waits, and nobody is asked here.
  useEffect(() => {
    if (!archive) {
      return;
    }
    const send = () => void archive.films.send().catch(() => {});
    send();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        send();
      }
    });
    return () => subscription.remove();
  }, [archive]);

  // Personal storage is opt-in: `start` does nothing for whoever didn't turn it on in Settings.
  useEffect(() => {
    if (!archive?.current()) {
      return;
    }
    archive.enablePersonalStorage();
    const sync = archive.sync;
    if (!sync) {
      return;
    }
    sync.foreground(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', (state) => sync.foreground(state === 'active'));
    notifyArchive();
    void sync.start().catch(() => {});
    return () => {
      subscription.remove();
      sync.stop();
      if (archive.sync === sync) {
        archive.sync = null;
        if (archive.current()) {
          notifyArchive();
        }
      }
    };
  }, [archive]);
  return archive && !isLongTasksOn() ? <AwakeForCloud archive={archive} /> : null;
}
