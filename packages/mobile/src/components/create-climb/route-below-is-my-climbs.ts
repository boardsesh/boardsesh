/** The slice of a React Navigation state this check reads. */
export type NavigationStateLike = {
  index?: number;
  routes: readonly { name: string; params?: object; state?: NavigationStateLike }[];
};

/**
 * Whether the screen the creator was opened over is My climbs (the
 * created-climbs smart list), which is where a draft picked in My climbs ›
 * Drafts opens the creator from. Its "See all in My climbs" then goes back to
 * that page instead of stacking a second copy of it.
 *
 * `state` is the root stack's, as the creator's own navigation reports it: the
 * route under the creator is followed down to the screen it was showing.
 */
export function routeBelowIsMyClimbs(state: NavigationStateLike | undefined): boolean {
  if (!state) {
    return false;
  }
  const top = state.index ?? state.routes.length - 1;
  let route = state.routes[top - 1];
  while (route?.state) {
    const nested: NavigationStateLike = route.state;
    route = nested.routes[nested.index ?? nested.routes.length - 1];
  }
  if (!route || route.name !== 'smart/[type]') {
    return false;
  }
  return (route.params as { type?: unknown } | undefined)?.type === 'CREATED_CLIMBS';
}
