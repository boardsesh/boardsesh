import { setTimeout as pause } from 'node:timers/promises';
import { RolloutError } from '../climb-opinion-rollout';

export type LiveOpinionPace = {
  check(): void;
  afterCommit(): Promise<void>;
};

// Measure page reads, retries and commit latency together. Never sleep inside
// a transaction or charge the next batch for time spent yielding to live saves.
export function createLiveOpinionPace(
  log: (message: string) => void,
  clock: { now(): number; sleep(ms: number): Promise<void> } = { now: () => performance.now(), sleep: pause },
): LiveOpinionPace {
  let started = clock.now();
  let committed = 0;
  const check = () => {
    if (clock.now() - started >= 5_000) {
      throw new RolloutError(
        'Database work took at least 5 seconds. Check tick saves and replica lag before resuming.',
      );
    }
  };
  return {
    check,
    async afterCommit() {
      check();
      committed++;
      if (committed % 50 === 0) {
        log(`Committed ${committed} batches in this run.`);
      }
      await clock.sleep(1_000);
      started = clock.now();
    },
  };
}
