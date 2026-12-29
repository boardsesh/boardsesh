import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';

// The words of the task for getting videos from iCloud: the ones of the line over a list (`use-cloud-line.ts`).

export const cloudWords = (key: string, count?: number): Words => ({
  namespace: 'video',
  key: `cloud.${key}`,
  ...(count !== undefined && { params: { count } }),
});

/** Null for words of another kind of task, or of an older version of the app. */
export function cloudDownloadWords(t: TFunction<'video'>, { key, params }: Words): string | null {
  const count = Number(params?.count ?? 0);
  switch (key) {
    case 'cloud.started':
      return t('cloud.started', { count });
    case 'cloud.gettingSome':
      return t('cloud.gettingSome');
    case 'cloud.failed':
      return t('cloud.failed', { count });
    case 'cloud.full':
      return t('cloud.full');
    case 'cloud.finished':
      return t('cloud.finished', { count });
    default:
      return null;
  }
}
