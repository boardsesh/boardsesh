import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';

/** The words of the task for checking how videos end. Null for words of another kind, or of an older version. */
export function endingScanWords(t: TFunction<'video'>, { key, params }: Words): string | null {
  const count = Number(params?.count ?? 0);
  switch (key) {
    case 'bulk.cardTitle':
      return t('bulk.cardTitle');
    case 'bulk.noticeChecked':
      return t('bulk.noticeChecked', { count });
    case 'bulk.watchSends':
      return t('bulk.watchSends', { count });
    default:
      return null;
  }
}
