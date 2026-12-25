import { useCallback } from 'react';
import { router, useNavigationContainerRef } from 'expo-router';
import { resolveAppStackState } from '../../lib/phone-split-player';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';

/**
 * The covers a video can be opened over, from a notice. "Which climb?" is one of them because the Post screen lies
 * over it. Not New climb or the display for a wall: those stay, and the page waits under them.
 */
const COVERS: ReadonlySet<string> = new Set(['play', 'video', 'compare', 'post-video', 'share-video']);

/**
 * For a page that a video goes on to, once that video has closed. A push opens its video over whatever is
 * there, so there can be covers under it, and a page pushed over a cover lands below it. All of them close.
 */
export function useLeavePlayerBelow(): (push: () => void) => void {
  const navigation = useNavigationContainerRef();
  return useCallback(
    (push) => {
      const stack = navigation.isReady() ? resolveAppStackState(navigation.getRootState()) : null;
      const names = stack?.routes.slice(0, stack.index + 1).map(({ name }) => name) ?? [];
      const covers = names.length - 1 - names.findLastIndex((name) => !COVERS.has(name));
      if (covers === 0) {
        push();
        return;
      }
      router.dismiss(covers);
      setTimeout(push, PLAYER_DISMISS_CEILING_MS);
    },
    [navigation],
  );
}
