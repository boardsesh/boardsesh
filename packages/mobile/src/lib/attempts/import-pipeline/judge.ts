import { sureVideos } from '../check-questions/queue';
import type { CheckContext, CheckPass } from '../check-questions/types';
import type { FiledBy } from '../filed-by';
import { applyMatcher, buildMatcher, type MatchInputs, type MatchResult } from '../match-inputs';
import type { FiledLog, ReviewClip } from '../review';
import type { ReadClip } from '../review-groups';

/** What can change after the logbook was read. */
export type JudgedBy = Pick<CheckContext, 'readScan' | 'playbackLengths' | 'turns'> & {
  pass: CheckPass;
  filed: ReadonlyMap<string, FiledLog>;
  /** Logs whose deletion can still be undone. */
  deletedTicks: ReadonlySet<string>;
};
export type Judged = { match: MatchResult; context: CheckContext; sure: readonly ReadClip[] };
/** Says which videos are sure (`sureVideos`, the only definition of it), as often as anything changes. */
export type Judge = {
  /** What it says rests on the logbook, so it needs the app's providers to say which logs are being deleted. */
  usesLogbook: boolean;
  look: (clips: readonly ReviewClip[], now: JudgedBy) => Judged;
};

const noMatches = (): MatchResult => ({
  matches: new Map(),
  recent: [],
  logs: new Map(),
  sends: [],
  outcomes: new Map(),
});
/** Without a logbook only the climber's own answers count. */
export const noContext: CheckContext = {
  matches: new Map(),
  logs: new Map(),
  recent: [],
  filed: undefined,
  since: Infinity,
};

/** For an import whose climb was known before it started. A result that nobody gave is asked for. */
export const climbersWord: Judge = {
  usesLogbook: false,
  look: (clips, { pass, playbackLengths, turns }) => {
    const context = { ...noContext, playbackLengths, turns };
    return { match: noMatches(), context, sure: sureVideos(clips, context, pass) };
  },
};

/** Only for inputs that are complete: the whole logbook, read online, with nothing that failed. */
export function judgeWith(inputs: MatchInputs): Judge {
  const { since } = inputs;
  let deleted: ReadonlySet<string> | null = null;
  let matcher = buildMatcher(inputs);
  return {
    usesLogbook: true,
    look: (clips, { pass, filed, deletedTicks, readScan, playbackLengths, turns }) => {
      if (deleted !== deletedTicks) {
        deleted = deletedTicks;
        matcher = buildMatcher({ ...inputs, ticks: inputs.ticks.filter(({ uuid }) => !deletedTicks.has(uuid)) });
      }
      const match = applyMatcher(matcher, { filed, since }, clips);
      const { matches, logs, recent } = match;
      const context = { matches, logs, recent, filed, since, readScan, playbackLengths, turns };
      return { match, context, sure: sureVideos(clips, context, pass) };
    },
  };
}

/** Who decided, for a video that is sure. */
export function whoDecided({ clip, evidence, project }: ReadClip, { logs }: CheckContext): FiledBy {
  const status = project?.tickUuid ? logs.get(project.tickUuid)?.status : undefined;
  // An attempt log says it itself. That this video is the send of a send log, or from before it, is only the clock.
  const fromLog = status === 'attempt' ? 'log' : 'auto';
  return { climb: evidence === 'chosen' ? 'user' : 'log', label: clip.outcome ? 'user' : fromLog };
}
