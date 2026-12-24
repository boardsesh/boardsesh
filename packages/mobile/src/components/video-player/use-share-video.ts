import { useCallback, useMemo } from 'react';
import { useShortShareLink } from '../../hooks/use-short-share-link';
import { climbShareLink } from '../../lib/climb-share-link';
import { reportHandledError } from '../../lib/error-reporting';
import type { VideoToWatch } from './open-video';

const report = (op: string) => (error: unknown) => reportHandledError(error, { tags: { source: 'climb-video', op } });

/**
 * Shares the climb's own page, at the angle of the video: www has no page for a video yet. Null where
 * there is no public one to give, and on a profile, which doesn't know which board the climb is on.
 */
export function useShareVideoLink({ video, climb, board }: VideoToWatch): (() => void) | null {
  const { angle, isMirror } = video.climb;
  const link = useMemo(
    () => (climb && board ? climbShareLink(climb, { ...board, angle }, isMirror) : null),
    [climb, board, angle, isMirror],
  );
  const url = link?.isPublic ? link.url : null;
  const shareLink = useShortShareLink(url);
  const name = climb?.name ?? '';
  const share = useCallback(() => {
    if (url !== null) {
      // Android can throw when the climber only closes the share sheet.
      shareLink({ url, message: name }).catch(report('share-link'));
    }
  }, [shareLink, url, name]);
  return url === null ? null : share;
}

/** Hands the file to the phone's share sheet, where "Save Video" is. There is no other way to the photos yet. */
export async function saveVideo(uri: string): Promise<void> {
  const { shareAsync } = await import('expo-sharing');
  await shareAsync(uri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4' });
}
