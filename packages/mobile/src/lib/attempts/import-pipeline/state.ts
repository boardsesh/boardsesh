import type { LinkedVideo } from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../archive';
import type { ImportProblem, Intake } from '../import-job-state';
import type { LinkAnswer, LinkQuestion } from '../link-picked';
import type { MatchResult } from '../match-inputs';
import type { ReviewSession } from '../review-session';
import type { AttemptProject } from '../types';

/** What one import goes through, in this order. A phase without anything to do is skipped. */
export const workPhases = ['picking', 'linking', 'copying', 'fetching-cloud', 'matching'] as const;
export type WorkPhase = (typeof workPhases)[number];
/**
 * - `waiting`: everything that can be done is done. `waitingFor` says what it needs.
 * - `ready`: every video that came in has a climb and a label that nothing contradicts.
 * - `needs-look`: the climber has to look at some of them, or some did not come in.
 * - `failed`: nothing came in.
 */
export const runPhases = [...workPhases, 'waiting', 'ready', 'needs-look', 'failed', 'stopped'] as const;
export type RunPhase = (typeof runPhases)[number];

export const isWorking = (phase: RunPhase) => workPhases.some((one) => one === phase);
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
/** Who decided on its climb and label, or to leave it out. Null until somebody did. */
export const provenances = ['auto', 'log', 'user'] as const;
export type Provenance = (typeof provenances)[number];
export type RunVideo = {
  state: RunVideoState;
  /** Its id in the library, once it is in. */
  clipId: string | null;
  /** The phone's own id of it. Null while the picker doesn't tell. */
  assetId: string | null;
  problem: ImportProblem | null;
  /** Why it gets a copy instead of a link. Null for a link, and when they chose copies. */
  cause: CopyCause | null;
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
  ...found,
});
export type PhaseCount = { done: number; total: number };
export type CountedPhase = Exclude<WorkPhase, 'picking'>;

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
  /** Only while `phase` is `waiting`. */
  waitingFor: 'answer' | 'logbook' | null;
  match: RunMatch | null;
  /** `match` was made without what the app's providers know, such as logs that are being deleted. Nothing is `sure`. */
  isReduced: boolean;
  /**
   * `match` was made offline, so logs that were made or deleted on another device can be missing from it. It is good to
   * show, and nothing is `sure`. The run waits for the signal and matches again.
   */
  isOffline: boolean;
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
export type StartOptions = { session?: ReviewSession; preset?: ClimbPreset };

/** Videos by the ids of the phone, without its picker. One item for each, in that order, and nothing linked. */
export type ReopenAssets = (archive: Archive, assetIds: readonly string[]) => Promise<Intake | null>;
export type GiveAccess = () => Promise<readonly LinkedVideo[]>;

const none: PhaseCount = { done: 0, total: 0 };
export const noProgress: ImportRun['progress'] = {
  linking: none,
  copying: none,
  'fetching-cloud': none,
  matching: none,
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
export function endOf({ videos, questions, match }: ImportRun): Pick<ImportRun, 'phase' | 'waitingFor'> {
  if (match && !match.isLogbookKnown) {
    return { phase: 'waiting', waitingFor: 'logbook' };
  }
  if (questions.length) {
    return { phase: 'waiting', waitingFor: 'answer' };
  }
  if (!countOf(videos, 'landed', 'repeat')) {
    return { phase: 'failed', waitingFor: null };
  }
  const isShort = countOf(videos, 'landed', 'repeat') < videos.length;
  return { phase: isShort || match?.needLook.size ? 'needs-look' : 'ready', waitingFor: null };
}
