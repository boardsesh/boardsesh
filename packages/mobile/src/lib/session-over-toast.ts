import type { SessionDetail } from '@boardsesh/shared-schema';
import type { QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ToastAction, ToastVariant } from '../components/Toast';
import { getNavigationScope } from './routing/scoped-navigation';
import { sessionDetailHref } from './routing/session-detail-href';

export type ShowToast = (message: string, variant?: ToastVariant, duration?: number, action?: ToastAction) => void;

/**
 * From wherever the climber is by then. A page over the tabs (Settings, a profile opened from outside, the
 * player on Android) is left for the tabs below it. A push there would put a second set of tabs on it.
 */
function goToSession(sessionId: string) {
  const scope = getNavigationScope();
  if (scope?.startsWith('/(tabs)/') || scope === '/wall-display') {
    router.push(sessionDetailHref(sessionId, scope));
  } else {
    router.dismissTo(sessionDetailHref(sessionId, '/(tabs)/home'), { withAnchor: true });
  }
}

/**
 * Only the climber who ends a session gets the recap. Everyone else gets this, with a way to the page
 * that has their logs. A session without logs has no page, so a known empty one offers nothing.
 */
export function showSessionOver(
  showToast: ShowToast,
  t: (key: string) => string,
  sessionId: string,
  how: 'ended' | 'left',
  queryClient?: QueryClient,
) {
  const read = queryClient?.getQueryState<SessionDetail | null>(['sessionDetail', sessionId]);
  // A log made since the last read marks it stale, and then it no longer says that there are none.
  const isEmpty = !!read && !read.isInvalidated && (read.data === null || read.data?.ticks.length === 0);
  const seeSession = { label: t('mobile.toast.seeSession'), onPress: () => goToSession(sessionId) };
  const message = how === 'left' ? t('mobile.toast.leftSession') : t('mobile.toast.sessionEnded');
  showToast(message, 'success', undefined, isEmpty ? undefined : seeSession);
}
