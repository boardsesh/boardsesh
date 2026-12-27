import type { TFunction } from 'i18next';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { startsGroup, type SelectionAction } from './selection-actions';

type Row = Pick<CompareMenuAction, 'label' | 'systemIcon' | 'destructive'>;

const rowsOf = (t: TFunction<'video'>): Record<SelectionAction, Row> => ({
  compareTries: { label: t('offer.compare'), systemIcon: 'square.split.2x1' },
  compareBeta: { label: t('archiveCompare.beta'), systemIcon: 'square.split.2x1' },
  shareInstagram: { label: t('yours.shareInstagram'), systemIcon: 'square.and.arrow.up' },
  changeLog: { label: t('log.change'), systemIcon: 'book' },
  changeClimb: { label: t('attempts.move'), systemIcon: 'arrow.triangle.2.circlepath' },
  markSend: { label: t('yours.markSend'), systemIcon: 'checkmark.circle' },
  markAttempt: { label: t('yours.markAttempt'), systemIcon: 'xmark.circle' },
  keepCopy: { label: t('copy.keep'), systemIcon: 'square.and.arrow.down' },
  updateCopy: { label: t('copy.update'), systemIcon: 'arrow.clockwise' },
  removeCopy: { label: t('copy.remove'), systemIcon: 'minus.circle' },
  exportOriginal: { label: t('storage.export'), systemIcon: 'square.and.arrow.up.on.square' },
  evict: { label: t('personal.evict'), systemIcon: 'icloud' },
  removeRemote: { label: t('personal.remove'), systemIcon: 'xmark.icloud', destructive: true },
  remove: { label: t('storage.remove'), systemIcon: 'trash', destructive: true },
});

/** The rows of the ⋯ for these actions, in their order, with a line between the groups. */
export function selectionMenu(
  t: TFunction<'video'>,
  actions: readonly SelectionAction[],
  onSelect: (action: SelectionAction) => void,
): CompareMenuAction[] {
  const rows = rowsOf(t);
  return actions.map((action, index) => ({
    ...rows[action],
    dividerBefore: startsGroup(action, actions[index - 1]),
    onSelect: () => onSelect(action),
  }));
}
