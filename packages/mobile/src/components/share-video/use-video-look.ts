import { useEffect, useState } from 'react';
import { lookAtVideo, type LookedAt, type LookProblem } from '../../lib/share-video/look-at-video';

/** What is in the video, or what is wrong with it. Null while it is being read. */
export function useVideoLook(uri: string | null, arrivedMs: number): LookedAt | LookProblem | null {
  const [look, setLook] = useState<LookedAt | LookProblem | null>(null);
  useEffect(() => {
    if (uri === null) {
      return;
    }
    let isWanted = true;
    void lookAtVideo(uri, arrivedMs).then((found) => {
      if (isWanted) {
        setLook(found);
      }
    });
    return () => {
      isWanted = false;
    };
  }, [uri, arrivedMs]);
  return look;
}
