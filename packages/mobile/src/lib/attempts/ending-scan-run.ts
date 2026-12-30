// One run of the check of how videos end (`ending-scan-engine.ts`), as data.

/**
 * How the run is doing. `set-aside`: the climber opened a video or did something else in the review. `interrupted`:
 * the app was left without the system keeping it running, Vision stopped, or the phone was needed for something else.
 * All but `done` go on where they were.
 */
export type ScanRunStatus = 'running' | 'cooling' | 'interrupted' | 'set-aside' | 'stopped' | 'done';

/** Whose videos are checked. The review's check needs a tap. The one of an import starts by itself. */
export type ScanAsker = 'review' | 'import';

/** The last run, in numbers. Try again goes on with the same one. A check after a finished one is a new run. */
export type EndingScanRun = {
  id: string;
  owner: string;
  asker: ScanAsker;
  status: ScanRunStatus;
  /** Set aside with Pause in the list of tasks, so only a tap goes on with it. */
  isPaused?: boolean;
  /** An import started it by itself (`send-check.ts`), and no tap went on with it. */
  isOwn?: boolean;
  /** Only videos are left that the import filed already. No row, card or message says anything about that. */
  isQuiet?: boolean;
  checked: number;
  total: number;
  /** How many look like sends. */
  likely: number;
  startedAt: number;
  /** When it last started or went on. */
  resumedAt: number;
  updatedAt: number;
};

let runs = 0;
export function newScanRun(owner: string, asker: ScanAsker): EndingScanRun {
  const now = Date.now();
  runs += 1;
  return {
    id: `${now}-${runs}`,
    owner,
    asker,
    status: 'running',
    checked: 0,
    total: 0,
    likely: 0,
    startedAt: now,
    resumedAt: now,
    updatedAt: now,
  };
}
