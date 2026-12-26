import type { Attempt } from '../../lib/attempts/types';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

export type Outcome = Attempt['outcome'];

export type VideoClimb = {
  name: string;
  boardName: string;
  difficulty: string | null;
  angle: number | null;
};

type YourVideo = {
  id: string;
  /** Time of day, or where that comes from: "Logged at 2:15 AM". */
  when: string;
  seconds: number;
};

/** One that still needs an answer from its climber. */
export type VideoToSort = YourVideo & {
  /** Null while nobody knows. */
  climb: VideoClimb | null;
  /** The climb is what was lit at the time, so the climber has to say yes to it first. */
  isClimbGuessed: boolean;
  /** What the logbook says. Never saved by itself. */
  guess: Outcome | null;
  /** What the climber tapped. It is saved with Save. */
  answer: Outcome | null;
};

export type SortedVideo = YourVideo & {
  climb: VideoClimb;
  outcome: Outcome;
  /** Up on Boardsesh, or a send without a log. Null for every other one. */
  state: 'posted' | 'unlogged' | null;
};

export type VideoDay = { key: string; title: string; videos: readonly SortedVideo[] };

export const VIDEO_FILTERS = ['all', 'sends', 'attempts', 'posted'] as const;
export type VideoFilter = (typeof VIDEO_FILTERS)[number];

/** Save counts these: a climb that nobody has to confirm, and an answer. */
export const isAnswered = ({ climb, isClimbGuessed, answer }: VideoToSort) =>
  climb !== null && !isClimbGuessed && answer !== null;

const isPostable = ({ outcome, state }: SortedVideo) => outcome === 'send' && state !== 'posted';

/** What Select can do with the chosen ones. Only a send goes up, once. The other two numbers say why the rest doesn't. */
export function selectedVideos(days: readonly VideoDay[], selected: readonly string[]) {
  const chosen = days.flatMap(({ videos }) => videos).filter(({ id }) => selected.includes(id));
  return {
    number: chosen.length,
    postable: chosen.filter(isPostable).length,
    attempts: chosen.filter(({ outcome }) => outcome === 'try').length,
    posted: chosen.filter(({ outcome, state }) => outcome === 'send' && state === 'posted').length,
  };
}

/** What is in the ⋯ of one video. */
export type VideoMenuOf = (video: SortedVideo) => CompareMenuAction[];

// Only the stories say these until the real screens build the menus and Post's Next.
// i18n-keep video.yours.change
// i18n-keep video.yours.markAttempt
// i18n-keep video.yours.markSend
// i18n-keep video.yours.next
// i18n-keep video.yours.shareInstagram
// i18n-keep video.yours.trimCrop
