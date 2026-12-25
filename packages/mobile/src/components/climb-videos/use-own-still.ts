import { useEffect, useState } from 'react';
import type { VideoThumbnail } from 'expo-video';
import { readOwnStill } from '../../lib/climb-videos/own-still';
import type { PostView } from '../../lib/video-post/post-views';

/** The cover of a video that is still on this phone, for as long as the server has none. */
export function useOwnStill(post: PostView | null): VideoThumbnail | null {
  const [found, setFound] = useState<{ uri: string; still: VideoThumbnail } | null>(null);
  const isMissing = post !== null && found?.uri !== post.uri;
  useEffect(() => {
    if (!post || !isMissing) {
      return;
    }
    let isHere = true;
    void readOwnStill(post).then((still) => {
      if (isHere && still) {
        setFound({ uri: post.uri, still });
      }
    });
    return () => {
      isHere = false;
    };
  }, [post, isMissing]);
  return isMissing || post === null ? null : (found?.still ?? null);
}
