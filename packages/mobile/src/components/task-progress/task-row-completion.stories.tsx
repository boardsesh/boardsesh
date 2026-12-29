import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { StoryPage, StoryPageLabel } from '../../dev/stories/StoryPage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { hapticSuccess } from '../../lib/haptics';
import { spacing } from '../../theme/tokens';
import { InsetGroupedList } from '../InsetGroupedList';
import { TaskRow } from './TaskRow';
import { useTaskStoryArt } from '../../dev/fixtures/task-progress-art';

const EXPECTED = ['0'] as const;
const noop = () => {};
const STEPS = 3;
const STEP_MS = 1200;
/** A beat on the finished row before the loop starts over. */
const HOLD_TICKS = 3;

/** Loops: 0 of 3, up to done, hold, again. `frozen` stops on the finished row. */
function Completion({ frozen, ...controls }: StoryRenderControls & { frozen: boolean }) {
  const art = useTaskStoryArt(EXPECTED, controls);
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
  if (!art) {
    return null;
  }
  return (
    <StoryPage ground="grouped">
      <StoryPageLabel>{frozen ? 'Finished' : 'Running to done'}</StoryPageLabel>
      <View style={styles.card}>
        <InsetGroupedList>
          <TaskRow
            title={isDone ? 'Posted 3 videos' : 'Posting 3 videos'}
            status={isDone ? 'Posted' : `${tick} of ${STEPS}`}
            state={isDone ? 'done' : 'running'}
            progress={isDone ? 1 : tick / STEPS}
            art={art.still(0)}
            ring
            action={
              isDone
                ? { kind: 'open', label: 'Watch', onPress: noop }
                : { kind: 'pause', label: 'Pause posting', onPress: noop }
            }
          />
        </InsetGroupedList>
      </View>
    </StoryPage>
  );
}

const stories: StoryModule = {
  title: 'Task progress / Completion',
  stories: {
    live: {
      name: 'Runs to done, on a loop',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Completion {...controls} frozen={false} />,
    },
    done: {
      name: 'Done',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Completion {...controls} frozen />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({ card: { paddingHorizontal: spacing[4] } });
