import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TrimHandle } from '@boardsesh/video-edit';

/** The names of what can be dragged on the strip. */
export function useControlNames(): Record<TrimHandle, string> {
  const { t } = useTranslation('video');
  return useMemo(() => ({ start: t('post.start'), end: t('post.end') }), [t]);
}
