/** What a task does. One adapter per kind turns its engine's state into records. */
export type TaskKind =
  | 'video-post'
  | 'video-import'
  | 'cloud-download'
  | 'ending-scan'
  | 'find-tries'
  | 'compare-export'
  | 'reel-export'
  | 'board-download'
  | 'logbook-import'
  | 'moonboard-import'
  | 'spray-detection'
  | 'data-export'
  | 'file-logbook-import'
  | 'spray-photo-upload'
  | 'wled-install';

/** An i18n key and what goes in it. Never a rendered string: a record outlives a change of language. */
export type Words = {
  readonly namespace: string;
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
};

export type ProgressUnit = 'videos' | 'bytes' | 'climbs' | 'rows' | 'files';

/** One step of a task that has several. `weight` is its share of the whole, on any scale. */
export type ProgressPhase = {
  readonly id: string;
  readonly weight: number;
  readonly words: Words;
};

export type Progress =
  | { readonly type: 'unknown' }
  /** From 0 to 1. */
  | { readonly type: 'fraction'; readonly fraction: number }
  | { readonly type: 'units'; readonly done: number; readonly total: number; readonly unit: ProgressUnit }
  | {
      readonly type: 'phases';
      readonly phases: readonly ProgressPhase[];
      /** Index of the phase at work. `phases.length` once all are behind it. */
      readonly current: number;
      /** How far that phase is, from 0 to 1. Null while it can't say. */
      readonly phaseFraction: number | null;
    };

export type WaitingReason =
  | 'wifi'
  | 'signal'
  | 'climber-answer'
  | 'server'
  | 'storage'
  | 'ahead-in-line'
  /** It broke off with the app away and goes on by itself once the climber is back. Nothing for them to look at. */
  | 'app-open';

export type TaskState =
  | { readonly is: 'queued' }
  | { readonly is: 'running' }
  /** `ahead` goes with `ahead-in-line`: how many are before this one. */
  | { readonly is: 'waiting'; readonly reason: WaitingReason; readonly ahead?: number }
  | { readonly is: 'paused'; readonly by: 'system' | 'user' | 'heat' }
  | { readonly is: 'stopped' }
  | { readonly is: 'failed'; readonly reason: Words; readonly isRetryable: boolean }
  | { readonly is: 'done'; readonly result?: Words };

/**
 * Whether the climber can leave the app. The screen reads `is` and picks one of two sentences; the background policy
 * reads `via` to know what keeps the task alive.
 */
export type Tier =
  | {
      readonly is: 'keeps-going';
      readonly via: 'system-card' | 'foreground-service' | 'system-transfer' | 'server';
    }
  | { readonly is: 'needs-app-open' };

/** One long-running task, as every surface shows it. Times are epoch milliseconds. */
export type TaskRecord = {
  readonly id: string;
  readonly kind: TaskKind;
  /** The account it belongs to. Null when it belongs to nobody. */
  readonly owner: string | null;
  readonly title: Words;
  readonly subtitle?: Words;
  readonly progress: Progress;
  readonly state: TaskState;
  readonly tier: Tier;
  /** `automatic` work was never asked for: it stays off the system card and never notifies. */
  readonly origin: 'user' | 'automatic';
  readonly canStop: boolean;
  readonly canPause: boolean;
  /** Ask before stopping, because work would be lost. */
  readonly confirmStop: boolean;
  /** The screen a tap on the task opens. */
  readonly home: { readonly path: string; readonly params?: Readonly<Record<string, string>> };
  /** The engine taps the phone itself when this finishes, so the shared success tap stays quiet. */
  readonly ownsSuccessTap?: boolean;
  /** Its own screen is open and says what went wrong, so no other screen warns about a failure. The list still has it. */
  readonly ownsFailure?: boolean;
  /**
   * What `shouldNotify` may say with the climber away. `failure-only`: another notice, such as the server's push,
   * already says that it went well, but nothing says that it failed. `never` covers a failure too, for a task whose own
   * notice says both.
   */
  readonly notifyOnDone: 'never' | 'failure-only' | 'when-away';
  readonly createdAt: number;
  /** When this run first started working. A retry starts over. */
  readonly startedAt?: number;
  readonly updatedAt: number;
  /** When it was done, failed or stopped. */
  readonly endedAt?: number;
};

/** What the climber can do to a task. Each calls the engine's own function. */
export type TaskActions = {
  readonly stop?: () => void;
  readonly pause?: () => void;
  readonly resume?: () => void;
  readonly retry?: () => void;
  readonly clear?: () => void;
};
