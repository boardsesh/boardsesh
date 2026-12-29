import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTaskIds } from '../../lib/long-tasks/hooks';
import { clearFinishedTasks, useTaskListItems } from '../../lib/long-tasks/task-surfaces';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { ActivityList } from './ActivityList';
import { TaskRow } from './TaskRow';
import { TellMeRow } from './TellMeRow';

const SNAP_POINTS = ['90%'];

export type ActivitySheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet is off screen: the caller unmounts it, and may then navigate. */
  onDismissed: () => void;
  /** A tap on a row that has somewhere to go. */
  onOpenTask: (open: () => void) => void;
};

/** Everything that is running, waiting, stuck or just finished. */
export const ActivitySheet = memo(function ActivitySheet({
  visible,
  onClose,
  onDismissed,
  onOpenTask,
}: ActivitySheetProps) {
  const { t } = useTranslation('common');
  const items = useTaskListItems();
  const ids = useTaskIds();
  const tellMe = useMemo(() => <TellMeRow ids={ids} />, [ids]);
  const renderTask = useCallback((id: string) => <TaskRow id={id} onOpen={onOpenTask} />, [onOpenTask]);
  const header = useMemo(
    () => (
      <SheetTopBar
        title={t('mobile.longTasks.sheet.title')}
        leading={{ kind: 'close', onPress: onClose, accessibilityLabel: t('mobile.longTasks.sheet.close') }}
      />
    ),
    [t, onClose],
  );
  return (
    <ModalSheet
      surfaceSize="list"
      visible={visible}
      snapPoints={SNAP_POINTS}
      header={header}
      scrollable={false}
      bodyClearsBottomInset
      enablePanDownToClose
      onClose={onClose}
      onFullyDismissed={onDismissed}
    >
      <ActivityList items={items} renderTask={renderTask} footer={tellMe} />
    </ModalSheet>
  );
});

/**
 * The sheet and its open state, for a row that opens it. `open` is stable.
 * Finished tasks are cleared once the sheet is gone.
 */
export function useActivitySheet() {
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const pendingOpen = useRef<(() => void) | null>(null);
  const open = useCallback(() => setPhase('open'), []);
  const close = useCallback(() => setPhase('closing'), []);
  const openTask = useCallback((target: () => void) => {
    pendingOpen.current = target;
    setPhase('closing');
  }, []);
  const dismissed = useCallback(() => {
    const target = pendingOpen.current;
    pendingOpen.current = null;
    // Before clearing: a finished task's own `open` goes with its row.
    target?.();
    clearFinishedTasks();
    setPhase('closed');
  }, []);
  const sheet =
    phase === 'closed' ? null : (
      <ActivitySheet visible={phase === 'open'} onClose={close} onDismissed={dismissed} onOpenTask={openTask} />
    );
  return { open, sheet };
}
