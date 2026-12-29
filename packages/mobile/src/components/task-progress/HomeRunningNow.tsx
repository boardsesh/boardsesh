import { useActivitySheet } from './ActivitySheet';
import { RunningNowRow } from './RunningNowRow';
import { useRunningNow } from './use-running-now';

/** Home's "Running now" row and its sheet. Nothing with no task. */
export function HomeRunningNow() {
  const running = useRunningNow();
  const { open, sheet } = useActivitySheet();
  // The sheet stays mounted while open, even once its last task has gone.
  return (
    <>
      {running ? (
        <RunningNowRow
          title={running.title}
          detail={running.detail}
          look={running.look}
          progress={running.progress}
          onPress={open}
        />
      ) : null}
      {sheet}
    </>
  );
}
