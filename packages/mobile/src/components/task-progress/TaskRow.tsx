import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ArtRow } from '../ArtRow';
import { ChromeIconButton, useChromeIconButtonSize } from '../ChromeIconButton';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { ProgressTrack } from './ProgressTrack';
import { TaskRowArt } from './TaskRowArt';
import { isIconAction, taskStateLook } from './task-state-look';
import type { TaskAction, TaskProgress, TaskState } from './types';

export type TaskRowProps = {
  title: string;
  /** One line: "3 of 12", "Waiting for Wi-Fi". */
  status: string;
  state: TaskState;
  progress: TaskProgress;
  art?: ReactNode;
  glyph?: IconName;
  ring?: boolean;
  action?: TaskAction;
  testID?: string;
};

/** From here nothing fits beside the title: the action takes its own line, or words break mid-way. */
const STACKED_FONT_SCALE = 1.6;

const ACTION_ICONS = { stop: 'stop.fill', pause: 'pause', resume: 'play.fill' } as const;

export const TaskRow = memo(function TaskRow({
  title,
  status,
  state,
  progress,
  art,
  glyph,
  ring = false,
  action,
  testID,
}: TaskRowProps) {
  const { systemColors, brandColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const look = taskStateLook(state);
  const iconSlot = useChromeIconButtonSize('bare');
  const statusColor = state === 'failed' ? brandColors.error : systemColors.secondaryLabel;

  const actionElement = useMemo(() => {
    if (!action) {
      return undefined;
    }
    if (isIconAction(action.kind)) {
      return (
        <ChromeIconButton
          icon={ACTION_ICONS[action.kind as keyof typeof ACTION_ICONS]}
          appearance="bare"
          role="action"
          glyphSize={18}
          accessibilityLabel={action.label}
          onPress={action.onPress}
        />
      );
    }
    return <TextAction label={action.label} onPress={action.onPress} />;
  }, [action]);
  const largeText = fontScale >= STACKED_FONT_SCALE;

  const artElement = useMemo(
    () => (
      <TaskRowArt art={art} glyph={glyph} state={state} progress={progress} ring={ring} accessibilityLabel={title} />
    ),
    [art, glyph, state, progress, ring, title],
  );

  return (
    <ArtRow
      testID={testID}
      art={artElement}
      artSize="regular"
      title={title}
      titleVariant="body"
      accessibilityLabel={`${title}. ${status}`}
      // A row with no action keeps an icon's width, so the bars end on one line.
      accessory={largeText ? undefined : (actionElement ?? <View style={{ width: iconSlot }} />)}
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
          <ProgressTrack progress={progress} tone={look.tone} accessibilityLabel={title} valueText={status} />
          {largeText && actionElement ? <View style={styles.stackedAction}>{actionElement}</View> : null}
        </View>
      }
    />
  );
});

const styles = StyleSheet.create({
  under: { gap: spacing[1], alignSelf: 'stretch' },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[1] },
  glyph: { paddingTop: 3 },
  status: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  stackedAction: { alignItems: 'flex-end', paddingTop: spacing[2] },
});
