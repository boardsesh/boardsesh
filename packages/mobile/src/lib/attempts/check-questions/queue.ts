import type { ReviewClip } from '../review';
import type { ReadClip } from '../review-groups';
import { isSettled, readVideos } from './read-videos';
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
type Place = { state: 'sure' | 'skipped' | 'leftOut' | 'unasked' } | { state: 'asked'; type: QuestionType };

/** Nothing is answered or skipped yet. */
export const newPass: CheckPass = {
  answered: new Map(),
  skipped: new Set(),
  leftOut: new Set(),
  answeredCards: new Map(),
};

function placeOf(video: CheckVideo, context: CheckContext, registry: Registry, pass: CheckPass): Place {
  if (pass.leftOut.has(video.id)) {
    return { state: 'leftOut' };
  }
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
  // Without a question for it, a video that isn't settled waits. It is never filed for want of one.
  return { state: isSettled(video, context) ? 'sure' : 'unasked' };
}

/**
 * The videos that need no card: matched to a log and labelled by it with nothing in doubt, or answered by the climber.
 * The only definition of "sure". `pass` is the one of the queue that is on screen, or `newPass` when nothing was asked
 * yet: a video that they skipped or left out is not sure.
 */
export function sureVideos(
  videos: readonly ReviewClip[],
  context: CheckContext,
  pass: CheckPass,
  registry: Registry = checkQuestions,
): ReadClip[] {
  return readVideos(videos, context)
    .filter((video) => placeOf(video, context, registry, pass).state === 'sure')
    .map(({ reading }) => reading);
}

/**
 * Questions about a group first, then those about one video, each in the order the videos were filmed. Only where a
 * type has a `turn` do its cards trade places.
 */
export function buildQueue(
  videos: readonly ReviewClip[],
  context: CheckContext,
  pass: CheckPass = newPass,
  registry: Registry = checkQuestions,
): CheckQueue {
  const places = { sure: [] as string[], skipped: [] as string[], leftOut: [] as string[], unasked: [] as string[] };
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
  const cards = [...asked.group.values(), ...inTurn([...asked.video.values()])].map((card) => cardOf(card, context));
  return { cards, ...places, pass };
}

type Asked = { id: string; type: QuestionType; videos: CheckVideo[] };

/** Puts the cards that go first in the first of the places that they share with those they compete with. */
function inTurn(cards: readonly Asked[]): Asked[] {
  const places = new Map<string, { index: number; card: Asked; isFirst: boolean }[]>();
  cards.forEach((card, index) => {
    const turn = card.type.turn?.(card.videos[0]);
    if (turn) {
      const key = card.type.id + ':' + turn.among;
      places.set(key, [...(places.get(key) ?? []), { index, card, isFirst: turn.isFirst }]);
    }
  });
  const ordered = [...cards];
  for (const shared of places.values()) {
    const next = [...shared.filter(({ isFirst }) => isFirst), ...shared.filter(({ isFirst }) => !isFirst)];
    shared.forEach(({ index }, place) => {
      ordered[index] = next[place].card;
    });
  }
  return ordered;
}

const cardOf = ({ id, type, videos }: Asked, context: CheckContext): CheckCard => ({
  id,
  type: type.id,
  videoIds: videos.map((video) => video.id),
  question: type.question(videos, context),
  answers: type.answers(videos, context),
});

type Effect = {
  /** What the video has once the write is done, for a queue that doesn't wait for the archive. */
  clip?: Partial<ReviewClip>;
  /** What the pass keeps about the video. */
  keep?: 'answered' | 'skipped' | 'leftOut';
  /** The card is still open. */
  isUnanswered?: true;
};

/** The video after a write. As in the archive, a climb and a label from after Undo settle what was put back. */
function afterEffect(clip: ReviewClip, change: Partial<ReviewClip> | undefined): ReviewClip {
  const { isPutBack, ...next } = { ...clip, ...change };
  const isAnswered = change && 'project' in change && next.project && next.outcome;
  return isPutBack && !isAnswered ? { ...next, isPutBack } : next;
}

/** All that a write means to a queue. A new kind of write is one more case here, and won't compile without it. */
function effectOf(write: CheckWrite): Effect {
  switch (write.kind) {
    case 'set-climb':
      return { clip: { project: write.project } };
    case 'set-outcome':
      return { clip: { project: write.project, outcome: write.outcome } };
    case 'split':
      // The catalog says the same once the first part is in.
      return { clip: { needsConfirmation: true }, keep: 'answered' };
    case 'remember':
      return { keep: 'answered' };
    case 'leave-out':
      return { keep: 'leftOut' };
    case 'skip':
      return { keep: 'skipped' };
    case 'pick-climb':
      return { isUnanswered: true };
    default: {
      const unknown: never = write;
      return unknown;
    }
  }
}

function writesFor(
  card: CheckCard,
  event: AnswerEvent,
  videos: readonly CheckVideo[],
  registry: Registry,
): ReadonlyMap<string, CheckWrite> {
  if ('skip' in event) {
    return new Map(videos.map(({ id }) => [id, { kind: 'skip' }]));
  }
  const type = registry.find(({ id }) => id === card.type);
  const answer = card.answers.find(({ id }) => id === event.answerId);
  if (!type || !answer) {
    return new Map();
  }
  const given = event.picked ? { ...answer, climb: event.picked } : answer;
  return new Map(videos.map((video) => [video.id, type.apply(given, video)]));
}

const withId = (sets: ReadonlyMap<string, ReadonlySet<string>>, key: string, id: string) =>
  new Map(sets).set(key, new Set([...(sets.get(key) ?? []), id]));

function passAfter(pass: CheckPass, card: CheckCard, effects: ReadonlyMap<string, Effect>): CheckPass {
  let { answered, answeredCards } = pass;
  const skipped = new Set(pass.skipped);
  const leftOut = new Set(pass.leftOut);
  for (const [id, { keep, isUnanswered }] of effects) {
    if (isUnanswered) {
      continue;
    }
    answeredCards = withId(answeredCards, card.id, id);
    if (keep === 'answered') {
      answered = withId(answered, id, card.type);
    } else if (keep === 'skipped') {
      skipped.add(id);
    } else if (keep === 'leftOut') {
      leftOut.add(id);
    }
  }
  return { answered, skipped, leftOut, answeredCards };
}

/**
 * What one answer does: what to write to each video, the videos as they are after that, and the queue that is left. An
 * answer can settle other cards or bring up new ones, so the queue is always built again, and a card that is still
 * there keeps its id.
 *
 * `shown` is the queue that was on screen for the tap. `videos` and `pass` are the newest there are, which after a
 * quick second tap are ahead of it: a card that `pass` has as answered is not answered again.
 *
 * Nothing here is stored. When a write fails, drop all of this. For Undo, put the videos back and build a queue from
 * the pass of before the answer.
 */
export function nextQueue(
  shown: Pick<CheckQueue, 'cards'>,
  event: AnswerEvent,
  videos: readonly ReviewClip[],
  context: CheckContext,
  pass: CheckPass,
  registry: Registry = checkQuestions,
): { queue: CheckQueue; videos: readonly ReviewClip[]; writes: ReadonlyMap<string, CheckWrite> } {
  const card = shown.cards.find(({ id }) => id === event.cardId);
  const done = pass.answeredCards.get(event.cardId);
  const open = card ? readVideos(videos, context).filter(({ id }) => card.videoIds.includes(id) && !done?.has(id)) : [];
  if (!card || !open.length) {
    return { queue: buildQueue(videos, context, pass, registry), videos, writes: new Map() };
  }
  const writes = writesFor(card, event, open, registry);
  const effects = new Map([...writes].map(([id, write]) => [id, effectOf(write)]));
  const after = videos.map((clip) => afterEffect(clip, effects.get(clip.id)?.clip));
  return { queue: buildQueue(after, context, passAfter(pass, card, effects), registry), videos: after, writes };
}
