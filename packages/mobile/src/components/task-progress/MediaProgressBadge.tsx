import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { ProgressRing } from './ProgressRing';
import type { TaskProgress, TaskState } from './types';

const DISC = 32;

export type MediaProgressBadgeProps = {
  state: TaskState;
  progress: TaskProgress;
  accessibilityLabel: string;
};

/**
 * One item's 28 pt ring on a neutral disc, for the corner of its picture in a
 * grid, as in Photos. For video stills; never on climb art.
 */
export const MediaProgressBadge = memo(function MediaProgressBadge({
  state,
  progress,
  accessibilityLabel,
}: MediaProgressBadgeProps) {
  const { surfaces } = useTheme();
  return (
    <View style={[styles.disc, { backgroundColor: surfaces.grouped.card }]}>
      <ProgressRing size={28} state={state} progress={progress} accessibilityLabel={accessibilityLabel} />
    </View>
  );
});

const styles = StyleSheet.create({
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignItems: 'center', justifyContent: 'center' },
});
