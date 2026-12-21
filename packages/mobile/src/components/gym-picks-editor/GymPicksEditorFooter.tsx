import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

/**
 * Under the picks: how many there are and that climbers get them in this
 * order, then "Add a list" as a row of its own card, the way Settings adds an
 * item to a list.
 */
export const GymPicksEditorFooter = memo(function GymPicksEditorFooter({
  pickCount,
  onAdd,
}: {
  pickCount: number;
  onAdd: () => void;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const addLabel = t('mobile.gymPicksEditor.addList');
  return (
    <View>
      {pickCount > 0 ? (
        <Text variant="footnote" tone="secondary" style={styles.count}>
          {t('mobile.gymPicksEditor.footer', { count: pickCount })}
        </Text>
      ) : null}
      <View style={styles.addGroup}>
        <InsetGroupedList separatorInset="gutter">
          <PressableSurface
            onPress={onAdd}
            feedback="opacity"
            accessibilityRole="button"
            accessibilityLabel={addLabel}
            style={insetGroupedRowStyles.row}
            testID="gym-picks-add"
          >
            <View style={insetGroupedRowStyles.leading}>
              <Icon name="add" size={20} color={systemColors.accent} />
            </View>
            <Text variant="body" color={systemColors.accent} style={insetGroupedRowStyles.text}>
              {addLabel}
            </Text>
          </PressableSurface>
        </InsetGroupedList>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  // A grouped list's footer: the card's gutter plus its row gutter.
  count: { paddingHorizontal: spacing[8], paddingTop: spacing[2] },
  addGroup: { paddingHorizontal: spacing[4], paddingTop: spacing[6] },
});
