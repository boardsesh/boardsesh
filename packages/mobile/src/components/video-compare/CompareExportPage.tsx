import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { announceQueued } from '../../lib/announce-queued';
import { compareExportTask } from '../../lib/long-tasks/adapters/compare-export';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import { storyColors } from '../story-player/story-palette';
import { TaskPage } from '../task-progress/TaskPage';
import { CompareTopBar } from './CompareTopBar';
import type { SharingPageProps } from './SharingPage';
import { ShareArt } from './ShareArt';
import { TriesHero } from './TriesHero';

const NO_STILLS = {};

/** In place of the videos while one is made of them, as a long-running task. */
export function CompareExportPage({ comparison, making, percent, onStanding, onCancel, ...bar }: SharingPageProps) {
  const { t } = useTranslation('common');
  const { top } = useSafeAreaInsets();
  const { owner, id, videos } = comparison;
  const { go, words, isMade = false, stills = NO_STILLS } = making;
  // iOS stops the work when the phone locks.
  useKeepAwakeWhile(true, 'compare-share');
  const heading = t('longTasks.compareExport');
  useEffect(() => announceQueued(heading), [heading]);
  const task = useMemo(
    () => compareExportTask({ owner, id, go, percent, isMade, stop: onCancel }),
    [owner, id, go, percent, isMade, onCancel],
  );
  const record = useScreenTask(task);
  const hero = useMemo(() => <TriesHero stills={stills} videos={videos} />, [stills, videos]);
  return (
    <View style={[styles.page, { paddingTop: top }]}>
      <CompareTopBar {...bar} menu={[]} onCancel={onCancel} />
      {record ? <TaskPage id={record.id} standIn={record} hero={hero} /> : null}
      <ShareArt key={go} words={words} onStanding={onStanding} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: storyColors.ground } });
