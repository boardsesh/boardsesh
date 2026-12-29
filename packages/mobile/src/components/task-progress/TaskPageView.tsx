import { memo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { taskLook, taskPercent, type TaskRecord } from '@boardsesh/long-tasks';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { progressAccessibilityValue, taskStateLook } from './task-state-look';
import { useTaskWords } from './task-words';

export type TaskPageViewProps = {
  /** A video still, a wall photo or a board thumbnail. It fills the slot. */
  hero: ReactNode;
  record: TaskRecord;
  /** Under the status: the row that offers to tell them when it is done. */
  footer?: ReactNode;
};

/** One thing you wait on. No action on the task in the body: Stop lives in the top bar. */
export const TaskPageView = memo(function TaskPageView({ hero, record, footer }: TaskPageViewProps) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const words = useTaskWords();
  const headline = words.title(record);
  const number = words.number(record);
  const percent = taskPercent(record);
  const progress = percent === null ? null : percent / 100;
  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[4] }]}>
      <View style={[styles.hero, { backgroundColor: systemColors.tertiaryFill }]}>{hero}</View>
      <View style={styles.status}>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={headline}
          accessibilityValue={progressAccessibilityValue(progress, words.status(record))}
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
            tone={taskStateLook(taskLook(record.state)).tone}
            accessibilityLabel={headline}
          />
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {words.capability(record)}
        </Text>
      </View>
      {footer}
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
