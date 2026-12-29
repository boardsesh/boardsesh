import type { ReviewClip } from '../review';
import type { ReadClip } from '../review-groups';
import { isClimbSettled, isLabelSettled, readVideos } from './read-videos';
import { checkQuestions } from './registry';
import type {
  AnswerEvent,
  CheckCard,
  CheckContext,
  CheckPass,
  CheckQueue,
  CheckVideo,
  CheckWrite,
  QuestionType,
} from './types';

type Registry = readonly QuestionType[];
/** Where one video is in a pass. It is only decided here, so the queue and what is sure can't disagree. */
type Place = { state: 'sure' | 'skipped' | 'unasked' } | { state: 'asked'; type: QuestionType };

const newPass: CheckPass = { answered: new Map(), skipped: new Set() };

function placeOf(video: CheckVideo, context: CheckContext, registry: Registry, pass: CheckPass): Place {
  if (pass.skipped.has(video.id)) {
    return { state: 'skipped' };
  }
  if (video.reading.clip.missing) {
    return { state: 'unasked' };
  }
  const answered = pass.answered.get(video.id);
  const open = registry.filter((type) => !answered?.has(type.id) && type.appliesTo(video, context));
  const type = open.find(({ scope }) => scope === 'group') ?? open[0];
  if (type) {
    return { state: 'asked', type };
  }
  const isSettled = video.reading.isReady && isClimbSettled(video, context) && isLabelSettled(video, context);
  // Without a question for it, a video that isn't settled waits. It is never filed for want of one.
  return { state: isSettled ? 'sure' : 'unasked' };
}

/**
 * The videos that need no card: matched to a log and labelled by it with nothing in doubt, or answered by the climber.
 * The only definition of "sure".
 *
 * Ask once for all videos of an import and file those together. Filing the tries of a log first takes away the other
 * takes that put its send in doubt, and a later look would then call that send sure.
 */
export function sureVideos(
  videos: readonly ReviewClip[],
  context: CheckContext,
  registry: Registry = checkQuestions,
  pass: CheckPass = newPass,
): ReadClip[] {
  return readVideos(videos, context)
    .filter((video) => placeOf(video, context, registry, pass).state === 'sure')
    .map(({ reading }) => reading);
}

/** Questions about a group first, then those about one video, each in the order the videos were filmed. */
export function buildQueue(
  videos: readonly ReviewClip[],
  context: CheckContext,
  registry: Registry = checkQuestions,
  pass: CheckPass = newPass,
): CheckQueue {
  const places = { sure: [] as string[], skipped: [] as string[], unasked: [] as string[] };
  const asked = { group: new Map<string, Asked>(), video: new Map<string, Asked>() };
  for (const video of readVideos(videos, context)) {
    const place = placeOf(video, context, registry, pass);
    if (place.state !== 'asked') {
      places[place.state].push(video.id);
      continue;
    }
    const { type } = place;
    const id = type.id + ':' + (type.scope === 'group' ? video.pile : video.id);
    const card = asked[type.scope].get(id);
    if (card) {
      card.videos.push(video);
    } else {
      asked[type.scope].set(id, { id, type, videos: [video] });
    }
  }
  const cards = [...asked.group.values(), ...asked.video.values()].map((card) => cardOf(card, context));
  return { cards, ...places, pass };
}

type Asked = { id: string; type: QuestionType; videos: CheckVideo[] };

const cardOf = ({ id, type, videos }: Asked, context: CheckContext): CheckCard => ({
  id,
  type: type.id,
  videoIds: videos.map((video) => video.id),
  question: type.question(videos, context),
  answers: type.answers(videos, context),
});

/** The video as it is once the write is done, for a queue that doesn't wait for the archive. */
function written(clip: ReviewClip, write: CheckWrite | undefined): ReviewClip {
  switch (write?.kind) {
    case 'set-climb':
      return { ...clip, project: write.project };
    case 'set-outcome':
      return { ...clip, project: write.project, outcome: write.outcome };
    case 'split':
      // The catalog says the same once the first part is in.
      return { ...clip, needsConfirmation: true };
    default:
      return clip;
  }
}

function writesFor(
  card: CheckCard,
  event: AnswerEvent,
  videos: readonly ReviewClip[],
  context: CheckContext,
  registry: Registry,
) {
  const writes = new Map<string, CheckWrite>();
  if ('skip' in event) {
    card.videoIds.forEach((id) => writes.set(id, { kind: 'skip' }));
    return writes;
  }
  const type = registry.find(({ id }) => id === card.type);
  const answer = card.answers.find(({ id }) => id === event.answerId);
  if (type && answer) {
    const given = event.picked ? { ...answer, climb: event.picked } : answer;
    for (const video of readVideos(videos, context)) {
      if (card.videoIds.includes(video.id)) {
        writes.set(video.id, type.apply(given, video));
      }
    }
  }
  return writes;
}

function passAfter(pass: CheckPass, type: string, writes: ReadonlyMap<string, CheckWrite>): CheckPass {
  const answered = new Map(pass.answered);
  const skipped = new Set(pass.skipped);
  for (const [id, { kind }] of writes) {
    if (kind === 'skip') {
      skipped.add(id);
    } else if (kind === 'split' || kind === 'remember') {
      answered.set(id, new Set([...(answered.get(id) ?? []), type]));
    }
  }
  return { answered, skipped };
}

/**
 * What one answer does: what to write to each video, the videos as they are after that, and the queue that is left. An
 * answer can settle other cards or bring up new ones, so the queue is always built again, and a card that is still
 * there keeps its id. An answer to a card that is gone, such as the second of a double tap, does nothing.
 *
 * Nothing here is stored. When a write fails, drop all of this and keep `previous`. For Undo, put the videos back and
 * build a queue from the pass of the queue before it.
 */
export function nextQueue(
  previous: CheckQueue,
  event: AnswerEvent,
  videos: readonly ReviewClip[],
  context: CheckContext,
  registry: Registry = checkQuestions,
): { queue: CheckQueue; videos: readonly ReviewClip[]; writes: ReadonlyMap<string, CheckWrite> } {
  const card = previous.cards.find(({ id }) => id === event.cardId);
  if (!card) {
    return { queue: previous, videos, writes: new Map() };
  }
  const writes = writesFor(card, event, videos, context, registry);
  const after = videos.map((clip) => written(clip, writes.get(clip.id)));
  const pass = passAfter(previous.pass, card.type, writes);
  return { queue: buildQueue(after, context, registry, pass), videos: after, writes };
}
