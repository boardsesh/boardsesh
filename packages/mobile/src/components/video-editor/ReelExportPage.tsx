import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { reelExportTask } from '../../lib/long-tasks/adapters/reel-export';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import { SheetTopBar } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { TaskPage } from '../task-progress/TaskPage';
import { usePageTop } from '../video-post/use-page-top';

type ReelExportPageProps = {
  percent: number;
  isMade: boolean;
  onCancel: () => void;
  /** The copy as it will be: the video with everything on it. It masks itself in session recordings. */
  children: ReactNode;
};

let runs = 0;

/** In place of the editor while the copy for Instagram is made, as a long-running task. One page for one copy. */
export function ReelExportPage({ percent, isMade, onCancel, children }: ReelExportPageProps) {
  const { t } = useTranslation('common');
  const paddingTop = usePageTop();
  const [run] = useState(() => String((runs += 1)));
  // The work stops when the phone locks.
  useKeepAwakeWhile(true, 'reel');
  const heading = t('longTasks.reelExport');
  useEffect(() => announceQueued(heading), [heading]);
  const task = useMemo(
    () => reelExportTask({ run, percent, isMade, stop: onCancel }),
    [run, percent, isMade, onCancel],
  );
  const record = useScreenTask(task);
  const hero = (
    <View
      style={styles.hero}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {children}
    </View>
  );
  return (
    <View style={[styles.page, { paddingTop }]}>
      <SheetTopBar title="Instagram" leading={{ kind: 'cancel', onPress: onCancel }} />
      {record ? <TaskPage id={record.id} standIn={record} hero={hero} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  hero: { flex: 1, alignSelf: 'stretch' },
});
