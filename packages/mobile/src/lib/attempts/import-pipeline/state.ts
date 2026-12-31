import type { LinkedVideo } from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../archive';
import type { ImportProblem, Intake } from '../import-job-state';
import type { CheckContext } from '../check-questions/types';
import type { Provenance } from '../filed-by';
import type { LinkAnswer, LinkQuestion } from '../link-picked';
import type { MatchResult } from '../match-inputs';
import type { Ending } from '../review-groups';
import type { ReviewSession } from '../review-session';
import type { AttemptProject } from '../types';
import { noContext } from './judge';

/** What one import goes through, in this order. A phase without anything to do is skipped. */
export const workPhases = ['picking', 'linking', 'copying', 'fetching-cloud', 'matching', 'checking'] as const;
export type WorkPhase = (typeof workPhases)[number];
/** The ones that this phone has. `canCheck`: it can look at how a video ends, which only iOS can. */
export const phasesOf = (canCheck: boolean): readonly WorkPhase[] =>
  canCheck ? workPhases : workPhases.filter((phase) => phase !== 'checking');
/**
 * - `waiting`: everything that can be done is done. `waitingFor` says what it needs.
 * - `ready`: every video that came in has a climb and a label that nothing contradicts, and is filed.
 * - `needs-look`: the climber has to look at some of them, or some did not come in.
 * - `failed`: nothing came in.
 */
export const runPhases = [...workPhases, 'waiting', 'ready', 'needs-look', 'failed', 'stopped'] as const;
export type RunPhase = (typeof runPhases)[number];

/**
 * It has to be left alone until it is through. Not while it checks: that can take many minutes and only refines the
 * match, so a question can be answered then, and another import can be picked.
 */
export const isWorking = (phase: RunPhase) => phase !== 'checking' && workPhases.some((one) => one === phase);
/** Nobody else brings in videos then. A run that matches or waits is in nobody's way, and can last for days. */
export const isBringingIn = (phase: RunPhase) => isWorking(phase) && phase !== 'matching';

/** Why a video was copied that nobody asked to copy. */
export const copyCauses = ['access', 'room', 'cloud', 'unsupported'] as const;
export type CopyCause = (typeof copyCauses)[number];
export type ForcedCopies = Partial<Record<CopyCause, number>>;

/**
 * - `lost`: only picking it again brings it in.
 * - `held`: it can only come in as a copy, and there are so many that they are asked first.
 * - `left-out`: it could only come in as a copy, and there is no room for one or they said no.
 */
export const videoStates = ['unlanded', 'held', 'landed', 'repeat', 'failed', 'lost', 'left-out'] as const;
export type RunVideoState = (typeof videoStates)[number];
export type RunVideo = {
  state: RunVideoState;
  /** Its id in the library, once it is in. */
  clipId: string | null;
  /** The phone's own id of it. Null when the picker doesn't tell. */
  assetId: string | null;
  problem: ImportProblem | null;
  /** Why it gets a copy instead of a link. Null for a link, and when they chose copies. */
  cause: CopyCause | null;
  /** Who decided on its climb and label, or to leave it out. Null until somebody did, and after Undo. */
  provenance: Provenance | null;
};

export type PipelineQuestion =
  /** They are only in iCloud, and the phone is on mobile data. */
  | { about: 'mobile-data'; count: number }
  /** Boardsesh may not open them, and there is no room for copies. */
  | { about: 'photos-access'; count: number }
  /** So many can only come in as copies that nothing is copied before they say so. `bytes` is null when unknown. */
  | { about: 'copies'; count: number; bytes: number | null };
export type PipelineAnswer =
  | { about: 'mobile-data'; answer: 'use-data' | 'wait' }
  | { about: 'photos-access'; answer: 'give-access' | 'leave' }
  | { about: 'copies'; answer: 'copy' | 'leave' };

/**
 * Every video goes on this climb, so nothing is matched. Without `outcome` only the climb is written, and each video
 * still asks Attempt or Send: a result counts as the climber's own word, and nobody said one.
 */
export type ClimbPreset = { climb: AttemptProject; outcome?: 'send' | 'try' };

export type RunMatch = MatchResult & {
  /** All of the logbook was read, the server's part too. Without it nothing is `sure`, and the matches are only good to show. */
  isLogbookKnown: boolean;
  /** For the questions (`buildQueue`), so that they and what is filed go by the same. */
  context: CheckContext;
  /** Filed by this run, or about to be. */
  sure: ReadonlySet<string>;
  needLook: ReadonlySet<string>;
};
/** Nothing was matched. */
export const unmatched = (found: Pick<RunMatch, 'isLogbookKnown' | 'sure' | 'needLook'>): RunMatch => ({
  matches: new Map(),
  recent: [],
  logs: new Map(),
  sends: [],
  outcomes: new Map(),
  context: noContext,
  ...found,
});

/** The sure ones of these need the climber again. */
export const needingLook = (match: RunMatch, ids: ReadonlySet<string>): RunMatch => ({
  ...match,
  sure: new Set([...match.sure].filter((id) => !ids.has(id))),
  needLook: new Set([...match.needLook, ...[...match.sure].filter((id) => ids.has(id))]),
});

export type VideoCheck = 'waiting' | 'reading' | 'checked' | 'skipped';
/** The check of how the videos end. It only gives hints, and suggests trims that stay suggestions. */
export type ImportCheck = {
  /**
   * Why nothing is read now:
   * - `away`: it only starts with the app in front.
   * - `cooling`: the phone is too hot. It tries again by itself.
   * - `busy`: something else needs the phone, such as the camera or the player of the review, or Vision stopped.
   * - `paused`: the climber paused it in the list of tasks, and goes on there.
   * - `low-power`: Low Power Mode is on. The run ends without the check, and its videos are read once that is off.
   */
  hold: 'away' | 'cooling' | 'busy' | 'paused' | 'low-power' | null;
  /** By their ids in the library. Also those that were filed without a tap. Without those that the climber answered. */
  videos: ReadonlyMap<string, VideoCheck>;
  /** What it found, next to what the logbook says. */
  hints: ReadonlyMap<string, Ending>;
  /**
   * The logbook alone makes these sure, and a reading speaks against that. They are in `match.needLook` and not in
   * `match.sure`, also when they were sure in an earlier snapshot. A later reading or the climber's answer takes them
   * out again. Without the videos that left the review.
   */
  withdrawn: ReadonlySet<string>;
};
export type PhaseCount = { done: number; total: number };
export type CountedPhase = Exclude<WorkPhase, 'picking'>;

export type FilingCounts = {
  /** In Your videos without a tap, and not taken back. */
  autoFiled: number;
  undone: number;
  /** What the climber has to look at: `match.needLook`, and what was filed and is in doubt since. */
  needsLook: number;
  /** Sure, and not filed yet because the check of how videos end still has to read it. */
  beingRead: number;
};
export const nothingFiled: FilingCounts = { autoFiled: 0, undone: 0, needsLook: 0, beingRead: 0 };

export type ImportRun = {
  id: string;
  startedAt: number;
  phase: RunPhase;
  /** Zero until the picker closed. */
  picked: number;
  progress: Readonly<Record<CountedPhase, PhaseCount>>;
  videos: readonly RunVideo[];
  /** What is in as a copy that nobody asked for. */
  copies: ForcedCopies;
  /** Open questions, which hold nothing else up. */
  questions: readonly PipelineQuestion[];
  /** Only while `phase` is `waiting`. `send-check`: a check that this run did not ask for reads a sure video. */
  waitingFor: 'answer' | 'logbook' | 'send-check' | null;
  /** From the logbook first. `sure` and `needLook` change with what the check finds. */
  match: RunMatch | null;
  /** Null before it is known what there is to check, with a `preset`, and on a phone without the check. */
  check: ImportCheck | null;
  /** The videos over a minute in which several tries were found. Left out before anything was looked for. */
  turns?: CheckContext['turns'];
  /** `match` was made without what the app's providers know, such as logs that are being deleted. Nothing is `sure`. */
  isReduced: boolean;
  /**
   * `match` was made offline, so logs that were made or deleted on another device can be missing from it. It is good to
   * show, and nothing is `sure`. The run waits for the signal and matches again.
   */
  isOffline: boolean;
  filing: FilingCounts;
  sessionId: string | null;
  preset: ClimbPreset | null;
};

/** What `openIntake` needs, so that no screen has to be there for it. */
export type PipelineOpening = {
  archive: Archive;
  wanted: () => boolean;
  onPicked: (count: number) => void;
  ask: (question: LinkQuestion) => Promise<LinkAnswer>;
};
/** The picker. Null when they backed out of it. */
export type OpenPicked = (opening: PipelineOpening) => Promise<Intake | null>;
/** `unavailable`: nobody is signed in, or this phone keeps no videos. */
export type StartOutcome = 'started' | 'dismissed' | 'busy' | 'unavailable';
/** After `busy` and `later` it is taken up by itself, once nothing else brings in videos and the app is in front. */
export type ResumeOutcome = 'resumed' | 'nothing' | 'busy' | 'later';
export type StartOptions = { session?: ReviewSession; preset?: ClimbPreset };

/** Copies that wait for a yes. */
export type HeldCopies = {
  /** Where they are in `videos`. */
  places: readonly number[];
  bytes: number | null;
  open: () => Promise<Intake | null>;
  release: () => void;
};

/** Videos by the ids of the phone, without its picker. One item for each, in that order, and nothing
 * linked. `lost` is the problem of one that the phone doesn't give any more, and null means all of them. */
export type ReopenAssets = (archive: Archive, assetIds: readonly string[]) => Promise<Intake | null>;
export type GiveAccess = () => Promise<readonly LinkedVideo[]>;

const none: PhaseCount = { done: 0, total: 0 };
export const noProgress: ImportRun['progress'] = {
  linking: none,
  copying: none,
  'fetching-cloud': none,
  matching: none,
  checking: none,
};

export const idsOf = (videos: readonly RunVideo[], state: RunVideoState): string[] =>
  videos.flatMap((video) => (video.state === state && video.clipId !== null ? [video.clipId] : []));
export const countOf = (videos: readonly RunVideo[], ...states: RunVideoState[]) =>
  videos.filter(({ state }) => states.includes(state)).length;

export function copiesIn(videos: readonly RunVideo[]): ForcedCopies {
  const counts: ForcedCopies = {};
  videos.forEach(({ state, cause }) => {
    if (state === 'landed' && cause) {
      counts[cause] = (counts[cause] ?? 0) + 1;
    }
  });
  return counts;
}
/** Giving access can still bring these in. */
export const needsAccess = ({ state, cause }: RunVideo) => state === 'left-out' && cause === 'access';

/** Where a run stands once nothing works on it. */
export function endOf({ phase, videos, questions, match, filing }: ImportRun): Pick<ImportRun, 'phase' | 'waitingFor'> {
  if (match && !match.isLogbookKnown) {
    return { phase: 'waiting', waitingFor: 'logbook' };
  }
  if (questions.length) {
    return { phase: 'waiting', waitingFor: 'answer' };
  }
  if (filing.beingRead) {
    return { phase: 'waiting', waitingFor: 'send-check' };
  }
  if (!countOf(videos, 'landed', 'repeat')) {
    return { phase: 'failed', waitingFor: null };
  }
  const isShort = countOf(videos, 'landed', 'repeat') < videos.length;
  // A run that was done stays done when a video that it filed is doubted later: `filing` and the video say so.
  const needsLook = phase === 'ready' ? match?.needLook.size : filing.needsLook;
  return { phase: isShort || needsLook ? 'needs-look' : 'ready', waitingFor: null };
}

/**
 * What a run finds a climb for. They picked a repeat for the climb of a preset too. One that is filed already is not in
 * review, and stays as it is.
 */
export const idsToSort = ({ videos, preset }: Pick<ImportRun, 'videos' | 'preset'>) => [
  ...idsOf(videos, 'landed'),
  ...(preset ? idsOf(videos, 'repeat') : []),
];
