import { memo, useEffect, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  hasEnded,
  taskLook,
  taskPercent,
  taskPhaseLine,
  type TaskPhaseLine,
  type TaskRecord,
  type Words,
} from '@boardsesh/long-tasks';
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

/**
 * Which words a step says: its key and the text that goes in it (a wall, a
 * board). Numbers are counts, left out so a count doesn't talk on every tick.
 */
function wordsKey({ namespace, key, params }: Words): string {
  const named = Object.entries(params ?? {}).filter(([, param]) => typeof param === 'string');
  return `${namespace}:${key}:${JSON.stringify(named.sort(([first], [second]) => first.localeCompare(second)))}`;
}

/** Speaks a new step, politely. */
function usePhaseAnnouncement(record: TaskRecord, line: TaskPhaseLine | null, text: string | undefined) {
  const key = line?.isShown && line.words ? wordsKey(line.words) : null;
  const heard = useRef({ id: record.id, key });
  useEffect(() => {
    const before = heard.current;
    if (before.id !== record.id) {
      heard.current = { id: record.id, key };
      return;
    }
    // A pause has no phase: keep the last one, so resuming it says nothing.
    if (!key || !text || before.key === key) {
      return;
    }
    heard.current = { id: record.id, key };
    if (Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
    } else {
      AccessibilityInfo.announceForAccessibility(text);
    }
  }, [record.id, key, text]);
}

/** One thing you wait on. No action on the task in the body: Stop lives in the top bar. */
export const TaskPageView = memo(function TaskPageView({ hero, record, footer }: TaskPageViewProps) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const words = useTaskWords();
  const headline = words.title(record);
  const number = words.number(record);
  const phaseLine = taskPhaseLine(record);
  // An unshown line still holds its words, so it is exactly as tall and the track stays put.
  const phase = phaseLine?.words ? words.say(phaseLine.words) : undefined;
  usePhaseAnnouncement(record, phaseLine, phase);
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
          {phaseLine ? (
            <Text
              variant="subheadline"
              color={systemColors.secondaryLabel}
              style={phaseLine.isShown ? undefined : styles.unshown}
            >
              {phase ?? ' '}
            </Text>
          ) : null}
          <ProgressTrack
            decorative
            progress={progress}
            tone={taskStateLook(taskLook(record.state)).tone}
            accessibilityLabel={headline}
          />
        </View>
        {hasEnded(record.state) ? null : (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {words.capability(record)}
          </Text>
        )}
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
  unshown: { opacity: 0 },
});
