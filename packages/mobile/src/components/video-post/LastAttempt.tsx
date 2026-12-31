import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { InlineUndo } from '../InlineUndo';

type LastAttemptProps = {
  /** It could not be made a send again. */
  hasFailed: boolean;
  onUndo: () => void;
};

/** On the page after "It was an attempt": that it was heard, and the way back. */
export function LastAttempt({ hasFailed, onUndo }: LastAttemptProps) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.room}>
      {hasFailed ? (
        <InlineSheetError message={t('attempts.changeFailed')} visible scope="post" />
      ) : (
        <InlineUndo
          line={t('check.last.line', { answer: t('bulk.attempt') })}
          action={t('bulk.undo')}
          accessibilityLabel={t('check.last.undo')}
          onPress={onUndo}
          isCentred
          testID="last-attempt"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ room: { paddingTop: spacing[2] } });
