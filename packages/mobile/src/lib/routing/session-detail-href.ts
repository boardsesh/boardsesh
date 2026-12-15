import type { Href } from 'expo-router';
import { getNavigationScope } from './scoped-navigation';

const PUBLIC_SESSION_PATHNAME = '/session/[sessionId]';

/**
 * Where "open this session" goes from the stack on screen. Session detail is
 * registered once per tab stack and in the Wall display, so a push from the
 * Logbook (or any pushed screen) stays in the current stack and keeps its Back.
 * Outside those stacks (Account, root modals) it falls back to the public
 * `/session/[sessionId]` link, which opens the session in Home.
 */
export function sessionDetailHref(sessionId: string, scope: string | null = getNavigationScope()): Href {
  const ownsSessionDetail = scope?.startsWith('/(tabs)/') || scope === '/wall-display';
  const pathname = ownsSessionDetail ? `${scope}/session/[sessionId]` : PUBLIC_SESSION_PATHNAME;
  return { pathname, params: { sessionId } } as Href;
}
