import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { announceQueued } from '../../lib/announce-queued';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { SheetTopBar } from '../SheetTopBar';
import { TaskPage } from '../task-progress/TaskPage';
import { AttemptStill } from './AttemptStill';
import { reviewStill } from './review-still';

/** As sharp as the phone shows it at this size, and still one small frame. */
const HERO_SIDE = 1080;

type FindTriesPageProps = {
  archive: Archive;
  clip: ReviewClip;
  record: TaskRecord;
  /** The title of the task, for a screen reader when the page comes. */
  heading: string;
  /** Stops the work. Finding tries goes back to the video, adding clips to the splits. */
  onCancel: () => void;
};

/** One long video while its tries are found, or while the chosen ones are added. */
export default function FindTriesPage({ archive, clip, record, heading, onCancel }: FindTriesPageProps) {
  const { t } = useTranslation('video');
  const { top } = useSafeAreaInsets();
  useEffect(() => announceQueued(heading), [heading]);
  const hero = useMemo(
    () => <AttemptStill archive={archive} attempt={reviewStill(clip)} style={styles.still} longestSide={HERO_SIDE} />,
    [archive, clip],
  );
  return (
    <View style={[styles.page, { paddingTop: top }]}>
      <SheetTopBar title={t('turns.find')} leading={{ kind: 'cancel', onPress: onCancel }} />
      <TaskPage id={record.id} standIn={record} hero={hero} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  // It fills the slot, which has the corners.
  still: { ...StyleSheet.absoluteFill, width: '100%', height: '100%', borderRadius: 0 },
});
