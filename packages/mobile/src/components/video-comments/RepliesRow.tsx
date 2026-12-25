import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { TextAction } from '../TextAction';
import type { RepliesState } from './thread-rows';

type RepliesRowProps = {
  of: string;
  count: number;
  state: RepliesState;
  onToggle: (of: string, hasFailed: boolean) => void;
};

/** "Show 3 replies", under the comment they answer. */
export const RepliesRow = memo(function RepliesRow({ of, count, state, onToggle }: RepliesRowProps) {
  const { t } = useTranslation('common');
  if (state === 'loading') {
    return (
      <View style={[styles.row, styles.loading]}>
        <ActivityIndicator />
      </View>
    );
  }
  const closed = count === 1 ? t('comment.showRepliesOne') : t('comment.showRepliesMany', { count });
  const labels = { closed, open: t('comment.hideReplies'), failed: t('comment.errors.loadReplies') };
  return (
    <View style={styles.row}>
      <TextAction label={labels[state]} onPress={() => onToggle(of, state === 'failed')} />
    </View>
  );
});

const styles = StyleSheet.create({
  /** Under the words of a comment. */
  row: { paddingLeft: spacing[4] + 32 + spacing[3], paddingRight: spacing[4], alignItems: 'flex-start' },
  loading: { minHeight: 44, justifyContent: 'center' },
});
