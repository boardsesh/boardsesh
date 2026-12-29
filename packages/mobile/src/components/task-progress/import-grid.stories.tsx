import { StyleSheet, View } from 'react-native';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';
import { storyTask } from '../../dev/fixtures/task-progress-records';
import { borderRadius, spacing } from '../../theme/tokens';
import { MediaProgressBadgeView } from './MediaProgressBadge';

const video = (index: number, state: TaskRecord['state'], fraction?: number) =>
  storyTask(`video-${index}`, `Video ${index}`, {
    kind: 'video-import',
    state,
    progress: fraction === undefined ? { type: 'unknown' } : { type: 'fraction', fraction },
  });

const ITEMS: readonly TaskRecord[] = [
  video(1, { is: 'done' }),
  video(2, { is: 'done' }),
  video(3, { is: 'done' }),
  video(4, { is: 'running' }, 0.7),
  video(5, { is: 'running' }, 0.25),
  video(6, { is: 'running' }),
  video(7, { is: 'waiting', reason: 'wifi' }),
  video(8, { is: 'stopped' }, 0.4),
  video(9, { is: 'queued' }),
];
const EXPECTED = ITEMS.map((_, index) => String(index));

function ImportGrid(controls: StoryRenderControls) {
  const art = useTaskStoryArt(EXPECTED, controls);
  if (!art) {
    return null;
  }
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>Importing 9 videos</StoryPageLabel>
      <View style={styles.grid}>
        {ITEMS.map((record, index) => (
          <View key={record.id} style={styles.cell}>
            <View style={styles.still}>{art.still(index)}</View>
            <View style={styles.badge}>
              <MediaProgressBadgeView record={record} />
            </View>
          </View>
        ))}
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Task progress / Import grid',
  stories: {
    default: {
      name: 'A badge per video',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <ImportGrid {...controls} />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing[4] },
  cell: { width: '33.333%', aspectRatio: 0.75, padding: 2 },
  still: { flex: 1, borderRadius: borderRadius.sm, overflow: 'hidden' },
  badge: { position: 'absolute', right: spacing[2], bottom: spacing[2] },
});
