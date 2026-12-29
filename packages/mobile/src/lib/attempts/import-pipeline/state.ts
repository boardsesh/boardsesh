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

/** Why a video was copied that nobody asked to copy. */
export const copyCauses = ['access', 'room', 'cloud', 'unsupported'] as const;
export type CopyCause = (typeof copyCauses)[number];
export type ForcedCopies = Partial<Record<CopyCause, number>>;

/**
 * - `lost`: only picking it again brings it in.
 * - `left-out`: it could only come in as a copy, and there is no room for one.
 */
export const videoStates = ['unlanded', 'landed', 'repeat', 'failed', 'lost', 'left-out'] as const;
export type RunVideoState = (typeof videoStates)[number];
/** Who decided on its climb and label. Null until somebody did. */
export const provenances = ['auto', 'log', 'user'] as const;
export type Provenance = (typeof provenances)[number];
export type RunVideo = {
  state: RunVideoState;
  /** Its id in the library, once it is in. */
  clipId: string | null;
  /** The phone's own id of it. Null while the picker doesn't tell. */
  assetId: string | null;
  problem: ImportProblem | null;
  provenance: Provenance | null;
};

export type PipelineQuestion =
  /** They are only in iCloud, and the phone is on mobile data. */
  | { about: 'mobile-data'; count: number }
  /** Boardsesh may not open them, and there is no room for copies. */
  | { about: 'photos-access'; count: number };
export type PipelineAnswer =
  | { about: 'mobile-data'; answer: 'use-data' | 'wait' }
  | { about: 'photos-access'; answer: 'give-access' | 'leave' };

/** Every video goes on this climb, so nothing is matched. */
export type ClimbPreset = { climb: AttemptProject; outcome: 'send' | 'try' };

export type RunMatch = MatchResult & {
  /** The logbook was read. Without it nothing is `sure`, and the matches are only good to show. */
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
  copies: ForcedCopies;
  /** Open questions, which hold nothing else up. */
  questions: readonly PipelineQuestion[];
  /** Only while `phase` is `waiting`. */
  waitingFor: 'answer' | 'logbook' | null;
  match: RunMatch | null;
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
