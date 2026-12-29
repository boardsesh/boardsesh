import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { TaskRow } from './TaskRow';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';
import { taskStateRows, type TaskStoryLanguage } from '../../dev/fixtures/task-progress-rows';

const EXPECTED = ['0', '1', '2', 'board'] as const;

function States({ language, ...controls }: StoryRenderControls & { language: TaskStoryLanguage }) {
  const art = useTaskStoryArt(EXPECTED, controls);
  if (!art) {
    return null;
  }
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>Task rows: eight states</StoryPageLabel>
      <View style={styles.card}>
        <InsetGroupedList>
          {taskStateRows(art, language).map(({ id, ...row }) => (
            <TaskRow key={id} {...row} />
          ))}
        </InsetGroupedList>
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Task progress / Row',
  stories: {
    states: {
      name: 'Eight states',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <States {...controls} language="en" />,
    },
    german: {
      name: 'Eight states, German placeholder copy',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <States {...controls} language="de" />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({ card: { paddingHorizontal: spacing[4] } });
