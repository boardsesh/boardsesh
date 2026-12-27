import type { LoggedSend } from './match-clips';
import { projectKey } from './review-groups';
import { readProject, type Attempt, type AttemptProject } from './types';

export type SavedPile = {
  key: string;
  project: AttemptProject;
  clips: readonly Attempt[];
  /** When a send that no log knows about was filmed. */
  unloggedAt: number | null;
};
/** The logged sends on hand, which are complete from `since` on. */
export type SendBook = { sends: readonly LoggedSend[]; since: number };

const hour = 60 * 60_000;
const halfDay = 12 * hour;
/** Longer than this without a video of the climb, and it was another visit. A night at the wall can pass midnight. */
const awayMs = 6 * hour;

/**
 * Whether the logbook may have this send already, so nobody gets asked to log it twice. Also true when the
 * logbook on hand does not reach back to the video.
 */
export function mayBeLogged({ boardName, climbUuid }: AttemptProject, filmedMs: number, { sends, since }: SendBook) {
  return (
    filmedMs - halfDay < since ||
    sends.some(
      ({ project, at }) =>
        project.boardName === boardName && project.climbUuid === climbUuid && Math.abs(at - filmedMs) <= halfDay,
    )
  );
}

/** A video on the climb it is filed under. After Change climb it is another one. */
export const videoOnClimb = ({ id, boardName, climbUuid, angle }: Attempt) =>
  JSON.stringify([id, boardName, climbUuid, angle]);

/** What one save filed, a pile per climb and log, or per climb and visit without a log. */
export function savedPiles(clips: readonly Attempt[], isSettled: (clip: Attempt) => boolean): SavedPile[] {
  const piles: { key: string; clips: Attempt[] }[] = [];
  const latest = new Map<string, (typeof piles)[number]>();
  for (const clip of [...clips].sort((left, right) => left.recordedAt - right.recordedAt)) {
    const climb = projectKey(clip);
    const pile = latest.get(climb);
    if (pile && (clip.tickUuid || clip.recordedAt - pile.clips[pile.clips.length - 1].recordedAt <= awayMs)) {
      pile.clips.push(clip);
    } else {
      const next = { key: climb + clip.recordedAt, clips: [clip] };
      latest.set(climb, next);
      piles.push(next);
    }
  }
  return piles.map(({ key, clips: filed }) => {
    const project = readProject(filed[0]);
    const send = filed.find(({ outcome }) => outcome === 'send');
    const isAsked = send && !project.tickUuid && !filed.some(isSettled);
    return { key, project, clips: filed, unloggedAt: isAsked ? send.recordedAt : null };
  });
}

/**
 * What the archive says about the goes before a filmed send, also those of an earlier import. `tries` counts
 * this one and the goes of the same visit that no log has yet. `isTried` when there was any go at all. A video that
 * nobody knows the time of may have been one. `at` is null when nobody knows that of the send, which is in `filmed`.
 */
export function goesBefore(filmed: readonly Attempt[], { angle, isMirror }: AttemptProject, at: number | null) {
  if (at === null) {
    return { tries: 1, isTried: filmed.length > 1 };
  }
  const earlier = filmed
    .filter(({ recordedAt, undated }) => !undated && recordedAt < at)
    .sort((left, right) => right.recordedAt - left.recordedAt);
  let tries = 1;
  let after = at;
  for (const clip of earlier) {
    if (clip.angle !== angle || clip.isMirror !== isMirror) {
      continue;
    }
    if (after - clip.recordedAt > awayMs || clip.outcome === 'send') {
      break;
    }
    after = clip.recordedAt;
    tries += clip.tickUuid ? 0 : 1;
  }
  return { tries, isTried: earlier.length > 0 || filmed.some(({ undated }) => undated) };
}

/** For a list to look at: every log and visit of a climb at one angle together, in the order they were filmed. */
export function onePerClimb(piles: readonly SavedPile[]): SavedPile[] {
  const climbs = new Map<string, SavedPile>();
  for (const pile of piles) {
    const key = projectKey({ ...pile.project, tickUuid: null });
    const known = climbs.get(key);
    climbs.set(key, known ? { ...known, clips: [...known.clips, ...pile.clips] } : pile);
  }
  return [...climbs.values()];
}
