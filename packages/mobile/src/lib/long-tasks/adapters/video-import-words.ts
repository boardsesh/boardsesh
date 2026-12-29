import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { ImportFailure } from '../../attempts/import-failure';

// The words of the task for importing videos. All but the title and the result are the ones of the import's own row.

export const importWords = (key: string, count?: number): Words => ({
  namespace: 'video',
  key: `bulk.arriving.${key}`,
  ...(count !== undefined && { params: { count } }),
});

const FAILURE_KEYS: Readonly<Record<ImportFailure['kind'], string>> = {
  full: 'full',
  offline: 'offline',
  lost: 'lost',
  damaged: 'unreadable',
  missed: 'missed',
};

export const importFailedWords = (failure: ImportFailure): Words =>
  importWords(FAILURE_KEYS[failure.kind], failure.kind === 'full' ? undefined : failure.count);

/** Null for words of another kind of task, or of an older version of the app. */
export function videoImportWords(t: TFunction<'video'>, { key, params }: Words): string | null {
  const count = Number(params?.count ?? 0);
  switch (key) {
    case 'bulk.arriving.title':
      return t('bulk.arriving.title', { count });
    case 'bulk.arriving.imported':
      return t('bulk.arriving.imported', { count });
    case 'bulk.arriving.repeats':
      return t('bulk.arriving.repeats', { count });
    case 'bulk.arriving.waiting':
      return t('bulk.arriving.waiting');
    case 'bulk.arriving.copying':
      return t('bulk.arriving.copying');
    case 'bulk.arriving.full':
      return t('bulk.arriving.full');
    case 'bulk.arriving.offline':
      return t('bulk.arriving.offline', { count });
    case 'bulk.arriving.lost':
      return t('bulk.arriving.lost', { count });
    case 'bulk.arriving.unreadable':
      return t('bulk.arriving.unreadable', { count });
    case 'bulk.arriving.missed':
      return t('bulk.arriving.missed', { count });
    default:
      return null;
  }
}
