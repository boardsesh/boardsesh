import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useOfflineQueryState, type OfflineQueryInput } from '../../hooks/use-offline-query-state';
import { isGraphqlValidationFailedError } from '../../lib/graphql/extract-error-message';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { OfflineState } from '../OfflineState';

export const QueueLoading = () => (
  <View style={styles.loading}>
    <ActivityIndicator size="large" />
  </View>
);

/** What stands in place of the cards of a queue: it loads, or why it can't. Null once the server has answered. */
export function useQueuePlacard(queue: OfflineQueryInput, onRetry: () => void): ReactElement | null {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const offline = useOfflineQueryState(queue);
  // The app can be newer than the server. That is no fault of the signal, and the next try fails too.
  if (queue.status === 'error' && isGraphqlValidationFailedError(queue.error)) {
    return <EmptyState size="section" icon="error" title={t('review.notYet')} />;
  }
  if (offline.isBlocked && offline.reason) {
    return <OfflineState reason={offline.reason} onRetry={onRetry} />;
  }
  if (queue.status === 'pending') {
    return <QueueLoading />;
  }
  return queue.status === 'error' ? (
    <EmptyState
      size="section"
      icon="error"
      title={t('review.loadFailed')}
      actions={<Button title={common('actions.retry')} onPress={onRetry} />}
    />
  ) : null;
}

const styles = StyleSheet.create({ loading: { paddingVertical: spacing[8] } });
