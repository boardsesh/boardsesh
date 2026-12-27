import type { Attempt } from '../../lib/attempts/types';

export type Outcome = Attempt['outcome'];

export type VideoClimb = {
  name: string;
  boardName: string;
  difficulty: string | null;
  angle: number | null;
  /** The way the climb lists show it, where that is known. */
  grade?: string | null;
};

/** One video in the list, in words. */
export type SortedVideo = {
  id: string;
  climb: VideoClimb;
  isMirror?: boolean;
  outcome: Outcome;
  /** Time of day. Empty when nobody knows. */
  when: string;
  seconds: number;
  /** At most one: up on Boardsesh, no file to play, or only with their own provider. */
  state: 'posted' | 'missing' | 'cloud' | null;
  /** It is in their photos, or was: the player asks for it, and that is what a tap is for while it is missing. */
  canFind?: boolean;
};

export type VideoDay = { key: string; title: string; videos: readonly SortedVideo[] };
