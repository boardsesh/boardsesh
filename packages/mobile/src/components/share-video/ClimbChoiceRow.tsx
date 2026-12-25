import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ClimbListRow } from '../ClimbListRow';
import { ShareBetaAscentRow } from '../share-beta/ShareBetaAscentRow';
import type { ClimbItem } from './chosen-target';

type ClimbChoiceRowProps = { item: ClimbItem; onChoose: (item: ClimbItem) => void };

/** A climb the video can go on: one that they logged, or one that a search found. */
export const ClimbChoiceRow = memo(function ClimbChoiceRow({ item, onChoose }: ClimbChoiceRowProps) {
  const { t } = useTranslation('video');
  const choose = useCallback(() => onChoose(item), [onChoose, item]);
  const labelFor = useCallback((details: string) => t('share.choose', { details }), [t]);
  if (item.kind === 'log') {
    return <ShareBetaAscentRow ascent={item.log} source="other" onActivate={choose} labelFor={labelFor} />;
  }
  const { climb, board } = item;
  const { boardName, layoutId, sizeId, setIds, angle } = board.config;
  return (
    <ClimbListRow
      climb={climb}
      boardName={boardName}
      layoutId={layoutId}
      sizeId={sizeId}
      setIds={setIds}
      angle={angle}
      onPress={choose}
    />
  );
});
