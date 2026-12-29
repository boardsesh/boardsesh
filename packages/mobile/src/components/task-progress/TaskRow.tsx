import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ROW_GUTTER } from '../art-slot';
import { ChromeIconButton, useChromeIconButtonSize } from '../ChromeIconButton';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { TaskRowArt } from './TaskRowArt';
import { progressAccessibilityValue, TASK_ACTION_ICONS, taskStateLook } from './task-state-look';
import type { TaskAction, TaskProgress, TaskState } from './types';

export type TaskRowProps = {
  title: string;
  /** One line: "3 of 12", "Waiting for Wi-Fi". */
  status: string;
  state: TaskState;
  progress: TaskProgress;
  art?: ReactNode;
  glyph?: IconName;
  action?: TaskAction;
  testID?: string;
};

/** From here nothing fits beside the title: the action takes its own line, or words break mid-way. */
const STACKED_FONT_SCALE = 1.6;

/**
 * One task. The row is one progress element (title as label, status line as
 * value); its button is a second element of its own.
 */
export const TaskRow = memo(function TaskRow({
  title,
  status,
  state,
  progress,
  art,
  glyph,
  action,
  testID,
}: TaskRowProps) {
  const { systemColors, brandColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const look = taskStateLook(state);
  const buttonSlot = useChromeIconButtonSize('filled');
  const statusColor = state === 'failed' ? brandColors.error : systemColors.secondaryLabel;
  const largeText = fontScale >= STACKED_FONT_SCALE;

  const actionElement = useMemo(
    () =>
      action ? (
        <ChromeIconButton
          icon={TASK_ACTION_ICONS[action.kind]}
          role="action"
          glyphSize={17}
          accessibilityLabel={action.label}
          onPress={action.onPress}
        />
      ) : null,
    [action],
  );
  const artElement = useMemo(() => <TaskRowArt art={art} glyph={glyph} />, [art, glyph]);
  const accessibilityValue = useMemo(() => progressAccessibilityValue(progress, status), [progress, status]);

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
      // A row with no action keeps a button's width, so the bars end on one line.
      accessory={largeText ? undefined : (actionElement ?? <View style={{ width: buttonSlot }} />)}
      subtitle={
        <View style={styles.under}>
          <View style={styles.statusLine}>
            {look.glyph ? (
              <View style={styles.glyph}>
                <Icon name={look.glyph} size={13} color={statusColor} textVariant="subheadline" />
              </View>
            ) : null}
            <Text variant="subheadline" color={statusColor} style={styles.status}>
              {status}
            </Text>
          </View>
          <ProgressTrack
            decorative
            progress={progress}
            tone={look.tone}
            accessibilityLabel={title}
            valueText={status}
          />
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
