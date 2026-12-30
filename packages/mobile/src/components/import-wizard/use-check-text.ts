import type { TFunction } from 'i18next';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { CheckText } from '../../lib/attempts/check-questions/types';
import { useReviewText } from '../attempts/review-text';

type Params = Record<string, string | number>;
/** One line for each key that a question or a filed video can come with, so that each `t()` has a literal. */
const words: Readonly<Record<string, (t: TFunction<'video'>, params: Params) => string>> = {
  'check.whichClimb.question': (t, { count }) => t('check.whichClimb.question', { count: Number(count) }),
  'check.whichClimb.climb': (_t, { name }) => String(name ?? ''),
  'check.whichClimb.other': (t) => t('check.whichClimb.other'),
  'check.splitVideo.question': (t, { count }) => t('check.splitVideo.question', { count: Number(count) }),
  'check.splitVideo.split': (t) => t('check.splitVideo.split'),
  'check.splitVideo.keep': (t) => t('check.splitVideo.keep'),
  'check.sendOrAttempt.question': (t) => t('check.sendOrAttempt.question'),
  'bulk.next': (t, { time }) => t('bulk.next', { time }),
  'bulk.logged': (t, { time }) => t('bulk.logged', { time }),
  'bulk.wall': (t, { time }) => t('bulk.wall', { time }),
  'bulk.same': (t) => t('bulk.same'),
  'bulk.attempt': (t) => t('bulk.attempt'),
  'bulk.ascent': (t) => t('bulk.ascent'),
  'bulk.checkFinish': (t) => t('bulk.checkFinish'),
  'bulk.possibleSend': (t) => t('bulk.possibleSend'),
};

/** What a question, an answer or a reason says, with its times as the phone writes them. */
export function useCheckText() {
  const { t } = useTranslation('video');
  const { clock } = useReviewText();
  return useCallback(
    ({ key, params, times = {} }: CheckText): string => {
      const said: Params = { ...params };
      Object.entries(times).forEach(([name, at]) => {
        said[name] = clock(at);
      });
      return Object.hasOwn(words, key) ? words[key](t, said) : '';
    },
    [clock, t],
  );
}
