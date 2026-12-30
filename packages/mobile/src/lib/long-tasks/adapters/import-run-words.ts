import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';

// The words of an import as one task (`import-run-record.ts`). What failed is said in the words of `video-import-words.ts`.

type Params = Readonly<Record<string, string | number>>;
export const runWords = (key: string, params?: Params): Words => ({
  namespace: 'video',
  key: `bulk.run.${key}`,
  ...(params && { params }),
});

/** What is left for the climber: videos to look at, a question, or videos that were not imported. */
export type LeftOver = 'needLook' | 'question' | 'leftOut';
const ALONE = { needLook: 'needLookAlone', question: 'question', leftOut: 'leftOut' } as const;
const AFTER_READY = { needLook: 'readyNeedLook', question: 'readyQuestion', leftOut: 'readyLeftOut' } as const;
const AFTER_ONE_READY = {
  needLook: 'oneReadyNeedLook',
  question: 'oneReadyQuestion',
  leftOut: 'oneReadyLeftOut',
} as const;
/**
 * "9 videos ready. 3 need a look." Without any that is ready it only says the rest. One key each, because these are also
 * said by whoever only knows a key and its params, and a sentence has a plural for one number only: `count`.
 */
export function leftOverWords(ready: number, left: LeftOver, count: number): Words {
  if (ready === 0) {
    return runWords(ALONE[left], { count });
  }
  return ready === 1 ? runWords(AFTER_ONE_READY[left], { count }) : runWords(AFTER_READY[left], { ready, count });
}

/** Null for words of another kind of task, or of an older version of the app. */
export function importRunWords(t: TFunction<'video'>, { key, params = {} }: Words): string | null {
  const [count, ready, done, total] = [params.count, params.ready, params.done, params.total].map((number) =>
    Number(number ?? 0),
  );
  switch (key) {
    case 'bulk.run.getting':
      return t('bulk.run.getting');
    case 'bulk.run.bringing':
      return t('bulk.run.bringing');
    case 'bulk.run.bringingCount':
      return t('bulk.run.bringingCount', { done, total });
    case 'bulk.run.cloudCount':
      return t('bulk.run.cloudCount', { done, total });
    case 'bulk.run.matching':
      return t('bulk.run.matching');
    case 'bulk.run.checking':
      return t('bulk.run.checking');
    case 'bulk.run.checkingCount':
      return t('bulk.run.checkingCount', { done, total });
    case 'bulk.run.working':
      return t('bulk.run.working');
    case 'bulk.run.stoppedNone':
      return t('bulk.run.stoppedNone');
    case 'bulk.run.stoppedAt':
      return t('bulk.run.stoppedAt', { done, count });
    case 'bulk.run.onClimbs':
      return t('bulk.run.onClimbs', { count });
    case 'bulk.run.needLookAlone':
      return t('bulk.run.needLookAlone', { count });
    case 'bulk.run.leftOut':
      return t('bulk.run.leftOut', { count });
    case 'bulk.run.question':
      return t('bulk.run.question', { count });
    case 'bulk.run.readyNeedLook':
      return t('bulk.run.readyNeedLook', { ready, count });
    case 'bulk.run.readyQuestion':
      return t('bulk.run.readyQuestion', { ready, count });
    case 'bulk.run.readyLeftOut':
      return t('bulk.run.readyLeftOut', { ready, count });
    case 'bulk.run.oneReadyNeedLook':
      return t('bulk.run.oneReadyNeedLook', { count });
    case 'bulk.run.oneReadyQuestion':
      return t('bulk.run.oneReadyQuestion', { count });
    case 'bulk.run.oneReadyLeftOut':
      return t('bulk.run.oneReadyLeftOut', { count });
    default:
      return null;
  }
}
