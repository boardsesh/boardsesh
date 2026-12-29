import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { taskListItems, taskSection } from '@boardsesh/long-tasks';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_ACTIONS, STORY_TASKS, storyTaskById } from '../../dev/fixtures/task-progress-records';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { SheetTopBar } from '../SheetTopBar';
import { ActivityList } from './ActivityList';
import { TaskRowView } from './TaskRowView';

const noop = () => {};

const ITEMS = taskListItems(
  STORY_TASKS.map(({ id }) => id),
  (id) => taskSection(storyTaskById(id).state),
);

const renderTask = (id: string) => <TaskRowView record={storyTaskById(id)} actions={STORY_ACTIONS} />;

/** The sheet's contents as they sit at their large detent, over a dimmed screen. */
function Sheet() {
  const insets = useSafeAreaInsets();
  const { surfaces } = useTheme();
  return (
    <View style={[styles.behind, { paddingTop: insets.top + spacing[2] }]}>
      <View style={[styles.sheet, { backgroundColor: surfaces.grouped.page }]}>
        <View style={styles.grabber} />
        <SheetTopBar title="Activity" leading={{ kind: 'close', onPress: noop }} />
        <ActivityList items={ITEMS} renderTask={renderTask} />
      </View>
    </View>
  );
}

const stories: StoryModule = {
  title: 'Task progress / Activity sheet',
  stories: { mixed: { name: 'Mixed states', layout: 'fullscreen', render: () => <Sheet /> } },
};
export default stories;

const styles = StyleSheet.create({
  behind: { flex: 1, backgroundColor: '#000' },
  sheet: {
    flex: 1,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    overflow: 'hidden',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: borderRadius.full,
    backgroundColor: '#6E6E73',
    marginVertical: spacing[2],
  },
});
