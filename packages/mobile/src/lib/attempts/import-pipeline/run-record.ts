import type { Archive } from '../archive';
import { notifyArchive } from '../changes';
import { newPass } from '../check-questions/queue';
import type { CheckPass } from '../check-questions/types';
import { weakest } from '../filed-by';
import type { ImportOwner, ImportProblem, Intake } from '../import-job-state';
import type { SavedLink } from '../link-rows';
import type { ReviewClip } from '../review';
import type { ReviewSession } from '../review-session';
import type { CloudWatch } from './cloud-watch';
import type { Filings, SureVideo } from './filings';
import type { Judge, Judged } from './judge';
import { RunFilings } from './run-filings';
import type { SendCheck } from './send-check';
import type { TurnCheck } from './turn-check';
import { RunJournal, type StoredRun } from './journal';
import { PresetOnLanding } from './preset-write';
import {
  copiesIn,
  countOf,
  endOf,
  isWorking,
  needsAccess,
  noProgress,
  nothingFiled,
  type CountedPhase,
  type ImportRun,
  type PhaseCount,
  type PipelineQuestion,
  type RunPhase,
  type RunVideo,
  type StartOptions,
} from './state';
import type { Basis } from './verdict';

/** How long after a pick or an answer the check still starts because of it. */
export const tapCountsMs = 5_000;

const video = (state: RunVideo['state'], over: Partial<RunVideo> = {}): RunVideo => ({
  state,
  clipId: null,
  assetId: null,
  problem: null,
  cause: null,
  provenance: null,
  ...over,
});
const several = (count: number, state: RunVideo['state'], over?: Partial<RunVideo>) =>
  Array.from({ length: Math.max(0, count) }, () => video(state, over));

/** Copies that wait for a yes. */
export type HeldCopies = {
  /** Where they are in `videos`. */
  places: readonly number[];
  bytes: number | null;
  open: () => Promise<Intake | null>;
  release: () => void;
};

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
  /** Tells its imports from those of the review, and of another run. */
  private readonly key = Symbol('run');
  /** The import it started last. */
  importing: ImportOwner | null = null;
  /** Follows its copies in `import-job`, while there are any. */
  leaveCopies: (() => void) | null = null;
  held: HeldCopies | null = null;
  cloud: CloudWatch | null = null;
  check: SendCheck | null = null;
  turns: TurnCheck | null = null;
  private tappedAt: number | null = null;
  /** They said that iCloud can wait for Wi-Fi. */
  isDataRefused = false;
  private readonly presets: PresetOnLanding;
  /** An answer changed what there is to do while `finishRun` was at work, so it goes round once more. */
  isPassOwed = false;
  /** Null for as long as nothing may be filed: without a logbook that was read in full. */
  judge: Judge | null = null;
  basis: Basis | null = null;
  /** The last word on what is sure (`verdict.ts`). */
  verdict: Judged | null = null;
  /** What they skipped or left out of the questions. */
  pass: CheckPass = newPass;
  /** While it looks for something to file, which it only does once at a time (`auto-file.ts`). */
  filing: Promise<void> | null = null;
  isFilingOwed = false;
  /** There can be new logs about the videos that need a look, so `catchUp` reads the logbook again when it can. */
  isLogbookOld = false;
  filings = new RunFilings();
  /** The climber stopped the check of this run. It is written down, so a restart doesn't start it again. */
  hasStoppedCheck = false;

  constructor(
    readonly archive: Archive,
    { id, startedAt }: Pick<ImportRun, 'id' | 'startedAt'>,
    { session: opened, preset }: StartOptions,
    private readonly onChange: () => void,
  ) {
    this.openedFrom = opened;
    this.journal = new RunJournal(archive);
    this.presets = new PresetOnLanding(archive, (written) => this.markPreset(written));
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
      check: null,
      isReduced: false,
      isOffline: false,
      filing: nothingFiled,
      sessionId: opened?.id ?? null,
      preset: preset ?? null,
    };
  }

  /** One from the journal. The times of its session were only in memory, so its own logs decide. */
  static from(
    archive: Archive,
    stored: StoredRun,
    { videos, canGiveAccess, filings }: { videos: readonly RunVideo[]; canGiveAccess: boolean; filings: Filings },
    onChange: () => void,
  ) {
    const { pass, hasStoppedCheck, ...run } = stored;
    const { sessionId, preset } = run;
    const session = sessionId === null ? undefined : { id: sessionId, startedAt: null, endedAt: null };
    const record = new RunRecord(archive, stored, { session, preset: preset ?? undefined }, onChange);
    record.isBegun = true;
    record.run = { ...record.run, ...run, videos, copies: copiesIn(videos) };
    record.pass = pass;
    record.hasStoppedCheck = hasStoppedCheck;
    record.filings = new RunFilings(filings);
    record.run = { ...record.run, filing: record.countFilings() };
    if (canGiveAccess) {
      record.askForAccess();
    }
    record.write();
    record.presets.apply(record.run);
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

  /** So that `import-job` knows it from anything else that is started, also by this run. */
  nextImport(): ImportOwner {
    this.importing = { run: this.key };
    return this.importing;
  }
  get claim() {
    return { archive: this.archive, run: this.key };
  }

  private write() {
    void this.journal.save(this.run);
  }

  /** In memory only. */
  show(patch: Partial<ImportRun>) {
    this.run = { ...this.run, ...patch, ...(patch.videos && { copies: copiesIn(patch.videos) }) };
    const needsLook = this.countToLookAt();
    if (needsLook !== this.run.filing.needsLook) {
      this.run = { ...this.run, filing: { ...this.run.filing, needsLook } };
    }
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

  /** They picked or answered something for this run just now. */
  tapped() {
    this.tappedAt = Date.now();
  }
  /** The app was left since. */
  forgetTap() {
    this.tappedAt = null;
  }
  /** Whether that was a moment ago. Only then the system may be asked for its card, and once for each tap. */
  takeTap() {
    const { tappedAt } = this;
    this.tappedAt = null;
    return tappedAt !== null && Date.now() - tappedAt <= tapCountsMs;
  }

  /** The picker closed with this many. */
  begin(picked: number) {
    if (this.isBegun || this.isOver || !picked) {
      return;
    }
    this.isBegun = true;
    this.tapped();
    this.show({
      phase: 'linking',
      picked,
      videos: several(picked, 'unlanded'),
      progress: { ...this.run.progress, linking: { done: 0, total: picked } },
    });
    this.write();
  }

  /** What became of the pick. Answers at which place in `videos` its copies start. */
  opened(
    { linked, items, isRecovered, copyReason }: Intake,
    { withoutAccess, isHeld }: { withoutAccess: number; isHeld: boolean },
  ) {
    const { landed = [], repeats = [] } = linked ?? {};
    const known = landed.length + repeats.length + items.length;
    // An older picker doesn't say before it is through.
    this.begin(known);
    if (!this.isBegun) {
      return 0;
    }
    const total = Math.max(this.run.picked, known);
    const toAccess = Math.min(withoutAccess, total - known);
    const copy = isHeld ? 'held' : 'unlanded';
    this.show({
      videos: [
        ...landed.map((clipId) => video('landed', { clipId })),
        ...repeats.map((clipId) => video('repeat', { clipId })),
        ...items.map(({ assetId = null, cause = copyReason ?? null }) => video(copy, { assetId, cause })),
        ...several(toAccess, 'left-out', { cause: 'access' }),
        ...several(total - known - toAccess, 'left-out'),
      ],
      picked: total,
      progress: {
        ...this.run.progress,
        linking: { done: landed.length + repeats.length, total },
        copying: { done: 0, total: isHeld ? 0 : items.length },
      },
      // Chosen in an earlier import, before Android ended the app. Not for this climb or this session.
      ...(isRecovered ? { preset: null, sessionId: null } : {}),
    });
    if (!this.isOver) {
      this.askForAccess();
    }
    this.write();
    this.presets.apply(this.run);
    return landed.length + repeats.length;
  }

  private ask(question: PipelineQuestion) {
    this.show({ questions: [...this.run.questions.filter(({ about }) => about !== question.about), question] });
  }
  answered(answered: PipelineQuestion['about']) {
    this.show({ questions: this.run.questions.filter(({ about }) => about !== answered) });
  }
  /** Again after every change to what is left out. */
  private askForAccess() {
    const count = this.run.videos.filter(needsAccess).length;
    if (count) {
      this.ask({ about: 'photos-access', count });
    } else {
      this.answered('photos-access');
    }
  }
  /** They are not asked again, also not after a restart. */
  goWithoutAccess() {
    this.replaceVideos(
      this.run.videos.map((one) => (needsAccess(one) ? { ...one, cause: null, provenance: 'user' } : one)),
    );
    this.answered('photos-access');
  }

  /** Copies nothing before they say so. */
  hold(held: HeldCopies) {
    this.held = held;
    this.ask({ about: 'copies', count: held.places.length, bytes: held.bytes });
  }
  /** The pick can close. */
  letGo() {
    this.held?.release();
    this.held = null;
  }
  /** Their answer. It takes the copies off hold. */
  takeHeld(state: 'unlanded' | 'left-out'): HeldCopies | null {
    const { held } = this;
    this.held = null;
    this.answered('copies');
    if (held) {
      const places = new Set(held.places);
      // Leaving them out is their own call, which tells these from the ones that had no room.
      const decided = state === 'left-out' ? { provenance: 'user' as const } : {};
      this.replaceVideos(
        this.run.videos.map((one, place) => (places.has(place) ? { ...one, state, ...decided } : one)),
      );
      if (state === 'left-out') {
        held.release();
        this.askForAccess();
      }
    }
    return held;
  }

  settle(place: number, patch: Partial<RunVideo>) {
    const videos = this.run.videos.map((one, at) => (at === place ? { ...one, ...patch } : one));
    this.show({ videos });
    void this.journal.video(this.run.id, place, videos[place]);
    this.presets.apply(this.run);
  }

  /** Their climb is the climber's own choice. Written video by video: a run that was replaced writes nothing. */
  markPreset(written: ReadonlySet<string>) {
    const isMine = ({ clipId, provenance }: RunVideo) => clipId !== null && written.has(clipId) && !provenance;
    const places = this.run.videos.flatMap((one, place) => (isMine(one) ? [place] : []));
    if (!places.length) {
      return;
    }
    const videos = this.run.videos.map((one) => (isMine(one) ? { ...one, provenance: 'user' as const } : one));
    this.show({ videos });
    places.forEach((place) => void this.journal.video(this.run.id, place, videos[place]));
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
    const { videos, picked } = this.run;
    const filled = videos.map((one) => (needsAccess(one) ? (linked.shift() ?? one) : one));
    const all = [...filled, ...linked];
    this.show({ picked: Math.max(picked, all.length) });
    this.replaceVideos(all);
    this.askForAccess();
    this.presets.apply(this.run);
  }

  /** They answered, skipped or left out something. It is written down, because one that they left out is never filed. */
  setPass(pass: CheckPass) {
    this.pass = pass;
    void this.journal.pass(this.run.id, pass);
  }

  stoppedCheck(hasStopped: boolean) {
    this.hasStoppedCheck = hasStopped;
    void this.journal.checkStopped(this.run.id, hasStopped);
  }

  private countFilings(beingRead = this.run.filing.beingRead) {
    return { ...this.filings.counts(), needsLook: this.countToLookAt(), beingRead };
  }
  private countToLookAt() {
    return (this.run.match?.needLook.size ?? 0) + this.filings.doubted().length;
  }
  isFiled(id: string) {
    return this.filings.isFiled(id);
  }
  private setProvenance(id: string) {
    const { by, isUndone } = this.filings.get(id) ?? {};
    const provenance = by && !isUndone ? weakest(by) : null;
    const place = this.run.videos.findIndex(({ clipId }) => clipId === id);
    if (place >= 0) {
      this.settle(place, { provenance });
    }
  }
  /** It is in the library, with the way back beside it. */
  filed(video: SureVideo) {
    this.filings.filed(video);
    this.setProvenance(video.clip.id);
  }
  /** A later reading speaks against it. It stays filed, with the label it has, and they have to look at it. */
  heardOfFiled({ speaksAgainst, isDoneWith }: Pick<SendCheck, 'speaksAgainst' | 'isDoneWith'>) {
    const doubted = this.filings.doubt(speaksAgainst);
    if (doubted.length) {
      // Once it is written: with no run on screen, that is where Done hears of it.
      const written = this.journal.mark(this.run.id, 'isDoubted', doubted);
      void written.then(() => this.filings.isNews(doubted) && notifyArchive());
      this.show({ filing: this.countFilings() });
    }
    const checked = this.filings.checked(isDoneWith);
    if (checked.length) {
      void this.journal.mark(this.run.id, 'isChecked', checked);
    }
  }

  /** What to show of it: `mine` are the videos of this run that are still in review. Those that it filed stay sure. */
  judged(judged: Judged, mine: readonly ReviewClip[]): Pick<ImportRun, 'match' | 'filing'> {
    this.verdict = judged;
    const isSure = new Set(judged.sure.map(({ clip }) => clip.id));
    const fit = mine.filter((clip) => isSure.has(clip.id) && this.filings.isFit(clip)).map(({ id }) => id);
    const sure = new Set([...this.filings.filedIds(), ...fit]);
    const needLook = new Set(mine.flatMap(({ id }) => (sure.has(id) ? [] : [id])));
    const match = { ...judged.match, context: judged.context, isLogbookKnown: true, sure, needLook };
    return { match, filing: this.countFilings(fit.filter((id) => this.isHeld(id)).length) };
  }
  private isHeld = (id: string) => !!this.check?.holds(id) || !!this.turns?.holds(id);
  /** Sure by now, in review, and nobody still has to read it. */
  canFile(id: string) {
    return !!this.judge && !this.isFiled(id) && !!this.run.match?.sure.has(id) && !this.isHeld(id);
  }
  toFile() {
    return [...(this.run.match?.sure ?? [])].filter((id) => this.canFile(id));
  }
  /** Back in review after Undo. */
  tookBack(ids: readonly string[]) {
    const mine = this.filings.takeBack(ids);
    mine.forEach((id) => this.setProvenance(id));
    const { match } = this.run;
    if (match && mine.length) {
      const sure = new Set([...match.sure].filter((id) => !mine.includes(id)));
      this.show({ match: { ...match, sure, needLook: new Set([...match.needLook, ...mine]) } });
    }
    this.show({ filing: this.countFilings() });
    this.endIfDone();
  }
  /** Where it stands can change after the work is done. */
  endIfDone() {
    const { phase } = this.run;
    if (!this.isOver && !isWorking(phase) && phase !== 'checking' && phase !== 'stopped') {
      this.end();
    }
  }

  replaceVideos(videos: readonly RunVideo[]) {
    this.show({ videos });
    this.write();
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

  /** The same for work that overtakes nothing. */
  shareTurn() {
    const { turn } = this;
    return () => this.turn === turn && !this.isOver && this.archive.current();
  }

  /** Lets go of everything outside. What is written stays. */
  retire() {
    this.isOver = true;
    this.turn = Symbol('over');
    this.leaveCopies?.();
    this.leaveCopies = null;
    this.cloud?.close();
    this.check?.close();
    this.turns?.close();
    this.letGo();
  }
}
