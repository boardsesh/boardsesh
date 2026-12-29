import { choiceKey, climbChoices, type ClimbChoice } from '../../which-climb/climb-choices';
import type { AttemptProject } from '../types';
import { isClimbSettled } from './read-videos';
import type { CheckAnswer, CheckContext, CheckText, CheckVideo, QuestionType } from './types';

/** The picker has the rest. */
const mostClimbs = 4;
const offered: ReadonlySet<ClimbChoice['kind']> = new Set(['suggested', 'nearby', 'next']);

const answerId = (project: AttemptProject) => 'climb:' + (project.tickUuid ?? choiceKey(project));

function reasonFor({ kind, wallAt, tickAt }: ClimbChoice): CheckText | undefined {
  if (tickAt !== null) {
    return { key: kind === 'next' ? 'bulk.next' : 'bulk.logged', times: { time: tickAt } };
  }
  return wallAt === null ? undefined : { key: 'bulk.wall', times: { time: wallAt } };
}

function climbAnswer(choice: ClimbChoice): CheckAnswer {
  const { project, kind, tickAt } = choice;
  return {
    id: answerId(project),
    label: { key: 'check.whichClimb.climb', params: { name: project.climbName } },
    detail: reasonFor(choice),
    climb: project,
    ...(kind === 'suggested'
      ? { isSuggested: true, suggestedBy: tickAt === null ? 'wall' : 'log' }
      : { isSuggested: false }),
  };
}

/** The likeliest of the first video come first. The others of the pile add the logs that are only near them. */
function climbAnswers(videos: readonly CheckVideo[], { matches, recent }: CheckContext) {
  const climbs = new Map<string, CheckAnswer>();
  const previous = new Map<string, CheckAnswer>();
  const known = new Set<string>();
  for (const { id, previousClimb } of videos) {
    const choices = climbChoices({ current: null, match: matches.get(id), previous: previousClimb, recent });
    for (const choice of choices) {
      const { project, kind, needsAngle } = choice;
      const climb = choiceKey(project);
      // One tap can't also say at which angle, so the picker asks that.
      if (needsAngle || (!project.tickUuid && known.has(climb))) {
        continue;
      }
      if (kind === 'previous' && !previous.size) {
        previous.set(answerId(project), {
          id: 'previous',
          label: { key: 'bulk.same' },
          climb: project,
          isSuggested: false,
        });
      } else if (offered.has(kind) && climbs.size < mostClimbs && !climbs.has(answerId(project))) {
        climbs.set(answerId(project), climbAnswer(choice));
        known.add(climb);
      }
    }
  }
  return [...climbs.values(), ...[...previous].flatMap(([id, answer]) => (climbs.has(id) ? [] : [answer]))];
}

/** No log settles the climb. What the wall showed is the first answer, and it still takes a tap. */
export const whichClimb: QuestionType = {
  id: 'which-climb',
  scope: 'group',
  appliesTo: (video, context) => !isClimbSettled(video, context),
  question: (videos) => ({ key: 'check.whichClimb.question', params: { count: videos.length } }),
  answers: (videos, context) => [
    ...climbAnswers(videos, context),
    { id: 'other', label: { key: 'check.whichClimb.other' }, isSuggested: false },
  ],
  apply: ({ climb }) => (climb ? { kind: 'set-climb', project: climb } : { kind: 'pick-climb' }),
};
