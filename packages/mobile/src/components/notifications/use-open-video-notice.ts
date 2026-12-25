import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GroupedNotification } from '@boardsesh/shared-schema';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { mergeVideos, videosOf } from '../../lib/climb-videos/merge-videos';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { climbVideosKey } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { readLocalUserId } from '../../lib/local-user-id';
import { climbVideoAccess, climbVideos, userVideos, type ClimbVideo } from '../../lib/video-post/climb-video-requests';
import { openVideo } from '../video-player/open-video';
import { videoIdOf } from './video-notice';

/** `openInstead` opens something else when the video can't be watched. Without it they are told why. */
type OpenVideoNotice = (
  notification: GroupedNotification,
  isSuperseded: () => boolean,
  openInstead?: () => void,
) => void;

/** As many as the server gives at once. */
const PAGE_SIZE = 100;

/**
 * One of the climber's own videos, from the list of all of them. The list of a climb stops at 50, and one
 * that was taken down has no place of its own in it.
 */
async function findMine(videoId: string): Promise<ClimbVideo | undefined> {
  const userId = await readLocalUserId();
  if (!userId) {
    throw new Error('Nobody to look up videos for');
  }
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const rows = await userVideos(userId, PAGE_SIZE, offset);
    const row = rows.find(({ id }) => id === videoId);
    if (row || rows.length < PAGE_SIZE) {
      return row;
    }
  }
}

/**
 * Opens the climber's own video from a notice about it, straight on why it is off the climb when it is.
 * A notice says how it was, so the server is asked how it is now: they can have deleted it since.
 * `isSuperseded` is true once they tapped another row.
 */
export function useOpenVideoNotice(): OpenVideoNotice {
  const client = useQueryClient();
  const { t } = useTranslation('notifications');
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const open = async (...[notification, isSuperseded, openInstead]: Parameters<OpenVideoNotice>) => {
    const { climbUuid, boardType } = notification;
    const videoId = videoIdOf(notification);
    if (!climbUuid || !boardType || videoId === null) {
      return;
    }
    const account = captureAuthCredentialGeneration();
    const isLate = () => !isOpen.current || isSuperseded() || !isAuthCredentialGenerationCurrent(account);
    const say = (title: string, body: string) => {
      if (openInstead) {
        openInstead();
      } else {
        Alert.alert(title, body, [{ text: t('explain.ok') }]);
      }
    };
    try {
      // Not through a query: without a signal that one waits for it, and opens the video whenever it is back.
      const rows = await climbVideos(boardType, climbUuid);
      const row = rows.find(({ id }) => id === videoId) ?? (await findMine(videoId));
      // Whoever can't watch videos gets empty lists, also of their own. Then nobody knows that it is gone.
      const isKnown = row !== undefined || (await climbVideoAccess()).canWatch;
      if (isLate()) {
        return;
      }
      client.setQueryData(climbVideosKey(account, boardType, climbUuid), rows);
      if (row) {
        const video = shownRow(row);
        // The rest of the climb's videos, the way its own page has them.
        const items = mergeVideos({ posts: [], rows, gone: goneVideos.get(), links: [], linkKey: () => '' });
        const from = { kind: 'climb', boardName: boardType, uuid: climbUuid, name: video.climb.name } as const;
        openVideo({ video, list: { videos: videosOf(items), from }, whyFirst: true });
      } else if (isKnown) {
        say(t('explain.videoGoneTitle'), t('explain.videoGoneBody'));
      } else {
        say(t('explain.videoNotNowTitle'), t('explain.videoNotNowBody'));
      }
    } catch (error) {
      reportHandledError(error, { tags: { source: 'climb-video', op: 'open-notice' } });
      if (!isLate()) {
        say(t('explain.videoFailedTitle'), t('explain.videoFailedBody'));
      }
    }
  };
  const latest = useRef(open);
  latest.current = open;
  return useCallback((...tapped) => void latest.current(...tapped), []);
}
