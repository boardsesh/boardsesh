import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GroupedNotification } from '@boardsesh/shared-schema';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { climbVideosKey } from '../../lib/climb-videos/video-lists';
import { climbVideos } from '../../lib/video-post/climb-video-requests';
import { openVideo } from '../video-player/open-video';
import { videoIdOf } from './video-notice';

/**
 * Opens the climber's own video from a notice about it, straight on why it is off the climb when it is.
 * A notice says how it was, so the server is asked how it is now: they can have deleted it since.
 * `isSuperseded` is true once they tapped another row.
 */
export function useOpenVideoNotice(): (notification: GroupedNotification, isSuperseded: () => boolean) => void {
  const client = useQueryClient();
  const { t } = useTranslation('notifications');
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  const open = async (notification: GroupedNotification, isSuperseded: () => boolean) => {
    const { climbUuid, boardType } = notification;
    const videoId = videoIdOf(notification);
    if (!climbUuid || !boardType || videoId === null) {
      return;
    }
    const account = captureAuthCredentialGeneration();
    const isLate = () => !isOpen.current || isSuperseded() || !isAuthCredentialGenerationCurrent(account);
    const say = (title: string, body: string) => Alert.alert(title, body, [{ text: t('explain.ok') }]);
    try {
      const rows = await client.fetchQuery({
        queryKey: climbVideosKey(account, boardType, climbUuid),
        queryFn: () => climbVideos(boardType, climbUuid),
        staleTime: 0,
      });
      if (isLate()) {
        return;
      }
      const row = rows.find(({ id }) => id === videoId);
      if (row) {
        openVideo({ video: shownRow(row), whyFirst: true });
      } else {
        say(t('explain.videoGoneTitle'), t('explain.videoGoneBody'));
      }
    } catch {
      if (!isLate()) {
        say(t('explain.videoFailedTitle'), t('explain.videoFailedBody'));
      }
    }
  };
  const latest = useRef(open);
  latest.current = open;
  return useCallback((notification, isSuperseded) => void latest.current(notification, isSuperseded), []);
}
