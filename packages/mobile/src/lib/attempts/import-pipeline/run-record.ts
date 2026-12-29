import type { Archive } from '../archive';
import type { ImportProblem, Intake } from '../import-job-state';
import type { SavedLink } from '../link-rows';
import type { ReviewSession } from '../review-session';
import type { CloudWatch } from './cloud-watch';
import type { answerLinks } from './link-answers';
import { RunJournal, type StoredRun } from './journal';
import {
  countOf,
  endOf,
  noProgress,
  type CountedPhase,
  type ForcedCopies,
  type ImportRun,
  type PhaseCount,
  type PipelineQuestion,
  type RunPhase,
  type RunVideo,
  type StartOptions,
} from './state';

const video = (state: RunVideo['state'], over: Partial<RunVideo> = {}): RunVideo => ({
  state,
  clipId: null,
  assetId: null,
  problem: null,
  provenance: null,
  ...over,
});

/**
 * One run: what is shown of it, and what is written down. Nothing is written before the picker closed with videos,
 * and after that only a new phase or a video that settled.
 */
export class RunRecord {
  private readonly openedFrom: ReviewSession | undefined;
  private run: ImportRun;
  private readonly journal: RunJournal;
  private isBegun = false;
  private isOver = false;
  /** Of the work that is going on. Work that is overtaken finds another one here and leaves. */
  private turn = Symbol('turn');
  /** Follows its copies in `import-job`, while there are any. */
  leaveCopies: (() => void) | null = null;
  cloud: CloudWatch | null = null;
  /** They said that iCloud can wait for Wi-Fi. */
  isDataRefused = false;
  /** Matched without what the providers know. */
  isReduced = false;

  constructor(
    readonly archive: Archive,
    { id, startedAt }: Pick<ImportRun, 'id' | 'startedAt'>,
    { session: opened, preset }: StartOptions,
    private readonly onChange: () => void,
  ) {
    this.openedFrom = opened;
    this.journal = new RunJournal(archive);
    this.run = {
      id,
      startedAt,
      phase: 'picking',
      picked: 0,
      progress: noProgress,
      videos: [],
      copies: {},
      questions: [],
      waitingFor: null,
      match: null,
      sessionId: opened?.id ?? null,
      preset: preset ?? null,
    };
  }

  /** One from the journal. The times of its session were only in memory, so its own logs decide. */
  static from(archive: Archive, stored: StoredRun, videos: readonly RunVideo[], onChange: () => void) {
    const { sessionId, preset } = stored;
    const session = sessionId === null ? undefined : { id: sessionId, startedAt: null, endedAt: null };
    const record = new RunRecord(archive, stored, { session, preset: preset ?? undefined }, onChange);
    record.isBegun = true;
    record.run = { ...record.run, ...stored, videos };
    void record.journal.videos(record.run);
    return record;
  }

  get now() {
    return this.run;
  }
  /** None for a pick from before, whatever was open when it came back. */
  get session() {
    return this.run.sessionId === null ? undefined : this.openedFrom;
  }

  /** Stopped, or another run took its place. */
  get isRetired() {
    return this.isOver;
  }

  /** In memory only. */
  show(patch: Partial<ImportRun>) {
    this.run = { ...this.run, ...patch };
    this.onChange();
  }

  enter(phase: RunPhase, patch: Partial<ImportRun> = {}) {
    if (this.run.phase === phase && !Object.keys(patch).length) {
      return;
    }
    const isNew = this.run.phase !== phase;
    this.show({ waitingFor: null, ...patch, phase });
    if (this.isBegun && isNew) {
      void this.journal.phase(this.run);
    }
  }

  count(phase: CountedPhase, { done, total }: PhaseCount) {
    const before = this.run.progress[phase];
    if (before.done !== done || before.total !== total) {
      this.show({ progress: { ...this.run.progress, [phase]: { done, total } } });
    }
  }

  /** The picker closed with this many. */
  begin(picked: number) {
    if (this.isBegun || this.isOver || !picked) {
      return;
    }
    this.isBegun = true;
    this.show({
      phase: 'linking',
      picked,
      progress: { ...this.run.progress, linking: { done: 0, total: picked } },
    });
    void this.journal.begin(this.run);
  }

  /** What became of the pick. Answers at which place in `videos` its copies start. */
  opened({ linked, items, isRecovered }: Intake, answers: ReturnType<typeof answerLinks>, copies: ForcedCopies) {
    const { landed = [], repeats = [] } = linked ?? {};
    const known = landed.length + repeats.length + items.length;
    // An older picker doesn't say before it is through.
    this.begin(known);
    if (!this.isBegun) {
      return 0;
    }
    const total = Math.max(this.run.picked, known);
    const videos = [
      ...landed.map((clipId) => video('landed', { clipId })),
      ...repeats.map((clipId) => video('repeat', { clipId })),
      ...items.map(({ assetId = null }) => video('unlanded', { assetId })),
      ...Array.from({ length: total - known }, () => video('left-out')),
    ];
    const withoutAccess = answers.withoutAccess();
    this.show({
      videos,
      picked: total,
      copies,
      questions: withoutAccess && !this.isOver ? [{ about: 'photos-access', count: withoutAccess }] : [],
      progress: {
        ...this.run.progress,
        linking: { done: landed.length + repeats.length, total },
        copying: { done: 0, total: items.length },
      },
      // Chosen in an earlier import, before Android ended the app. Not for this climb or this session.
      ...(isRecovered ? { preset: null, sessionId: null } : {}),
    });
    // One write for all of it, also for the preset that a recovered pick has to lose.
    void (isRecovered ? this.journal.begin(this.run) : this.journal.phase(this.run));
    void this.journal.videos(this.run);
    return landed.length + repeats.length;
  }

  settle(place: number, patch: Partial<RunVideo>) {
    const videos = this.run.videos.map((one, at) => (at === place ? { ...one, ...patch } : one));
    this.show({ videos });
    void this.journal.video(this.run.id, place, videos[place]);
  }

  fail(place: number, problem: ImportProblem) {
    const before = this.run.videos[place];
    const state = problem === 'lost' ? 'lost' : 'failed';
    if (before && (before.state !== state || before.problem !== problem)) {
      this.settle(place, { state, problem });
    }
  }

  /** Videos that they gave access to. They take the places that were left out, and more can come along. */
  addLinked(saved: readonly SavedLink[]) {
    const linked = saved.map(({ id, isRepeat }) => video(isRepeat ? 'repeat' : 'landed', { clipId: id }));
    const { videos, questions, picked } = this.run;
    const filled = videos.map((one) => (one.state === 'left-out' ? (linked.shift() ?? one) : one));
    const all = [...filled, ...linked];
    const left = countOf(all, 'left-out');
    this.show({
      picked: Math.max(picked, all.length),
      questions: questions.flatMap((question): PipelineQuestion[] => {
        const count = question.about === 'photos-access' ? Math.min(left, question.count) : question.count;
        return count ? [{ ...question, count }] : [];
      }),
    });
    this.replaceVideos(all);
  }

  replaceVideos(videos: readonly RunVideo[]) {
    this.show({ videos });
    void this.journal.videos(this.run);
  }

  hasLeftToDo() {
    return countOf(this.run.videos, 'unlanded') > 0;
  }

  /** Nothing works on it any more. */
  end() {
    const { phase, waitingFor } = endOf(this.run);
    this.enter(phase, { waitingFor });
  }

  /** Overtakes whatever goes on, and answers how that work can tell when it is overtaken itself. */
  takeTurn() {
    const mine = Symbol('turn');
    this.turn = mine;
    return () => this.turn === mine && this.archive.current();
  }

  /** Lets go of everything outside. What is written stays. */
  retire() {
    this.isOver = true;
    this.turn = Symbol('over');
    this.leaveCopies?.();
    this.leaveCopies = null;
    this.cloud?.close();
  }
}
