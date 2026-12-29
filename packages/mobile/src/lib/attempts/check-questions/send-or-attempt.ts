import type { Attempt } from '../types';
import { isClimbSettled, isLabelBacked, isLabelSettled } from './read-videos';
import type { CheckAnswer, CheckVideo, QuestionType, SuggestedBy } from './types';

type Outcome = Attempt['outcome'];

/** The logbook goes first, also when it is in doubt, then the model, then the finish check. */
function suggestionFor(video: CheckVideo): { outcome: Outcome; by: SuggestedBy } | null {
  const { reading, suggestion } = video;
  // An attempt before a send that turned out to be none. This one may be the send now.
  const hasLostItsSend =
    suggestion?.source === 'log' && suggestion.outcome === 'try' && !suggestion.laterSendId && !isLabelBacked(video);
  if (suggestion && !hasLostItsSend) {
    return { outcome: suggestion.outcome, by: suggestion.source };
  }
  return reading.hint === 'send' ? { outcome: 'send', by: 'scan' } : null;
}

const labels = { try: 'bulk.attempt', send: 'bulk.ascent' } as const;

/** The climb is known and no log settles the result. */
export const sendOrAttempt: QuestionType = {
  id: 'send-or-attempt',
  scope: 'video',
  // Its answer files the climb too, so that one comes first.
  appliesTo: (video, context) => isClimbSettled(video, context) && !isLabelSettled(video, context),
  question: () => ({ key: 'check.sendOrAttempt.question' }),
  answers: ([video]) => {
    const suggested = suggestionFor(video);
    return (['try', 'send'] as const).map((outcome): CheckAnswer => ({
      id: outcome,
      label: { key: labels[outcome] },
      ...(suggested?.outcome === outcome ? { isSuggested: true, suggestedBy: suggested.by } : { isSuggested: false }),
    }));
  },
  // Pointing out the send settles the attempts before it, so that one tap can be all that a log needs.
  turn: (video) => {
    const log = video.reading.project?.tickUuid;
    return log ? { among: log, isFirst: suggestionFor(video)?.outcome === 'send' } : null;
  },
  apply: ({ id }, { reading }) => ({
    kind: 'set-outcome',
    outcome: id === 'send' ? 'send' : 'try',
    project: reading.project,
  }),
};
