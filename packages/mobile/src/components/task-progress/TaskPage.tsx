import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { taskStateLook } from './task-state-look';
import type { TaskProgress, TaskState } from './types';

export type TaskPageProps = {
  /** A video still, a wall photo or a board thumbnail. It fills the slot. */
  hero: ReactNode;
  headline: string;
  state: TaskState;
  progress: TaskProgress;
  /** The one number: "3 of 12", "42%", "3 ahead of you". */
  number?: string;
  /** Whether the climber can leave the app. */
  sentence: string;
};

/** One thing you wait on. No buttons in the body: Stop lives in the top bar. */
export const TaskPage = memo(function TaskPage({ hero, headline, state, progress, number, sentence }: TaskPageProps) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[4] }]}>
      <View style={[styles.hero, { backgroundColor: systemColors.tertiaryFill }]}>{hero}</View>
      <View style={styles.status}>
        <Text variant="title3" emphasized accessibilityRole="header" accessibilityLiveRegion="polite">
          {headline}
        </Text>
        <ProgressTrack
          progress={progress}
          tone={taskStateLook(state).tone}
          accessibilityLabel={headline}
          valueText={number}
        />
        {number ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.number}>
            {number}
          </Text>
        ) : null}
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {sentence}
        </Text>
      </View>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingHorizontal: spacing[4], paddingTop: spacing[2], gap: spacing[5] },
  hero: {
    flexGrow: 1,
    minHeight: 280,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  status: { gap: spacing[2] },
  number: { textAlign: 'right', fontVariant: ['tabular-nums'] },
});
