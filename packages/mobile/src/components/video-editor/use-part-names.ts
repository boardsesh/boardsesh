import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditPart } from '@boardsesh/video-edit';

/** What each part of an edit is called when undo takes it back. */
export function usePartNames(): Record<EditPart, string> {
  const { t } = useTranslation('video');
  return useMemo(
    () => ({
      trim: t('post.trim'),
      stickers: t('editor.stickers'),
      text: t('editor.text'),
      layout: t('crop.title'),
      cover: t('post.cover'),
      sound: t('post.sound'),
    }),
    [t],
  );
}
