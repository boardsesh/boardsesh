import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Sticker, StickerKind, StickerShow } from '@boardsesh/video-edit';

/** What a sticker is called, on its button and to a screen reader. Results say the same on the video. */
export function useStickerNames() {
  const { t } = useTranslation('video');
  const kinds = useMemo<Record<Exclude<StickerKind, 'attempts' | 'emoji' | 'text'>, string>>(
    () => ({
      board: t('sent.stickerBoard'),
      nameGrade: t('sent.stickerName'),
      flash: t('editor.flash'),
      send: t('editor.send'),
    }),
    [t],
  );
  const sentIn = useCallback((tries: number) => t('editor.sentIn', { count: tries }), [t]);
  const nameOf = useCallback(
    (sticker: Sticker): string => {
      switch (sticker.kind) {
        case 'attempts':
          return sentIn(sticker.content.tries);
        case 'emoji':
          return sticker.content.emoji;
        case 'text':
          return sticker.content.text;
        default:
          return kinds[sticker.kind];
      }
    },
    [kinds, sentIn],
  );
  const shows = useMemo<Record<StickerShow, string>>(
    () => ({ whole: t('editor.whole'), start: t('post.start'), end: t('post.end') }),
    [t],
  );
  return { kinds, sentIn, nameOf, shows };
}
