import { useLayoutEffect } from 'react';
import { useSegments } from 'expo-router';
import { publishNavigationScope } from '../../lib/routing/scoped-navigation';
import { publishRouteOnTop } from '../../lib/see-through-screen';

export function NavigationScopePublisher() {
  const segments = useSegments();
  useLayoutEffect(() => {
    publishNavigationScope(segments);
    publishRouteOnTop(segments);
  }, [segments]);
  return null;
}
