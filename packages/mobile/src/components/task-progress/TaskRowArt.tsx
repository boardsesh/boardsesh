import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ART_SLOTS } from '../art-slot';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';

export type TaskRowArtProps = {
  /** A video still or a board thumbnail. Nothing is drawn over it: the row's bar is the progress. */
  art?: ReactNode;
  /** Stands in when there is no picture. */
  glyph?: IconName;
};

export const TaskRowArt = memo(function TaskRowArt({ art, glyph = 'video' }: TaskRowArtProps) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.slot}>
      <View style={[styles.picture, { backgroundColor: systemColors.tertiaryFill }]}>
        {art ?? <Icon name={glyph} size={22} color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  slot: { ...ART_SLOTS.regular },
  picture: {
    ...ART_SLOTS.regular,
    borderRadius: borderRadius.md,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
