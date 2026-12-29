import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { taskLook, taskPercent, taskRowActions, type TaskActions, type TaskRecord } from '@boardsesh/long-tasks';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ROW_GUTTER } from '../art-slot';
import { ChromeIconButton, useChromeIconButtonSize } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { TaskRowArt } from './TaskRowArt';
import { progressAccessibilityValue, TASK_ACTION_ICONS, TASK_KIND_GLYPHS, taskStateLook } from './task-state-look';
import { useTaskWords } from './task-words';

export type TaskRowViewProps = {
  record: TaskRecord;
  /** What the engine offers now. The row picks its button from these, never from the record. */
  actions: TaskActions;
  /** A video still or a board thumbnail. A glyph for the kind of work stands in. */
  art?: ReactNode;
  /** A tap on the row, to the task's own screen. */
  onOpen?: () => void;
  testID?: string;
};

/** From here nothing fits beside the title: the action takes its own line, or words break mid-way. */
const STACKED_FONT_SCALE = 1.6;

/**
 * One task: title, one status line, the track and one button. The row is one
 * progress element (title as label, status line as value); its button is a
 * second element of its own. The other action is on a long press.
 */
export const TaskRowView = memo(function TaskRowView({ record, actions, art, onOpen, testID }: TaskRowViewProps) {
  const { systemColors, brandColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const words = useTaskWords();
  const look = taskLook(record.state);
  const { tone, glyph } = taskStateLook(look);
  const buttonSlot = useChromeIconButtonSize('filled');
  const statusColor = look === 'failed' ? brandColors.error : systemColors.secondaryLabel;
  const largeText = fontScale >= STACKED_FONT_SCALE;
  const title = words.title(record);
  const status = words.status(record);
  const percent = taskPercent(record);
  const progress = percent === null ? null : percent / 100;
  const { primary, secondary } = taskRowActions(record, actions);

  const actionElement = useMemo(
    () =>
      primary ? (
        <ChromeIconButton
          icon={TASK_ACTION_ICONS[primary]}
          role="action"
          glyphSize={17}
          accessibilityLabel={words.action(record, primary)}
          onPress={() => actions[primary]?.()}
        />
      ) : null,
    [primary, actions, record, words],
  );
  const artElement = useMemo(() => <TaskRowArt art={art} glyph={TASK_KIND_GLYPHS[record.kind]} />, [art, record.kind]);
  const accessibilityValue = useMemo(() => progressAccessibilityValue(progress, status), [progress, status]);
  const handleSecondary = useMemo(() => (secondary ? () => actions[secondary]?.() : undefined), [secondary, actions]);

  const row = (
    <ArtRow
      testID={testID}
      art={artElement}
      artSize="regular"
      title={title}
      titleVariant="body"
      accessibilityLabel={title}
      accessibilityRole="progressbar"
      accessibilityValue={accessibilityValue}
      onPress={onOpen}
      onLongPress={handleSecondary}
      longPressAccessibilityLabel={secondary ? words.action(record, secondary) : undefined}
      // A row with no action keeps a button's width, so the bars end on one line.
      accessory={largeText ? undefined : (actionElement ?? <View style={{ width: buttonSlot }} />)}
      subtitle={
        <View style={styles.under}>
          <View style={styles.statusLine}>
            {glyph ? (
              <View style={styles.glyph}>
                <Icon name={glyph} size={13} color={statusColor} textVariant="subheadline" />
              </View>
            ) : null}
            <Text variant="subheadline" color={statusColor} style={styles.status}>
              {status}
            </Text>
          </View>
          <ProgressTrack decorative progress={progress} tone={tone} accessibilityLabel={title} valueText={status} />
        </View>
      }
    />
  );
  if (!largeText || !actionElement) {
    return row;
  }
  // Outside the row's element, or a screen reader could not reach the button.
  return (
    <View>
      {row}
      <View style={styles.stackedAction}>{actionElement}</View>
    </View>
  );
});

const styles = StyleSheet.create({
  under: { gap: spacing[1], alignSelf: 'stretch' },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[1] },
  glyph: { paddingTop: 3 },
  status: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  stackedAction: { alignItems: 'flex-end', paddingHorizontal: ROW_GUTTER, paddingBottom: spacing[3] },
});
