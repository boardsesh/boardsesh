import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { useActivitySheet } from './ActivitySheet';
import { RunningNowRow } from './RunningNowRow';
import { useHomeRunningNow } from './use-home-running-now';

function LiveHomeRunningNow() {
  const running = useHomeRunningNow();
  const { open, sheet } = useActivitySheet();
  // The sheet stays mounted while open, even once its last task has gone.
  return (
    <>
      {running ? (
        <RunningNowRow
          title={running.title}
          detail={running.detail}
          look={running.look}
          waitingFor={running.waitingFor}
          progress={running.progress}
          onPress={open}
        />
      ) : null}
      {sheet}
    </>
  );
}

/**
 * Home's "Running now" row and its sheet. Nothing without the flag, or with no task. The import that has a card in
 * Jump back in is not in the row; the sheet has it like any other.
 */
export function HomeRunningNow() {
  return isLongTasksOn() ? <LiveHomeRunningNow /> : null;
}
