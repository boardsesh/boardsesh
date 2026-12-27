import { resolveAppStackState } from '../phone-split-player';

/**
 * How many videos lie right under the `/play` in front, from the nearest one down. 0 where `/play` is not in front,
 * or lies on a page. A tap on the climb of a video puts the drawer over that video (`use-open-climb.ts`), so whatever
 * takes the drawer away for a page has to take these along: a video left there would cover that page.
 */
export function videosUnderPlayer(rootState: unknown): number {
  const stack = resolveAppStackState(rootState);
  if (!stack || stack.routes[stack.index]?.name !== 'play') {
    return 0;
  }
  const below = stack.routes.slice(0, stack.index);
  const page = below.findLastIndex(({ name }) => name !== 'video');
  return below.length - 1 - page;
}

/** The `/play` route, for a video that opens from it. */
export type PlayerRoute = {
  /** `videosUnderPlayer` for the stack as it is now. */
  videosUnder: () => number;
  /** Closes the drawer the way ✕ does. */
  close: () => void;
  /** Takes the drawer and the videos under it away, then `push`, the way its exits to a page do. */
  leave: (push: () => void) => void;
};

let player: PlayerRoute | null = null;

/** For `/play`, while it is there. */
export function registerPlayerRoute(route: PlayerRoute): () => void {
  player = route;
  return () => {
    if (player === route) {
      player = null;
    }
  };
}

/** The drawer in front, when it lies on one or more videos. */
export function drawerOverVideo(): PlayerRoute | null {
  return player && player.videosUnder() > 0 ? player : null;
}

/**
 * How many routes go when the one with `key` closes itself: it and everything over it. Back would take only the
 * one in front, which is the drawer when a video under it closes, as after signing out.
 */
export function routesFrom(
  stack: { index: number; routes: ReadonlyArray<{ key: string }> } | undefined,
  key: string,
): number {
  const at = stack?.routes.findIndex((route) => route.key === key) ?? -1;
  return stack === undefined || at < 0 ? 1 : stack.index - at + 1;
}
