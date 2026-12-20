import type { TFunction } from 'i18next';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { BleBoardConfig, PickerSelectionDecision } from './board-config-match';

function formatPickerBoardConfig(t: TFunction<'settings'>, config: BleBoardConfig): string {
  return t('boardConfigMismatch.mobileConfigValue', {
    board: formatBoardDisplayName(config.boardName),
    layoutId: config.layoutId,
    sizeId: config.sizeId,
    setIds: config.setIds,
  });
}

export function pickerMismatchMessage(
  t: TFunction<'settings'>,
  decision: Exclude<PickerSelectionDecision, { kind: 'forward' }>,
  current?: BleBoardConfig,
) {
  const currentLabel = t('boardConfigMismatch.mobileCurrentLabel', {
    config: current ? formatPickerBoardConfig(t, current) : t('boardConfigMismatch.mobileUnknownConfig'),
  });
  if (decision.kind === 'advertised-mismatch') {
    // An advertisement alone identifies neither a saved setup to switch to
    // nor a recorded board to attribute a mismatch to in analytics.
    const warning = t('boardConfigMismatch.mobileAdvertisedWarning', {
      board: formatBoardDisplayName(decision.boardName),
    });
    return { title: t('boardConfigMismatch.title'), message: [warning, currentLabel].join('\n\n') };
  }

  const { config, entry } = decision;
  const differentSavedBoard = current?.boardUuid && config.boardUuid && current.boardUuid !== config.boardUuid;
  const warning = () => {
    if (!differentSavedBoard) {
      return t('boardConfigMismatch.mobileConnectAnywayWarning');
    }
    if (entry.kind === 'saved' && entry.board.name.trim().length > 0) {
      return t('boardConfigMismatch.mobileDifferentBoardNamedWarning', { name: entry.board.name });
    }
    return t('boardConfigMismatch.mobileDifferentBoardWarning');
  };
  const recordedLabel = t('boardConfigMismatch.mobileRecordedLabel', { config: formatPickerBoardConfig(t, config) });
  return {
    title: differentSavedBoard ? t('boardConfigMismatch.mobileDifferentBoardTitle') : t('boardConfigMismatch.title'),
    message: [warning(), currentLabel, recordedLabel].join('\n\n'),
  };
}
