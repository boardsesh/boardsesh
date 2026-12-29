import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { taskLook, taskPercent, type TaskRecord } from '@boardsesh/long-tasks';
import { useTask } from '../../lib/long-tasks/hooks';
import { useTheme } from '../../providers/theme-provider';
import { ProgressRing } from './ProgressRing';
import { taskWaitingReason } from './task-state-look';
import { useTaskWords } from './task-words';

const DISC = 32;

/**
 * One item's 28 pt ring on a neutral disc, for the corner of its picture in a
 * grid, as in Photos. For video stills; never on climb art.
 */
export const MediaProgressBadgeView = memo(function MediaProgressBadgeView({ record }: { record: TaskRecord }) {
  const { surfaces } = useTheme();
  const words = useTaskWords();
  const percent = taskPercent(record);
  return (
    <View style={[styles.disc, { backgroundColor: surfaces.grouped.card }]}>
      <ProgressRing
        size={28}
        look={taskLook(record.state)}
        waitingFor={taskWaitingReason(record.state)}
        progress={percent === null ? null : percent / 100}
        accessibilityLabel={`${words.title(record)}. ${words.status(record)}`}
      />
    </View>
  );
});

export const MediaProgressBadge = memo(function MediaProgressBadge({ id }: { id: string }) {
  const record = useTask(id);
  return record ? <MediaProgressBadgeView record={record} /> : null;
});

const styles = StyleSheet.create({
  disc: { width: DISC, height: DISC, borderRadius: DISC / 2, alignItems: 'center', justifyContent: 'center' },
});
