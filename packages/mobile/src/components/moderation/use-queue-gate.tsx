import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsAdmin } from '../../lib/graphql/hooks/use-is-admin';
import { EmptyState } from '../EmptyState';
import { QueueLoading } from './use-queue-placard';

/** What everybody else gets, also an admin who lost the rights while the page was open. */
export function AdminsOnly() {
  const { t } = useTranslation('video');
  return <EmptyState size="screen" icon="lock" title={t('review.adminsOnly')} />;
}

/** Whether they may see a queue. `closed` is what stands there instead, null for an admin. The server has the last word. */
export function useQueueGate(): { canReview: boolean; closed: ReactElement | null } {
  const { isAdmin: canReview, isLoading: isAsking } = useIsAdmin();
  if (isAsking) {
    return { canReview, closed: <QueueLoading /> };
  }
  return { canReview, closed: canReview ? null : <AdminsOnly /> };
}
