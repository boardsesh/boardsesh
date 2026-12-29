import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_ACTIONS, storyTask } from '../../dev/fixtures/task-progress-records';
import { hapticSuccess } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { TaskRowView } from './TaskRowView';

const STEPS = 3;
const STEP_MS = 1200;
/** A beat on the finished row before the loop starts over. */
const HOLD_TICKS = 3;

/** Loops: 0 of 3, up to done, hold, again. `frozen` stops on the finished row. */
function Completion({ frozen }: { frozen: boolean }) {
  const [tick, setTick] = useState(frozen ? STEPS : 1);
  useEffect(() => {
    if (frozen) {
      return;
    }
    const timer = setInterval(() => setTick((value) => (value + 1) % (STEPS + HOLD_TICKS)), STEP_MS);
    return () => clearInterval(timer);
  }, [frozen]);
  const isDone = tick >= STEPS;
  useEffect(() => {
    if (isDone && !frozen) {
      hapticSuccess();
    }
  }, [isDone, frozen]);
  const record = storyTask('completion', isDone ? 'Posted 3 videos' : 'Posting 3 videos', {
    canPause: true,
    progress: { type: 'units', done: Math.min(tick, STEPS), total: STEPS, unit: 'videos' },
    state: { is: isDone ? 'done' : 'running' },
  });
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>{frozen ? 'Finished' : 'Running to done'}</StoryPageLabel>
      <View style={styles.card}>
        <InsetGroupedList>
          <TaskRowView record={record} actions={STORY_ACTIONS} />
        </InsetGroupedList>
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Task progress / Completion',
  stories: {
    live: { name: 'Runs to done, on a loop', layout: 'fullscreen', render: () => <Completion frozen={false} /> },
    done: { name: 'Done', layout: 'fullscreen', render: () => <Completion frozen /> },
  },
};
export default stories;

const styles = StyleSheet.create({ card: { paddingHorizontal: spacing[4] } });
