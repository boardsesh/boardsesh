import type { SessionDetail } from '@boardsesh/shared-schema';
import type { QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ToastAction, ToastVariant } from '../components/Toast';
import { sessionDetailHref } from './routing/session-detail-href';

export type ShowToast = (message: string, variant?: ToastVariant, duration?: number, action?: ToastAction) => void;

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
  const detail = queryClient?.getQueryData<SessionDetail | null>(['sessionDetail', sessionId]);
  const isEmpty = detail === null || detail?.ticks.length === 0;
  const seeSession = { label: t('mobile.toast.seeSession'), onPress: () => router.push(sessionDetailHref(sessionId)) };
  const message = how === 'left' ? t('mobile.toast.leftSession') : t('mobile.toast.sessionEnded');
  showToast(message, 'success', undefined, isEmpty ? undefined : seeSession);
}
