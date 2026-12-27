import type { ReviewCandidate, ReviewMatch } from '../attempts/match-clips';
import type { AttemptProject } from '../attempts/types';

export type ClimbChoice = {
  project: AttemptProject;
  /** `current`: what it is filed under now. `suggested`: what the logbook or the wall points at. */
  kind: 'current' | 'suggested' | 'nearby' | 'next' | 'session' | 'previous' | 'recent';
  wallAt: number | null;
  tickAt: number | null;
  /** The climber still has to say at which angle, because no log or earlier choice does. */
  needsAngle: boolean;
};

/** Two logs of one climb are different choices. The same climb without a log is one. */
export const choiceKey = ({ boardName, layoutId, climbUuid, angle, isMirror }: AttemptProject) =>
  JSON.stringify([boardName, layoutId, climbUuid, angle, isMirror]);

/**
 * What to offer before anything is typed, the likeliest first. Each climb and each log appears once,
 * under the first heading that has it.
 */
export function climbChoices({
  current,
  match,
  previous,
  recent,
}: {
  current: AttemptProject | null;
  match?: ReviewMatch;
  /** What the video before this one was filed under. */
  previous?: AttemptProject | null;
  recent: readonly ReviewCandidate[];
}): ClimbChoice[] {
  const choices: ClimbChoice[] = [];
  const logs = new Set<string>();
  const climbs = new Set<string>();
  const add = (project: AttemptProject, kind: ClimbChoice['kind'], evidence?: ReviewCandidate) => {
    const climb = choiceKey(project);
    if (project.tickUuid ? logs.has(project.tickUuid) : climbs.has(climb)) {
      return;
    }
    if (project.tickUuid) {
      logs.add(project.tickUuid);
    }
    climbs.add(climb);
    choices.push({
      project,
      kind,
      wallAt: evidence?.wallAt ?? null,
      tickAt: evidence?.tickAt ?? null,
      needsAngle: kind === 'recent' || !!evidence?.isGuess,
    });
  };
  const wall = match?.suggested?.tickAt === null ? match.suggested : null;
  const evidenceFor = (project: AttemptProject) =>
    [
      ...(wall ? [wall] : []),
      ...(match?.candidates ?? []),
      ...(match?.session ?? []),
      ...(match?.nearest ? [match.nearest] : []),
    ].find((item) => item.project.tickUuid === project.tickUuid && choiceKey(item.project) === choiceKey(project));
  if (current) {
    add(current, 'current', evidenceFor(current));
    if (wall) {
      // Keep the lit climb without a log available even after choosing a log of that climb.
      if (current.tickUuid) {
        climbs.delete(choiceKey(wall.project));
      }
      add(wall.project, 'nearby', wall);
    }
  } else if (match?.suggested) {
    add(match.suggested.project, 'suggested', match.suggested);
  }
  for (const candidate of match?.candidates ?? []) {
    add(candidate.project, 'nearby', candidate);
  }
  if (match?.next) {
    add(match.next.project, 'next', match.next);
  }
  if (match?.nearest) {
    add(match.nearest.project, 'nearby', match.nearest);
  }
  if (previous) {
    const sameLog = match?.session?.find(({ project }) => project.tickUuid === previous.tickUuid);
    // The climb carries over. Its log only does within one session.
    add(sameLog ? previous : { ...previous, tickUuid: null, sessionId: null }, 'previous', sameLog);
  }
  for (const candidate of match?.session ?? []) {
    add(candidate.project, 'session', candidate);
  }
  for (const candidate of recent) {
    add(candidate.project, 'recent');
  }
  return choices;
}
