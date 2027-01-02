import { useRoute } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';

/**
 * Whether this screen is the first of its stack, where the native header has no
 * back chevron and the screen must bring its own way out.
 *
 * Reads the state React is rendering. `navigation.getState()` gives the one from
 * before the push while rendering, so a pushed screen took itself for the first:
 * it put a Cancel over the chevron and dropped its handler on the next render.
 */
export function useIsStackRoot(): boolean {
  const { key } = useRoute();
  return useNavigationState((state) => state.routes[0]?.key === key);
}
