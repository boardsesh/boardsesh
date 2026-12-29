import type { ProgressPhase, Words } from '@boardsesh/long-tasks';
import type { ImportRun, PhaseCount, RunPhase, WorkPhase } from '../../attempts/import-pipeline/state';
import { cloudWords } from './cloud-download-words';
import { runWords } from './import-run-words';

/** `checking` looks at how the videos end. Only iOS can. */
type KnownPhase = WorkPhase | 'checking';
type Step = { id: string; weight: number; words: (count: PhaseCount | undefined) => Words };

const counted = (key: string, plain: Words) => (count: PhaseCount | undefined) =>
  count?.total ? runWords(`${key}Count`, { ...count }) : plain;
const getting: Step = { id: 'getting', weight: 1, words: () => runWords('getting') };

/** Weights are a guess at how long each takes next to the others. */
const STEPS: Readonly<Record<KnownPhase, Step>> = {
  picking: getting,
  linking: getting,
  copying: { id: 'copying', weight: 4, words: counted('bringing', runWords('bringing')) },
  'fetching-cloud': { id: 'fetching-cloud', weight: 4, words: counted('cloud', cloudWords('gettingSome')) },
  matching: { id: 'matching', weight: 1, words: () => runWords('matching') },
  checking: { id: 'checking', weight: 4, words: counted('checking', runWords('checking')) },
};
/** Nothing works on the run in these. A phase that is in neither table is work this version has no words for. */
const RESTS: Readonly<Record<Exclude<RunPhase, KnownPhase>, true>> = {
  waiting: true,
  ready: true,
  'needs-look': true,
  failed: true,
  stopped: true,
};

const stepOf = (phase: string): Step =>
  Object.hasOwn(STEPS, phase) ? STEPS[phase as KnownPhase] : { id: phase, weight: 1, words: () => runWords('working') };

export const isAtWork = ({ phase }: Pick<ImportRun, 'phase'>): boolean => !Object.hasOwn(RESTS, phase);

/** What a run that waits is at. A reason this version doesn't know leaves it where the last step ends. */
const WAITS_IN: Readonly<Record<string, KnownPhase | undefined>> = { logbook: 'matching', 'send-check': 'checking' };
/** The step at work. Null once nothing is, and while it waits for the climber. */
function phaseAtWork(run: ImportRun): string | null {
  if (isAtWork(run)) {
    return run.phase;
  }
  return run.phase === 'waiting' ? (WAITS_IN[run.waitingFor ?? ''] ?? null) : null;
}

export const isChecking = (run: ImportRun): boolean => phaseAtWork(run) === 'checking';

/** `inTheAir`: the parts of videos that are on their way, together. */
export function runProgress(run: ImportRun, phases: readonly string[], inTheAir: number) {
  const phase = phaseAtWork(run);
  const counts: Readonly<Record<string, PhaseCount | undefined>> = run.progress;
  const known = phase === null || phases.includes(phase) ? phases : [...phases, phase];
  const steps = new Map<string, ProgressPhase>();
  known.forEach((name) => {
    const { id, weight, words } = stepOf(name);
    steps.set(id, { id, weight, words: words(counts[name]) });
  });
  const all = [...steps.values()];
  const at = phase === null ? all.length : all.findIndex(({ id }) => id === stepOf(phase).id);
  const { done = 0, total = 0 } = (phase !== null && counts[phase]) || {};
  const moved = Math.min(total, done + inTheAir);
  return {
    type: 'phases',
    phases: all,
    current: at,
    // Null rather than an empty track, also for work that has no count.
    phaseFraction: moved > 0 ? moved / total : null,
  } as const;
}
