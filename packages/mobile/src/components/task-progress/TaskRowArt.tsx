import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ART_SLOTS } from '../art-slot';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { ProgressRing } from './ProgressRing';
import type { TaskProgress, TaskState } from './types';

export type TaskRowArtProps = {
  /** A video still or a board thumbnail. Never rendered climb art with a ring on it. */
  art?: ReactNode;
  /** Stands in when there is no picture. */
  glyph?: IconName;
  state: TaskState;
  progress: TaskProgress;
  /** A 28 pt ring on a neutral disc at the picture's corner. */
  ring?: boolean;
  accessibilityLabel: string;
};

const DISC = 32;

export const TaskRowArt = memo(function TaskRowArt({
  art,
  glyph = 'video',
  state,
  progress,
  ring = false,
  accessibilityLabel,
}: TaskRowArtProps) {
  const { systemColors, surfaces } = useTheme();
  return (
    <View style={styles.slot}>
      <View style={[styles.picture, { backgroundColor: systemColors.tertiaryFill }]}>
        {art ?? <Icon name={glyph} size={22} color={systemColors.secondaryLabel} maxFontSizeMultiplier={1} />}
      </View>
      {ring ? (
        <View style={[styles.disc, { backgroundColor: surfaces.grouped.card }]}>
          <ProgressRing size={28} state={state} progress={progress} accessibilityLabel={accessibilityLabel} />
        </View>
      ) : null}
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
  disc: {
    position: 'absolute',
    right: -10,
    bottom: -8,
    width: DISC,
    height: DISC,
    borderRadius: DISC / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
