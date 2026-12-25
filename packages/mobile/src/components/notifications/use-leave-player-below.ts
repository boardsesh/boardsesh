import { useCallback } from 'react';
import { router, useNavigationContainerRef } from 'expo-router';
import { resolveAppStackState } from '../../lib/phone-split-player';
import { PLAYER_DISMISS_CEILING_MS } from '../../lib/player-dismiss-timing';

/**
 * For a page that a video goes on to, once that video has closed. A push opens its video over whatever is
 * there, so the climb's own player can be under it, and a page pushed over that one lands below it.
 */
export function useLeavePlayerBelow(): (push: () => void) => void {
  const navigation = useNavigationContainerRef();
  return useCallback(
    (push) => {
      const stack = navigation.isReady() ? resolveAppStackState(navigation.getRootState()) : null;
      if (stack?.routes[stack.index]?.name !== 'play') {
        push();
        return;
      }
      router.dismiss();
      setTimeout(push, PLAYER_DISMISS_CEILING_MS);
    },
    [navigation],
  );
}
