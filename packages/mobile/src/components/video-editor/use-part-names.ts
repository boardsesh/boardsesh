import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { EditPart } from '@boardsesh/video-edit';

/** What each part of the editor is called: on its tab, in Settings, and when undo takes it back. */
export function usePartNames(): Record<EditPart, string> {
  const { t } = useTranslation('video');
  return useMemo(
    () => ({
      trim: t('post.trim'),
      stickers: t('editor.stickers'),
      text: t('editor.text'),
      layout: t('editor.layout'),
      cover: t('post.cover'),
      sound: t('post.sound'),
    }),
    [t],
  );
}
