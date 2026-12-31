// A published video can be opened by a guest in a browser that plays it.
import { useEffect } from 'react';
import { canWatchInBrowser } from '../../lib/climb-videos/can-watch-in-browser.web';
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
  const { isLoading } = useAuth();
  const cold = useColdVideo(id, !isLoading);
  if (isLoading) {
    return null;
  }
  if (cold.kind === 'unavailable') {
    return <VideoUnavailable />;
  }
  return cold.kind === 'found' ? <BrowserVideoPlayer key={cold.row.id} video={cold.row} onClose={onClose} /> : null;
}
