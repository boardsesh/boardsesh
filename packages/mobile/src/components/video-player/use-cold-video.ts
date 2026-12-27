import { useEffect, useState } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { isVideoId } from '../../lib/routing/video-link-path';
import { climbVideo, type ClimbVideo } from '../../lib/video-post/climb-video-requests';

/** A video opened from its address alone, with nothing in memory about it. */
export type ColdVideo =
  /** Still waiting for the server, or for the sign-in that has to come before it asks. */
  | { kind: 'asking' }
  /** `generation`: the account it was found for, which is the one whose player shows it. */
  | { kind: 'found'; row: ClimbVideo; generation: number }
  /** Gone, private, never there, a malformed id or no answer: all of them look the same. */
  | { kind: 'unavailable' };

const ASKING: ColdVideo = { kind: 'asking' };
const UNAVAILABLE: ColdVideo = { kind: 'unavailable' };

/**
 * Asks the server for one video by the id in a link. Only while `isSignedIn`: the server refuses whoever isn't, and
 * a signed-out browser is sent to sign in first. An id that isn't a lower-case UUID is never sent.
 *
 * An answer belongs to the account that asked. When another one signs in, as from another tab on the web, the
 * answer goes and the server is asked again for the new one: an answer that was on its way is dropped, and one
 * already shown never stays on screen for somebody else.
 */
export function useColdVideo(id: string, isSignedIn: boolean): ColdVideo {
  const isWellFormed = isVideoId(id);
  const generation = useAuthGeneration();
  const [answer, setAnswer] = useState<{ id: string; generation: number; video: ColdVideo } | null>(null);
  useEffect(() => {
    if (!isWellFormed || !isSignedIn) {
      return;
    }
    let isCurrent = true;
    const account = captureAuthCredentialGeneration();
    const settle = (video: ColdVideo) => {
      if (isCurrent && isAuthCredentialGenerationCurrent(account)) {
        setAnswer({ id, generation: account, video });
      }
    };
    climbVideo(id).then(
      (row) => settle(row ? { kind: 'found', row, generation: account } : UNAVAILABLE),
      () => settle(UNAVAILABLE),
    );
    return () => {
      isCurrent = false;
    };
  }, [id, isWellFormed, isSignedIn, generation]);
  if (!isWellFormed) {
    return UNAVAILABLE;
  }
  return answer?.id === id && answer.generation === generation ? answer.video : ASKING;
}
