import type { GymPageStack } from '../gym-page/gym-page-route';

// The Comp screen for climbers and spectators (epic #8916, slice 7). Like the
// setup screens (comp-setup-route.ts) it is registered twice: on the root stack
// (`app/gyms/comps/watch.tsx`) and in the board picker's modal stack.

export type CompWatchHref = { pathname: string; params: Record<string, string> };

/** `join` opens the "I'm in" sheet on arrival (the lead-up card's button). */
export function compWatchHref(
  compUuid: string,
  stack: GymPageStack,
  options: { boardUuid?: string | null; join?: boolean } = {},
): CompWatchHref {
  const params: Record<string, string> = { compUuid };
  if (options.boardUuid) {
    params.boardUuid = options.boardUuid;
  }
  if (options.join) {
    params.join = '1';
  }
  return { pathname: `${stack === 'boards' ? '/boards' : ''}/gyms/comps/watch`, params };
}
