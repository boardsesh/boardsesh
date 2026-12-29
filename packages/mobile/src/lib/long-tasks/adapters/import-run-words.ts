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
/** "9 videos ready. 3 need a look." Without any that is ready it only says the rest. */
export const leftOverWords = (ready: number, left: LeftOver, count: number): Words =>
  ready > 0
    ? runWords('both', { ready, left, count })
    : runWords(left === 'needLook' ? 'needLookAlone' : left, { count });

function leftSentence(t: TFunction<'video'>, left: unknown, count: number): string {
  switch (left) {
    case 'needLook':
      return t('bulk.run.needLook', { count });
    case 'leftOut':
      return t('bulk.run.leftOut', { count });
    default:
      return t('bulk.run.question');
  }
}

/** Null for words of another kind of task, or of an older version of the app. */
export function importRunWords(t: TFunction<'video'>, { key, params = {} }: Words): string | null {
  const [count, done, total] = [params.count, params.done, params.total].map((number) => Number(number ?? 0));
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
    case 'bulk.run.ready':
      return t('bulk.run.ready', { count });
    case 'bulk.run.onClimbs':
      return t('bulk.run.onClimbs', { count });
    case 'bulk.run.needLookAlone':
      return t('bulk.run.needLookAlone', { count });
    case 'bulk.run.leftOut':
      return t('bulk.run.leftOut', { count });
    case 'bulk.run.question':
      return t('bulk.run.question');
    case 'bulk.run.both':
      return t('bulk.run.both', {
        first: t('bulk.run.ready', { count: Number(params.ready ?? 0) }),
        second: leftSentence(t, params.left, count),
      });
    default:
      return null;
  }
}
