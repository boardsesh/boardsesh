import { useCallback, useMemo } from 'react';
import { useShortShareLink } from '../../hooks/use-short-share-link';
import { climbShareLink } from '../../lib/climb-share-link';
import { WEB_BASE_URL } from '../../lib/env';
import { reportHandledError } from '../../lib/error-reporting';
import { videoLinkPath } from '../../lib/routing/video-link-path';
import type { VideoToWatch } from './open-video';

const report = (op: string) => (error: unknown) => reportHandledError(error, { tags: { source: 'climb-video', op } });

/** The address of one video on www: the phone app opens it, and the browser app after a sign-in. */
export function videoShareUrl(id: string): string {
  return `${WEB_BASE_URL}${videoLinkPath(id)}`;
}

/**
 * Shares the video itself, `www.boardsesh.com/video?id={id}`, wherever the climb has a public page to share: whoever
 * opens it gets this video, if the server lets them watch it. Null on a climb without one, such as a draft or a
 * private wall, and on a profile, which doesn't know which board the climb is on.
 *
 * Never shortened. The short-link service only takes the shapes of climb and board pages, and its client leaves any
 * address with a query as it is, so asking would only cost a round trip.
 */
export function useShareVideoLink({ video, climb, board }: VideoToWatch): (() => void) | null {
  const { angle, isMirror } = video.climb;
  const link = useMemo(
    () => (climb && board ? climbShareLink(climb, { ...board, angle }, isMirror) : null),
    [climb, board, angle, isMirror],
  );
  const url = link?.isPublic && link.url ? videoShareUrl(video.id) : null;
  const shareLink = useShortShareLink();
  const name = climb?.name ?? '';
  const share = useCallback(() => {
    if (url !== null) {
      // Android can throw when the climber only closes the share sheet.
      shareLink({ url, message: name }, false).catch(report('share-link'));
    }
  }, [shareLink, url, name]);
  return url === null ? null : share;
}

/** Hands the file to the phone's share sheet, where "Save Video" is. There is no other way to the photos yet. */
export async function saveVideo(uri: string): Promise<void> {
  const { shareAsync } = await import('expo-sharing');
  await shareAsync(uri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4' });
}
