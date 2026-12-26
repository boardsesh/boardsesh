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
import { notifyArchive, subscribeArchive } from './changes';
import { followPosts, rememberPosts } from './follow-posts';
import { publishArchive, useArchive, type Archive } from './use-archive';

let closing = Promise.resolve();

/** openArchive checks native availability on older binaries. Never surface a native error carrying a path. */
export function ArchiveRuntime() {
  const personal = useFeatureFlag('attempt-personal-storage') === true;
  const linking = useFeatureFlag('video-links');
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
      closing = start.then(() => opened?.close()).catch(() => {});
    };
    const stop = subscribeAuthCredentialGenerationChanges(retire);
    return () => {
      stop();
      retire();
    };
  }, [generation, isAuthenticated, isLoading]);

  useEffect(() => rememberPosts(), []);
  useEffect(() => (archive ? followPosts(archive) : undefined), [archive]);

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
    if (!archive || linking === undefined) {
      return;
    }
    if (linking !== true) {
      // Turned off. They are files of ours like before, and go when it is on again.
      void archive.films.keepHere({ quietly: true }).catch(() => {});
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
  }, [archive, linking]);

  // A flag update can arrive during a recording. Only an account change should
  // retire the local archive and dismiss its screens.
  useEffect(() => {
    if (!personal || !archive?.current()) {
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
  }, [archive, personal]);
  return null;
}
