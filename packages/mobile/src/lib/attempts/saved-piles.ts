import type { LoggedSend } from './match-clips';
import { projectKey } from './review-groups';
import { readProject, type Attempt, type AttemptProject } from './types';

export type SavedPile = {
  key: string;
  project: AttemptProject;
  clips: readonly Attempt[];
  /** A send no log knows about: when it was filmed, and which try of the pile it was. */
  unlogged: { at: number; tries: number } | null;
};

const halfDay = 12 * 60 * 60_000;

/**
 * Whether the logbook may have this send already, so nobody gets asked to log it twice. Also true when the
 * logbook on hand does not reach back to the video.
 */
export function mayBeLogged(
  { boardName, climbUuid }: AttemptProject,
  filmedMs: number,
  { sends, since }: { sends: readonly LoggedSend[]; since: number },
) {
  return (
    filmedMs - halfDay < since ||
    sends.some(
      ({ project, at }) =>
        project.boardName === boardName && project.climbUuid === climbUuid && Math.abs(at - filmedMs) <= halfDay,
    )
  );
}

/** What one save filed, a pile per climb and log, or per climb and day without a log. */
export function savedPiles(clips: readonly Attempt[], settled: ReadonlySet<string>): SavedPile[] {
  const piles = new Map<string, Attempt[]>();
  for (const clip of [...clips].sort((left, right) => left.recordedAt - right.recordedAt)) {
    const key = projectKey(clip) + (clip.tickUuid ? '' : new Date(clip.recordedAt).toDateString());
    const pile = piles.get(key);
    if (pile) {
      pile.push(clip);
    } else {
      piles.set(key, [clip]);
    }
  }
  return [...piles].map(([key, pile]) => {
    const project = readProject(pile[0]);
    const send = pile.findIndex(({ outcome }) => outcome === 'send');
    const isAsked = send >= 0 && !project.tickUuid && !pile.some(({ id }) => settled.has(id));
    return { key, project, clips: pile, unlogged: isAsked ? { at: pile[send].recordedAt, tries: send + 1 } : null };
  });
}
