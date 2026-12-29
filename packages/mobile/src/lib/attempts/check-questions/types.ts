import type { LoggedTick, ReviewCandidate, ReviewMatch } from '../match-clips';
import type { FiledLog, ReviewClip } from '../review';
import type { Ending, ReadClip } from '../review-groups';
import type { OutcomePredictor, OutcomeSuggestion } from '../suggest-outcome';
import type { TurnSuggestions } from '../turns';
import type { Attempt, AttemptProject } from '../types';

/** What the finish check says about these videos next to what the logbook says. `viewScan` gives both. */
export type ReadScan = (
  videos: readonly ReviewClip[],
  outcomes: ReadonlyMap<string, OutcomeSuggestion>,
) => { hints: ReadonlyMap<string, Ending>; defaults: ReadonlyMap<string, OutcomeSuggestion> };

/**
 * What the machine work found out. A guess belongs here and never on the videos themselves: the climb and the result
 * that a video carries are taken for the climber's own. None of it depends on the answers, so one context lasts a whole pass: the labels
 * that follow from an answer are worked out again from the videos.
 */
export type CheckContext = {
  matches: ReadonlyMap<string, ReviewMatch>;
  logs: ReadonlyMap<string, LoggedTick>;
  recent: readonly ReviewCandidate[];
  /** As in `MatchInputs`. Undefined when what was filed is not known, and then no log gives a label. */
  filed: ReadonlyMap<string, FiledLog> | undefined;
  /** As `loggedSince` says it: `Infinity` while there is no logbook to go by, `-Infinity` when all of it is on hand. */
  since: number;
  /** Left out where there is no finish check. */
  readScan?: ReadScan;
  /** The slot for the model. It only ever suggests. */
  predict?: OutcomePredictor;
  /** Verified lengths at normal speed, of `currentReadings`. */
  playbackLengths?: ReadonlyMap<string, number>;
  /** The breaks between tries that were found, only of the version of the video that is in review. */
  turns?: ReadonlyMap<string, TurnSuggestions>;
};

/** What is known of all videos of one log, in review and filed. It is the same whichever of them were filed first. */
export type LogTakes = {
  status: LoggedTick['status'];
  /** No other video of it is in review or was ever filed. */
  isOnlyTake: boolean;
  /**
   * When the first send was filmed that is filed or that the climber pointed out. -Infinity when nobody knows. Missing
   * while the climber confirmed none: a send that was filed on timing alone says nothing about a video from before it.
   */
  firstSend?: number;
};

/** One video with everything a question may want to know about it. */
export type CheckVideo = {
  id: string;
  reading: ReadClip;
  /** The label that the logbook or the model proposes, also while it is in doubt. */
  suggestion: OutcomeSuggestion | undefined;
  scan: Ending | undefined;
  /** Of the log that its climb came from. */
  log: LogTakes | undefined;
  turns: TurnSuggestions | undefined;
  /** The videos that one climb explains share a pile (`groupReadings`). */
  pile: string;
  /** The last climb before this video that is settled. A climb that was only lit is not. */
  previousClimb: AttemptProject | null;
};

/** A key in the `video` namespace. Whoever shows it also formats `times`, which are in ms, with the clock of the phone. */
export type CheckText = {
  key: string;
  params?: Readonly<Record<string, string | number>>;
  times?: Readonly<Record<string, number>>;
};

export type SuggestedBy = 'log' | 'wall' | 'scan' | 'model';
export type CheckAnswer = {
  /** Stable for as long as the question is about the same thing. */
  id: string;
  label: CheckText;
  /** Why it is offered. */
  detail?: CheckText;
  /** For its board art and grade, and what a climb answer files. */
  climb?: AttemptProject;
} & ({ isSuggested: true; suggestedBy: SuggestedBy } | { isSuggested: false; suggestedBy?: undefined });

/** What an answer writes to one video. The caller does the writing, through the functions there are already. */
export type CheckWrite =
  /** `archive.updateReview`, or `moveAttempts` when it is saved already. */
  | { kind: 'set-climb'; project: AttemptProject }
  /** The climb on screen is part of the answer. `archive.updateReview`, or `archive.edit` when it is saved already. */
  | { kind: 'set-outcome'; outcome: Attempt['outcome']; project: AttemptProject | null }
  /** Copies the tries out of it. The original stays in review and needs an answer of its own. */
  | { kind: 'split'; turns: TurnSuggestions }
  /** Nothing about the video changes. That it was answered is all there is to know. */
  | { kind: 'remember' }
  /** It has no place in this import: it stays where it is, and is never filed or sure. */
  | { kind: 'leave-out' }
  /** Nothing is answered yet: open the climb picker, and come back with `picked`. */
  | { kind: 'pick-climb' }
  /** It stays in review as it is. */
  | { kind: 'skip' };

/**
 * One question. A new one is one file like the three here, a line in `registry.ts` and its strings.
 *
 * `appliesTo` has to turn false once its answer is written. For `split` and `remember`, which leave nothing on the
 * video to tell it by, the pass keeps that they were answered.
 */
export type QuestionType = {
  id: string;
  /** `group`: asked once for all videos of a pile that it applies to. */
  scope: 'group' | 'video';
  appliesTo: (video: CheckVideo, context: CheckContext) => boolean;
  question: (videos: readonly CheckVideo[], context: CheckContext) => CheckText;
  answers: (videos: readonly CheckVideo[], context: CheckContext) => readonly CheckAnswer[];
  /**
   * For a question about one video: the cards it competes with (`among`), and whether it goes before them because its
   * answer can settle theirs. They trade places with each other only. Without this they go by filming time.
   */
  turn?: (video: CheckVideo) => { among: string; isFirst: boolean } | null;
  /** For each video of the card. */
  apply: (answer: CheckAnswer, video: CheckVideo) => CheckWrite;
};

export type CheckCard = {
  /** The same for the same question about the same videos, so a screen can keep its place. */
  id: string;
  type: QuestionType['id'];
  videoIds: readonly string[];
  question: CheckText;
  answers: readonly CheckAnswer[];
};

/** What the videos themselves don't show about this pass. Plain data, for a journal to keep. */
export type CheckPass = {
  /** Per video the types whose answer left nothing on it. */
  answered: ReadonlyMap<string, ReadonlySet<string>>;
  skipped: ReadonlySet<string>;
  leftOut: ReadonlySet<string>;
  /** The videos that each card was answered or skipped for, so a second tap on it does nothing. */
  answeredCards: ReadonlyMap<string, ReadonlySet<string>>;
};

/** Every video is in exactly one of `cards`, `sure`, `skipped`, `leftOut` and `unasked`. */
export type CheckQueue = {
  cards: readonly CheckCard[];
  sure: readonly string[];
  skipped: readonly string[];
  leftOut: readonly string[];
  /** Its file is out of reach, so there is nothing to look at. It waits in review. */
  unasked: readonly string[];
  pass: CheckPass;
};

export type AnswerEvent =
  | {
      cardId: string;
      answerId: string;
      /** From the climb picker. */
      picked?: AttemptProject;
    }
  | { cardId: string; skip: true };
