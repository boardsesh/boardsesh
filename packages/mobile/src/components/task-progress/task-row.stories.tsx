import { StyleSheet, View } from 'react-native';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';
import { STORY_ACTIONS, STORY_TASKS, storyTask } from '../../dev/fixtures/task-progress-records';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { TaskRowView } from './TaskRowView';

const WAITING = (
  [
    ['wifi', 'Importing 12 videos'],
    ['signal', 'Posting 3 videos'],
    ['climber-answer', 'Posting a send'],
    ['server', 'Making your video'],
    ['storage', 'Downloading Kilter Board'],
    ['ahead-in-line', 'Finding holds'],
  ] as const
).map(([reason, title]) =>
  storyTask(reason, title, {
    progress: { type: 'fraction', fraction: 0.4 },
    state: reason === 'ahead-in-line' ? { is: 'waiting', reason, ahead: 2 } : { is: 'waiting', reason },
  }),
);

function Waiting() {
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>Waiting rows: one glyph per reason</StoryPageLabel>
      <View style={styles.card}>
        <InsetGroupedList>
          {WAITING.map((record) => (
            <TaskRowView key={record.id} record={record} actions={STORY_ACTIONS} />
          ))}
        </InsetGroupedList>
      </View>
    </StoryPage>
  );
}

const EXPECTED = ['0', '1', '2', 'board'] as const;

function States(controls: StoryRenderControls) {
  const art = useTaskStoryArt(EXPECTED, controls);
  if (!art) {
    return null;
  }
  const pictures = {
    known: art.still(0),
    waiting: art.still(1),
    system: art.still(2),
    unknown: art.board,
  } as Record<string, React.ReactNode>;
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>Task rows: eight states</StoryPageLabel>
      <View style={styles.card}>
        <InsetGroupedList>
          {STORY_TASKS.map((record) => (
            <TaskRowView key={record.id} record={record} actions={STORY_ACTIONS} art={pictures[record.id]} />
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
      render: (controls) => <States {...controls} />,
    },
    waiting: { name: 'Waiting reasons', layout: 'fullscreen', render: () => <Waiting /> },
  },
};
export default stories;

const styles = StyleSheet.create({ card: { paddingHorizontal: spacing[4] } });
