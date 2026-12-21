import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompLives as CompLivesValue } from '../../lib/comps/comp-viewer-types';
import { useTheme } from '../../providers/theme-provider';

type CompLivesProps = {
  lives: CompLivesValue;
  /** Disc diameter in points. */
  size?: number;
  testID?: string;
};

/**
 * A climber's lives on every comp screen (epic #8916): the Comp screen, the
 * Comp sheet, the wall display and the judge pad. A filled disc per life
 * left, a ring per life lost, all in the label colour, so the TV and the
 * judge's phone read the same. Filled against hollow carries it, so it reads
 * without colour. One spoken value ("2 of 3 lives left") instead of a disc
 * each.
 */
export const CompLives = memo(function CompLives({ lives, size = 10, testID }: CompLivesProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const discs = Array.from({ length: Math.max(lives.total, lives.left) }, (_unused, index) => index < lives.left);
  return (
    <View
      style={[styles.row, { gap: Math.round(size / 2.5) }]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={t('climber.livesA11y', { left: lives.left, total: lives.total })}
      testID={testID}
    >
      {discs.map((filled, index) => (
        <View
          // Discs never reorder: the index is their identity.
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: Math.max(1.5, size / 7),
            borderColor: systemColors.label,
            backgroundColor: filled ? systemColors.label : 'transparent',
          }}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
