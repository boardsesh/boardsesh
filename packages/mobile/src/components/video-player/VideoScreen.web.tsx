// WEB FORK — one climb video from its link, `/video?id={uuid}`.
//
// The server would answer a signed-out visitor with what the watching switch
// lets anybody watch (www's `/video` page plays it that way), but the browser
// app asks them to sign in first. The auth gate lets this one address through
// (`read-only-routes.ts`), and this screen sends them to login with it as
// `next`, so they land on the video once they are in. Everything else about the phone's player (the pager, comments, likes,
// Compare tries, posting) stays on the phone.

import { Redirect } from 'expo-router';
import { useEffect } from 'react';
import { canWatchInBrowser } from '../../lib/climb-videos/can-watch-in-browser.web';
import { buildLoginHrefWithReturn } from '../../lib/routing/anonymous-auth-gate.web';
import { useAuth } from '../../providers/auth-provider';
import { BrowserVideoPlayer } from './BrowserVideoPlayer.web';
import { useColdVideo } from './use-cold-video';
import { VideoUnavailable } from './VideoUnavailable';
import type { VideoScreenProps } from './VideoScreen';

/** Without an id, or in a browser that can't play it, the screen goes back the way it always did. */
export function VideoScreen({ id, onClose }: VideoScreenProps) {
  const canWatch = id !== undefined && canWatchInBrowser();
  useEffect(() => {
    if (!canWatch) {
      onClose();
    }
  }, [canWatch, onClose]);
  return canWatch ? <LinkedVideo id={id} onClose={onClose} /> : null;
}

function LinkedVideo({ id, onClose }: { id: string; onClose: () => void }) {
  const { isAuthenticated, isLoading } = useAuth();
  const cold = useColdVideo(id, isAuthenticated && !isLoading);
  if (isLoading) {
    return null;
  }
  if (!isAuthenticated) {
    return <Redirect href={buildLoginHrefWithReturn()} />;
  }
  if (cold.kind === 'unavailable') {
    return <VideoUnavailable />;
  }
  return cold.kind === 'found' ? <BrowserVideoPlayer key={cold.row.id} video={cold.row} onClose={onClose} /> : null;
}
