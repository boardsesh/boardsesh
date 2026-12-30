import { memo, useCallback, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
} from 'react-native';
import {
  taskDismissActions,
  taskLook,
  taskPercent,
  taskRowActions,
  type TaskActions,
  type TaskRecord,
} from '@boardsesh/long-tasks';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import type { AppMenuHandle } from '../AppMenu.types';
import { ArtRow } from '../ArtRow';
import { ROW_GUTTER } from '../art-slot';
import { ChromeIconButton, useChromeIconButtonSize } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { ProgressTrack } from './ProgressTrack';
import { TaskRowArt } from './TaskRowArt';
import { TaskSwipeRow, type TaskSwipeAction } from './TaskSwipeRow';
import {
  progressAccessibilityValue,
  TASK_ACTION_ICONS,
  TASK_KIND_GLYPHS,
  taskStateLook,
  taskWaitingReason,
} from './task-state-look';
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
 * second element of its own. Stop and Clear are also a trailing swipe, a hold
 * menu and screen reader actions.
 */
export const TaskRowView = memo(function TaskRowView({ record, actions, art, onOpen, testID }: TaskRowViewProps) {
  const { systemColors, brandColors, surfaces } = useTheme();
  const { fontScale } = useWindowDimensions();
  const words = useTaskWords();
  const look = taskLook(record.state);
  const { tone, glyph } = taskStateLook(look, taskWaitingReason(record.state));
  const buttonSlot = useChromeIconButtonSize('filled');
  const statusColor = look === 'failed' ? brandColors.error : systemColors.secondaryLabel;
  const largeText = fontScale >= STACKED_FONT_SCALE;
  const title = words.title(record);
  const status = words.status(record);
  const percent = taskPercent(record);
  const progress = percent === null ? null : percent / 100;
  const { primary } = taskRowActions(record, actions);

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
  const dismissNames = taskDismissActions(record, actions).join(',');
  const dismissals: TaskSwipeAction[] = useMemo(
    () =>
      taskDismissActions(record, actions).map((name) => ({
        name,
        label: words.action(record, name),
        icon: TASK_ACTION_ICONS[name],
        run: () => actions[name]?.(),
      })),
    // Keyed on what is offered, not on the record: a tick must not rebuild the swipe panel.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [dismissNames, record.kind, actions, words],
  );
  const menuActions = useMemo(() => dismissals.map(({ label }) => ({ label, destructive: true })), [dismissals]);
  const accessibilityActions = useMemo<AccessibilityActionInfo[] | undefined>(
    () => (dismissals.length > 0 ? dismissals.map(({ name, label }) => ({ name, label })) : undefined),
    [dismissals],
  );
  const handleAccessibilityAction = useCallback(
    ({ nativeEvent }: AccessibilityActionEvent) =>
      dismissals.find(({ name }) => name === nativeEvent.actionName)?.run(),
    [dismissals],
  );
  const selectFromMenu = useCallback((index: number) => dismissals[index]?.run(), [dismissals]);

  // iOS: the SwiftUI context menu owns the hold. Android: the row's own pressable wins the touch and hands it over.
  const menuRef = useRef<AppMenuHandle | null>(null);
  const openMenuFromHold = useCallback(() => {
    hapticLight();
    menuRef.current?.open();
  }, []);
  // Once anchored the row stays anchored, or losing the last action would remount it under a screen reader.
  const anchored = useRef(false);
  anchored.current ||= dismissals.length > 0;
  const isAnchored = anchored.current;
  const wrapTarget = useCallback(
    (target: ReactElement) => (
      <AppMenu
        actions={menuActions}
        onSelectIndex={selectFromMenu}
        trigger="longPress"
        menuKey={record.id}
        menuRef={menuRef}
        style={styles.menuAnchor}
      >
        {target}
      </AppMenu>
    ),
    [menuActions, selectFromMenu, record.id],
  );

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
      onLongPress={dismissals.length > 0 && Platform.OS === 'android' ? openMenuFromHold : undefined}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={handleAccessibilityAction}
      wrapTarget={isAnchored ? wrapTarget : undefined}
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
  return (
    <TaskSwipeRow rowKey={record.id} actions={dismissals} background={surfaces.grouped.card}>
      {row}
      {/* Outside the row's element, or a screen reader could not reach the button. */}
      {largeText && actionElement ? <View style={styles.stackedAction}>{actionElement}</View> : null}
    </TaskSwipeRow>
  );
});

const styles = StyleSheet.create({
  menuAnchor: { flex: 1, minWidth: 0 },
  under: { gap: spacing[1], alignSelf: 'stretch' },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[1] },
  glyph: { paddingTop: 3 },
  status: { flexShrink: 1, fontVariant: ['tabular-nums'] },
  stackedAction: { alignItems: 'flex-end', paddingHorizontal: ROW_GUTTER, paddingBottom: spacing[3] },
});
