import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { StickerPlace } from '@boardsesh/video-edit';

const percent = (share: number) => Math.round(share * 100);

/** Where a sticker is, the way it is said: how far across and down, how large and how much it is turned. */
export function useSpokenPlace() {
  const { t } = useTranslation('video');
  return useCallback(
    ({ x, y, scale, turn }: StickerPlace) =>
      t('lineUp.placed', { across: percent(x), down: percent(y), size: percent(scale), turn: Math.round(turn) }),
    [t],
  );
}
