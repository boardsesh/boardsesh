// Screen A with no history yet (plan 3.4). Below the first rung there is no
// "Rung 0": the line above says where the first rung starts. No account-age
// gate remains, so a new account earns from its first climb.

import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { EmptyState } from '../EmptyState';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

export type ContributionsEmptyStateProps = {
  /** "First rung at 25 points". */
  leadLine: string;
  onExplain: () => void;
};

export const ContributionsEmptyState = memo(function ContributionsEmptyState({
  leadLine,
  onExplain,
}: ContributionsEmptyStateProps) {
  const { t } = useTranslation('contributions');
  return (
    <View testID="contributions-empty">
      <Text variant="subheadline" tone="secondary" style={styles.lead}>
        {leadLine}
      </Text>
      <EmptyState
        size="section"
        icon="chart.bar"
        title={t('empty.title')}
        body={t('empty.body')}
        actions={<TextAction label={t('empty.action')} onPress={onExplain} />}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  lead: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
});
