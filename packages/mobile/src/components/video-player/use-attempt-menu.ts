import { useTranslation } from 'react-i18next';
import { iconMap } from '../icon-map';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { SelectionAction } from '../your-videos/selection-actions';
import { selectionMenu } from '../your-videos/selection-menu';

type AttemptMenu = {
  /** Null while there is no video to edit. */
  edit: (() => void) | null;
  /** Null where there is nothing to put next to it, and on a phone that can't. */
  compare: (() => void) | null;
  seeAttempts: () => void;
  /** What Your videos would offer for this one, in the same order and words. */
  offered: readonly SelectionAction[];
  work: Record<SelectionAction, () => void>;
  /** One of these is up or being done. The rest waits, and only Your videos is a way out. */
  isTaken: boolean;
};

/** The ⋯ on a private attempt: watching it, then what it is on, then where it is kept, then removing it. */
export function useAttemptMenu({
  edit,
  compare,
  seeAttempts,
  offered,
  work,
  isTaken,
}: AttemptMenu): CompareMenuAction[] {
  const { t } = useTranslation('video');
  const rowsOf = (actions: readonly SelectionAction[]) =>
    selectionMenu(t, actions, (action) => work[action]()).map((row) => ({ ...row, disabled: isTaken }));
  const isShare = (action: SelectionAction) => action === 'shareInstagram';
  return [
    ...(edit ? [{ label: t('yours.trimCrop'), systemIcon: iconMap.crop.ios, disabled: isTaken, onSelect: edit }] : []),
    ...(compare
      ? [{ label: t('compare.title'), systemIcon: iconMap.compare.ios, disabled: isTaken, onSelect: compare }]
      : []),
    ...rowsOf(offered.filter(isShare)),
    { label: t('attemptPage.all'), systemIcon: iconMap.frames.ios, onSelect: seeAttempts },
    ...rowsOf(offered.filter((action) => !isShare(action))).map((row, index) =>
      index === 0 ? { ...row, dividerBefore: true } : row,
    ),
  ];
}
