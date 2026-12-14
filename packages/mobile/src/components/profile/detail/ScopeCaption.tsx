import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import type { ResolvedProfileScope } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { periodLabel } from '../scope-label';
import { useProfileFormat } from '../use-profile-format';

/**
 * The scope the screen describes, "December 2026 · Kilter". Plain text, not a control: a detail
 * screen always shows the scope the Profile had, and the Profile is where it is changed.
 */
export function useScopeCaption(scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year' | 'boardType'>): string {
  const { t, monthWithYear } = useProfileFormat();
  const period = periodLabel(scope, { monthWithYear, allTime: t('mobile.profileSummary.scope.allTime') });
  return scope.boardType === null
    ? period
    : t('mobile.profileSummary.scope.withBoard', { period, board: boardTypeLabel(scope.boardType) });
}

export const ScopeCaption = memo(function ScopeCaption({
  scope,
}: {
  scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year' | 'boardType'>;
}) {
  const caption = useScopeCaption(scope);
  return (
    <View style={styles.row}>
      <Text variant="footnote" tone="secondary">
        {caption}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
});
