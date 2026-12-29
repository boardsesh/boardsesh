import { StyleSheet, View } from 'react-native';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';
import { borderRadius, spacing } from '../../theme/tokens';
import { MediaProgressBadge } from './MediaProgressBadge';
import type { TaskProgress, TaskState } from './types';

const ITEMS: { state: TaskState; progress: TaskProgress; label: string }[] = [
  { state: 'done', progress: 1, label: 'Video 1, imported' },
  { state: 'done', progress: 1, label: 'Video 2, imported' },
  { state: 'done', progress: 1, label: 'Video 3, imported' },
  { state: 'running', progress: 0.7, label: 'Video 4, importing' },
  { state: 'running', progress: 0.25, label: 'Video 5, importing' },
  { state: 'running', progress: null, label: 'Video 6, reading' },
  { state: 'waiting', progress: null, label: 'Video 7, waiting for Wi-Fi' },
  { state: 'failed', progress: 0.4, label: 'Video 8, did not import' },
  { state: 'queued', progress: null, label: 'Video 9, queued' },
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
        {ITEMS.map(({ label, ...item }, index) => (
          <View key={label} style={styles.cell}>
            <View style={styles.still}>{art.still(index)}</View>
            <View style={styles.badge}>
              <MediaProgressBadge {...item} accessibilityLabel={label} />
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
