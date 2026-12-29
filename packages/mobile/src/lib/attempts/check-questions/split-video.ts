import { LONGEST_MS } from '@boardsesh/video-edit';
import type { CheckVideo, QuestionType } from './types';

const lengthOf = ({ reading: { clip, playbackMs }, turns }: CheckVideo) =>
  turns?.openedMs ?? playbackMs ?? clip.durationMs;

/** Several tries were found in a video over a minute. */
export const splitVideo: QuestionType = {
  id: 'split-video',
  scope: 'video',
  // A video that was split, and each part of one, needs confirmation from then on.
  appliesTo: (video) =>
    !!video.turns?.breaks.length && !video.reading.clip.needsConfirmation && lengthOf(video) > LONGEST_MS,
  question: ([{ turns }]) => ({
    key: 'check.splitVideo.question',
    params: { count: (turns?.breaks.length ?? 0) + 1 },
  }),
  answers: () => [
    { id: 'split', label: { key: 'check.splitVideo.split' }, isSuggested: true, suggestedBy: 'scan' },
    { id: 'keep', label: { key: 'check.splitVideo.keep' }, isSuggested: false },
  ],
  apply: ({ id }, { turns }) => (id === 'split' && turns ? { kind: 'split', turns } : { kind: 'remember' }),
};
