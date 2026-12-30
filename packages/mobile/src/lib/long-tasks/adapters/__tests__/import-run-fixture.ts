import { noContext } from '../../../attempts/import-pipeline/judge';
import {
  nothingFiled,
  type ImportRun,
  type RunVideo,
  type RunVideoState,
} from '../../../attempts/import-pipeline/state';
import type { ScanRunStatus } from '../../../attempts/ending-scan-engine';
import { NOW } from '../../__tests__/task-fixture';
import type { RunSurroundings } from '../import-run-record';

export const video = (state: RunVideoState, over: Partial<RunVideo> = {}): RunVideo => ({
  state,
  clipId: null,
  assetId: null,
  problem: null,
  cause: null,
  provenance: null,
  ...over,
});
export const videos = (count: number, state: RunVideoState, over?: Partial<RunVideo>) =>
  Array.from({ length: count }, (_, index) =>
    video(state, { ...(state === 'landed' && { clipId: `clip-${index}` }), ...over }),
  );

const none = { done: 0, total: 0 };
export const runOf = (over: Partial<ImportRun> = {}): ImportRun => ({
  filing: { ...nothingFiled, needsLook: over.match?.needLook.size ?? 0 },
  id: 'one',
  startedAt: NOW - 60_000,
  phase: 'copying',
  picked: 12,
  progress: { linking: none, copying: none, 'fetching-cloud': none, matching: none, checking: none },
  videos: videos(12, 'unlanded'),
  copies: {},
  questions: [],
  waitingFor: null,
  match: null,
  check: null,
  isReduced: false,
  isOffline: false,
  sessionId: null,
  preset: null,
  ...over,
});
/** A match in which these need the climber. */
export const matched = (needLook: number): ImportRun['match'] => ({
  matches: new Map(),
  recent: [],
  logs: new Map(),
  sends: [],
  outcomes: new Map(),
  context: noContext,
  isLogbookKnown: true,
  sure: new Set(),
  needLook: new Set(videos(needLook, 'landed').map(({ clipId }) => clipId!)),
});

export const checkingRun = (done: number, total: number): ImportRun =>
  runOf({
    videos: videos(12, 'landed'),
    match: matched(0),
    phase: 'checking',
    progress: { ...runOf().progress, checking: { done, total } },
  });

export const PHASES = ['picking', 'linking', 'copying', 'fetching-cloud', 'matching'];
export const around = (over: Partial<RunSurroundings> = {}): RunSurroundings => ({
  phases: PHASES,
  inTheAir: 0,
  scan: null,
  isKeptRunning: false,
  importTier: { is: 'needs-app-open' },
  isAway: false,
  canRetry: false,
  goesOnLater: false,
  ...over,
});
export const words = (key: string, params?: object) => ({
  namespace: 'video',
  key: `bulk.${key}`,
  ...(params && { params }),
});

/** The check of how videos end, which a test moves. */
export function fakeScan(owner: string) {
  const listeners = new Set<() => void>();
  let run: { id: string; status: ScanRunStatus } | null = null;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    isOnCard: false,
    run: () =>
      run && {
        ...run,
        owner,
        asker: 'review' as const,
        checked: 1,
        total: 3,
        likely: 0,
        startedAt: 1,
        resumedAt: 1,
        updatedAt: 1,
      },
    subscribe,
    say: (id: string, status: ScanRunStatus) => {
      run = { id, status };
      listeners.forEach((listener) => listener());
    },
  };
}
