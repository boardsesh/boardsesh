import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TextLook } from '@boardsesh/video-edit';

/** The looks go by the colour of the letters, and violet by what is behind them. */
export function useLookNames(): Record<TextLook, string> {
  const { t } = useTranslation('video');
  return useMemo(() => ({ white: t('editor.white'), black: t('editor.black'), violet: t('editor.violet') }), [t]);
}
