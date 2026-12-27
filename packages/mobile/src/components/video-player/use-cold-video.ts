import { useEffect, useState } from 'react';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { isVideoId } from '../../lib/routing/video-link-path';
import { climbVideo, type ClimbVideo } from '../../lib/video-post/climb-video-requests';

/** A video opened from its address alone, with nothing in memory about it. */
export type ColdVideo =
  /** Still waiting for the server, or for the sign-in that has to come before it asks. */
  | { kind: 'asking' }
  | { kind: 'found'; row: ClimbVideo }
  /** Gone, private, never there, a malformed id or no answer: all of them look the same. */
  | { kind: 'unavailable' };

const ASKING: ColdVideo = { kind: 'asking' };
const UNAVAILABLE: ColdVideo = { kind: 'unavailable' };

/**
 * Asks the server for one video by the id in a link. Only while `isSignedIn`: the server refuses whoever isn't, and
 * a signed-out browser is sent to sign in first. An id that isn't a lower-case UUID is never sent. An answer for an
 * account that signed out since is dropped.
 */
export function useColdVideo(id: string, isSignedIn: boolean): ColdVideo {
  const isWellFormed = isVideoId(id);
  const [answer, setAnswer] = useState<{ id: string; video: ColdVideo } | null>(null);
  useEffect(() => {
    if (!isWellFormed || !isSignedIn) {
      return;
    }
    let isCurrent = true;
    const account = captureAuthCredentialGeneration();
    const settle = (video: ColdVideo) => {
      if (isCurrent && isAuthCredentialGenerationCurrent(account)) {
        setAnswer({ id, video });
      }
    };
    climbVideo(id).then(
      (row) => settle(row ? { kind: 'found', row } : UNAVAILABLE),
      () => settle(UNAVAILABLE),
    );
    return () => {
      isCurrent = false;
    };
  }, [id, isWellFormed, isSignedIn]);
  if (!isWellFormed) {
    return UNAVAILABLE;
  }
  return answer?.id === id ? answer.video : ASKING;
}
