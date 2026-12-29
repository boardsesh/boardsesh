import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { progressAccessibilityValue, taskStateLook } from './task-state-look';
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
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={headline}
          accessibilityValue={progressAccessibilityValue(progress, number)}
          accessibilityLiveRegion="polite"
          style={styles.status}
        >
          <View style={styles.headline}>
            <Text variant="title3" emphasized style={styles.title}>
              {headline}
            </Text>
            {number ? (
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.number}>
                {number}
              </Text>
            ) : null}
          </View>
          <ProgressTrack
            decorative
            progress={progress}
            tone={taskStateLook(state).tone}
            accessibilityLabel={headline}
          />
        </View>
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
  // Wraps rather than truncates: at the largest type the number takes the next line, still trailing.
  headline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[3] },
  title: { flexShrink: 1 },
  number: { marginStart: 'auto', fontVariant: ['tabular-nums'] },
});
