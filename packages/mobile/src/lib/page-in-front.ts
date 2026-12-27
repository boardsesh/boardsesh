import { isStackStateLike, resolveAppStackState } from './phone-split-player';

/** The keys from a page of the app's own stack down to what is in front on it, such as the page of a tab. */
function placeOf(route: unknown): string {
  const { key, state } = route as { key?: unknown; state?: unknown };
  const inside = isStackStateLike(state) ? state.routes[state.index] : undefined;
  return inside ? `${String(key)} ${placeOf(inside)}` : String(key);
}

/** The page in front of them, or the one `below` pages under it. Null where there is none, or nothing to ask yet. */
export function pageInFront(rootState: unknown, below = 0): string | null {
  const stack = resolveAppStackState(rootState);
  const route = stack?.routes[stack.index - below];
  return route ? placeOf(route) : null;
}
